/** The devices a server knows, and which of them is this phone. */

/** A device that uses the server. */
export interface NetworkDevice {
  /** A name for people, or the first address when the server has none. */
  name: string;
  /** As the server logs them. */
  addresses: string[];
  /** Epoch ms on the server's clock, or null when the server can't say. */
  lastQueryAt: number | null;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * One spelling per address, the one servers log: IPv6 in lower case with its
 * longest run of zeros shortened. Android may write every group out.
 */
export function normalizeAddress(address: string): string {
  const text = address.split('%')[0].replace(/^\[|\]$/g, '').toLowerCase();
  if (text.startsWith('::ffff:') && IPV4.test(text.slice(7))) return text.slice(7);
  if (!text.includes(':') || text.includes('.')) return text;

  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right].map((group) => group.replace(/^0+(?=.)/, ''));

  let best = { start: 0, length: 1 };
  for (let i = 0; i < groups.length; i += 1) {
    let length = 0;
    while (groups[i + length] === '0') length += 1;
    if (length > best.length) best = { start: i, length };
    i += length;
  }
  if (best.length < 2) return groups.join(':');
  return `${groups.slice(0, best.start).join(':')}::${groups.slice(best.start + best.length).join(':')}`;
}

export function isIpAddress(text: string): boolean {
  return IPV4.test(text) || /^[0-9a-f:]*:[0-9a-f:.]*$/i.test(text);
}

/** The server's own lookups. */
export function isLoopback(address: string): boolean {
  return address === '::1' || address.startsWith('127.');
}

/** Most recently active first, then those with no known time, by name. */
export function sortDevices(devices: NetworkDevice[]): NetworkDevice[] {
  return [...devices].sort(
    (a, b) => (b.lastQueryAt ?? 0) - (a.lastQueryAt ?? 0) || a.name.localeCompare(b.name)
  );
}

/** When a device last used the server, both times on the server's clock. */
export function describeLastQuery(lastQueryAt: number | null, now: number): string {
  if (lastQueryAt === null) return 'Last use unknown';
  const minutes = Math.floor((now - lastQueryAt) / 60_000);
  if (minutes < 1) return 'Active just now';
  if (minutes < 60) return `Active ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Active ${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `Active ${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export interface PhoneMatch {
  /** This phone with every address known for it, from the server and from Android. */
  phone: NetworkDevice;
  /** False when the server hasn't seen any of the phone's addresses, as over some VPNs. */
  seen: boolean;
  /** Every other device. */
  others: NetworkDevice[];
}

export function findPhone(devices: NetworkDevice[], phoneAddresses: string[]): PhoneMatch {
  const own = phoneAddresses.map(normalizeAddress);
  const isPhone = (device: NetworkDevice) => device.addresses.some((address) => own.includes(address));
  const matches = devices.filter(isPhone);
  const times = matches.map((device) => device.lastQueryAt ?? 0);
  return {
    phone: {
      name: matches.find((device) => !device.addresses.includes(device.name))?.name ?? 'This phone',
      addresses: [...new Set([...own, ...matches.flatMap((device) => device.addresses)])],
      lastQueryAt: Math.max(0, ...times) || null,
    },
    seen: matches.length > 0,
    others: devices.filter((device) => !isPhone(device)),
  };
}
