/**
 * Demo mode: two servers with made-up data that live inside the app, so it can
 * be tried without a Pi-hole or AdGuard Home. They're ordinary saved profiles
 * whose requests never leave the phone; the rest of the app can't tell.
 *
 * Changes made to them last until the app is closed.
 */
import type { SavedProfile } from '../types/models';
import { createFakeServers, PASSWORD, USERNAME } from './fakeServers.mjs';

/** `.invalid` is reserved and never resolves, so a request to it can't reach anything. */
export const DEMO_BASE_URL = 'http://demo.holewatch.invalid';

/** About one query every eight seconds: enough to look real, light enough for a phone. */
const DEMO_STEP_MS = 8000;

export const DEMO_PROFILES: SavedProfile[] = [
  {
    id: 'demo-pihole',
    serverType: 'pihole',
    label: 'Demo Pi-hole',
    baseUrl: DEMO_BASE_URL,
    username: '',
    tokenOrPassword: PASSWORD,
    pollIntervalMs: 5000,
  },
  {
    id: 'demo-adguard',
    serverType: 'adguard',
    label: 'Demo AdGuard Home',
    baseUrl: DEMO_BASE_URL,
    username: USERNAME,
    tokenOrPassword: PASSWORD,
    pollIntervalMs: 5000,
  },
];

export function isDemoServer(server: { baseUrl: string }): boolean {
  return server.baseUrl === DEMO_BASE_URL;
}

let fakeServers: ReturnType<typeof createFakeServers> | undefined;

async function answer(request: Request): Promise<Response> {
  fakeServers ??= createFakeServers({ stepMs: DEMO_STEP_MS });
  const [status, body, plain] = await fakeServers(
    {
      method: request.method,
      headers: {
        authorization: request.headers.get('authorization') ?? undefined,
        'x-ftl-sid': request.headers.get('x-ftl-sid') ?? undefined,
      },
    },
    new URL(request.url),
    async () => {
      const text = await request.text();
      return text ? JSON.parse(text) : {};
    }
  );
  if (body === undefined) return new Response(null, { status });
  return new Response(plain ? String(body) : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': plain ? 'text/plain; charset=utf-8' : 'application/json' },
  });
}

/** `fetch` for every request to a server: demo servers are answered here, the rest go out as usual. */
export function serverFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  return url.startsWith(`${DEMO_BASE_URL}/`) ? answer(new Request(input, init)) : fetch(input, init);
}
