import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { serverEndpoints } from '../servers/endpoints';
import { onServer } from '../servers/onServer';
import { createAppStore } from '../store/createStore';
import { saveProfile, selectProfile } from '../store/piholeSlice';
import { analyzeCapture, BASELINE_MS } from '../utils/troubleshoot';
import { BROKEN_SITE_CLIENT } from './fakeServers.mjs';
import { DEMO_BASE_URL, DEMO_PROFILES, serverFetch } from './index';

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

test('the broken site gives the same suspects on both servers, new ones first', async () => {
  const start = Date.now() - 1000;
  await serverFetch(`${DEMO_BASE_URL}/demo/broken-site`, { method: 'POST' });
  const window = { start, stop: Date.now() };
  for (const profile of DEMO_PROFILES) {
    const { settings, capture } = await onServer(store, profile.id, async (server) => ({
      settings: await server.getLogSettings(),
      capture: await server.getDeviceQueries({
        addresses: [BROKEN_SITE_CLIENT.ip],
        from: start - BASELINE_MS,
        until: window.stop,
      }),
    }));
    assert.deepEqual(settings, { logsQueries: true, logsDomains: true, logsDevices: true, clockOffsetMs: 0 });
    assert.equal(capture.coveredFrom, start - BASELINE_MS);
    const { suspects } = analyzeCapture(capture.queries, window);
    assert.deepEqual(
      suspects.map((s) => [s.domain, s.blockedCount, s.blockedBefore]),
      [
        ['checkout.example-shop-pay.com', 2, false],
        ['images.example-shop-cdn.net', 1, false],
        ['ads.example-tracker.com', 1, true],
      ],
      profile.label
    );
  }
  assert.deepEqual(sent, []);
});

test('other addresses still go to the network', async () => {
  await assert.rejects(serverFetch(`${DEMO_BASE_URL}.example.com/api/auth`), /network/);
  assert.equal(sent.length, 1);
});
