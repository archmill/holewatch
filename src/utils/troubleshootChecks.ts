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

/** A problem in words, with what to do about it. */
export function describeProblem(problem: SetupProblem): string {
  switch (problem.code) {
    case 'log-off':
      return "The query log is off on this server. Turn it on in the server's settings, then try again.";
    case 'domains-hidden':
      return 'This server hides domain names in its query log. Change its privacy setting, then try again.';
    case 'devices-hidden':
      return 'This server hides which device made a query. Change its privacy setting, then try again.';
    case 'blocking-paused':
      return "Blocking is paused on this server, so nothing gets blocked during a test. If the problem is still there, this server's blocking probably isn't the cause. Otherwise, resume blocking first.";
    case 'not-seen':
      return "This server hasn't seen this phone. The phone may use another DNS server, or reach this one through a VPN or router that hides its address.";
    case 'private-dns':
      return `Private DNS is set to ${problem.hostname} on this phone. Unless that's this server, it won't see what the phone looks up. You can turn Private DNS off in Android's network settings.`;
    case 'other-dns':
      return `This phone also uses a DNS server that isn't saved in HoleWatch: ${problem.servers.join(', ')}. What it looks up there may be missing from the test. If that's your router, it may pass lookups on under its own name.`;
  }
}

/** Why a test may have found nothing at all, and what to check. */
export function explainNoQueries(isThisPhone: boolean): string {
  return isThisPhone
    ? "Private DNS, a VPN or another DNS server on this phone can cause that. So can answers the phone still remembers: turn Wi-Fi off and on, then test again."
    : 'The device may use a VPN or another DNS server, or still remember earlier answers. Restart it, then test again.';
}
