import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SavedProfile } from '../types/models';
import { deleteProfile, hydrateState, saveProfile } from './piholeSlice';
import reducer, {
  parseStoredSession,
  screenToggled,
  sessionLoaded,
  testClosed,
  testStarted,
  testStopped,
  type TroubleshootSession,
} from './troubleshootSlice';

const profile: SavedProfile = {
  id: 'home',
  label: 'Home',
  serverType: 'pihole',
  baseUrl: 'http://192.0.2.53',
  username: '',
  tokenOrPassword: 'x',
  pollIntervalMs: 5000,
};
const session: TroubleshootSession = {
  server: { profileId: 'home', serverType: 'pihole', baseUrl: profile.baseUrl },
  device: { name: 'tv', addresses: ['192.0.2.1'], isThisPhone: false },
  startedAt: 1000,
  stoppedAt: null,
  clockOffsetMs: 0,
};
const running = reducer(reducer(undefined, sessionLoaded(null)), testStarted(session));

test('a test survives being stored and read back', () => {
  const restored = reducer(undefined, sessionLoaded(parseStoredSession(JSON.stringify(session))));
  assert.deepEqual(restored, { session, loaded: true, open: true });
  assert.deepEqual(reducer(restored, hydrateState({ profiles: [profile] })).session, session);
});

test('the screen reopens after a restart only for a running test', () => {
  assert.equal(reducer(undefined, sessionLoaded(null)).open, false);
  assert.equal(reducer(undefined, sessionLoaded({ ...session, stoppedAt: 2000 })).open, false);
  const left = reducer(reducer(running, screenToggled(true)), screenToggled(false));
  assert.equal(left.open, false);
  assert.deepEqual(left.session, session);
});

test('unusable storage gives no test, not an error', () => {
  for (const raw of [null, 'null', '{', '[]', '{"server":{}}']) assert.equal(parseStoredSession(raw), null);
});

test('a test started before storage was read is kept', () => {
  const early = reducer(undefined, testStarted(session));
  assert.deepEqual(reducer(early, sessionLoaded({ ...session, startedAt: 1 })).session, session);
});

test('stopping keeps the first stop time, and closing forgets the test', () => {
  const stopped = reducer(reducer(running, testStopped(2000)), testStopped(3000));
  assert.equal(stopped.session?.stoppedAt, 2000);
  assert.equal(reducer(stopped, testClosed()).session, null);
});

test('a test goes with its server', () => {
  assert.equal(reducer(running, deleteProfile('home')).session, null);
  assert.equal(reducer(running, hydrateState({ profiles: [] })).session, null);
  assert.equal(reducer(running, saveProfile({ ...profile, baseUrl: 'http://192.0.2.54' })).session, null);
  assert.ok(reducer(running, deleteProfile('other')).session);
  assert.ok(reducer(running, saveProfile({ ...profile, label: 'Renamed' })).session);
});
