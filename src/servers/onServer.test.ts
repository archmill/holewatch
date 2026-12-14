import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createDemoServer } from '../../scripts/demo-server.mjs';
import { createAppStore } from '../store/createStore';
import { saveProfile, selectProfile } from '../store/piholeSlice';
import type { SavedProfile, ServerType } from '../types/models';
import { serverEndpoints } from './endpoints';
import { onServer } from './onServer';

// Two demo servers: the screens watch the first, `onServer` changes the second.
const demos = [createDemoServer(), createDemoServer()];
const urls: string[] = [];
/** Every request each demo server got, as "METHOD /path". */
const requests: string[][] = [[], []];

before(async () => {
  for (const [index, demo] of demos.entries()) {
    demo.on('request', (req) => requests[index].push(`${req.method} ${req.url}`));
    await new Promise<void>((resolve) => demo.listen(0, '127.0.0.1', () => resolve()));
    urls.push(`http://127.0.0.1:${(demo.address() as AddressInfo).port}`);
  }
});
after(() => {
  for (const demo of demos) {
    demo.closeAllConnections();
    demo.close();
  }
});

function profile(id: string, serverType: ServerType, server: 0 | 1): SavedProfile {
  return {
    id,
    serverType,
    label: id,
    baseUrl: urls[server],
    username: serverType === 'adguard' ? 'admin' : '',
    tokenOrPassword: 'demo',
    pollIntervalMs: 20,
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rule = { domain: 'second.holewatch.example', type: 'allow', kind: 'exact' } as const;

/**
 * A store showing its active server (the first demo), as the Rules screen does:
 * polled, or (with `polling` off) only refetched when the cache says so.
 */
async function watchActive(serverType: ServerType, { polling = true } = {}) {
  const options = { subscriptionOptions: { pollingInterval: polling ? 20 : 0 } };
  const store = createAppStore();
  store.dispatch(saveProfile(profile('other', serverType, 1)));
  store.dispatch(saveProfile(profile('active', serverType, 0)));
  const endpoints = serverEndpoints[serverType];
  const domains = store.dispatch(endpoints.getDomains.initiate(undefined, options));
  const summary = store.dispatch(endpoints.getSummary.initiate(undefined, options));
  await Promise.all([domains, summary]);
  const stop = () => {
    domains.unsubscribe();
    summary.unsubscribe();
    store.dispatch({ type: `${serverType === 'adguard' ? 'adguardApi' : 'piholeApi'}/resetApiState` });
  };
  const rules = () => endpoints.getDomains.select()(store.getState() as never).data ?? [];
  return { store, stop, rules };
}

for (const serverType of ['pihole', 'adguard'] as const) {
  test(`${serverType}: adds and removes a rule on a second server without touching the active one`, async () => {
    const { store, stop, rules } = await watchActive(serverType);
    const before = { rules: rules(), session: store.getState().session.byProfileId.active };
    requests[0].length = 0;
    requests[1].length = 0;

    await onServer(store, 'other', async (server) => {
      await server.addDomain(rule);
      const added = (await server.getDomains()).find((r) => r.domain === rule.domain);
      assert.ok(added, 'the rule is on the second server');
      await sleep(60); // let the active server be polled meanwhile
      await server.deleteDomain(added);
      assert.ok(!(await server.getDomains()).some((r) => r.domain === rule.domain));
    });

    // The active server was still polled, with reads only.
    await sleep(60);
    assert.ok(requests[0].length > 0);
    assert.deepEqual(requests[0].filter((r) => !r.startsWith('GET ')), []);
    // Its cache holds what it held before, and its session is the same one.
    assert.deepEqual(rules(), before.rules);
    assert.equal(store.getState().session.byProfileId.active, before.session);
    assert.equal(store.getState().piholeUi.activeProfileId, 'active');
    // The session opened for the second server was closed again.
    assert.equal(store.getState().session.byProfileId.other, undefined);
    if (serverType === 'pihole') assert.ok(requests[1].includes('DELETE /api/auth'));
    stop();
  });

  test(`${serverType}: a change on a second server causes no request to the active one`, async () => {
    const { store, stop } = await watchActive(serverType, { polling: false });
    requests[0].length = 0;

    await onServer(store, 'other', async (server) => {
      await server.addDomain(rule);
      await server.deleteDomain((await server.getDomains()).find((r) => r.domain === rule.domain)!);
    });
    await sleep(60);

    assert.deepEqual(requests[0], []);
    stop();
  });

  test(`${serverType}: a change to the active server through onServer reaches the screens`, async () => {
    const { store, stop, rules } = await watchActive(serverType, { polling: false });
    const listed = () => rules().some((r) => r.domain === rule.domain);

    await onServer(store, 'active', (server) => server.addDomain(rule));
    await sleep(100);
    assert.ok(listed());

    const added = rules().find((r) => r.domain === rule.domain)!;
    await onServer(store, 'active', (server) => server.deleteDomain(added));
    await sleep(100);
    assert.ok(!listed());
    stop();
  });
}

test('switching servers during a change does not move it to the new one', async () => {
  const { store, stop } = await watchActive('pihole');
  requests[0].length = 0;
  requests[1].length = 0;

  await onServer(store, 'other', async (server) => {
    store.dispatch(selectProfile('other'));
    store.dispatch(selectProfile('active'));
    await server.addDomain(rule);
    const added = (await server.getDomains()).find((r) => r.domain === rule.domain)!;
    await server.deleteDomain(added);
  });

  assert.deepEqual(requests[0].filter((r) => r.includes('/api/domains/')), []);
  assert.equal(requests[1].filter((r) => r.includes('/api/domains/')).length, 2);
  stop();
});

test('a server that is no longer saved is refused, and nothing is sent anywhere', async () => {
  const store = createAppStore();
  store.dispatch(saveProfile(profile('active', 'pihole', 0)));
  requests[0].length = 0;

  await assert.rejects(onServer(store, 'gone', (server) => server.addDomain(rule)), /no longer saved/);
  const direct = await store.dispatch(serverEndpoints.pihole.addDomain.initiate({ ...rule, profileId: 'gone' }));
  assert.ok('error' in direct);
  assert.deepEqual(requests[0], []);
});
