/**
 * A fake Pi-hole v6 and AdGuard Home with made-up data. The demo server
 * (`npm run demo`) serves it over HTTP, and the app's demo mode calls it
 * directly, so it uses nothing that only Node or only a phone has.
 *
 * Query log filtering, paging, rule conflicts, privacy settings, which list
 * blocked a query, device lists and long history behave as the real servers did
 * in docs/API-VERIFICATION.md. The "old-tablet" stopped asking three days ago.
 */

export const PASSWORD = 'demo';
export const USERNAME = 'admin';

// ---- fake network -----------------------------------------------------------

const CLIENTS = [
  { ip: '192.168.1.20', name: 'living-room-tv', weight: 26 },
  { ip: '192.168.1.31', name: 'work-laptop', weight: 22 },
  { ip: '192.168.1.42', name: 'phone-1', weight: 18 },
  { ip: '192.168.1.43', name: 'phone-2', weight: 12 },
  { ip: '192.168.1.55', name: 'game-console', weight: 9 },
  { ip: '192.168.1.60', name: 'smart-speaker', weight: 8 },
  { ip: '192.168.1.70', name: 'nas', weight: 5 },
];

/** Every device that has asked something in the last day. */
export const CLIENT_NAMES = CLIENTS.map(({ name }) => name);

const ALLOWED_DOMAINS = [
  { domain: 'api.example-music.com', weight: 16 },
  { domain: 'video.example-stream.net', weight: 14 },
  { domain: 'github.com', weight: 11 },
  { domain: 'www.wikipedia.org', weight: 9 },
  { domain: 'mail.example-mail.com', weight: 9 },
  { domain: 'cdn.example-assets.net', weight: 8 },
  { domain: 'time.example-ntp.org', weight: 7 },
  { domain: 'updates.example-os.com', weight: 6 },
  { domain: 'news.example-site.com', weight: 5 },
  { domain: 'api.weather.example.com', weight: 4 },
];

const BLOCKED_DOMAINS = [
  { domain: 'ads.example-tracker.com', weight: 22 },
  { domain: 'telemetry.example-vendor.com', weight: 16 },
  { domain: 'metrics.example-analytics.net', weight: 14 },
  { domain: 'pixel.example-social.com', weight: 11 },
  { domain: 'smart-tv-ads.example.com', weight: 9 },
  { domain: 'beacon.example-adnetwork.io', weight: 7 },
  { domain: 'crash-reports.example-app.com', weight: 5 },
  { domain: 'links.example-news.com', weight: 4 },
];

/**
 * What `BROKEN_SITE_CLIENT` looks up when it opens a shop that a blocklist breaks.
 * The usual tracker is among them; the shop's own two are blocked only here.
 */
export const BROKEN_SITE_CLIENT = CLIENTS[2];
export const BROKEN_SITE = [
  { domain: 'www.example-shop.com', blocked: false },
  { domain: 'checkout.example-shop-pay.com', blocked: true },
  { domain: 'ads.example-tracker.com', blocked: true },
  { domain: 'checkout.example-shop-pay.com', blocked: true },
  { domain: 'images.example-shop-cdn.net', blocked: true },
];

/** On the network, but hasn't made a DNS request for three days. */
const SILENT_CLIENT = { ip: '192.168.1.80', name: 'old-tablet' };
const SILENT_SINCE_MS = 3 * 24 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

const LISTS = [
  { id: 1, name: 'Demo ad and tracker list', url: 'https://example.com/ads.txt', rules: 112_457 },
  { id: 2, name: 'Demo malware list', url: 'https://example.com/malware.txt', rules: 38_902 },
];
/** Which blocklists hold each blocked domain; the first is the one reported. */
const LISTED_ON = {
  'ads.example-tracker.com': [1, 2],
  'metrics.example-analytics.net': [1],
  'pixel.example-social.com': [1],
  'smart-tv-ads.example.com': [1],
  'beacon.example-adnetwork.io': [2],
  'crash-reports.example-app.com': [2],
  'checkout.example-shop-pay.com': [1],
  'images.example-shop-cdn.net': [2],
};
/** Blocked by a deny rule instead: Pi-hole's rule 2, AdGuard Home's custom rule. */
const DENIED_BY_RULE = 'telemetry.example-vendor.com';
/** Blocked because it's an alias (CNAME) for a listed domain. */
const ALIASES = { 'links.example-news.com': 'ads.example-tracker.com' };

