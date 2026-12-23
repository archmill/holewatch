/**
 * One device's queries from Pi-hole, which filters by address and time itself.
 * Paged with `start` and the `cursor` of the first answer, which keeps newer
 * queries from shifting the pages (docs/API-VERIFICATION.md, question 1).
 */
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { QueryLogEntry } from '../../types/models';
import { MAX_PAGES, type DeviceQueries, type DeviceQueriesRequest, type ReadPage } from '../capture';
import type { QueriesDto } from './dtos';
import { toQueryLogEntry } from './mappers';

export const PAGE_LENGTH = 1000;

/** Pi-hole keeps the last day in memory, which is all it searches. */
const SEARCHED_MS = 24 * 3_600_000;

export async function readDeviceQueries(
  readPage: ReadPage,
  { addresses, from, until }: DeviceQueriesRequest,
  now = Date.now()
): Promise<{ data: DeviceQueries } | { error: FetchBaseQueryError }> {
  const queries: QueryLogEntry[] = [];
  let coveredFrom = Math.max(from, now - SEARCHED_MS);

  for (const address of addresses) {
    let cursor: number | undefined;
    let start = 0;
    for (let page = 1; ; page += 1) {
      const result = await readPage({
        client_ip: address,
        from: from / 1000,
        until: until / 1000,
        length: PAGE_LENGTH,
        start,
        ...(cursor !== undefined && { cursor }),
      });
      if (result.error) return { error: result.error };

      const dto = result.data as QueriesDto;
      cursor ??= dto.cursor;
      const entries = dto.queries.map(toQueryLogEntry);
      queries.push(...entries);
      start += entries.length;
      if (entries.length === 0 || start >= dto.recordsFiltered) break;
      if (page === MAX_PAGES) {
        // Newest first, so the last one read is as far back as this goes.
        coveredFrom = Math.max(coveredFrom, entries[entries.length - 1].timestamp);
        break;
      }
    }
  }
  return { data: { queries, coveredFrom } };
}
