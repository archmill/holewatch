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

const PASSWORD = 'holewatch-e2e'; // for the throwaway containers only
const NODE_IMAGE = 'node:24-alpine';

export interface Device {
  /** The address the server should log for this device. */
  ip: string;
  /** The addresses a name resolves to, asked from this device. */
  lookup(name: string): Promise<string[]>;
}

export interface ServerUnderTest {
  image: string;
  serverType: ServerType;
  /** How the app reaches it. */
  profile: ConnectionProfile;
  devices: [Device, Device];
  /** A command run inside the server's container; returns its output. */
  exec(command: string[]): Promise<string>;
  /** The last lines the server logged, for a failed run. */
  recentLog(): string;
  stop(): Promise<void>;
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

/** The network, the stand-in upstream and the devices around one server. */
async function startBench(): Promise<Bench> {
  const network = await new Network().start();
  const containers: StartedTestContainer[] = [];

  const upstream = await new GenericContainer(NODE_IMAGE)
    .withNetwork(network)
    .withCopyFilesToContainer([
      {
        source: fileURLToPath(new URL('../scripts/verify-api/local-dns.mjs', import.meta.url)),
        target: '/holewatch/local-dns.mjs',
      },
    ])
    .withCommand([
      'node',
      '--input-type=module',
      '-e',
      "const dns = await import('/holewatch/local-dns.mjs'); await dns.startFakeUpstream({ host: '0.0.0.0', port: 53 }); console.log('upstream ready');",
    ])
    .withWaitStrategy(Wait.forLogMessage('upstream ready'))
    .start();
  containers.push(upstream);

  return {
    network,
    upstreamIp: upstream.getIpAddress(network.getName()),
    async device(serverIp) {
      const container = await new GenericContainer(NODE_IMAGE)
        .withNetwork(network)
        .withCommand(['tail', '-f', '/dev/null'])
        .start();
      containers.push(container);
      return {
        ip: container.getIpAddress(network.getName()),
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

function profile(serverType: ServerType, container: StartedTestContainer, port: number): ConnectionProfile {
  return {
    serverType,
    label: serverType,
    baseUrl: `http://${container.getHost()}:${container.getMappedPort(port)}`,
    username: serverType === 'adguard' ? 'admin' : '',
    tokenOrPassword: PASSWORD,
    pollIntervalMs: 3000,
  };
}

export async function startAdGuard(image: string): Promise<ServerUnderTest> {
  const bench = await startBench();
  const log = logKeeper();
  const server = await new GenericContainer(image)
    .withNetwork(bench.network)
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
    exec: (command) => run(server, command),
    recentLog: log.recent,
    async stop() {
      await server.stop();
      await bench.stop();
    },
  };
}

export async function startPihole(image: string): Promise<ServerUnderTest> {
  const bench = await startBench();
  const log = logKeeper();
  try {
    return await setUpPihole(image, bench, log);
  } catch (error) {
    throw new Error(`Pi-hole setup failed. Server log: ${log.recent()}`, { cause: error });
  }
}

async function setUpPihole(image: string, bench: Bench, log: ReturnType<typeof logKeeper>): Promise<ServerUnderTest> {
  const server = await new GenericContainer(image)
    .withNetwork(bench.network)
    .withExposedPorts(80)
    .withEnvironment({
      FTLCONF_webserver_api_password: PASSWORD,
      FTLCONF_dns_upstreams: bench.upstreamIp,
      FTLCONF_dns_listeningMode: 'ALL',
      FTLCONF_dns_rateLimit_count: '0',
    })
    .withLogConsumer(log.consume)
    .withStartupTimeout(180_000)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  const ip = server.getIpAddress(bench.network.getName());
  const at = profile('pihole', server, 80);
  const devices: [Device, Device] = [await bench.device(ip), await bench.device(ip)];

  await eventually('Pi-hole to answer DNS', async () => (await devices[1].lookup(ALLOWED)).includes(UPSTREAM_ANSWER), 120_000);

  // A blocklist of our own in place of the default download, built by `pihole -g`.
  await run(server, ['sh', '-c', `echo ${BLOCKED} > /etc/pihole/holewatch.list && chmod 644 /etc/pihole/holewatch.list`]);
  await run(server, [
    'pihole-FTL',
    'sqlite3',
    '/etc/pihole/gravity.db',
    "delete from adlist; insert into adlist(address, enabled) values ('file:///etc/pihole/holewatch.list', 1);",
  ]);
  await run(server, ['pihole', '-g']);
  await eventually('the blocklist to apply', async () => (await devices[1].lookup(BLOCKED)).includes(BLOCKED_ANSWER), 60_000);

  return {
    image,
    serverType: 'pihole',
    profile: at,
    devices,
    exec: (command) => run(server, command),
    recentLog: log.recent,
    async stop() {
      await server.stop();
      await bench.stop();
    },
  };
}
