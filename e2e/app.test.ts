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
  ALLOWED,
  BLOCKED,
  BLOCKED_ANSWER,
  eventually,
  startAdGuard,
  startPihole,
  UPSTREAM_ANSWER,
  type ServerUnderTest,
} from './harness';

// Pinned on purpose: a new release is tried by changing the tag here.
const SERVERS = [
  { image: 'adguard/adguardhome:v1.0.2', start: startAdGuard },
  { image: 'adguard/adguardhome:v0.107.80', start: startAdGuard },
  { image: 'pihole/pihole:2026.11.0', start: startPihole },
];

/** An error and its causes on one line, root cause first. */
function explain(error: unknown): string {
  const parts: string[] = [];
  for (let e = error; e; e = (e as Error).cause) parts.unshift((e as Error).message ?? String(e));
  // Server logs hold colour codes and carriage returns, which would cut the line.
  return parts.join(' <= ').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\r\n]+/g, ' | ');
}

/** Printed with a prefix the CI workflow turns into a notice. */
const fact = (text: string) => console.log(`fact: ${text}`);

for (const { image, start } of SERVERS) {
  describe(image, () => {
    let server: ServerUnderTest;
    const store = createAppStore();
    const id = 'under-test';

    before(async () => {
      try {
        server = await start(image);
      } catch (error) {
        // The test report only says the tests were cancelled; say why.
        console.log(`problem: ${image} did not start: ${explain(error).slice(0, 3500)}`);
        throw error;
      }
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
