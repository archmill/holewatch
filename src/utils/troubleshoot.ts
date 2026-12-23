/**
 * Which blocked domains to show after a Troubleshoot test, and in what order.
 *
 * These are suspects, worth a look. A blocked domain is never known to be the
 * cause of what broke.
 */
import type { QueryLogEntry } from '../types/models';

/** How far before the test to look for domains that were already being blocked. */
export const BASELINE_MS = 24 * 3_600_000;

/** When the test ran, in epoch ms. Both ends are part of it. */
export interface CaptureWindow {
  start: number;
  stop: number;
}

export interface Suspect {
  domain: string;
  /** Times it was blocked during the test. */
  blockedCount: number;
  /** Also blocked for this device in the day before the test. */
  blockedBefore: boolean;
  /** Epoch ms of the last block during the test. */
  lastBlockedAt: number;
}

export interface CaptureAnalysis {
  suspects: Suspect[];
  /** Every query in the test, blocked or not. Zero suggests the device uses another DNS server. */
  queryCount: number;
}

/** What's known about a suspect, in words. */
export function describeSuspect({ blockedCount, blockedBefore }: Suspect): string {
  const times = blockedCount === 1 ? 'Blocked once' : `Blocked ${blockedCount} times`;
  return `${times} · ${blockedBefore ? 'also blocked the day before' : 'not blocked the day before'}`;
}

/** `Example.com.` and `example.com` are the same name. */
function normalizeDomain(domain: string): string {
  return domain.toLowerCase().replace(/\.$/, '');
}

/** New blocks first, then the most repeated, then the most recent. */
function compareSuspects(a: Suspect, b: Suspect): number {
  return (
    Number(a.blockedBefore) - Number(b.blockedBefore) ||
    b.blockedCount - a.blockedCount ||
    b.lastBlockedAt - a.lastBlockedAt ||
    a.domain.localeCompare(b.domain)
  );
}

/**
 * `queries` are one device's, in any order, and may reach back before the test.
 * Domains are compared as sets, so repeats in the baseline don't matter.
 */
export function analyzeCapture(queries: QueryLogEntry[], window: CaptureWindow): CaptureAnalysis {
  const before = new Set<string>();
  const blocked = new Map<string, { count: number; last: number }>();
  let queryCount = 0;

  for (const query of queries) {
    const { timestamp } = query;
    const inTest = timestamp >= window.start && timestamp <= window.stop;
    if (inTest) queryCount += 1;
    if (query.status !== 'blocked') continue;

    const domain = normalizeDomain(query.domain);
    if (inTest) {
      const seen = blocked.get(domain);
      blocked.set(domain, {
        count: (seen?.count ?? 0) + 1,
        last: Math.max(seen?.last ?? timestamp, timestamp),
      });
    } else if (timestamp < window.start && timestamp >= window.start - BASELINE_MS) {
      before.add(domain);
    }
  }

  const suspects = [...blocked]
    .map(([domain, { count, last }]) => ({
      domain,
      blockedCount: count,
      blockedBefore: before.has(domain),
      lastBlockedAt: last,
    }))
    .sort(compareSuspects);

  return { suspects, queryCount };
}
