import { createApi } from '@reduxjs/toolkit/query/react';
import type { FetchBaseQueryError, QueryReturnValue } from '@reduxjs/toolkit/query/react';
import type {
  BlockingState,
  ConnectionProfile,
  DomainRule,
  HistoryBucket,
  QueryLogEntry,
  SummaryStats,
  TopClientItem,
  TopDomainItem,
} from '../../types/models';
import { selectActiveProfile, type StateWithUi } from '../../store/piholeSlice';
import type { ServerArgs } from '../baseQuery';
import { clockOffset, type DeviceQueries, type LogSettings } from '../capture';
import type { NetworkDevice } from '../../utils/devices';
import { blockingTag, domainListTag, domainTag } from '../tags';
import type { AddDomainRuleArgs, ChangeRequest, DeviceQueriesArgs, OnServer, RuleChange, SetBlockingArgs } from '../types';
import { adguardBaseQuery } from './baseQuery';
import { readDeviceQueries } from './capture';
import { toDevices } from './devices';
import type { ClientsDto, FilterStatusDto, QueryLogConfigDto, QueryLogDto, StatsDto, StatusDto } from './dtos';
import {
  toBlockingState,
  toHistory,
  toQueryLogEntry,
  toSummaryStats,
  topEntries,
} from './mappers';
import { addRuleLine, formatRule, parseRuleList, removeRuleLine } from './rules';

type FetchWithBQ = (
  args: ServerArgs
) => QueryReturnValue<unknown, FetchBaseQueryError, {}> | PromiseLike<QueryReturnValue<unknown, FetchBaseQueryError, {}>>;
type Result<T> = { data: T } | { error: FetchBaseQueryError };

/** The summary reads two endpoints: the statistics and the filter lists. */
async function fetchSummary(fetchWithBQ: FetchWithBQ, target?: ConnectionProfile): Promise<Result<SummaryStats>> {
  const [stats, filtering] = await Promise.all([
    fetchWithBQ({ url: '/stats', target }),
    fetchWithBQ({ url: '/filtering/status', target }),
  ]);
  if (stats.error) return { error: stats.error };
  if (filtering.error) return { error: filtering.error };
  return { data: toSummaryStats(stats.data as StatsDto, filtering.data as FilterStatusDto) };
}

/**
 * AdGuard Home has no "add one rule" call: the custom rules are one list that
 * is read, changed and written back. Lines the app doesn't show are kept.
 */
async function changeUserRules(
  fetchWithBQ: FetchWithBQ,
  change: (rules: string[]) => string[],
  profileId?: string
): Promise<Result<{ changed: boolean }>> {
  const status = await fetchWithBQ({ url: '/filtering/status', profileId });
  if (status.error) return { error: status.error };

  const current = (status.data as FilterStatusDto).user_rules ?? [];
  const next = change(current);
  if (next === current) return { data: { changed: false } };

  const saved = await fetchWithBQ({
    url: '/filtering/set_rules',
    profileId,
    method: 'POST',
    body: { rules: next },
    responseHandler: 'content-type',
  });
  return saved.error ? { error: saved.error } : { data: { changed: true } };
}

/**
 * The server a change is meant for, fixed when it starts: switching servers
 * between the read and the write must not put one server's rules on another.
 */
function pinned(state: unknown, profileId?: string): string | undefined {
  return profileId ?? selectActiveProfile(state as StateWithUi)?.id;
}

/**
 * RTK Query slice for the AdGuard Home HTTP API. Most endpoints are one
 * request (`query` + `transformResponse`); the few that need several requests
 * use `queryFn` with `fetchWithBQ`. Requests go to the active server profile;
 * the cache is reset when that changes (see `src/store/listeners.ts`).
 */
