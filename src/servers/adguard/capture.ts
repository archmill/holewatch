/**
 * One device's queries from AdGuard Home. It has no time filter, so this pages
 * back from the newest entry with `offset` and filters here. `older_than` loses
 * entries (docs/API-VERIFICATION.md, question 1).
 */
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { QueryLogEntry } from '../../types/models';
import { MAX_PAGES, type DeviceQueries, type DeviceQueriesRequest, type ReadPage } from '../capture';
import type { QueryLogDto, QueryLogItemDto } from './dtos';
import { toQueryLogEntry } from './mappers';

export const PAGE_LIMIT = 1000;

/** Entries have no id, and queries arriving between two pages make some show up twice. */
function entryKey(item: QueryLogItemDto): string {
  return `${item.time}|${item.client}|${item.question?.name}|${item.question?.type}`;
}

export async function readDeviceQueries(
  readPage: ReadPage,
  { addresses, from, until }: DeviceQueriesRequest
): Promise<{ data: DeviceQueries } | { error: FetchBaseQueryError }> {
  const found = new Map<string, QueryLogEntry>();
  let coveredFrom = from;

  for (const address of addresses) {
    let pastStart = false;
    for (let page = 0; ; page += 1) {
      // Quoted, or `search` also matches part of an address.
      const result = await readPage({ search: `"${address}"`, limit: PAGE_LIMIT, offset: page * PAGE_LIMIT });
      if (result.error) return { error: result.error };

      const items = (result.data as QueryLogDto).data ?? [];
      let oldest = Infinity;
      items.forEach((item, index) => {
        const entry = toQueryLogEntry(item, index);
        oldest = Math.min(oldest, entry.timestamp);
        // `search` also matches domains, so check whose query it is.
        if (item.client === address && entry.timestamp >= from && entry.timestamp <= until) {
          const key = entryKey(item);
          found.set(key, { ...entry, id: key });
        }
      });

      if (items.length < PAGE_LIMIT) break;
      // The log isn't strictly in time order, so read one page past the start.
      if (pastStart) break;
      pastStart = oldest < from;
      if (!pastStart && page + 1 === MAX_PAGES) {
        coveredFrom = Math.max(coveredFrom, oldest);
        break;
      }
    }
  }
  const queries = [...found.values()].sort((a, b) => b.timestamp - a.timestamp);
  return { data: { queries, coveredFrom } };
}
