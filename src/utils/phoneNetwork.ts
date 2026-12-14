/** Turns what the native module reports into something screens can rely on. */

export type PrivateDns =
  /** The user entered a Private DNS server, so the phone bypasses the network's DNS. */
  | { mode: 'server'; hostname: string }
  /** Encrypted DNS is in use with the network's own servers ("Automatic"). */
  | { mode: 'automatic' }
  | { mode: 'off' }
  /** Android 8 and older don't report it. */
  | { mode: 'unknown' };

export interface PhoneNetwork {
  /** DNS servers the current network gave the phone. */
  dnsServers: string[];
  /** The phone's own addresses, as a DNS server on the same network would see them. */
  addresses: string[];
  privateDns: PrivateDns;
}

export type PhoneNetworkResult =
  | { status: 'ok'; network: PhoneNetwork }
  /** `unsupported`: no native module. `offline`: no network. `failed`: Android refused. */
  | { status: 'unsupported' | 'offline' | 'failed' };

/** Loopback and link-local addresses never identify the phone to a server. */
const LOCAL_ONLY = /^(127\.|169\.254\.|::1$|fe[89ab][0-9a-f]:)/i;

function addressList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.split('%')[0]) // drop the interface suffix, as in fe80::1%wlan0
    .filter(Boolean);
}

function toPrivateDns(active: unknown, serverName: unknown): PrivateDns {
  if (typeof serverName === 'string' && serverName) return { mode: 'server', hostname: serverName };
  if (active === true) return { mode: 'automatic' };
  if (active === false) return { mode: 'off' };
  return { mode: 'unknown' };
}

export async function readPhoneNetworkFrom(
  module: { getNetworkInfo(): Promise<unknown> } | null
): Promise<PhoneNetworkResult> {
  if (!module) return { status: 'unsupported' };
  let raw: unknown;
  try {
    raw = await module.getNetworkInfo();
  } catch {
    return { status: 'failed' };
  }
  if (!raw || typeof raw !== 'object') return { status: 'offline' };

  const info = raw as Record<string, unknown>;
  return {
    status: 'ok',
    network: {
      dnsServers: addressList(info.dnsServers),
      addresses: addressList(info.addresses).filter((address) => !LOCAL_ONLY.test(address)),
      privateDns: toPrivateDns(info.privateDnsActive, info.privateDnsServerName),
    },
  };
}