export const adguardApi = createApi({
  reducerPath: 'adguardApi',
  baseQuery: adguardBaseQuery,
  tagTypes: ['Summary', 'History', 'TopDomains', 'TopClients', 'Queries', 'Blocking', 'Domain'],
  refetchOnFocus: true,
  refetchOnReconnect: true,
  endpoints: (build) => ({
    getSummary: build.query<SummaryStats, void>({
      queryFn: (_arg, _api, _extra, fetchWithBQ) => fetchSummary(fetchWithBQ),
      providesTags: ['Summary'],
    }),

    getHistory: build.query<HistoryBucket[], void>({
      query: () => '/stats',
      transformResponse: (dto: StatsDto) => toHistory(dto),
      providesTags: ['History'],
    }),

    getTopDomains: build.query<TopDomainItem[], { blocked: boolean; count: number }>({
      query: () => '/stats',
      transformResponse: (dto: StatsDto, _meta, { blocked, count }) =>
        topEntries(blocked ? dto.top_blocked_domains : dto.top_queried_domains, count).map(
          ({ key, count: hits }) => ({ domain: key, count: hits })
        ),
      providesTags: ['TopDomains'],
    }),

    getTopClients: build.query<TopClientItem[], { count: number }>({
      query: () => '/stats',
      transformResponse: (dto: StatsDto, _meta, { count }) =>
        topEntries(dto.top_clients, count).map(({ key, count: hits }) => ({ ip: key, name: key, count: hits })),
      providesTags: ['TopClients'],
    }),

    /** Most recent DNS queries, newest first. */
    getQueries: build.query<QueryLogEntry[], { length: number }>({
      query: ({ length }) => ({ url: '/querylog', params: { limit: length } }),
      transformResponse: (dto: QueryLogDto) => (dto.data ?? []).map(toQueryLogEntry),
      providesTags: ['Queries'],
    }),

    /** One device's queries in a time window, for Troubleshoot. Not cached: it can be large. */
    getDeviceQueries: build.query<DeviceQueries, DeviceQueriesArgs>({
      queryFn: ({ profileId, ...request }, _api, _extra, fetchWithBQ) =>
        readDeviceQueries(async (params) => fetchWithBQ({ url: '/querylog', params, profileId }), request),
      keepUnusedDataFor: 0,
    }),

    getLogSettings: build.query<LogSettings, OnServer | void>({
      query: (arg) => ({ url: '/querylog/config', profileId: arg?.profileId }),
      transformResponse: (dto: QueryLogConfigDto, meta) => ({
        logsQueries: dto.enabled,
        logsDomains: true,
        logsDevices: !dto.anonymize_client_ip,
        clockOffsetMs: clockOffset(meta?.response?.headers.get('date')),
      }),
      keepUnusedDataFor: 0,
    }),

    /** Every device that has asked something, most recently active first. */
    getDevices: build.query<NetworkDevice[], OnServer | void>({
      queryFn: async (arg, _api, _extra, fetchWithBQ) => {
        const profileId = arg?.profileId;
        const [stats, log, clients] = await Promise.all([
          fetchWithBQ({ url: '/stats', profileId }),
          fetchWithBQ({ url: '/querylog', params: { limit: 1000, offset: 0 }, profileId }),
          fetchWithBQ({ url: '/clients', profileId }),
        ]);
        if (stats.error) return { error: stats.error };
        if (log.error) return { error: log.error };
        if (clients.error) return { error: clients.error };
        return { data: toDevices(stats.data as StatsDto, log.data as QueryLogDto, clients.data as ClientsDto) };
      },
      keepUnusedDataFor: 0,
    }),

    /** AdGuard Home calls this "protection". */
    getBlocking: build.query<BlockingState, OnServer | void>({
      query: (arg) => ({ url: '/status', profileId: arg?.profileId }),
      transformResponse: (dto: StatusDto) => toBlockingState(dto),
      providesTags: (_result, _error, arg) => [blockingTag(arg?.profileId)],
    }),

    /** Pauses or resumes protection; `timerSeconds` resumes it after that long. */
    setBlocking: build.mutation<BlockingState, SetBlockingArgs>({
      query: ({ enabled, timerSeconds, profileId }) => ({
        url: '/protection',
        profileId,
        method: 'POST',
        // The duration is in milliseconds.
        body: enabled || !timerSeconds ? { enabled } : { enabled, duration: timerSeconds * 1000 },
        responseHandler: 'content-type',
      }),
      // The call returns no state: describe what was asked, then re-read the status.
      transformResponse: (_response, _meta, { enabled, timerSeconds }) => ({
        enabled,
        timerSeconds: enabled ? null : timerSeconds,
      }),
      invalidatesTags: (_result, _error, { profileId }) => [blockingTag(profileId)],
      async onQueryStarted(request, { dispatch, queryFulfilled }) {
        const key = request.profileId === undefined ? undefined : { profileId: request.profileId };
        const patch = dispatch(
          adguardApi.util.updateQueryData('getBlocking', key, () => ({
            enabled: request.enabled,
            timerSeconds: request.enabled ? null : request.timerSeconds,
          }))
        );
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
    }),

    /** The custom filtering rules the app can represent (see `rules.ts`). */
    getDomains: build.query<DomainRule[], OnServer | void>({
      query: (arg) => ({ url: '/filtering/status', profileId: arg?.profileId }),
      transformResponse: (dto: FilterStatusDto) => parseRuleList(dto.user_rules ?? []),
      providesTags: (rules = [], _error, arg) => {
        const profileId = arg?.profileId;
        return [domainListTag(profileId), ...rules.map((rule) => domainTag(rule.id, profileId))];
      },
    }),

    addDomain: build.mutation<RuleChange, AddDomainRuleArgs>({
      queryFn: async ({ domain, type, kind, comment = '', profileId }, api, _extra, fetchWithBQ) => {
        const rule = formatRule({ domain: kind === 'regex' ? domain : domain.toLowerCase(), type, kind });
        const result = await changeUserRules(
          fetchWithBQ,
          (rules) => addRuleLine(rules, rule, comment),
          pinned(api.getState(), profileId)
        );
        return 'error' in result ? result : { data: { ...result.data, ruleId: rule } };
      },
      invalidatesTags: (_result, _error, { profileId }) => [domainListTag(profileId)],
    }),

    deleteDomain: build.mutation<RuleChange, DomainRule & ChangeRequest>({
      queryFn: ({ id, profileId }, api, _extra, fetchWithBQ) =>
        changeUserRules(fetchWithBQ, (rules) => removeRuleLine(rules, id), pinned(api.getState(), profileId)),
      invalidatesTags: (_result, _error, { profileId }) => [domainListTag(profileId)],
    }),

    /**
     * Checks that a (possibly unsaved) server is reachable and the credentials
     * work, by reading its summary. Doesn't touch the active server's cache.
     */
    testConnection: build.mutation<SummaryStats, ConnectionProfile>({
      queryFn: (target, _api, _extra, fetchWithBQ) => fetchSummary(fetchWithBQ, target),
    }),
  }),
});
