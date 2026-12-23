import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryLogEntry, QueryOutcome } from '../types/models';
import { analyzeCapture, BASELINE_MS, describeSuspect } from './troubleshoot';

const START = 1_800_000_000_000;
const window = { start: START, stop: START + 60_000 };

/** A query `offset` ms after the test started. */
function query(domain: string, offset: number, status: QueryOutcome = 'blocked'): QueryLogEntry {
  return {
    id: `${domain}-${offset}`,
    timestamp: START + offset,
    domain,
    queryType: 'A',
    clientIp: '192.0.2.10',
    clientName: 'phone',
    status,
    statusDetail: '',
    replyTimeMs: 0,
    upstream: '',
  };
}

const domains = (queries: QueryLogEntry[]) => analyzeCapture(queries, window).suspects.map((s) => s.domain);

test('lists only what was blocked during the test', () => {
  const found = domains([
    query('blocked.example', 1000),
    query('allowed.example', 2000, 'permitted'),
    query('cached.example', 3000, 'cached'),
    query('earlier.example', -1000),
    query('later.example', 61_000),
  ]);
  assert.deepEqual(found, ['blocked.example']);
});

test('the start and stop times are part of the test', () => {
  const found = domains([query('first.example', 0), query('last.example', 60_000)]);
  assert.deepEqual(found.sort(), ['first.example', 'last.example']);
});

test('a domain already blocked in the past day ranks lower, and stays listed', () => {
  const { suspects } = analyzeCapture(
    [
      query('usual.example', -3_600_000),
      query('usual.example', 1000),
      query('usual.example', 2000),
      query('new.example', 3000),
    ],
    window
  );
  assert.deepEqual(
    suspects.map((s) => [s.domain, s.blockedBefore, s.blockedCount]),
    [
      ['new.example', false, 1],
      ['usual.example', true, 2],
    ]
  );
});

test('only a block in the day before the test counts as earlier', () => {
  const { suspects } = analyzeCapture(
    [
      query('old.example', -BASELINE_MS - 1),
      query('old.example', 1000),
      query('allowed-before.example', -1000, 'permitted'),
      query('allowed-before.example', 2000),
    ],
    window
  );
  assert.deepEqual(
    suspects.map((s) => s.blockedBefore),
    [false, false]
  );
});

test('more blocks rank higher, then the more recent one', () => {
  const found = domains([
    query('once-early.example', 1000),
    query('once-late.example', 5000),
    query('twice.example', 2000),
    query('twice.example', 3000),
  ]);
  assert.deepEqual(found, ['twice.example', 'once-late.example', 'once-early.example']);
});

test('case and a trailing dot do not make a different domain', () => {
  const { suspects } = analyzeCapture(
    [query('Ads.Example.', -1000), query('ads.example', 1000), query('ADS.EXAMPLE', 2000)],
    window
  );
  assert.deepEqual(suspects, [
    { domain: 'ads.example', blockedCount: 2, blockedBefore: true, lastBlockedAt: START + 2000 },
  ]);
});

test('counts every query in the test, so a silent device can be told apart', () => {
  assert.equal(analyzeCapture([query('a.example', -1000)], window).queryCount, 0);
  const quiet = analyzeCapture([query('a.example', 1000, 'permitted'), query('b.example', 2000, 'cached')], window);
  assert.deepEqual(quiet, { suspects: [], queryCount: 2 });
});

test('describes a suspect without calling it the cause', () => {
  const suspect = { domain: 'a.example', blockedCount: 1, blockedBefore: false, lastBlockedAt: START };
  assert.equal(describeSuspect(suspect), 'Blocked once · not blocked the day before');
  assert.equal(
    describeSuspect({ ...suspect, blockedCount: 3, blockedBefore: true }),
    'Blocked 3 times · also blocked the day before'
  );
});
