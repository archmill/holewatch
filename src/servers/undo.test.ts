import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createDemoServer } from '../../scripts/demo-server.mjs';
import { createAppStore } from '../store/createStore';
import { saveProfile } from '../store/piholeSlice';
import type { SavedProfile, ServerType } from '../types/models';
import { onServer } from './onServer';
import { undoChange } from './undo';

const demo = createDemoServer();
let url = '';

before(async () => {
  await new Promise<void>((resolve) => demo.listen(0, '127.0.0.1', () => resolve()));
  url = `http://127.0.0.1:${(demo.address() as AddressInfo).port}`;
});
const stores: Array<ReturnType<typeof createAppStore>> = [];
after(() => {
  // Drops the caches and their timers, so the test run can end.
  for (const store of stores) {
    store.dispatch({ type: 'piholeApi/resetApiState' });
    store.dispatch({ type: 'adguardApi/resetApiState' });
  }
  demo.closeAllConnections();
  demo.close();
});

function profile(id: string, serverType: ServerType): SavedProfile {
  return {
    id,
    serverType,
    label: id,
    baseUrl: url,
    username: serverType === 'adguard' ? 'admin' : '',
    tokenOrPassword: 'demo',
    pollIntervalMs: 3000,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const rule = { domain: 'undo.holewatch.example', type: 'allow', kind: 'exact', comment: 'for the test' } as const;

/** A store with one server of each kind; `serverType`'s is active. */
function setUp(serverType: ServerType) {
  const store = createAppStore();
  stores.push(store);
  const other: ServerType = serverType === 'pihole' ? 'adguard' : 'pihole';
  store.dispatch(saveProfile(profile(other, other)));
  store.dispatch(saveProfile(profile(serverType, serverType)));
  const log = () => store.getState().changeLog.entries;
  const rules = () => onServer(store, serverType, (s) => s.getDomains());
  const find = async () => (await rules()).find((r) => r.domain === rule.domain);
  return { store, log, rules, find };
}

for (const serverType of ['pihole', 'adguard'] as const) {
  test(`${serverType}: logs a rule change and undoes it, both ways`, async () => {
    const { store, log, rules, find } = setUp(serverType);
    const start = await rules();

    await onServer(store, serverType, (s) => s.addDomain({ ...rule, source: 'rules' }));
    await settle();
    assert.equal(log().length, 1);
    assert.equal(log()[0].change.type, 'rule-added');
    assert.equal(log()[0].source, 'rules');
    assert.equal(log()[0].server.profileId, serverType);

    // Undo the add.
    assert.deepEqual(await undoChange(store, log()[0].id), { done: true });
    await settle();
    assert.equal(await find(), undefined);
    assert.equal(log().length, 2);
    assert.equal(log()[0].source, 'undo');
    assert.ok(log()[1].undoneAt);
    assert.equal((await undoChange(store, log()[1].id)).done, false);

    // Undo the undo's removal: the rule is back, with its note.
    assert.deepEqual(await undoChange(store, log()[0].id), { done: true });
    await settle();
    assert.equal((await find())?.comment, rule.comment);

    await onServer(store, serverType, async (s) => s.deleteDomain((await find())!));
    assert.deepEqual(await rules(), start);
  });

  test(`${serverType}: logs a pause and undoes it`, async () => {
    const { store, log } = setUp(serverType);
    const state = () => onServer(store, serverType, (s) => s.getBlocking());
    assert.equal((await state()).enabled, true);

    await onServer(store, serverType, (s) => s.setBlocking({ enabled: false, timerSeconds: 300 }));
    await settle();
    assert.deepEqual(log()[0].change, {
      type: 'blocking',
      before: { enabled: true, timerSeconds: null },
      after: { enabled: false, timerSeconds: 300 },
    });

    assert.deepEqual(await undoChange(store, log()[0].id), { done: true });
    assert.equal((await state()).enabled, true);
  });

  test(`${serverType}: does not undo a pause that is already over`, async () => {
    const { store, log } = setUp(serverType);
    await onServer(store, serverType, (s) => s.setBlocking({ enabled: false, timerSeconds: 300 }));
    await settle();
    const paused = log()[0].id;
    await onServer(store, serverType, (s) => s.setBlocking({ enabled: true, timerSeconds: null }));
    await settle();

    assert.deepEqual(await undoChange(store, paused), { done: false, reason: 'Blocking is already on.' });
  });
}

test('adguard: a rule that was already there is not logged, so undo cannot remove it', async () => {
  const { store, log, find } = setUp('adguard');
  await onServer(store, 'adguard', (s) => s.addDomain(rule));
  await settle();
  await onServer(store, 'adguard', (s) => s.addDomain(rule));
  await settle();
  assert.equal(log().length, 1);
  await onServer(store, 'adguard', async (s) => s.deleteDomain((await find())!));
});

test('a change the server refused is not logged', async () => {
  const { store, log, find } = setUp('pihole');
  await onServer(store, 'pihole', (s) => s.addDomain(rule));
  await settle();
  await assert.rejects(onServer(store, 'pihole', (s) => s.addDomain(rule)));
  await settle();
  assert.equal(log().length, 1);
  await onServer(store, 'pihole', async (s) => s.deleteDomain((await find())!));
});

test('undo works on a server that is not active, and refuses one that moved or is gone', async () => {
  const { store, log } = setUp('pihole');
  await onServer(store, 'adguard', (s) => s.addDomain(rule));
  await settle();
  const id = log()[0].id;

  store.dispatch(saveProfile({ ...profile('adguard', 'adguard'), baseUrl: 'http://127.0.0.1:1' }));
  assert.equal((await undoChange(store, id)).done, false);
  store.dispatch(saveProfile(profile('adguard', 'adguard')));
  store.dispatch(saveProfile(profile('pihole', 'pihole')));

  assert.deepEqual(await undoChange(store, id), { done: true });
  assert.equal(store.getState().piholeUi.activeProfileId, 'pihole');
});

test('the log never holds a password', async () => {
  const { store, log, find } = setUp('pihole');
  await onServer(store, 'pihole', (s) => s.addDomain(rule));
  await settle();
  assert.ok(!JSON.stringify(log()).includes('tokenOrPassword'));
  await onServer(store, 'pihole', async (s) => s.deleteDomain((await find())!));
});
