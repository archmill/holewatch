import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BlockingState, DomainRule } from '../types/models';
import {
  MAX_CHANGE_AGE_MS,
  MAX_CHANGES,
  parseStoredChanges,
  planBlockingUndo,
  planRuleUndo,
  pruneChanges,
  type ChangeEntry,
  type LoggedRule,
} from './changeLog';

const NOW = 1_800_000_000_000;
const logged: LoggedRule = { domain: 'a.example', type: 'allow', kind: 'exact', comment: 'mine', enabled: true };
const rule: DomainRule = { ...logged, id: '7', createdAt: null };
const server = { profileId: 'p', label: 'Home', serverType: 'pihole', baseUrl: 'http://x' } as const;

function entry(id: string, time: number): ChangeEntry {
  return { id, time, server, source: 'rules', change: { type: 'rule-added', rule: logged } };
}

function blocking(before: BlockingState | null, after: BlockingState) {
  return { ...entry('b', NOW - 60_000), change: { type: 'blocking' as const, before, after } };
}

test('keeps the newest 500 entries, none older than 90 days', () => {
  const many = Array.from({ length: MAX_CHANGES + 5 }, (_, i) => entry(`e${i}`, NOW - i * 1000));
  const kept = pruneChanges([entry('old', NOW - MAX_CHANGE_AGE_MS - 1), ...many.reverse()], NOW);
  assert.equal(kept.length, MAX_CHANGES);
  assert.equal(kept[0].id, 'e0');
  assert.ok(!kept.some((e) => e.id === 'old'));
});

test('reads the stored log and drops what it cannot understand', () => {
  assert.deepEqual(parseStoredChanges(null, NOW), []);
  assert.deepEqual(parseStoredChanges('not json', NOW), []);
  assert.deepEqual(parseStoredChanges('{}', NOW), []);
  const raw = JSON.stringify([entry('good', NOW), { id: 'bad' }, null]);
  assert.deepEqual(parseStoredChanges(raw, NOW).map((e) => e.id), ['good']);
});

test('undoing an added rule removes only that rule, unchanged', () => {
  const change = { type: 'rule-added', rule: logged } as const;
  assert.deepEqual(planRuleUndo(change, [rule]), { action: 'delete', rule });
  assert.equal(planRuleUndo(change, []).action, 'none');
  assert.equal(planRuleUndo(change, [{ ...rule, comment: 'edited' }]).action, 'none');
  assert.equal(planRuleUndo(change, [{ ...rule, enabled: false }]).action, 'none');
  assert.equal(planRuleUndo(change, [{ ...rule, type: 'deny' }]).action, 'none');
});

test('a rule known by its line is not confused with another written differently', () => {
  const change = { type: 'rule-added', rule: { ...logged, id: '@@a.example' } } as const;
  assert.equal(planRuleUndo(change, [{ ...rule, id: '@@|a.example^' }]).action, 'none');
  assert.equal(planRuleUndo(change, [{ ...rule, id: '@@a.example' }]).action, 'delete');
});

test('undoing a removed rule adds it back unless it is already there', () => {
  const change = { type: 'rule-removed', rule: logged } as const;
  assert.deepEqual(planRuleUndo(change, []), { action: 'add', rule: logged });
  assert.equal(planRuleUndo(change, [rule]).action, 'none');
});

test('undoing a pause resumes, and leaves a state changed since alone', () => {
  const on = { enabled: true, timerSeconds: null };
  const paused = { enabled: false, timerSeconds: 300 };
  assert.deepEqual(planBlockingUndo(blocking(on, paused), paused, NOW), {
    action: 'set',
    enabled: true,
    timerSeconds: null,
  });
  assert.equal(planBlockingUndo(blocking(on, paused), on, NOW).action, 'none');
  assert.equal(planBlockingUndo(blocking(paused, on), paused, NOW).action, 'none');
});

test('undoing a resume pauses again for the time that was left', () => {
  const on = { enabled: true, timerSeconds: null };
  const pausedFor = (timerSeconds: number | null) => ({ enabled: false, timerSeconds });
  // Resumed a minute ago, with 200 s left on the pause.
  assert.deepEqual(planBlockingUndo(blocking(pausedFor(200), on), on, NOW), {
    action: 'set',
    enabled: false,
    timerSeconds: 140,
  });
  assert.equal(planBlockingUndo(blocking(pausedFor(30), on), on, NOW).action, 'none');
  assert.deepEqual(planBlockingUndo(blocking(pausedFor(null), on), on, NOW), {
    action: 'set',
    enabled: false,
    timerSeconds: null,
  });
});
