import type {
  BlockingState,
  DomainRule,
  HistoryBucket,
  QueryLogEntry,
  QueryOutcome,
  SummaryStats,
} from '../../types/models';
import type { BlockingDto, DomainDto, HistoryDto, QueryDto, SummaryDto } from './dtos';

/** The chart shows the most recent history slots. */
export const HISTORY_BUCKETS = 24;

/** Pi-hole v6 query statuses that mean the query was blocked. */
const BLOCKED_STATUSES = new Set([
  'GRAVITY',
  'GRAVITY_CNAME',
  'REGEX',
  'REGEX_CNAME',
  'DENYLIST',
  'DENYLIST_CNAME',
  'EXTERNAL_BLOCKED_IP',
  'EXTERNAL_BLOCKED_NULL',
  'EXTERNAL_BLOCKED_NXRA',
  'EXTERNAL_BLOCKED_EDE15',
  'SPECIAL_DOMAIN',
]);

const CACHED_STATUSES = new Set(['CACHE', 'CACHE_STALE']);

export function toSummaryStats(dto: SummaryDto): SummaryStats {
  return {
    totalQueries: dto.queries.total,
    blockedQueries: dto.queries.blocked,
    percentBlocked: Number(dto.queries.percent_blocked.toFixed(1)),
    domainsOnBlocklist: dto.gravity.domains_being_blocked,
    activeClients: dto.clients.active,
    queriesCached: dto.queries.cached,
    queriesForwarded: dto.queries.forwarded,
  };
}

function hourLabel(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function toHistoryBucket(item: HistoryDto['history'][number]): HistoryBucket {
  const timestamp = item.timestamp * 1000;
  return {
    timestamp,
    label: hourLabel(timestamp),
    total: item.total,
    blocked: item.blocked,
    cached: item.cached,
    permitted: Math.max(0, item.total - item.blocked),
  };
}

function toOutcome(status: string | null): { outcome: QueryOutcome; detail: string } {
  const s = (status ?? 'UNKNOWN').toUpperCase();
  if (BLOCKED_STATUSES.has(s)) return { outcome: 'blocked', detail: `Blocked (${s})` };
  if (CACHED_STATUSES.has(s)) return { outcome: 'cached', detail: 'Answered from DNS cache' };
  return { outcome: 'permitted', detail: 'Forwarded upstream' };
}

export function toQueryLogEntry(dto: QueryDto): QueryLogEntry {
  const { outcome, detail } = toOutcome(dto.status);
  return {
    id: String(dto.id),
    timestamp: dto.time * 1000,
    domain: dto.domain,
    queryType: (dto.type ?? 'A').toUpperCase(),
    clientIp: dto.client.ip,
    clientName: dto.client.name || dto.client.ip,
    status: outcome,
    statusDetail: detail,
    replyTimeMs: Number(((dto.reply.time ?? 0) * 1000).toFixed(1)),
    upstream: dto.upstream ?? (outcome === 'blocked' ? 'blocked' : 'cache'),
  };
}

export function toBlockingState(dto: BlockingDto): BlockingState {
  return { enabled: dto.blocking === 'enabled', timerSeconds: dto.timer };
}

export function toDomainRule(dto: DomainDto): DomainRule {
  return {
    id: String(dto.id),
    domain: dto.domain,
    type: dto.type,
    kind: dto.kind,
    enabled: dto.enabled,
    comment: dto.comment ?? '',
    groups: dto.groups,
    createdAt: dto.date_added * 1000,
  };
}
