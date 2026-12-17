import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SavedProfile } from '../types/models';
import type { ChangeEntry } from '../utils/changeLog';
import reducer, { changeRecorded, changesLoaded } from './changeLogSlice';
import { deleteProfile, hydrateState } from './piholeSlice';

function entry(id: string, profileId: string): ChangeEntry {
  return {
    id,
    time: Date.now(),
    server: { profileId, label: profileId, serverType: 'pihole', baseUrl: `http://${profileId}.test` },
    source: 'rules',
    change: { type: 'rule-added', rule: { domain: 'a.example', type: 'deny', kind: 'exact', comment: '', enabled: true } },
  };
}

const profile = (id: string): SavedProfile =>
  ({
    id,
    label: id,
    serverType: 'pihole',
    baseUrl: `http://${id}.test`,
    username: '',
    tokenOrPassword: 'x',
    pollIntervalMs: 5000,
  }) as SavedProfile;

function logWith(...entries: ChangeEntry[]) {
  let state = reducer(undefined, changesLoaded([]));
  for (const e of entries) state = reducer(state, changeRecorded(e));
  return state;
}

test('removing a server drops its changes and keeps the others', () => {
  const state = reducer(logWith(entry('1', 'demo'), entry('2', 'home')), deleteProfile('demo'));
  assert.deepEqual(state.entries.map((e) => e.id), ['2']);
});

test('on start, changes of servers that are no longer saved are dropped', () => {
  const state = reducer(logWith(entry('1', 'demo'), entry('2', 'home')), hydrateState({ profiles: [profile('home')] }));
  assert.deepEqual(state.entries.map((e) => e.id), ['2']);
});

test('on start with no saved list read, the log is left alone', () => {
  const state = reducer(logWith(entry('1', 'demo')), hydrateState({}));
  assert.equal(state.entries.length, 1);
});
