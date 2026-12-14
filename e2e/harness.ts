/**
 * Starts real DNS servers in containers for the end-to-end tests, on a private
 * network with two "devices" and a stand-in upstream resolver, so results don't
 * depend on the internet. Needs Docker.
 */
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Network, Wait, type StartedNetwork, type StartedTestContainer } from 'testcontainers';
import type { ConnectionProfile, ServerType } from '../src/types/models';

export const BLOCKED = 'blocked.holewatch.example';
export const ALLOWED = 'allowed.holewatch.example';
/** What the stand-in upstream answers for every name. */
export const UPSTREAM_ANSWER = '192.0.2.53';
export const BLOCKED_ANSWER = '0.0.0.0';
export const PASSWORD = 'holewatch-e2e'; // for the throwaway containers only

// Pinned on purpose: a new release is tried by changing the tag here.
export const ADGUARD_IMAGES = ['adguard/adguardhome:v1.0.2', 'adguard/adguardhome:v0.107.80'];
export const PIHOLE_IMAGE = 'pihole/pihole:2026.11.0';
const NODE_IMAGE = 'node:24-alpine';

export interface Device {
  /** The address the server should log for this device. */
  ip: string;
  /** The addresses a name resolves to, asked from this device. */
  lookup(name: string): Promise<string[]>;
  /** Looks up `count` different names, `<prefix>-<n>.traffic.holewatch.example`. */
  flood(count: number, prefix: string): Promise<void>;
  ping(): Promise<void>;
  mac(): Promise<string>;
}

export interface ServerUnderTest {
  image: string;
  serverType: ServerType;
  /** How the app reaches it. */
  profile: ConnectionProfile;
  devices: [Device, Device];
  /** Another device on the same network. It asks nothing until told to. */
  addDevice(): Promise<Device>;
  /** A raw call to the server's API. AdGuard Home's password is sent; for Pi-hole pass `sid`. */
  request(path: string, options?: RequestOptions): Promise<{ status: number; data: any }>;
  /** The stand-in upstream, which also serves `Extras.files` over HTTP. */
  upstreamIp: string;
  copy(content: string, path: string): Promise<void>;
  restart(): Promise<void>;
  /** A command run inside the server's container; returns its output. */
  exec(command: string[]): Promise<string>;
  /** The last lines the server logged, for a failed run. */
  recentLog(): string;
  stop(): Promise<void>;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  sid?: string;
}

/** What a test needs on top of the usual setup. */
export interface Extras {
  /** Names the stand-in upstream answers as aliases for other names. */
  cnames?: Record<string, string>;
  /** Files the stand-in upstream serves over HTTP, by path. */
  files?: Record<string, string>;
  /** Names in the server's /etc/hosts. */
  hosts?: { host: string; ipAddress: string }[];
  /** More Pi-hole blocklists, each a list of domains, after the usual one. */
  lists?: string[][];
}

/** An error and its causes on one line, root cause first. */
function explain(error: unknown): string {
  const parts: string[] = [];
  for (let e = error; e; e = (e as Error).cause) parts.unshift((e as Error).message ?? String(e));
  // Server logs hold colour codes and carriage returns, which would cut the line.
  return parts.join(' <= ').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\r\n]+/g, ' | ');
}

/** Starts a server, and says why if it doesn't: the test report only says the tests were cancelled. */
export async function started<T>(image: string, start: () => Promise<T>): Promise<T> {
  try {
    return await start();
  } catch (error) {
    console.log(`problem: ${image} did not start: ${explain(error).slice(0, 3500)}`);
    throw error;
  }
}

