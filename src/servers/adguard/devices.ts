import { isIpAddress, isLoopback, normalizeAddress, sortDevices, type NetworkDevice } from '../../utils/devices';
import type { ClientsDto, QueryLogDto, StatsDto } from './dtos';
import { topEntries } from './mappers';

/**
 * The devices that have asked AdGuard Home something, from its statistics and
 * the newest part of its query log. Its own client list isn't that: it misses
 * devices that just asked and lists some that never did
 * (docs/API-VERIFICATION.md, question 7). It's only used for names, and to put
 * the addresses of a saved client together.
 */
export function toDevices(stats: StatsDto, log: QueryLogDto, list: ClientsDto): NetworkDevice[] {
  const lastQuery = new Map<string, number | null>();
  for (const { key } of topEntries(stats.top_clients, Infinity)) {
    // A client that uses encrypted DNS can be listed by its id instead.
    if (isIpAddress(key)) lastQuery.set(normalizeAddress(key), null);
  }
  const names = new Map<string, string>();
  for (const { ip, name } of list.auto_clients ?? []) {
    if (name) names.set(normalizeAddress(ip), name);
  }
  for (const item of log.data ?? []) {
    const ip = normalizeAddress(item.client);
    lastQuery.set(ip, Math.max(lastQuery.get(ip) ?? 0, Date.parse(item.time)));
    if (item.client_info?.name) names.set(ip, item.client_info.name);
  }

  const seen = [...lastQuery.keys()].filter((ip) => !isLoopback(ip));
  const grouped = new Set<string>();
  const result: NetworkDevice[] = [];
  for (const client of list.clients ?? []) {
    const ids = new Set((client.ids ?? []).map(normalizeAddress));
    const addresses = seen.filter((ip) => ids.has(ip) && !grouped.has(ip));
    if (addresses.length === 0) continue;
    addresses.forEach((ip) => grouped.add(ip));
    const latest = Math.max(0, ...addresses.map((ip) => lastQuery.get(ip) ?? 0));
    result.push({ name: client.name, addresses, lastQueryAt: latest || null });
  }
  for (const ip of seen) {
    if (grouped.has(ip)) continue;
    result.push({ name: names.get(ip) ?? ip, addresses: [ip], lastQueryAt: lastQuery.get(ip) ?? null });
  }
  return sortDevices(result);
}
