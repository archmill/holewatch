/**
 * Raw response shapes of the AdGuard Home HTTP API (`/control/...`), limited
 * to the fields this app reads. Source: the AdGuard Home OpenAPI spec
 * (openapi/openapi.yaml). Only the AdGuard Home adapter uses these types.
 */

export interface StatusDto {
  protection_enabled: boolean;
  /** Remaining pause in milliseconds; 0 when protection isn't paused. */
  protection_disabled_duration: number;
  running: boolean;
  version: string;
}

/** One `{ "<domain or client>": <count> }` entry of a top list. */
export type TopEntryDto = Record<string, number>;

export interface StatsDto {
  time_units: 'hours' | 'days';
  num_dns_queries: number;
  num_blocked_filtering: number;
  num_replaced_safebrowsing: number;
  num_replaced_safesearch: number;
  num_replaced_parental: number;
  /** Seconds. */
  avg_processing_time: number;
  top_queried_domains: TopEntryDto[];
  top_blocked_domains: TopEntryDto[];
  top_clients: TopEntryDto[];
  /** One value per time unit, oldest first. */
  dns_queries: number[];
  blocked_filtering: number[];
  replaced_safebrowsing: number[];
  replaced_parental: number[];
}

export type FilteringReasonDto =
  | 'NotFilteredNotFound'
  | 'NotFilteredWhiteList'
  | 'NotFilteredError'
  | 'FilteredBlackList'
  | 'FilteredSafeBrowsing'
  | 'FilteredParental'
  | 'FilteredInvalid'
  | 'FilteredSafeSearch'
  | 'FilteredBlockedService'
  | 'Rewrite'
  | 'RewriteEtcHosts'
  | 'RewriteRule';

export interface QueryLogItemDto {
  /** ISO 8601 timestamp. */
  time: string;
  question: { name: string; unicode_name?: string; type: string; class: string };
  /** Client IP address. */
  client: string;
  client_info?: { name: string };
  /** Processing time in milliseconds, as a string (e.g. "54.023928"). */
  elapsedMs: string;
  reason: FilteringReasonDto;
  status: string;
  upstream: string;
  cached: boolean;
  service_name?: string;
  /** The rule that was applied, if any. List 0 is the custom rules; -2 a blocked service. */
  rules: Array<{ filter_list_id: number; text: string }>;
  /** What the upstream answered, kept when a CNAME in it caused the block. */
  original_answer?: Array<{ type: string; value: string }>;
}

export interface QueryLogDto {
  data: QueryLogItemDto[];
  oldest: string;
}

/** `GET /control/querylog/config`. */
export interface QueryLogConfigDto {
  enabled: boolean;
  /** When true, client addresses are cut short, so devices can't be told apart. */
  anonymize_client_ip: boolean;
  /** How long entries are kept, in milliseconds. */
  interval: number;
}

export interface FilterDto {
  id: number;
  name: string;
  url: string;
  enabled: boolean;
  rules_count: number;
}

export interface FilterStatusDto {
  enabled: boolean;
  interval: number;
  filters: FilterDto[];
  whitelist_filters: FilterDto[];
  /** Custom rules, one AdGuard filtering rule per line. Null when there are none. */
  user_rules: string[] | null;
}

/** `GET /control/clients`. There's no last-seen time; the query log has that. */
export interface ClientsDto {
  auto_clients: Array<{ ip: string; name: string; source: string }> | null;
  /** Clients saved by the user. `ids` can hold addresses, MAC addresses, ranges and client ids. */
  clients?: Array<{ name: string; ids: string[] | null }> | null;
}