const TYPES = ['A', 'A', 'A', 'AAAA', 'AAAA', 'HTTPS', 'PTR'];
const UPSTREAM = 'dns.example-resolver.net#853';
/** Enough for the last 24 hours, so there's history to filter by time. */
const MAX_QUERIES = 50_000;

// Small seeded random generator, so every start looks the same.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(list, rand) {
  const total = list.reduce((sum, item) => sum + item.weight, 0);
  let roll = rand() * total;
  for (const item of list) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return list[list.length - 1];
}

// ---- shared traffic model ---------------------------------------------------

function blockedStatus(domain) {
  if (domain === DENIED_BY_RULE) return 'REGEX';
  return ALIASES[domain] ? 'GRAVITY_CNAME' : 'GRAVITY';
}

/**
 * The week before the last 24 hours, thinly: one query every ten minutes. It
 * includes the silent device up to when it stopped. These queries don't count
 * towards the statistics, which cover the last day.
 */
function olderQueries(now) {
  const rand = seeded(7);
  const queries = [];
  for (let at = now - 8 * DAY_MS; at < now - DAY_MS; at += 600_000) {
    const silent = at <= now - SILENT_SINCE_MS && rand() < 0.2;
    const blocked = rand() < 0.3;
    const { domain } = pick(blocked ? BLOCKED_DOMAINS : ALLOWED_DOMAINS, rand);
    queries.push({
      id: queries.length + 1,
      at,
      type: 'A',
      domain,
      status: blocked ? blockedStatus(domain) : 'FORWARDED',
      client: silent ? SILENT_CLIENT : pick(CLIENTS, rand),
      replyMs: blocked ? 0.2 : 20,
      cached: false,
      blocked,
    });
  }
  return queries;
}

/**
 * Query traffic, generated on a schedule and shared by both fake servers, so
 * the numbers on each of them agree and the query log keeps moving.
 */
function createTraffic(stepMs) {
  const rand = seeded(42);
  const now = Date.now();
  const queries = olderQueries(now); // newest last
  const topBlocked = new Map();
  const topAllowed = new Map();
  const topClients = new Map();
  const bucketMs = 10 * 60 * 1000;
  const buckets = new Map(); // bucket start (ms) -> { total, blocked, cached }
  let nextId = queries.length + 1;
  const counts = { total: 0, blocked: 0, cached: 0 };

  function bump(map, key, by = 1) {
    map.set(key, (map.get(key) ?? 0) + by);
  }

  function addQuery(at) {
    const client = pick(CLIENTS, rand);
    const isBlocked = rand() < 0.19;
    record(at, client, isBlocked ? pick(BLOCKED_DOMAINS, rand) : pick(ALLOWED_DOMAINS, rand), isBlocked);
  }

  function record(at, client, domainItem, isBlocked) {
    const isCached = !isBlocked && rand() < 0.58;
    const status = isBlocked ? blockedStatus(domainItem.domain) : isCached ? 'CACHE' : 'FORWARDED';
    const replyMs = isBlocked ? 0.1 + rand() * 0.4 : isCached ? 0.2 + rand() * 0.8 : 8 + rand() * 40;
    queries.push({
      id: nextId++,
      at,
      type: TYPES[Math.floor(rand() * TYPES.length)],
      domain: domainItem.domain,
      status,
      client,
      replyMs,
      cached: isCached,
      blocked: isBlocked,
    });
    if (queries.length > MAX_QUERIES) queries.shift();

    counts.total += 1;
    if (isBlocked) counts.blocked += 1;
    if (isCached) counts.cached += 1;
    bump(isBlocked ? topBlocked : topAllowed, domainItem.domain);
    bump(topClients, client.ip);
    const start = Math.floor(at / bucketMs) * bucketMs;
    const bucket = buckets.get(start) ?? { total: 0, blocked: 0, cached: 0 };
    bucket.total += 1;
    if (isBlocked) bucket.blocked += 1;
    if (isCached) bucket.cached += 1;
    buckets.set(start, bucket);
  }

  // Back-fill the last 24 hours with a daily rhythm: quiet at night, busy in the evening.
  const start = now - DAY_MS;
  for (let t = start; t < now; t += stepMs) {
    const hour = new Date(t).getHours();
    const busy = 0.25 + 0.75 * Math.max(0, Math.sin(((hour - 6) / 24) * Math.PI * 2 - 0.4) * 0.5 + 0.5);
    if (rand() < busy * 0.55) addQuery(t + Math.floor(rand() * stepMs));
  }
  // Keep the log in time order.
  queries.sort((a, b) => a.at - b.at);

  // There's no timer: each request first adds what would have arrived since the
  // last one, so nothing runs while nobody is asking.
  const liveMs = stepMs * 1.5;
  let liveAt = now;

  function advance() {
    liveAt = Math.max(liveAt, Date.now() - DAY_MS);
    while (liveAt + liveMs <= Date.now()) {
      liveAt += liveMs;
      const burst = 1 + Math.floor(rand() * 3);
      for (let i = 0; i < burst; i += 1) addQuery(liveAt);
    }
  }

  function openBrokenSite() {
    const at = Date.now();
    BROKEN_SITE.forEach((item, i) => record(at - BROKEN_SITE.length + i, BROKEN_SITE_CLIENT, item, item.blocked));
  }

  return { counts, queries, topBlocked, topAllowed, topClients, buckets, bucketMs, advance, openBrokenSite };
}

