import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAGE_LIMIT, readDeviceQueries as readAdguard } from './adguard/capture';
import type { QueryLogItemDto } from './adguard/dtos';
import { clockOffset, MAX_PAGES } from './capture';
import { PAGE_LENGTH, readDeviceQueries as readPihole } from './pihole/capture';
import type { QueryDto } from './pihole/dtos';

const NOW = 1_800_000_000_000;
const PHONE = '192.0.2.1';
type Params = Record<string, string | number>;

/** An entry `age` seconds old. */
function adguardItem(age: number, client = PHONE, name = `d${age}.example`): QueryLogItemDto {
  return {
    time: new Date(NOW - age * 1000).toISOString(),
    question: { name, type: 'A', class: 'IN' },
    client,
    elapsedMs: '1',
    reason: 'FilteredBlackList',
    status: 'NOERROR',
    upstream: '',
    cached: false,
  } as QueryLogItemDto;
}

/** Serves `log` (newest first) by offset, as AdGuard Home does. */
function adguardLog(log: QueryLogItemDto[], sent: Params[] = []) {
  return async (params: Params) => {
    sent.push(params);
    const offset = Number(params.offset);
    return { data: { oldest: '', data: log.slice(offset, offset + Number(params.limit)) } };
  };
}

const ages = (count: number) => Array.from({ length: count }, (_, i) => i);

async function data<T>(result: Promise<{ data: T } | { error: unknown }>): Promise<T> {
  const settled = await result;
  assert.ok('data' in settled);
  return settled.data;
}

test('AdGuard Home: keeps only this device and this window', async () => {
  const sent: Params[] = [];
  const log = [
    adguardItem(5),
    adguardItem(10),
    adguardItem(20, '192.0.2.10'),
    adguardItem(30, '192.0.2.9', PHONE),
    adguardItem(60),
    adguardItem(61),
  ];
  const request = { addresses: [PHONE], from: NOW - 60_000, until: NOW - 10_000 };
  const result = await data(readAdguard(adguardLog(log, sent), request));
  assert.deepEqual(
    result.queries.map((q) => q.domain),
    ['d10.example', 'd60.example']
  );
  assert.equal(result.coveredFrom, request.from);
  assert.deepEqual(sent, [{ search: `"${PHONE}"`, limit: PAGE_LIMIT, offset: 0 }]);
});

test('AdGuard Home: an entry pushed onto the next page is counted once', async () => {
  const log = ages(PAGE_LIMIT + 10).map((age) => adguardItem(age));
  let page = 0;
  // One new query arrives after the first page, so everything moves down by one.
  const result = await data(
    readAdguard((params) => adguardLog(page++ ? [adguardItem(-1), ...log] : log)(params), {
      addresses: [PHONE],
      from: NOW - 86_400_000,
      until: NOW,
    })
  );
  assert.equal(result.queries.length, log.length);
  assert.equal(new Set(result.queries.map((q) => q.id)).size, log.length);
});

test('AdGuard Home: reads one page past the start, for entries out of order', async () => {
  const sent: Params[] = [];
  const log = ages(PAGE_LIMIT * 4).map((age) => adguardItem(age));
  const late = adguardItem(50, PHONE, 'late.example');
  log.splice(PAGE_LIMIT + 5, 0, late);
  const result = await data(
    readAdguard(adguardLog(log, sent), { addresses: [PHONE], from: NOW - 100_000, until: NOW })
  );
  assert.equal(sent.length, 2);
  assert.ok(result.queries.some((q) => q.domain === 'late.example'));
  assert.equal(result.coveredFrom, NOW - 100_000);
});

test('AdGuard Home: stops at the page limit and says how far back it got', async () => {
  const sent: Params[] = [];
  const log = ages(PAGE_LIMIT * (MAX_PAGES + 2)).map((age) => adguardItem(age));
  const result = await data(readAdguard(adguardLog(log, sent), { addresses: [PHONE], from: 0, until: NOW }));
  assert.equal(sent.length, MAX_PAGES);
  assert.equal(result.coveredFrom, NOW - (PAGE_LIMIT * MAX_PAGES - 1) * 1000);
});

/** Serves `count` queries, one a second, paged with `start`. */
function piholeLog(count: number, sent: Params[] = []) {
  return async (params: Params) => {
    sent.push(params);
    const start = Number(params.start);
    const queries = ages(count)
      .slice(start, start + Number(params.length))
      .map((age) => ({
        id: count - age,
        time: NOW / 1000 - age,
        type: 'A',
        domain: `d${age}.example`,
        status: 'GRAVITY',
        client: { ip: String(params.client_ip), name: null },
        reply: { type: 'IP', time: 0 },
        upstream: null,
      })) as unknown as QueryDto[];
    return { data: { queries, cursor: 77, recordsFiltered: count } };
  };
}

test('Pi-hole: filters on the server and pages with the first cursor', async () => {
  const sent: Params[] = [];
  const request = { addresses: [PHONE], from: NOW - 86_400_000, until: NOW };
  const result = await data(readPihole(piholeLog(PAGE_LENGTH + 5, sent), request, NOW));
  assert.equal(result.queries.length, PAGE_LENGTH + 5);
  assert.equal(result.coveredFrom, request.from);
  const filter = { client_ip: PHONE, from: request.from / 1000, until: NOW / 1000, length: PAGE_LENGTH };
  assert.deepEqual(sent, [
    { ...filter, start: 0 },
    { ...filter, start: PAGE_LENGTH, cursor: 77 },
  ]);
});

test('Pi-hole: reads every address of the device', async () => {
  const addresses = [PHONE, '2001:db8::1'];
  const result = await data(readPihole(piholeLog(2), { addresses, from: 0, until: NOW }, NOW));
  assert.deepEqual([...new Set(result.queries.map((q) => q.clientIp))], addresses);
});

test('Pi-hole: stops at the page limit and says how far back it got', async () => {
  const sent: Params[] = [];
  const result = await data(
    readPihole(piholeLog(PAGE_LENGTH * (MAX_PAGES + 2), sent), { addresses: [PHONE], from: 0, until: NOW }, NOW)
  );
  assert.equal(sent.length, MAX_PAGES);
  assert.equal(result.coveredFrom, NOW - (PAGE_LENGTH * MAX_PAGES - 1) * 1000);
});

test('Pi-hole: only the last day is searched, and the result says so', async () => {
  const request = { addresses: [PHONE], from: NOW - 2 * 86_400_000, until: NOW };
  const result = await data(readPihole(piholeLog(2), request, NOW));
  assert.equal(result.coveredFrom, NOW - 86_400_000);
});

test('a failed page fails the read instead of passing for "no queries"', async () => {
  const error = { status: 500, data: '' };
  const request = { addresses: [PHONE], from: 0, until: NOW };
  assert.deepEqual(await readPihole(async () => ({ error }), request), { error });
  assert.deepEqual(await readAdguard(async () => ({ error }), request), { error });
});

test('the clock difference comes from the Date header, ignoring under two seconds', () => {
  const header = (offset: number) => new Date(NOW + offset).toUTCString();
  assert.equal(clockOffset(header(90_000), NOW), 90_000);
  assert.equal(clockOffset(header(-90_000), NOW), -90_000);
  assert.equal(clockOffset(header(-1000), NOW), 0);
  assert.equal(clockOffset(null, NOW), 0);
  assert.equal(clockOffset('not a date', NOW), 0);
});
