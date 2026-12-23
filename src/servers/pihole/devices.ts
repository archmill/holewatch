import { isLoopback, normalizeAddress, sortDevices, type NetworkDevice } from '../../utils/devices';
import type { NetworkDevicesDto, TopClientsDto } from './dtos';

/** Older addresses may belong to another device by now. */
const ADDRESS_AGE_S = 24 * 3600;

/**
 * The devices that have asked Pi-hole something. The network table groups a
 * device's addresses but is only updated once a minute, so clients it doesn't
 * have yet are added from the statistics.
 */
export function toDevices({ devices }: NetworkDevicesDto, { clients }: TopClientsDto): NetworkDevice[] {
  const ips = devices.flatMap((device) => device.ips);
  const newest = Math.max(0, ...ips.map((entry) => entry.lastSeen));
  /** When an address moved between devices, it belongs to the one seen with it last. */
  const lastSeen = new Map<string, number>();
  for (const { ip, lastSeen: at } of ips) lastSeen.set(ip, Math.max(lastSeen.get(ip) ?? 0, at));

  const known = new Set<string>();
  const result: NetworkDevice[] = [];
  for (const device of devices) {
    if (!device.lastQuery) continue;
    const current = device.ips.filter(
      ({ ip, lastSeen: at }) => at === lastSeen.get(ip) && at >= newest - ADDRESS_AGE_S && !known.has(ip) && !isLoopback(ip)
    );
    if (current.length === 0) continue;
    const addresses = current.map(({ ip }) => normalizeAddress(ip));
    current.forEach(({ ip }) => known.add(ip));
    result.push({
      name: current.find(({ name }) => name)?.name ?? addresses[0],
      addresses,
      lastQueryAt: device.lastQuery * 1000,
    });
  }
  for (const { ip, name } of clients) {
    if (known.has(ip) || isLoopback(ip) || ip === '0.0.0.0') continue;
    result.push({ name: name || ip, addresses: [normalizeAddress(ip)], lastQueryAt: null });
  }
  return sortDevices(result);
}
