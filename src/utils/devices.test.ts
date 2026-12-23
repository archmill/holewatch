import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toDevices as fromAdguard } from '../servers/adguard/devices';
import type { ClientsDto, QueryLogDto, StatsDto } from '../servers/adguard/dtos';
import { toDevices as fromPihole } from '../servers/pihole/devices';
import type { NetworkDevicesDto } from '../servers/pihole/dtos';
import { describeLastQuery, findPhone, normalizeAddress, type NetworkDevice } from './devices';

test('writes an address the way servers log it', () => {
  const cases = {
    '192.168.1.42': '192.168.1.42',
    '2001:DB8:0:0:0:0:0:1': '2001:db8::1',
    '2001:0db8:0000:0001:0000:0000:0000:0001': '2001:db8:0:1::1',
    '2001:db8::1': '2001:db8::1',
    '2001:db8:0:1:1:1:1:1': '2001:db8:0:1:1:1:1:1',
    '0:0:0:0:0:0:0:1': '::1',
    'fd00:0:0:0:0:0:0:0': 'fd00::',
    '1:0:0:2:0:0:0:3': '1:0:0:2::3',
    'fe80::1%wlan0': 'fe80::1',
    '[2001:db8::1]': '2001:db8::1',
    '::ffff:192.0.2.1': '192.0.2.1',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(normalizeAddress(input), expected);
});

const NOW_S = 1_800_000_000;

function piholeDevice(lastQuery: number, ...ips: Array<[ip: string, name: string | null, lastSeen: number]>) {
  return {
    id: 1,
    hwaddr: '00:00:5e:00:53:01',
    firstSeen: 0,
    lastQuery,
    numQueries: 1,
    ips: ips.map(([ip, name, lastSeen]) => ({ ip, name, lastSeen })),
  } as NetworkDevicesDto['devices'][number];
}

test('Pi-hole: one device keeps all its current addresses', () => {
  const day = 24 * 3600;
  const devices = [
    piholeDevice(NOW_S - 60, ['192.0.2.1', null, NOW_S], ['2001:db8::1', 'laptop', NOW_S], ['192.0.2.9', 'old', NOW_S - day - 1]),
    // Had 192.0.2.1 before the laptop did.
    piholeDevice(NOW_S - 30, ['192.0.2.1', 'phone', NOW_S - 500], ['192.0.2.2', 'phone', NOW_S]),
    piholeDevice(0, ['192.0.2.3', 'never-asked', NOW_S]),
    piholeDevice(NOW_S, ['127.0.0.1', 'localhost', NOW_S]),
  ];
  const clients = [
    { ip: '192.0.2.2', name: 'phone', count: 5 },
    { ip: '192.0.2.4', name: null, count: 1 },
  ];
  assert.deepEqual(fromPihole({ devices }, { clients }), [
    { name: 'phone', addresses: ['192.0.2.2'], lastQueryAt: (NOW_S - 30) * 1000 },
    { name: 'laptop', addresses: ['192.0.2.1', '2001:db8::1'], lastQueryAt: (NOW_S - 60) * 1000 },
    { name: '192.0.2.4', addresses: ['192.0.2.4'], lastQueryAt: null },
  ]);
});

test('AdGuard Home: devices come from the statistics and the log, names from its client list', () => {
  const time = '2026-12-23T10:00:00.123456789Z';
  const stats = { top_clients: [{ '192.0.2.1': 9 }, { 'my-phone': 3 }, { '127.0.0.1': 2 }] } as unknown as StatsDto;
  const log = {
    oldest: '',
    data: [
      { time, client: '192.0.2.2', client_info: { name: '' } },
      { time: '2026-12-23T09:00:00Z', client: '192.0.2.2' },
      { time, client: '2001:db8::5' },
    ],
  } as unknown as QueryLogDto;
  const list: ClientsDto = {
    auto_clients: [
      { ip: '192.0.2.1', name: 'tv', source: 'ARP' },
      { ip: '192.0.2.7', name: 'never-asked', source: 'etc/hosts' },
    ],
    clients: [{ name: 'Kids Tablet', ids: ['192.0.2.2', '2001:DB8::5', '00:00:5e:00:53:01'] }],
  };
  assert.deepEqual(fromAdguard(stats, log, list), [
    { name: 'Kids Tablet', addresses: ['192.0.2.2', '2001:db8::5'], lastQueryAt: Date.parse(time) },
    { name: 'tv', addresses: ['192.0.2.1'], lastQueryAt: null },
  ]);
  const empty = fromAdguard({} as StatsDto, { oldest: '', data: [] }, { auto_clients: null, clients: null });
  assert.deepEqual(empty, []);
});

test('finds this phone among the devices, and joins its addresses', () => {
  const tv: NetworkDevice = { name: 'tv', addresses: ['192.0.2.1'], lastQueryAt: 5 };
  const pixel: NetworkDevice = { name: 'pixel', addresses: ['192.0.2.2', '2001:db8::2'], lastQueryAt: 7 };
  assert.deepEqual(findPhone([tv, pixel], ['192.0.2.2', '2001:db8:0:0:0:0:0:3']), {
    phone: { name: 'pixel', addresses: ['192.0.2.2', '2001:db8::3', '2001:db8::2'], lastQueryAt: 7 },
    seen: true,
    others: [tv],
  });
  assert.deepEqual(findPhone([tv], ['100.64.0.1']), {
    phone: { name: 'This phone', addresses: ['100.64.0.1'], lastQueryAt: null },
    seen: false,
    others: [tv],
  });
});

test('says when a device was last active', () => {
  const now = 1_800_000_000_000;
  const ago = (minutes: number) => describeLastQuery(now - minutes * 60_000, now);
  assert.equal(describeLastQuery(null, now), 'Last use unknown');
  // The clocks are only roughly aligned, so a time just ahead still means now.
  assert.equal(ago(-0.05), 'Active just now');
  assert.equal(ago(5), 'Active 5 min ago');
  assert.equal(ago(119), 'Active 1 h ago');
  assert.equal(ago(24 * 60), 'Active 1 day ago');
  assert.equal(ago(72 * 60), 'Active 3 days ago');
});
