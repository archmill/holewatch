import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { serverEndpoints } from '../servers/endpoints';
import { onServer } from '../servers/onServer';
import { createAppStore } from '../store/createStore';
import { saveProfile, selectProfile } from '../store/piholeSlice';
import { readResult, readSetup, startTest } from '../servers/troubleshoot';
import { testStopped } from '../store/troubleshootSlice';
import { findPhone } from '../utils/devices';
import { BASELINE_MS } from '../utils/troubleshoot';
import { CLIENT_NAMES } from './fakeServers.mjs';
import { DEMO_BASE_URL, DEMO_PHONE_ADDRESSES, DEMO_PROFILES, openBrokenDemoSite, serverFetch } from './index';

const store = createAppStore();
const realFetch = globalThis.fetch;
const sent: string[] = [];

before(() => {
  // Demo mode must never touch the network.
  globalThis.fetch = async (input) => {
    sent.push(String(input instanceof Request ? input.url : input));
    throw new Error('network');
  };
  for (const profile of DEMO_PROFILES) store.dispatch(saveProfile(profile));
});
after(() => {
  globalThis.fetch = realFetch;
});

for (const profile of DEMO_PROFILES) {
  const endpoints = serverEndpoints[profile.serverType];
  const read = { subscribe: false, forceRefetch: true };

  test(`${profile.label}: the screens' reads return data`, async () => {
    // As on screen: the demo server is the active one.
    store.dispatch(selectProfile(profile.id));
    const summary = await store.dispatch(endpoints.getSummary.initiate(undefined, read)).unwrap();
    assert.ok(summary.totalQueries > 1000);
    const queries = await store.dispatch(endpoints.getQueries.initiate({ length: 100 }, read)).unwrap();
    assert.ok(queries.length > 0);
    assert.deepEqual(sent, []);
  });

  test(`${profile.label}: a rule can be added and removed, and blocking paused`, async () => {
    await onServer(store, profile.id, async (server) => {
      const before = await server.getDomains();
      await server.addDomain({ domain: 'demo.example.com', type: 'allow', kind: 'exact', source: 'rules' });
      const added = (await server.getDomains()).find((rule) => rule.domain === 'demo.example.com');
      assert.ok(added);
      await server.deleteDomain({ ...added, source: 'rules' });
      assert.equal((await server.getDomains()).length, before.length);

      assert.equal((await server.setBlocking({ enabled: false, timerSeconds: 60, source: 'overview' })).enabled, false);
    });
    assert.deepEqual(sent, []);
  });
}

test('a test of the broken site gives the same suspects on both servers, new ones first', async () => {
  for (const profile of DEMO_PROFILES) {
    const { settings, blocking, devices } = await readSetup(store, profile.id);
    assert.deepEqual(settings, { logsQueries: true, logsDomains: true, logsDevices: true, clockOffsetMs: 0 });
    assert.equal(typeof blocking.enabled, 'boolean');
    const names = devices.map((d) => d.name);
    // Pi-hole also remembers the tablet that went quiet days ago.
    for (const name of CLIENT_NAMES) assert.ok(names.includes(name), `${profile.label}: ${name}`);
  }

  const now = Date.now();
  await openBrokenDemoSite();
  for (const profile of DEMO_PROFILES) {
    const { settings, devices } = await readSetup(store, profile.id);
    const { phone, seen } = findPhone(devices, DEMO_PHONE_ADDRESSES);
    assert.equal(seen, true);
    startTest(store, profile.id, { name: phone.name, addresses: phone.addresses, isThisPhone: true }, settings, now);
    store.dispatch(testStopped(Date.now()));
    const result = await readResult(store, store.getState().troubleshoot.session!);
    assert.deepEqual(
      result.suspects.map((s) => [s.domain, s.blockedCount, s.blockedBefore]),
      [
        ['checkout.example-shop-pay.com', 2, false],
        ['images.example-shop-cdn.net', 1, false],
        ['ads.example-tracker.com', 1, true],
      ],
      profile.label
    );
    assert.equal(result.complete, true);
    assert.ok(result.baselineMs > BASELINE_MS - 60_000);
  }
  assert.deepEqual(sent, []);
});

test('other addresses still go to the network', async () => {
  await assert.rejects(serverFetch(`${DEMO_BASE_URL}.example.com/api/auth`), /network/);
  assert.equal(sent.length, 1);
});
