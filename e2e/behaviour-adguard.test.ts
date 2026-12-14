/**
 * What HoleWatch relies on AdGuard Home to do, as found in Phase 0
 * (docs/API-VERIFICATION.md, with the question numbers used there). A failure
 * means a release behaves differently. These are the checks from
 * scripts/verify-api/, run against the official images.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ADGUARD_IMAGES,
  BLOCKED_ANSWER,
  eventually,
  PASSWORD,
  startAdGuard,
  started,
  type Device,
  type ServerUnderTest,
} from './harness';

const full = (name: string) => `${name}.holewatch.example`;
const BLOCKED = full('blocked');
const BLOCK_RULE = `||${BLOCKED}^`;

const EXTRAS = {
  cnames: { [full('alias')]: full('several') },
  files: {
    '/one.txt': `! Title: one\n||${full('several')}^\n||${full('both')}^\n0.0.0.0 ${full('hosts-style')}\n`,
    '/two.txt': `! Title: two\n||${full('several')}^\n`,
  },
  hosts: [{ host: 'from-hosts-file', ipAddress: '192.0.2.10' }],
};

for (const image of ADGUARD_IMAGES) {
  describe(`${image} behaviour`, () => {
    let server: ServerUnderTest;
    let a: Device;
    let b: Device;
    let c: Device;

    before(async () => {
      server = await started(image, () => startAdGuard(image, EXTRAS));
      [a, b] = server.devices;
      c = await server.addDevice();
    });
    after(async () => {
      await server?.stop();
    });

    async function api(path: string, body?: unknown, method?: string): Promise<any> {
      const response = await server.request(path, { body, method });
      assert.equal(response.status, 200, `${path} answered ${response.status}: ${JSON.stringify(response.data)}`);
      return response.data;
    }
    const queryLog = (params: Record<string, string | number>): Promise<{ data: any[] }> =>
      api(`/control/querylog?${new URLSearchParams(params as Record<string, string>)}`);
    const setRules = (rules: string[]) => api('/control/filtering/set_rules', { rules });

    test('6: logs queries with each address, unless told not to', async () => {
      const config = await api('/control/querylog/config');
      assert.equal(config.enabled, true);
      assert.equal(config.anonymize_client_ip, false);
      const update = (changes: object) => api('/control/querylog/config/update', { ...config, ...changes }, 'PUT');

      await update({ anonymize_client_ip: true });
      await a.lookup(full('anon'));
      await sleep(500);
      assert.notEqual((await queryLog({ limit: 1 })).data[0].client, a.ip);

      await update({ enabled: false });
      await a.lookup(full('while-off'));
      await sleep(500);
      assert.notEqual((await queryLog({ limit: 1 })).data[0].question.name, full('while-off'));
      await update({});
    });

    test('1: pages with offset and searches by address', async () => {
      await api('/control/querylog_clear', {});
      // More than the 1000 entries held in memory, so pages cross into the log file.
      await Promise.all([a.flood(1300, 'a'), b.flood(1300, 'b')]);
      const entries = async (search: string) => (await queryLog({ search, limit: 100_000, offset: 0 })).data;
      // Distinct names: a lookup that was retried is logged twice.
      await eventually('every lookup to be logged', async () => {
        assert.equal(new Set((await entries('.traffic.')).map((e) => e.question.name)).size, 2600);
        return true;
      });

      const pagedNames = async (search: string) => {
        const names = new Set<string>();
        for (let offset = 0; offset < 10_000; offset += 500) {
          const { data } = await queryLog({ search, limit: 500, offset });
          data.forEach((e) => names.add(e.question.name));
          if (data.length < 500) break;
        }
        return names.size;
      };
      assert.equal(await pagedNames('.traffic.'), 2600);
      assert.equal(await pagedNames(`"${a.ip}"`), 1300);

      // A plain search matches part of an address; a quoted one only the whole address.
      const part = a.ip.slice(0, -1);
      const clients = async (search: string) => new Set((await entries(search)).map((e) => e.client));
      assert.ok((await clients(part)).has(a.ip));
      assert.equal((await clients(`"${part}"`)).has(a.ip), false);
      assert.deepEqual([...(await clients(`"${a.ip}"`))], [a.ip]);
    });

    test('3: keeps custom rules exactly as sent', async () => {
      const rules = [
        '! holewatch-temp:ab12cd34:1760000000',
        `@@||${full('allowed')}^`,
        '',
        '! unicode åäö "quotes" $ ^ |',
        `! ${'x'.repeat(2000)}`,
        `||${full('twice')}^`,
        `||${full('twice')}^`,
      ];
      await setRules(rules);
      assert.deepEqual((await api('/control/filtering/status')).user_rules, rules);
    });

    /** Which of the devices get a real answer for the blocked domain. */
    async function allowed(): Promise<string> {
      const answers = await Promise.all([a, b, c].map((device) => device.lookup(BLOCKED)));
      return ['a', 'b', 'c'].filter((_, i) => !answers[i].includes(BLOCKED_ANSWER)).join();
    }

    test('5: allows one device, by address or by saved name', async () => {
      await setRules([BLOCK_RULE]);
      assert.equal(await allowed(), '');

      await setRules([BLOCK_RULE, `@@||${BLOCKED}^$client=${a.ip}`]);
      assert.equal(await allowed(), 'a');

      const client = (ids: string[]) => ({
        name: 'Kids Tablet',
        ids,
        use_global_settings: true,
        use_global_blocked_services: true,
      });
      await api('/control/clients/add', client([c.ip]));
      await setRules([BLOCK_RULE, `@@||${BLOCKED}^$client='Kids Tablet'`]);
      assert.equal(await allowed(), 'c');
      await api('/control/clients/update', { name: 'Kids Tablet', data: client([b.ip]) });
      assert.equal(await allowed(), 'b', 'a rule by name follows the client to a new address');
      await api('/control/clients/delete', { name: 'Kids Tablet' });

      await setRules([BLOCK_RULE, `@@||${BLOCKED}^$client=${a.ip}|${b.ip}`]);
      assert.equal(await allowed(), 'a,b');
      await setRules([BLOCK_RULE]);
      assert.equal(await allowed(), '');
    });

    test('2: says which list or rule blocked a query', async () => {
      for (const name of ['one', 'two']) {
        await api('/control/filtering/add_url', { name, url: `http://${server.upstreamIp}/${name}.txt`, whitelist: false });
      }
      await setRules([`||${full('custom')}^`, `||${full('both')}^`]);
      await api('/control/blocked_services/update', { ids: ['tiktok'], schedule: { time_zone: 'UTC' } }, 'PUT');
      const { filters } = await api('/control/filtering/status');
      const listId = (name: string): number => filters.find((f: any) => f.name === name).id;

      const names = [full('several'), full('hosts-style'), full('custom'), full('both'), full('alias'), 'www.tiktok.com'];
      for (const name of names) await a.lookup(name);
      const data = await eventually('the blocked lookups in the log', async () => {
        const log = (await queryLog({ search: `"${a.ip}"`, limit: 100, offset: 0 })).data;
        return names.every((name) => log.some((e) => e.question.name === name)) && log;
      });
      const entry = (name: string) => data.find((e) => e.question.name === name);
      /** The ids of the lists whose rules the entry names. */
      const lists = (name: string): number[] => (entry(name).rules ?? []).map((r: any) => r.filter_list_id);

      assert.deepEqual(lists(full('hosts-style')), [listId('one')]);
      assert.equal(lists(full('several')).length, 1, 'only one rule when two lists hold the domain');
      assert.ok([listId('one'), listId('two')].includes(lists(full('several'))[0]));
      assert.deepEqual(lists(full('custom')), [0]);
      assert.deepEqual(lists(full('both')), [0], 'a custom rule is reported ahead of a list');
      assert.deepEqual(lists('www.tiktok.com'), [-2]);
      assert.ok(entry(full('alias')).original_answer?.some((answer: any) => answer.type === 'CNAME'));
      const host = await api(`/control/filtering/check_host?name=${full('alias')}`);
      assert.equal(host.reason, 'NotFilteredNotFound', 'check_host does not follow the CNAME');

      const removed = listId('one');
      await api('/control/filtering/remove_url', { url: `http://${server.upstreamIp}/one.txt`, whitelist: false });
      const old = (await queryLog({ search: `"${full('hosts-style')}"`, limit: 1, offset: 0 })).data[0];
      assert.equal(old.rules[0].filter_list_id, removed, 'old entries keep the id of a removed list');
    });

    test('7: lists clients without a last-seen time, so the query log has to say', async () => {
      const clients = await eventually('a client from the hosts file', async () => {
        const { auto_clients } = await api('/control/clients');
        return auto_clients?.some((client: any) => client.ip === '192.0.2.10') && auto_clients;
      });
      const fields = new Set(clients.flatMap((client: object) => Object.keys(client)));
      assert.deepEqual([...fields].sort(), ['ip', 'name', 'source', 'whois_info']);
      const [newest] = (await queryLog({ search: `"${a.ip}"`, limit: 1, offset: 0 })).data;
      assert.ok(newest.time);
    });

    test('1, 3, 6, 7: answers with the fields the app reads', async () => {
      const profile = { url: server.profile.baseUrl, username: 'admin', password: PASSWORD };
      // Loaded here: the script ends in a top-level await, which a static import can't take.
      const { verify } = await import('../scripts/verify-api.mjs');
      assert.equal(await verify({ adguard: profile }), 0);
    });

    // Last: it restarts the server and replaces its log.
    test('8: with offset, one request searches a week of history', async () => {
      const file = '/opt/adguardhome/work/data/querylog.json';
      await a.lookup(full('before-restart'));
      await server.restart(); // writes the log file
      const real = JSON.parse((await server.exec(['tail', '-n', '1', file])).trim());

      const days = 7;
      const total = 120_000; // more than one request without offset looks through
      const wanted = 70;
      const now = Date.now();
      const step = (days * 86_400_000 - 60_000) / total;
      const lines = Array.from({ length: total }, (_, i) => {
        const match = i % Math.floor(total / wanted) === 100;
        return JSON.stringify({
          ...real,
          T: new Date(now - (total - i) * step).toISOString(),
          IP: match ? '10.78.0.3' : `10.78.0.${i % 20}`,
          QH: match ? full('wanted') : full(`d${i % 2000}.history`),
        });
      });
      await server.copy(`${lines.join('\n')}\n`, file);
      await server.restart();

      const found = await eventually('the week of history', async () => {
        const { data } = await queryLog({ search: `"${full('wanted')}"`, limit: 500, offset: 0 });
        return data.length > 0 && data;
      });
      assert.equal(found.length, wanted);
    });
  });
}
