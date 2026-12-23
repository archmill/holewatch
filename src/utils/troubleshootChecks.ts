/** What to tell the user before a Troubleshoot test, so its result means something. */
import type { LogSettings } from '../servers/capture';
import { isIpAddress, normalizeAddress } from './devices';
import type { PhoneNetwork } from './phoneNetwork';

export type SetupProblem =
  /** The test can't work until these are changed on the server. */
  | { code: 'log-off' | 'domains-hidden' | 'devices-hidden'; stops: true }
  /** Worth a look: the result may be empty or incomplete. */
  | { code: 'blocking-paused' | 'not-seen'; stops: false }
  | { code: 'private-dns'; stops: false; hostname: string }
  | { code: 'other-dns'; stops: false; servers: string[] };

export interface SetupFacts {
  settings: LogSettings;
  blockingEnabled: boolean;
  /** Whether the server has seen the chosen device. */
  deviceSeen: boolean;
  /** Only when the chosen device is this phone and Android said. */
  phone?: PhoneNetwork;
  /** `baseUrl` of every saved server: any of them is a DNS server of the user's own. */
  serverUrls: string[];
}

function hostOf(url: string): string {
  const [, host = ''] = url.match(/^[a-z]+:\/\/(\[[^\]]*\]|[^/:]*)/i) ?? [];
  return normalizeAddress(host);
}

export function checkSetup({ settings, blockingEnabled, deviceSeen, phone, serverUrls }: SetupFacts): SetupProblem[] {
  // With the log off, the other settings don't matter.
  if (!settings.logsQueries) return [{ code: 'log-off', stops: true }];

  const problems: SetupProblem[] = [];
  if (!settings.logsDomains) problems.push({ code: 'domains-hidden', stops: true });
  if (!settings.logsDevices) problems.push({ code: 'devices-hidden', stops: true });
  if (!blockingEnabled) problems.push({ code: 'blocking-paused', stops: false });
  if (!deviceSeen) problems.push({ code: 'not-seen', stops: false });

  if (phone?.privateDns.mode === 'server') {
    problems.push({ code: 'private-dns', stops: false, hostname: phone.privateDns.hostname });
  }
  // Servers saved by name can't be compared with the phone's DNS addresses.
  const own = serverUrls.map(hostOf);
  if (phone && own.length > 0 && own.every(isIpAddress)) {
    const servers = phone.dnsServers.filter((server) => !own.includes(normalizeAddress(server)));
    if (servers.length > 0) problems.push({ code: 'other-dns', stops: false, servers });
  }
  return problems;
}
