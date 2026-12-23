import { createApi } from '@reduxjs/toolkit/query/react';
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
import { clockOffset, type DeviceQueries, type LogSettings } from '../capture';
import type { NetworkDevice } from '../../utils/devices';
import { blockingTag, domainListTag, domainTag } from '../tags';
import type { AddDomainRuleArgs, ChangeRequest, DeviceQueriesArgs, OnServer, RuleChange, SetBlockingArgs } from '../types';
import { piholeBaseQuery } from './baseQuery';
import { readDeviceQueries } from './capture';
import { toDevices } from './devices';
import type {
  BlockingDto,
  DomainsDto,
  HistoryDto,
  NetworkDevicesDto,
  PrivacyLevelDto,
  QueriesDto,
  SummaryDto,
  TopClientsDto,
  TopDomainsDto,
} from './dtos';
import {
  HISTORY_BUCKETS,
  toBlockingState,
  toDomainRule,
  toHistoryBucket,
  toQueryLogEntry,
  toSummaryStats,
} from './mappers';

/**
 * RTK Query slice for the Pi-hole v6 REST API. Each endpoint is one request
 * (`query` + `transformResponse` into the app's models). Requests go to the
 * active server profile; the cache is reset when that changes (see
 * `src/store/listeners.ts`).
 */
