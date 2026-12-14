/**
 * What HoleWatch relies on Pi-hole to do, as found in Phase 0
 * (docs/API-VERIFICATION.md, with the question numbers used there). A failure
 * means a release behaves differently. These are the checks from
 * scripts/verify-api/, run against the official image.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  BLOCKED,
  BLOCKED_ANSWER,
  eventually,
  PASSWORD,
  PIHOLE_IMAGE,
  started,
  startPihole,
  type Device,
  type RequestOptions,
  type ServerUnderTest,
} from './harness';

const full = (name: string) => `${name}.holewatch.example`;
const TAG = 'holewatch-temp:ab12cd34:1760000000';

const EXTRAS = {
  cnames: { [full('alias')]: full('target') },
  // Lists 2 to 5, after the harness's own: "several" is on three of them.
  lists: [[full('single')], [full('several')], [full('several')], [full('several'), full('target')]],
};

describe(`${PIHOLE_IMAGE} behaviour`, () => {
  let server: ServerUnderTest;
  let a: Device;
  let b: Device;
  let sid = '';

  before(async () => {
    server = await started(PIHOLE_IMAGE, () => startPihole(PIHOLE_IMAGE, EXTRAS));
    [a, b] = server.devices;
    await signIn();
  });
  after(async () => {
    await server?.stop();
  });

  const call = (path: string, options: RequestOptions = {}) => server.request(path, { sid, ...options });
  async function get(path: string): Promise<any> {
    const response = await call(path);
    assert.equal(response.status, 200, `${path} answered ${response.status}: ${JSON.stringify(response.data)}`);
    return response.data;
  }
  async function signIn(): Promise<void> {
    const { data } = await server.request('/api/auth', { body: { password: PASSWORD } });
    assert.ok(data.session?.valid, 'could not sign in');
    sid = data.session.sid;
  }

  const queries = async (params: Record<string, string | number | boolean>): Promise<any> =>
    get(`/api/queries?${new URLSearchParams(params as Record<string, string>)}`);
  /** The traffic the tests made, without what the server asks itself. */
  const traffic = async (params: Record<string, string | number>): Promise<any[]> =>
    (await queries({ length: 100_000, ...params })).queries.filter((q: any) => q.domain.includes('.traffic.'));

  test('6: logs everything by default', async () => {
    const { config } = await get('/api/config');
    assert.equal(config.misc.privacylevel, 0);
    assert.equal(config.dns.queryLogging, true);
  });

  test('1: filters by time and address, and pages without gaps while queries arrive', async () => {
    await a.flood(300, 'before');
    await sleep(1100);
    const from = Date.now() / 1000;
    await Promise.all([a.flood(60, 'window-a'), b.flood(60, 'window-b')]);
    const until = Date.now() / 1000;
    await sleep(1100);
    await b.flood(100, 'after');
    await eventually('every lookup to be logged', async () => (await traffic({})).length === 520);

    const inWindow = await traffic({ from, until });
    assert.equal(inWindow.length, 120);
    assert.ok(inWindow.every((q) => q.domain.startsWith('window-')));
    assert.deepEqual([...new Set((await traffic({ client_ip: a.ip })).map((q) => q.client.ip))], [a.ip]);
    assert.equal((await traffic({ client_ip: a.ip.slice(0, -1) })).length, 0, 'part of an address matches nothing');
    assert.equal((await traffic({ from, until, client_ip: b.ip })).length, 60);

    const existing: number[] = (await traffic({ client_ip: a.ip })).map((q) => q.id);
    const { cursor } = await queries({ length: 1, client_ip: a.ip });
    const paged: number[] = [];
    for (let start = 0; start < 2000; start += 100) {
      const page = await queries({ length: 100, start, cursor, client_ip: a.ip });
      if (!page.queries.length) break;
      paged.push(...page.queries.map((q: any) => q.id));
      if (start < 300) await a.flood(40, `during-${start}`);
    }
    assert.equal(new Set(paged).size, paged.length, 'no repeats');
    assert.ok(existing.every((id) => paged.includes(id)), 'no gaps');
  });

  const addRule = (body: object, { type = 'allow', session = sid } = {}) =>
    call(`/api/domains/${type}/exact`, { body, sid: session });
  const deleteRule = (domain: string, { type = 'allow', session = sid } = {}) =>
    call(`/api/domains/${type}/exact/${domain}`, { method: 'DELETE', sid: session });
  const findRule = async (domain: string) =>
    (await get('/api/domains')).domains.find((d: any) => d.domain === domain && d.type === 'allow' && d.kind === 'exact');

  test('3: keeps the note on a rule, and does not overwrite an existing one', async () => {
    const domain = full('tagged');
    await addRule({ domain, comment: TAG });
    assert.equal((await findRule(domain))?.comment, TAG);

    assert.equal((await addRule({ domain, comment: 'replacement' })).status, 400);
    assert.equal((await findRule(domain))?.comment, TAG);
    assert.equal((await addRule({ domain }, { type: 'deny' })).status, 201);

    await call(`/api/domains/allow/exact/${domain}`, { method: 'PUT', body: { enabled: true } });
    assert.ok(!(await findRule(domain))?.comment, 'an update that leaves out the comment erases it');

    const long = `å "quoted" ${'x'.repeat(3000)}`;
    await addRule({ domain: full('long'), comment: long });
    assert.equal((await findRule(full('long')))?.comment, long);

    await deleteRule(domain);
    await deleteRule(domain, { type: 'deny' });
    await deleteRule(full('long'));
    assert.equal((await deleteRule(domain)).status, 404);
  });

  /** Waits until exactly these devices get a real answer for the blocked domain. */
  const allowedBecomes = (expected: string) =>
    eventually(`the allowed devices to be "${expected}"`, async () => {
      const answers = await Promise.all([a, b].map((device) => device.lookup(BLOCKED)));
      return ['a', 'b'].filter((_, i) => !answers[i].includes(BLOCKED_ANSWER)).join() === expected;
    });

  test('5: allows everyone, or only the devices in a group', async () => {
    await allowedBecomes('');
    assert.equal((await addRule({ domain: BLOCKED, comment: TAG })).status, 201);
    await allowedBecomes('a,b');
    await deleteRule(BLOCKED);
    await allowedBecomes('');

    const group = 'holewatch-temp-ab12cd34';
    await call('/api/groups', { body: { name: group, comment: TAG } });
    const { id } = (await get('/api/groups')).groups.find((g: any) => g.name === group);
    await call('/api/clients', { body: { client: a.ip, comment: TAG, groups: [0, id] } });
    await addRule({ domain: BLOCKED, comment: TAG, groups: [id] });
    await allowedBecomes('a');

    await deleteRule(BLOCKED);
    await call(`/api/clients/${a.ip}`, { method: 'DELETE' });
    await call(`/api/groups/${group}`, { method: 'DELETE' });
    await allowedBecomes('');
  });

  test('3: an app password can change rules and blocking, but not settings', async () => {
    const { app } = await get('/api/auth/app');
    await call('/api/config', { method: 'PATCH', body: { config: { webserver: { api: { app_pwhash: app.hash } } } } });
    await sleep(2000);
    if ((await call('/api/domains')).status === 401) await signIn();
    const login = await server.request('/api/auth', { body: { password: app.password } });
    const session: string = login.data.session?.sid;
    assert.ok(session, 'an app password can sign in');

    const domain = full('by-app');
    assert.equal((await addRule({ domain, comment: TAG }, { session })).status, 201);
    assert.equal((await deleteRule(domain, { session })).status, 204);
    const as = (path: string, options: RequestOptions) => call(path, { ...options, sid: session });
    assert.equal((await as('/api/groups', { body: { name: 'holewatch-app' } })).status, 201);
    assert.equal((await as('/api/clients', { body: { client: '192.0.2.30', groups: [0] } })).status, 201);
    assert.equal((await as('/api/clients/192.0.2.30', { method: 'DELETE' })).status, 204);
    assert.equal((await as('/api/groups/holewatch-app', { method: 'DELETE' })).status, 204);
    assert.equal((await as('/api/dns/blocking', { body: { blocking: false, timer: 2 } })).status, 200);
    await call('/api/dns/blocking', { body: { blocking: true } });
    assert.equal((await as('/api/config/misc/privacylevel', {})).status, 200);
    const change = await as('/api/config', { method: 'PATCH', body: { config: { misc: { privacylevel: 0 } } } });
    assert.equal(change.status, 403);
  });

  test('2: says which list or rule blocked a query', async () => {
    await call('/api/domains/deny/exact', { body: { domain: full('denied') } });
    await call('/api/domains/deny/regex', { body: { domain: '\\.regex\\.holewatch\\.example$' } });
    const { domains } = await get('/api/domains');
    const ruleId = (kind: string): number => domains.find((d: any) => d.type === 'deny' && d.kind === kind).id;
    const { lists } = await get('/api/lists');
    const listId = (n: number): number => lists.find((l: any) => l.address.endsWith(`holewatch-${n}.list`)).id;

    const names = ['single', 'several', 'alias', 'denied', 'by.regex', 'allowed-by-nothing'].map(full);
    const [single, several, alias, denied, regex, plain] = names;
    /** The newest query for each name, asked by one device. */
    const asked = async (extra: Record<string, boolean> = {}) => {
      const { queries: log } = await queries({ length: 200, client_ip: a.ip, ...extra });
      const found = names.map((name) => log.find((q: any) => q.domain === name));
      return found.every(Boolean) && new Map<string, any>(found.map((q) => [q.domain, q]));
    };
    // New deny rules take a moment to apply.
    await eventually('the deny rule to apply', async () => (await b.lookup(denied)).includes(BLOCKED_ANSWER));
    for (const name of names) await a.lookup(name);
    const entries = await eventually('the blocked lookups in the log', () => asked());
    const q = (name: string) => entries.get(name);

    assert.equal(q(single).list_id, -(listId(2) + 2), 'a blocklist is reported as -(list id + 2)');
    assert.ok([3, 4, 5].map((n) => -(listId(n) + 2)).includes(q(several).list_id), `several: ${q(several).list_id}`);
    assert.equal(q(denied).status, 'DENYLIST');
    assert.equal(q(denied).list_id, ruleId('exact'));
    assert.equal(q(regex).status, 'REGEX');
    assert.equal(q(regex).list_id, ruleId('regex'));
    assert.equal(q(alias).status, 'GRAVITY_CNAME');
    assert.equal(q(alias).cname, full('target'));
    assert.equal(q(plain).list_id, null);

    const search = await get(`/api/search/${several}`);
    const holding = search.search.gravity.map((entry: any) => entry.id).sort((x: number, y: number) => x - y);
    assert.deepEqual(holding, [3, 4, 5].map(listId), '/api/search names every list');
    assert.equal((await get(`/api/search/${alias}`)).search.results.total, 0, 'so search the CNAME, not the alias');

    // Queries reach the long-term database about once a minute.
    const stored = await eventually('the queries in the long-term database', () => asked({ disk: true }), 180_000);
    assert.equal(stored.get(single).list_id, -(listId(2) + 2));
    assert.equal(stored.get(denied).list_id, ruleId('exact'));
  });

  test('7: lists devices that have asked it something, with when they last did', async () => {
    const silent = await server.addDevice();
    await silent.ping();
    await a.lookup(full('first'));
    const deviceAt = async (ip: string) =>
      (await get('/api/network/devices?max_devices=100&max_addresses=10')).devices.find((d: any) =>
        d.ips.some((address: any) => address.ip === ip)
      );
    // The table is updated about once a minute.
    const first = await eventually('the asking device to be listed', () => deviceAt(a.ip), 200_000);
    assert.equal(first.hwaddr.toLowerCase(), await a.mac());

    await sleep(2000);
    await a.lookup(full('second'));
    await eventually('lastQuery to move', async () => (await deviceAt(a.ip)).lastQuery > first.lastQuery, 200_000);

    assert.ok((await server.exec(['ip', 'neigh'])).includes(silent.ip), 'the system knows the silent device');
    assert.equal(await deviceAt(silent.ip), undefined, 'a device that never asks is not listed');
  });

  test('1, 3, 6, 7: answers with the fields the app reads', async () => {
    // Loaded here: the script ends in a top-level await, which a static import can't take.
    const { verify } = await import('../scripts/verify-api.mjs');
    assert.equal(await verify({ pihole: { url: server.profile.baseUrl, password: PASSWORD } }), 0);
  });

  // Last: it writes made-up history into the database.
  test('8: a week of history is searched with disk=true', async () => {
    const days = 30;
    const perDay = 2000;
    const total = days * perDay;
    const now = Math.floor(Date.now() / 1000);
    // Every 200th query is the wanted one: ten a day.
    await server.exec([
      'pihole-FTL',
      'sqlite3',
      '/etc/pihole/pihole-FTL.db',
      `pragma busy_timeout = 10000;
       insert into domain_by_id(id, domain) with recursive n(i) as (select 1 union all select i + 1 from n where i < 2000)
         select 100000 + i, 'd' || i || '.history.holewatch.example' from n;
       insert into domain_by_id(id, domain) values (99999, '${full('wanted')}');
       insert into client_by_id(id, ip, name) with recursive n(i) as (select 0 union all select i + 1 from n where i < 19)
         select 100000 + i, '10.78.0.' || i, null from n;
       insert into query_storage(timestamp, type, status, domain, client, reply_type, reply_time, dnssec, list_id)
         with recursive n(i) as (select 0 union all select i + 1 from n where i < ${total - 1})
         select ${now - days * 86_400} + cast(i * ${86_400 / perDay} as int), 1,
           case when i % 200 = 100 then 1 else 2 end,
           case when i % 200 = 100 then 99999 else 100001 + abs(random()) % 2000 end,
           case when i % 200 = 100 then 100003 else 100000 + i % 20 end,
           4, 0.001, 0, case when i % 200 = 100 then -3 else null end
         from n;`,
    ]);
    // It only answers with rows it knew about when it started.
    await server.restart();
    await eventually('Pi-hole to be back', async () => {
      await signIn();
      return true;
    });
    const params = { domain: full('wanted'), client_ip: '10.78.0.3', from: now - 7 * 86_400, until: now, length: 1000 };
    const week = await queries({ ...params, disk: true });
    assert.equal(week.queries.length, 70);
    assert.ok(week.queries.every((q: any) => q.list_id === -3), 'history keeps list_id');
    assert.ok((await queries({ ...params, disk: false })).queries.length < 70 / 3, 'without disk only the last day');
  });
});