function topList(map, count) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, count);
}

function history(traffic, bucketCount) {
  const current = Math.floor(Date.now() / traffic.bucketMs) * traffic.bucketMs;
  const out = [];
  for (let i = bucketCount - 1; i >= 0; i -= 1) {
    const at = current - i * traffic.bucketMs;
    out.push({ at, ...(traffic.buckets.get(at) ?? { total: 0, blocked: 0, cached: 0 }) });
  }
  return out;
}

// ---- Pi-hole v6 ---------------------------------------------------------------

/** `client_ip` matches exactly, except that `*` is a wildcard. */
function wildcard(pattern) {
  const escaped = pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`);
}

/** Pi-hole reports a blocklist as -(list id + 2), and a deny rule by its own id. */
function piholeListId(q) {
  if (!q.blocked) return null;
  if (q.status === 'REGEX') return 2;
  return -(LISTED_ON[ALIASES[q.domain] ?? q.domain][0] + 2);
}

/**
 * `GET /api/search/{domain}`: every rule and blocklist that matches. It doesn't
 * follow CNAMEs, so an alias finds nothing.
 */
function piholeSearch(domain, rules) {
  const matching = rules.filter((rule) =>
    rule.kind === 'regex' ? new RegExp(rule.domain, 'i').test(domain) : rule.domain === domain
  );
  const gravity = (LISTED_ON[domain] ?? []).map((id) => {
    const list = LISTS.find((l) => l.id === id);
    return { domain, type: 'block', id, address: list.url, comment: list.name, enabled: true, groups: [0] };
  });
  const regex = matching.filter((rule) => rule.kind === 'regex').length;
  return {
    search: {
      domains: matching,
      gravity,
      results: {
        domains: { exact: matching.length - regex, regex },
        gravity: { allow: 0, block: gravity.length },
        total: matching.length + gravity.length,
      },
    },
  };
}

/**
 * `GET /api/network/devices`: every device that has asked something. `lastSeen`
 * keeps moving while a device is on the network, even if it has stopped asking;
 * only `lastQuery` shows that.
 */
function piholeDevices(queries) {
  const now = Math.floor(Date.now() / 1000);
  return [...CLIENTS, SILENT_CLIENT].map((client, index) => {
    const own = queries.filter((q) => q.client.ip === client.ip);
    return {
      id: index + 1,
      // Locally administered addresses, like a phone's private MAC.
      hwaddr: `02:00:00:00:00:${String(index + 1).padStart(2, '0')}`,
      interface: 'eth0',
      firstSeen: Math.floor((own[0]?.at ?? 0) / 1000),
      lastQuery: Math.floor((own.at(-1)?.at ?? 0) / 1000),
      numQueries: own.length,
      macVendor: '',
      ips: [{ ip: client.ip, name: client.name, lastSeen: now - (now % 60), nameUpdated: now }],
    };
  });
}

/**
 * `GET /api/queries`: filtered by `client_ip`, `domain`, `from` and `until` (Unix
 * seconds), newest first, paged with `length` and `start`. Passing back the
 * `cursor` keeps newer queries from shifting the pages. Only the last day is
 * searched unless `disk=true`. Other parameters, `client` among them, are ignored.
 */
function piholeQueries(queries, params) {
  const clientIp = params.get('client_ip');
  const matcher = clientIp ? wildcard(clientIp) : null;
  const domain = params.get('domain');
  const lastDay = params.get('disk') === 'true' ? 0 : (Date.now() - DAY_MS) / 1000;
  const from = Math.max(Number(params.get('from') ?? 0), lastDay);
  const until = Number(params.get('until') ?? Infinity);
  const newest = queries.at(-1)?.id ?? 0;
  const cursor = Number(params.get('cursor') ?? newest);
  const matches = queries
    .filter((q) => q.id <= cursor && q.at / 1000 >= from && q.at / 1000 <= until)
    .filter((q) => (!matcher || matcher.test(q.client.ip)) && (!domain || q.domain === domain))
    .reverse();
  const start = Number(params.get('start') ?? 0);
  const length = Number(params.get('length') ?? 100);
  return {
    queries: matches.slice(start, length < 0 ? undefined : start + length).map((q) => ({
      id: q.id,
      time: q.at / 1000,
      type: q.type,
      domain: q.domain,
      status: q.status,
      client: { ip: q.client.ip, name: q.client.name },
      reply: { type: 'IP', time: q.replyMs / 1000 },
      upstream: q.status === 'FORWARDED' ? UPSTREAM : null,
      list_id: piholeListId(q),
      cname: ALIASES[q.domain] ?? null,
    })),
    cursor: newest,
    recordsTotal: queries.length,
    recordsFiltered: matches.length,
    earliest_timestamp: (queries[0]?.at ?? 0) / 1000,
  };
}

function createPihole(traffic) {
  const sessions = new Set();
  const blocking = { enabled: true, resumeAt: null };
  let nextRuleId = 3;
  let domains = [
    { id: 1, domain: 'cdn.example-assets.net', type: 'allow', kind: 'exact', comment: 'Needed by the video app', groups: [0], enabled: true, date_added: Math.floor(Date.now() / 1000) - 86400 * 9 },
    { id: 2, domain: '(\\.|^)telemetry\\.', type: 'deny', kind: 'regex', comment: 'Block telemetry hosts', groups: [0], enabled: true, date_added: Math.floor(Date.now() / 1000) - 86400 * 3 },
  ];

  function blockingState() {
    if (!blocking.enabled && blocking.resumeAt && Date.now() >= blocking.resumeAt) {
      blocking.enabled = true;
      blocking.resumeAt = null;
    }
    const timer = blocking.resumeAt ? Math.max(0, Math.ceil((blocking.resumeAt - Date.now()) / 1000)) : null;
    return { blocking: blocking.enabled ? 'enabled' : 'disabled', timer };
  }

  return async function handle(req, url, readBody) {
    const path = url.pathname;
    const method = req.method;

    if (path === '/api/auth' && method === 'POST') {
      const { password } = await readBody();
      if (password !== PASSWORD) {
        return [401, { session: { valid: false, sid: null, validity: -1, message: 'password incorrect' } }];
      }
      const sid = `demo-${Math.random().toString(36).slice(2)}`;
      sessions.add(sid);
      return [200, { session: { valid: true, sid, validity: 300, message: 'correct password' } }];
    }
    if (path === '/api/auth' && method === 'DELETE') {
      sessions.delete(req.headers['x-ftl-sid']);
      return [204];
    }

    if (!sessions.has(req.headers['x-ftl-sid'])) {
      return [401, { error: { key: 'unauthorized', message: 'Unauthorized', hint: null } }];
    }

    if (path === '/api/stats/summary' && method === 'GET') {
      const { total, blocked, cached } = traffic.counts;
      return [200, {
        queries: { total, blocked, percent_blocked: total ? (blocked / total) * 100 : 0, forwarded: total - blocked - cached, cached },
        clients: { active: CLIENTS.length, total: CLIENTS.length + 2 },
        gravity: { domains_being_blocked: 1_104_728 },
      }];
    }
    if (path === '/api/history' && method === 'GET') {
      return [200, {
        history: history(traffic, 144).map((b) => ({
          timestamp: Math.floor(b.at / 1000),
          total: b.total,
          cached: b.cached,
          blocked: b.blocked,
          forwarded: b.total - b.blocked - b.cached,
        })),
      }];
    }
    if (path === '/api/stats/top_domains' && method === 'GET') {
      const count = Number(url.searchParams.get('count') ?? 10);
      const map = url.searchParams.get('blocked') === 'true' ? traffic.topBlocked : traffic.topAllowed;
      return [200, { domains: topList(map, count).map(([domain, hits]) => ({ domain, count: hits })) }];
    }
    if (path === '/api/stats/top_clients' && method === 'GET') {
      const count = Number(url.searchParams.get('count') ?? 10);
      return [200, {
        clients: topList(traffic.topClients, count).map(([ip, hits]) => ({
          ip,
          name: CLIENTS.find((c) => c.ip === ip)?.name ?? null,
          count: hits,
        })),
      }];
    }
    if (path === '/api/queries' && method === 'GET') return [200, piholeQueries(traffic.queries, url.searchParams)];
    const search = path.match(/^\/api\/search\/(.+)$/);
    if (search && method === 'GET') return [200, piholeSearch(decodeURIComponent(search[1]), domains)];
    if (path === '/api/network/devices' && method === 'GET') return [200, { devices: piholeDevices(traffic.queries) }];
    if (path === '/api/config/misc/privacylevel' && method === 'GET') {
      return [200, { config: { misc: { privacylevel: 0 } } }];
    }
    if (path === '/api/dns/blocking' && method === 'GET') return [200, blockingState()];
    if (path === '/api/dns/blocking' && method === 'POST') {
      const body = await readBody();
      blocking.enabled = Boolean(body.blocking);
      blocking.resumeAt = !blocking.enabled && body.timer ? Date.now() + body.timer * 1000 : null;
      return [200, blockingState()];
    }
    if (path === '/api/domains' && method === 'GET') return [200, { domains }];

    const rule = path.match(/^\/api\/domains\/(allow|deny)\/(exact|regex)(?:\/(.+))?$/);
    if (rule) {
      const [, type, kind] = rule;
      const wanted = decodeURIComponent(rule[3] ?? '');
      const find = (domain) => domains.find((d) => d.domain === domain && d.type === type && d.kind === kind);

      if (method === 'POST') {
        const body = await readBody();
        if (find(body.domain)) {
          return [400, { error: { key: 'database_error', message: 'Could not add to gravity database', hint: 'The item is already present' } }];
        }
        const added = {
          id: nextRuleId++,
          domain: body.domain,
          type,
          kind,
          comment: body.comment || null,
          groups: body.groups ?? [0],
          enabled: body.enabled ?? true,
          date_added: Math.floor(Date.now() / 1000),
        };
        domains.push(added);
        return [201, { domains: [added], processed: { success: [{ item: added.domain }], errors: [] } }];
      }
      const existing = find(wanted);
      if (method === 'PUT' && existing) {
        const body = await readBody();
        // An update replaces the rule: a comment that isn't sent back is lost.
        Object.assign(existing, { comment: body.comment ?? null, enabled: body.enabled ?? true });
        return [200, { domains: [existing], processed: { success: [{ item: wanted }], errors: [] } }];
      }
      if (method === 'DELETE') {
        if (!existing) return [404, {}];
        domains = domains.filter((d) => d !== existing);
        return [204];
      }
    }
    return [404, { error: { key: 'not_found', message: 'Not found', hint: null } }];
  };
}

// ---- AdGuard Home -------------------------------------------------------------

const ADGUARD_REASONS = {
  GRAVITY: 'FilteredBlackList',
  GRAVITY_CNAME: 'FilteredBlackList',
  REGEX: 'FilteredBlackList',
  CACHE: 'NotFilteredNotFound',
  FORWARDED: 'NotFilteredNotFound',
};

/** AdGuard Home names the one rule it applied. List 0 is the custom rules. */
function adguardRules(q) {
  if (!q.blocked) return [];
  const listed = ALIASES[q.domain] ?? q.domain;
  const id = q.status === 'REGEX' ? 0 : LISTED_ON[listed][0];
  return [{ filter_list_id: id, text: `||${listed}^` }];
}

/**
 * `GET /control/clients`, the part found automatically. There's no last-seen
 * time: "went quiet" has to come from the query log.
 */
const ADGUARD_CLIENTS = [...CLIENTS, SILENT_CLIENT].map(({ ip, name }) => ({ ip, name, source: 'ARP', whois_info: {} }));

/**
 * `GET /control/querylog`: newest first. `search` matches part of a domain or
 * client address, or the whole of one when quoted. There's no time filter, only
 * `older_than`. Real servers lose entries when paging with `older_than`; this
 * one doesn't, so page with `offset`.
 */
function adguardQueries(queries, params) {
  const search = (params.get('search') ?? '').toLowerCase();
  const quoted = search.length > 1 && search.startsWith('"') && search.endsWith('"');
  const term = quoted ? search.slice(1, -1) : search;
  const matches = (value) => (quoted ? value === term : value.includes(term));
  const olderThan = params.get('older_than') ? Date.parse(params.get('older_than')) : Infinity;
  const offset = Number(params.get('offset') ?? 0);
  const limit = Number(params.get('limit') ?? 500);
  const data = queries
    .filter((q) => q.at < olderThan && (!term || matches(q.domain.toLowerCase()) || matches(q.client.ip)))
    .reverse()
    .slice(offset, offset + limit)
    .map((q) => ({
      time: new Date(q.at).toISOString(),
      question: { name: q.domain, type: q.type, class: 'IN' },
      client: q.client.ip,
      client_info: { name: q.client.name },
      elapsedMs: q.replyMs.toFixed(6),
      reason: ADGUARD_REASONS[q.status],
      status: 'NOERROR',
      upstream: q.status === 'FORWARDED' ? `https://${UPSTREAM.split('#')[0]}/dns-query` : '',
      cached: q.cached,
      rules: adguardRules(q),
      ...(ALIASES[q.domain] ? { original_answer: [{ type: 'CNAME', value: `${ALIASES[q.domain]}.`, ttl: 60 }] } : {}),
    }));
  return { oldest: data.at(-1)?.time ?? '', data };
}

