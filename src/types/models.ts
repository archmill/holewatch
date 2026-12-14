/**
 * App-level domain models, shared by every DNS service. Screens and
 * components only use these; each service adapter in `src/servers/` maps its
 * own API responses to them.
 */

/** The DNS filtering services HoleWatch can manage. */
export type ServerType = 'pihole' | 'adguard';

export interface ConnectionProfile {
  serverType: ServerType;
  label: string;
  /** Normalized server origin, e.g. `http://192.168.1.10` (no trailing slash, no API path). */
  baseUrl: string;
  /** Login name, for services that need one (AdGuard Home). Empty otherwise. */
  username: string;
  /** Web / app password. Empty when the server has no password. */
  tokenOrPassword: string;
  pollIntervalMs: number;
}

/** A connection profile persisted in the app's list of saved servers. */
export interface SavedProfile extends ConnectionProfile {
  id: string;
}

export interface BlockingState {
  enabled: boolean;
  /** Seconds until blocking flips back, or null when no timer is running. */
  timerSeconds: number | null;
}

/** Headline numbers. A field is null when the service doesn't report it. */
export interface SummaryStats {
  totalQueries: number;
  blockedQueries: number;
  percentBlocked: number;
  domainsOnBlocklist: number | null;
  activeClients: number | null;
  queriesCached: number | null;
  queriesForwarded: number | null;
}

export interface HistoryBucket {
  timestamp: number;
  label: string;
  total: number;
  permitted: number;
  blocked: number;
  cached: number;
}

export type QueryOutcome = 'blocked' | 'permitted' | 'cached';

export interface QueryLogEntry {
  id: string;
  timestamp: number;
  domain: string;
  queryType: string;
  clientIp: string;
  clientName: string;
  status: QueryOutcome;
  statusDetail: string;
  replyTimeMs: number;
  upstream: string;
}

export type RuleType = 'deny' | 'allow';
/**
 * - exact: the domain only
 * - subdomains: the domain and all its subdomains (not every service supports it)
 * - regex: a regular expression
 */
export type RuleKind = 'exact' | 'subdomains' | 'regex';

export interface DomainRule {
  /** Service-specific identity used to update or delete the rule. */
  id: string;
  domain: string;
  type: RuleType;
  kind: RuleKind;
  enabled: boolean;
  comment: string;
  /** Pi-hole group ids the rule applies to; absent on services without groups. */
  groups?: number[];
  /** Epoch ms, or null when the service doesn't record it. */
  createdAt: number | null;
}

export interface TopDomainItem {
  domain: string;
  count: number;
}

export interface TopClientItem {
  ip: string;
  name: string;
  count: number;
}