/** Retries `check` until it returns something, or fails with its last error. */
export async function eventually<T>(what: string, check: () => Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`, { cause: last });
    await sleep(500);
  }
}

async function run(container: StartedTestContainer, command: string[]): Promise<string> {
  const result = await container.exec(command);
  if (result.exitCode !== 0) throw new Error(`${command.join(' ')} exited with ${result.exitCode}: ${result.output}`);
  return result.output;
}

interface Bench {
  network: StartedNetwork;
  upstreamIp: string;
  stop(): Promise<void>;
  device(serverIp: string): Promise<Device>;
}

const LOCAL_DNS = {
  source: fileURLToPath(new URL('../scripts/verify-api/local-dns.mjs', import.meta.url)),
  target: '/holewatch/local-dns.mjs',
};

const UPSTREAM = `
const [cnames, files] = process.argv.slice(1).map((text) => JSON.parse(text));
const dns = await import('/holewatch/local-dns.mjs');
const { createServer } = await import('node:http');
await dns.startFakeUpstream({ cnames, host: '0.0.0.0', port: 53 });
createServer((request, response) => response.end(files[request.url] ?? '')).listen(80, () => console.log('upstream ready'));
`;

const FLOOD = `
const [server, from, count, prefix] = process.argv.slice(1);
const { lookup } = await import('/holewatch/local-dns.mjs');
for (let i = 0; i < Number(count); i += 50) {
  const batch = Array.from({ length: Math.min(50, Number(count) - i) }, (_, j) =>
    lookup(server, from, prefix + '-' + (i + j) + '.traffic.holewatch.example'));
  await Promise.all(batch);
}
`;

/** The network, the stand-in upstream and the devices around one server. */
async function startBench({ cnames = {}, files = {} }: Extras): Promise<Bench> {
  const network = await new Network().start();
  const containers: StartedTestContainer[] = [];

  const upstream = await new GenericContainer(NODE_IMAGE)
    .withNetwork(network)
    .withCopyFilesToContainer([LOCAL_DNS])
    .withCommand(['node', '--input-type=module', '-e', UPSTREAM, JSON.stringify(cnames), JSON.stringify(files)])
    .withWaitStrategy(Wait.forLogMessage('upstream ready'))
    .start();
  containers.push(upstream);

  return {
    network,
    upstreamIp: upstream.getIpAddress(network.getName()),
    async device(serverIp) {
      const container = await new GenericContainer(NODE_IMAGE)
        .withNetwork(network)
        .withCopyFilesToContainer([LOCAL_DNS])
        .withCommand(['tail', '-f', '/dev/null'])
        .start();
      containers.push(container);
      const ip = container.getIpAddress(network.getName());
      return {
        ip,
        async flood(count, prefix) {
          await run(container, ['node', '--input-type=module', '-e', FLOOD, serverIp, ip, String(count), prefix]);
        },
        async ping() {
          await run(container, ['ping', '-c', '1', '-W', '2', serverIp]);
        },
        mac: async () => (await run(container, ['cat', '/sys/class/net/eth0/address'])).trim().toLowerCase(),
        async lookup(name) {
          const { output } = await container.exec(['nslookup', name, serverIp]);
          // The answers follow "Name:"; the lines before it describe the server asked.
          const answers = output.slice(output.indexOf('Name:'));
          return [...answers.matchAll(/^Address(?: \d+)?:\s*(\S+)/gm)].map((match) => match[1]);
        },
      };
    },
    async stop() {
      await Promise.all(containers.map((container) => container.stop()));
      await network.stop();
    },
  };
}

function logKeeper() {
  const lines: string[] = [];
  return {
    consume(stream: NodeJS.ReadableStream) {
      const keep = (chunk: unknown) => {
        lines.push(...String(chunk).split('\n').filter(Boolean));
        lines.splice(0, Math.max(0, lines.length - 40));
      };
      stream.on('data', keep);
      stream.on('err', keep);
    },
    recent: () => lines.join('\n'),
  };
}

// Read each time it's needed: a restart can change the published port.
const urlOf = (container: StartedTestContainer, port: number) =>
  `http://${container.getHost()}:${container.getMappedPort(port)}`;

function profile(serverType: ServerType, container: StartedTestContainer, port: number): ConnectionProfile {
  return {
    serverType,
    label: serverType,
    baseUrl: urlOf(container, port),
    username: serverType === 'adguard' ? 'admin' : '',
    tokenOrPassword: PASSWORD,
    pollIntervalMs: 3000,
  };
}

/** The parts of a server under test that don't depend on which server it is. */
function common(
  bench: Bench,
  server: StartedTestContainer,
  port: number,
  ip: string,
  headers: Record<string, string>
): Pick<ServerUnderTest, 'addDevice' | 'request' | 'upstreamIp' | 'copy' | 'restart' | 'exec' | 'stop'> {
  return {
    addDevice: () => bench.device(ip),
    async request(path, { body, method = body ? 'POST' : 'GET', sid } = {}) {
      const response = await fetch(`${urlOf(server, port)}${path}`, {
        method,
        headers: sid ? { ...headers, 'X-FTL-SID': sid } : headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      const text = await response.text();
      try {
        return { status: response.status, data: text ? JSON.parse(text) : null };
      } catch {
        return { status: response.status, data: text };
      }
    },
    upstreamIp: bench.upstreamIp,
    copy: (content, target) => server.copyContentToContainer([{ content, target }]),
    restart: () => server.restart(),
    exec: (command) => run(server, command),
    async stop() {
      await server.stop();
      await bench.stop();
    },
  };
}

export async function startAdGuard(image: string, extras: Extras = {}): Promise<ServerUnderTest> {
  const bench = await startBench(extras);
  const log = logKeeper();
  const server = await new GenericContainer(image)
    .withNetwork(bench.network)
    .withExtraHosts(extras.hosts ?? [])
    .withExposedPorts(3000)
    .withLogConsumer(log.consume)
    .start();
  const ip = server.getIpAddress(bench.network.getName());
  const at = profile('adguard', server, 3000);
  const headers = {
    Authorization: `Basic ${Buffer.from(`admin:${PASSWORD}`).toString('base64')}`,
    'Content-Type': 'application/json',
  };

  // First-run setup, as in scripts/verify-api/part-b-adguard.mjs.
  async function api(path: string, body?: unknown) {
    const response = await fetch(`${at.baseUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text.trim()}`);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  await eventually('AdGuard Home to listen', () => fetch(at.baseUrl));
  await api('/control/install/configure', {
    web: { ip: '0.0.0.0', port: 3000 },
    dns: { ip: '0.0.0.0', port: 53 },
    username: 'admin',
    password: PASSWORD,
  });
  await eventually('AdGuard Home to restart', () => api('/control/status'));
  const upstream = `${bench.upstreamIp}:53`;
  await api('/control/dns_config', {
    upstream_dns: [upstream],
    bootstrap_dns: [upstream],
    ratelimit: 0,
    cache_enabled: false,
  });
  // Switch off the lists it would download; block the test domain with a rule of our own.
  const filtering = await api('/control/filtering/status');
  for (const { url, name } of filtering.filters ?? []) {
    await api('/control/filtering/set_url', { url, whitelist: false, data: { name, url, enabled: false } });
  }
  await api('/control/filtering/set_rules', { rules: [`||${BLOCKED}^`] });

  return {
    image,
    serverType: 'adguard',
    profile: at,
    devices: [await bench.device(ip), await bench.device(ip)],
    recentLog: log.recent,
    ...common(bench, server, 3000, ip, headers),
  };
}

export async function startPihole(image: string, extras: Extras = {}): Promise<ServerUnderTest> {
  const bench = await startBench(extras);
  const log = logKeeper();
  try {
    return await setUpPihole(image, extras, bench, log);
  } catch (error) {
    throw new Error(`Pi-hole setup failed. Server log: ${log.recent()}`, { cause: error });
  }
}

async function setUpPihole(image: string, extras: Extras, bench: Bench, log: ReturnType<typeof logKeeper>): Promise<ServerUnderTest> {
  const lists = [[BLOCKED], ...(extras.lists ?? [])];
  const path = (i: number) => `/etc/pihole/holewatch-${i + 1}.list`;
  const server = await new GenericContainer(image)
    .withNetwork(bench.network)
    .withExposedPorts(80)
    .withEnvironment({
      FTLCONF_webserver_api_password: PASSWORD,
      FTLCONF_dns_upstreams: bench.upstreamIp,
      FTLCONF_dns_listeningMode: 'ALL',
      FTLCONF_dns_rateLimit_count: '0',
    })
    // Blocklists of our own. The image only adds its default list, a download,
    // when there is no adlists.list; it builds the database from these instead.
    .withCopyContentToContainer([
      ...lists.map((domains, i) => ({ content: `${domains.join('\n')}\n`, target: path(i), mode: 0o644 })),
      { content: lists.map((_, i) => `file://${path(i)}\n`).join(''), target: '/etc/pihole/adlists.list', mode: 0o644 },
    ])
    .withLogConsumer(log.consume)
    .withStartupTimeout(180_000)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  const ip = server.getIpAddress(bench.network.getName());
  const at = profile('pihole', server, 80);
  const devices: [Device, Device] = [await bench.device(ip), await bench.device(ip)];

  await eventually('Pi-hole to answer DNS', async () => (await devices[1].lookup(ALLOWED)).includes(UPSTREAM_ANSWER), 120_000);

  await eventually('the blocklist to apply', async () => (await devices[1].lookup(BLOCKED)).includes(BLOCKED_ANSWER), 60_000);

  return {
    image,
    serverType: 'pihole',
    profile: at,
    devices,
    recentLog: log.recent,
    ...common(bench, server, 80, ip, { 'Content-Type': 'application/json' }),
  };
}