export const piholeApi = createApi({
  reducerPath: 'piholeApi',
  baseQuery: piholeBaseQuery,
  tagTypes: ['Summary', 'History', 'TopDomains', 'TopClients', 'Queries', 'Blocking', 'Domain'],
  refetchOnFocus: true,
  refetchOnReconnect: true,
  endpoints: (build) => ({
    getSummary: build.query<SummaryStats, void>({
      query: () => '/stats/summary',
      transformResponse: (dto: SummaryDto) => toSummaryStats(dto),
      providesTags: ['Summary'],
    }),

    getHistory: build.query<HistoryBucket[], void>({
      query: () => '/history',
      transformResponse: (dto: HistoryDto) => dto.history.slice(-HISTORY_BUCKETS).map(toHistoryBucket),
      providesTags: ['History'],
    }),

    getTopDomains: build.query<TopDomainItem[], { blocked: boolean; count: number }>({
      query: ({ blocked, count }) => ({ url: '/stats/top_domains', params: { blocked, count } }),
      transformResponse: (dto: TopDomainsDto) => dto.domains.map(({ domain, count }) => ({ domain, count })),
      providesTags: ['TopDomains'],
    }),

    getTopClients: build.query<TopClientItem[], { count: number }>({
      query: ({ count }) => ({ url: '/stats/top_clients', params: { count } }),
      transformResponse: (dto: TopClientsDto) =>
        dto.clients.map(({ ip, name, count }) => ({ ip, name: name || ip, count })),
      providesTags: ['TopClients'],
    }),

    /** Most recent DNS queries, newest first. */
    getQueries: build.query<QueryLogEntry[], { length: number }>({
      query: ({ length }) => ({ url: '/queries', params: { length } }),
      transformResponse: (dto: QueriesDto) => dto.queries.map(toQueryLogEntry),
      providesTags: ['Queries'],
    }),

    /** One device's queries in a time window, for Troubleshoot. Not cached: it can be large. */
    getDeviceQueries: build.query<DeviceQueries, DeviceQueriesArgs>({
      queryFn: ({ profileId, ...request }, _api, _extra, fetchWithBQ) =>
        readDeviceQueries(async (params) => fetchWithBQ({ url: '/queries', params, profileId }), request),
      keepUnusedDataFor: 0,
    }),

    /** Privacy levels: 1 hides domains, 2 also hides clients, 3 logs nothing. */
    getLogSettings: build.query<LogSettings, OnServer | void>({
      query: (arg) => ({ url: '/config/misc/privacylevel', profileId: arg?.profileId }),
      transformResponse: (dto: PrivacyLevelDto, meta) => {
        const level = dto.config.misc.privacylevel;
        return {
          logsQueries: level < 3,
          logsDomains: level < 1,
          logsDevices: level < 2,
          clockOffsetMs: clockOffset(meta?.response?.headers.get('date')),
        };
      },
      keepUnusedDataFor: 0,
    }),

    /** Every device that has asked something, most recently active first. */
    getDevices: build.query<NetworkDevice[], OnServer | void>({
      queryFn: async (arg, _api, _extra, fetchWithBQ) => {
        const profileId = arg?.profileId;
        const [devices, clients] = await Promise.all([
          fetchWithBQ({ url: '/network/devices', params: { max_devices: 500, max_addresses: 20 }, profileId }),
          fetchWithBQ({ url: '/stats/top_clients', params: { count: 500 }, profileId }),
        ]);
        if (devices.error) return { error: devices.error };
        if (clients.error) return { error: clients.error };
        return { data: toDevices(devices.data as NetworkDevicesDto, clients.data as TopClientsDto) };
      },
      keepUnusedDataFor: 0,
    }),

    getBlocking: build.query<BlockingState, OnServer | void>({
      query: (arg) => ({ url: '/dns/blocking', profileId: arg?.profileId }),
      transformResponse: (dto: BlockingDto) => toBlockingState(dto),
      providesTags: (_result, _error, arg) => [blockingTag(arg?.profileId)],
    }),

    /** Enables or disables blocking; `timerSeconds` reverts it after that long. */
    setBlocking: build.mutation<BlockingState, SetBlockingArgs>({
      query: ({ enabled, timerSeconds, profileId }) => ({
        url: '/dns/blocking',
        profileId,
        method: 'POST',
        body: { blocking: enabled, timer: timerSeconds },
      }),
      transformResponse: (dto: BlockingDto) => toBlockingState(dto),
      // Optimistic update, then replace with the server's answer (no refetch needed).
      async onQueryStarted(request, { dispatch, queryFulfilled }) {
        const key = request.profileId === undefined ? undefined : { profileId: request.profileId };
        const patch = dispatch(
          piholeApi.util.updateQueryData('getBlocking', key, () => ({
            enabled: request.enabled,
            timerSeconds: request.timerSeconds,
          }))
        );
        try {
          const { data } = await queryFulfilled;
          dispatch(piholeApi.util.upsertQueryData('getBlocking', key, data));
        } catch {
          patch.undo();
        }
      },
    }),

    /** All allow/deny rules (exact and regex) configured on the server. */
    getDomains: build.query<DomainRule[], OnServer | void>({
      query: (arg) => ({ url: '/domains', profileId: arg?.profileId }),
      transformResponse: (dto: DomainsDto) => dto.domains.map(toDomainRule),
      providesTags: (rules = [], _error, arg) => {
        const profileId = arg?.profileId;
        return [domainListTag(profileId), ...rules.map((rule) => domainTag(rule.id, profileId))];
      },
    }),

    addDomain: build.mutation<RuleChange, AddDomainRuleArgs>({
      query: ({ domain, type, kind, comment = '', enabled = true, groups, profileId }) => ({
        profileId,
        url: `/domains/${type}/${kind}`,
        method: 'POST',
        body: { domain, comment, enabled, ...(groups && { groups }) },
      }),
      transformResponse: () => null,
      invalidatesTags: (_result, _error, { profileId }) => [domainListTag(profileId)],
    }),

    deleteDomain: build.mutation<RuleChange, DomainRule & ChangeRequest>({
      query: ({ domain, type, kind, profileId }) => ({
        profileId,
        url: `/domains/${type}/${kind}/${encodeURIComponent(domain)}`,
        method: 'DELETE',
      }),
      transformResponse: () => null,
      invalidatesTags: (_result, _error, { profileId }) => [domainListTag(profileId)],
    }),

    /**
     * Checks that a (possibly unsaved) server is reachable and the password
     * works, by reading its summary. Doesn't touch the active server's cache.
     */
    testConnection: build.mutation<SummaryStats, ConnectionProfile>({
      query: (target) => ({ url: '/stats/summary', target }),
      transformResponse: (dto: SummaryDto) => toSummaryStats(dto),
    }),
  }),
});