function createAdguard(traffic) {
  const protection = { enabled: true, resumeAt: null };
  let userRules = [
    '! Needed by the video app',
    '@@cdn.example-assets.net',
    '! Block telemetry',
    '||telemetry.example-vendor.com^',
  ];
  const expected = `Basic ${btoa(`${USERNAME}:${PASSWORD}`)}`;

  function status() {
    if (!protection.enabled && protection.resumeAt && Date.now() >= protection.resumeAt) {
      protection.enabled = true;
      protection.resumeAt = null;
    }
    return {
      protection_enabled: protection.enabled,
      protection_disabled_duration: protection.resumeAt ? Math.max(0, protection.resumeAt - Date.now()) : 0,
      running: true,
      version: 'v0.107.0-demo',
    };
  }

  function toEntries(map, count) {
    return topList(map, count).map(([key, hits]) => ({ [key]: hits }));
  }

  return async function handle(req, url, readBody) {
    const path = url.pathname;
    const method = req.method;
    if (req.headers.authorization !== expected) return [401, 'Unauthorized', true];

    if (path === '/control/status' && method === 'GET') return [200, status()];
    if (path === '/control/protection' && method === 'POST') {
      const body = await readBody();
      protection.enabled = Boolean(body.enabled);
      protection.resumeAt = !protection.enabled && body.duration ? Date.now() + body.duration : null;
      return [200, 'OK', true];
    }
    if (path === '/control/stats' && method === 'GET') {
      const hours = history(traffic, 24 * 6); // 10-minute buckets
      const perHour = (pick) =>
        Array.from({ length: 24 }, (_, h) => hours.slice(h * 6, h * 6 + 6).reduce((sum, b) => sum + pick(b), 0));
      const { total, blocked } = traffic.counts;
      return [200, {
        time_units: 'hours',
        num_dns_queries: total,
        num_blocked_filtering: blocked,
        num_replaced_safebrowsing: 0,
        num_replaced_safesearch: 0,
        num_replaced_parental: 0,
        avg_processing_time: 0.012,
        top_queried_domains: toEntries(traffic.topAllowed, 12),
        top_blocked_domains: toEntries(traffic.topBlocked, 12),
        top_clients: toEntries(traffic.topClients, 12),
        dns_queries: perHour((b) => b.total),
        blocked_filtering: perHour((b) => b.blocked),
        replaced_safebrowsing: Array(24).fill(0),
        replaced_parental: Array(24).fill(0),
      }];
    }
    if (path === '/control/querylog' && method === 'GET') return [200, adguardQueries(traffic.queries, url.searchParams)];
    if (path === '/control/clients' && method === 'GET') return [200, { auto_clients: ADGUARD_CLIENTS }];
    if (path === '/control/querylog/config' && method === 'GET') {
      return [200, { enabled: true, anonymize_client_ip: false, interval: 90 * 24 * 3_600_000, ignored: [], ignored_enabled: false }];
    }
    if (path === '/control/filtering/status' && method === 'GET') {
      return [200, {
        enabled: true,
        interval: 24,
        user_rules: userRules.length ? userRules : null,
        whitelist_filters: [],
        filters: LISTS.map(({ rules, ...list }) => ({ ...list, enabled: true, rules_count: rules })),
      }];
    }
    if (path === '/control/filtering/set_rules' && method === 'POST') {
      const body = await readBody();
      userRules = Array.isArray(body.rules) ? body.rules.map(String) : userRules;
      return [200, 'OK', true];
    }
    return [404, '404 page not found', true];
  };
}

