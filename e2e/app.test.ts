/**
 * The app's own request code (src/servers) against real servers. The demo server
 * only mimics them; this is what notices when a release behaves differently.
 *
 * Run with `npm run test:e2e`. Needs Docker.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { serverEndpoints } from '../src/servers/endpoints';
import { onServer } from '../src/servers/onServer';
import { undoChange } from '../src/servers/undo';
import { createAppStore } from '../src/store/createStore';
import { saveProfile } from '../src/store/piholeSlice';
import {
  ADGUARD_IMAGES,
  ALLOWED,
  BLOCKED,
  BLOCKED_ANSWER,
  eventually,
  PIHOLE_IMAGE,
  startAdGuard,
  started,
  startPihole,
  UPSTREAM_ANSWER,
  type ServerUnderTest,
} from './harness';

const SERVERS = [
  ...ADGUARD_IMAGES.map((image) => ({ image, start: startAdGuard })),
  { image: PIHOLE_IMAGE, start: startPihole },
];

/** Printed with a prefix the CI workflow turns into a notice. */
const fact = (text: string) => console.log(`fact: ${text}`);

for (const { image, start } of SERVERS) {
  describe(image, () => {
    let server: ServerUnderTest;
    const store = createAppStore();
    const id = 'under-test';

    before(async () => {
      server = await started(image, () => start(image));
      store.dispatch(saveProfile({ ...server.profile, id }));
    });
    after(async () => {
      store.dispatch({ type: 'piholeApi/resetApiState' });
      store.dispatch({ type: 'adguardApi/resetApiState' });
      if (!server) return;
      console.log(`--- last lines from ${image}\n${server.recentLog()}`);
      await server.stop();
    });

    const endpoints = () => serverEndpoints[server.serverType];
    const resolves = (name: string, answer: string) =>
      eventually(`${name} to resolve to ${answer}`, async () => (await server.devices[0].lookup(name)).includes(answer));
    const logged = () => store.getState().changeLog.entries;

    test('signs in and reads the summary', async () => {
      await store.dispatch(endpoints().testConnection.initiate(server.profile)).unwrap();
      const summary = await store
        .dispatch(endpoints().getSummary.initiate(undefined, { subscribe: false, forceRefetch: true }))
        .unwrap();
      assert.ok(summary);
    });

    test("the query log shows each device's own address", async () => {
      const [first, second] = server.devices;
      await first.lookup(ALLOWED);
      await second.lookup(ALLOWED);
      const addresses = await eventually('both devices in the query log', async () => {
        const queries = await store
          .dispatch(endpoints().getQueries.initiate({ length: 100 }, { subscribe: false, forceRefetch: true }))
          .unwrap();
        const seen = new Set(queries?.filter((q) => q.domain === ALLOWED).map((q) => q.clientIp));
        return seen.has(first.ip) && seen.has(second.ip) && [...seen];
      });
      fact(`${image}: devices are logged as ${addresses.join(', ')}`);
    });

    test("reads one device's queries in a time window, for Troubleshoot", async () => {
      const settings = await onServer(store, id, (s) => s.getLogSettings());
      assert.deepEqual(settings, { logsQueries: true, logsDomains: true, logsDevices: true, clockOffsetMs: 0 });
      const { headers } = await fetch(server.profile.baseUrl);
      fact(`${image}: Date header ${headers.get('date') ? 'sent' : 'missing'}`);

      const [first, second] = server.devices;
      const from = Date.now();
      await first.lookup(BLOCKED);
      await first.lookup(ALLOWED);
      await second.lookup(BLOCKED);
      const read = (range: { from: number; until: number }) =>
        onServer(store, id, (s) => s.getDeviceQueries({ addresses: [first.ip], ...range }));

      const { queries, coveredFrom } = await eventually('both lookups in the window', async () => {
        const capture = await read({ from, until: Date.now() });
        const domains = new Set(capture.queries.map((q) => q.domain));
        return domains.has(BLOCKED) && domains.has(ALLOWED) && capture;
      });
      assert.equal(coveredFrom, from);
      assert.ok(queries.every((q) => q.clientIp === first.ip && q.timestamp >= from));
      assert.ok(queries.filter((q) => q.domain === BLOCKED).every((q) => q.status === 'blocked'));
      assert.ok(queries.filter((q) => q.domain === ALLOWED).every((q) => q.status !== 'blocked'));

      const earlier = await read({ from: from - 3_600_000, until: from - 1 });
      assert.ok(earlier.queries.every((q) => q.timestamp < from));
    });

    test('lists the devices that use the server, by name when it has one', async () => {
      const [first, second] = server.devices;
      await first.lookup(ALLOWED);
      await second.lookup(ALLOWED);
      if (server.serverType === 'adguard') {
        const saved = await server.request('/control/clients/add', {
          body: { name: 'E2E tablet', ids: [first.ip], use_global_settings: true, use_global_blocked_services: true },
        });
        assert.equal(saved.status, 200);
      }
      const devices = await eventually('both devices in the list', async () => {
        const list = await onServer(store, id, (s) => s.getDevices());
        const known = new Set(list.flatMap((d) => d.addresses));
        return known.has(first.ip) && known.has(second.ip) && list;
      });
      const found = devices.find((d) => d.addresses.includes(first.ip));
      if (server.serverType === 'adguard') {
        assert.equal(found?.name, 'E2E tablet');
        assert.ok(found?.lastQueryAt);
        await server.request('/control/clients/delete', { body: { name: 'E2E tablet' } });
      }
      assert.equal(devices.filter((d) => d.addresses.includes(first.ip)).length, 1);
    });

    test('adds an allow rule, deletes it again and logs both', async () => {
      await resolves(BLOCKED, BLOCKED_ANSWER);

      await onServer(store, id, (s) => s.addDomain({ domain: BLOCKED, type: 'allow', kind: 'exact', comment: 'e2e' }));
      await resolves(BLOCKED, UPSTREAM_ANSWER);
      const rule = (await onServer(store, id, (s) => s.getDomains())).find(
        (r) => r.domain === BLOCKED && r.type === 'allow'
      );
      assert.equal(rule?.comment, 'e2e');

      await onServer(store, id, (s) => s.deleteDomain(rule!));
      await resolves(BLOCKED, BLOCKED_ANSWER);
      assert.deepEqual(
        logged().map((e) => e.change.type),
        ['rule-removed', 'rule-added']
      );
    });

    test('undoing a delete puts the rule back, with its note', async () => {
      assert.deepEqual(await undoChange(store, logged()[0].id), { done: true });
      await resolves(BLOCKED, UPSTREAM_ANSWER);
      const rule = (await onServer(store, id, (s) => s.getDomains())).find(
        (r) => r.domain === BLOCKED && r.type === 'allow'
      );
      assert.equal(rule?.comment, 'e2e');
      await onServer(store, id, (s) => s.deleteDomain(rule!));
      await resolves(BLOCKED, BLOCKED_ANSWER);
    });

    test('pauses blocking with a timer and resumes it', async () => {
      await onServer(store, id, (s) => s.setBlocking({ enabled: false, timerSeconds: 300 }));
      await resolves(BLOCKED, UPSTREAM_ANSWER);
      const paused = await onServer(store, id, (s) => s.getBlocking());
      assert.equal(paused.enabled, false);
      assert.ok(paused.timerSeconds! > 250 && paused.timerSeconds! <= 300, `timer: ${paused.timerSeconds}`);

      await onServer(store, id, (s) => s.setBlocking({ enabled: true, timerSeconds: null }));
      await resolves(BLOCKED, BLOCKED_ANSWER);
    });

    if (start === startPihole) {
      test('the image has the FTL version Phase 0 tested', async () => {
        const version = (await server.exec(['pihole-FTL', '--version'])).trim();
        fact(`${image}: pihole-FTL ${version}`);
        assert.match(version, /^v6\.9\b/);
      });
    }
  });
}
