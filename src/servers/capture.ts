/**
 * What Troubleshoot reads from a server, under the same names for both. The
 * paging differs, so each server has its own `capture.ts`.
 */
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { QueryLogEntry } from '../types/models';

/** One device's queries in a time window. */
export interface DeviceQueriesRequest {
  /** The device's addresses, exactly as the server logs them. */
  addresses: string[];
  /** Epoch ms on the server's clock. Both ends are included. */
  from: number;
  until: number;
}

export interface DeviceQueries {
  queries: QueryLogEntry[];
  /**
   * Everything from this time on was read. It's `from`, unless there was too much
   * to read: then only the newest part is here, back to this time.
   */
  coveredFrom: number;
}

/** Whether the server keeps what Troubleshoot needs, and how its clock compares. */
export interface LogSettings {
  logsQueries: boolean;
  logsDomains: boolean;
  /** False when client addresses are hidden or cut short. */
  logsDevices: boolean;
  /** Server time minus phone time in ms, to within a second or so; 0 when the server doesn't say. */
  clockOffsetMs: number;
}

/** Requests one page of the server's query log. */
export type ReadPage = (
  params: Record<string, string | number>
) => Promise<{ data?: unknown; error?: FetchBaseQueryError }>;

/** Pages read for one address before giving up. */
export const MAX_PAGES = 10;

/** The difference between the `Date` header of a response and this phone's clock. */
export function clockOffset(dateHeader: string | null | undefined, now = Date.now()): number {
  const server = dateHeader ? Date.parse(dateHeader) : NaN;
  if (Number.isNaN(server)) return 0;
  // The header has whole seconds, so anything under two is noise.
  const offset = server - now;
  return Math.abs(offset) < 2000 ? 0 : offset;
}