// ---- both together ------------------------------------------------------------

/**
 * Both fake servers over the same traffic. Pi-hole answers under /api and
 * AdGuard Home under /control. `POST /demo/broken-site` makes phone-1 open a
 * site that a blocklist breaks, to try Troubleshoot with.
 *
 * `stepMs` sets how busy the network is: a larger step means fewer queries.
 *
 * `handle` takes the method and headers (lower-case names), the URL, and a
 * function that reads the JSON body. It resolves to `[status, body, isPlainText]`.
 *
 * @returns {(
 *   req: { method?: string, headers: Record<string, string | undefined> },
 *   url: URL,
 *   readBody: () => Promise<any>,
 * ) => Promise<[status: number, body?: unknown, isPlainText?: boolean]>}
 */
export function createFakeServers({ stepMs = 800 } = {}) {
  const traffic = createTraffic(stepMs);
  const pihole = createPihole(traffic);
  const adguard = createAdguard(traffic);

  return async function handle(req, url, readBody) {
    if (url.pathname === '/demo/broken-site' && req.method === 'POST') {
      traffic.advance();
      traffic.openBrokenSite();
      return [204];
    }
    const handler = url.pathname.startsWith('/api/') ? pihole : url.pathname.startsWith('/control/') ? adguard : null;
    if (!handler) return [404, 'Not found', true];
    traffic.advance();
    return handler(req, url, readBody);
  };
}
