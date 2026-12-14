/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { readPhoneNetworkFrom } from './phoneNetwork';

const reporting = (info: unknown) => ({ getNetworkInfo: async () => info });

async function network(info: Record<string, unknown>) {
  const result = await readPhoneNetworkFrom(reporting(info));
  assert.equal(result.status, 'ok');
  return (result as Extract<typeof result, { status: 'ok' }>).network;
}

test('keeps the addresses a DNS server would see', async () => {
  const { addresses, dnsServers } = await network({
    dnsServers: ['192.168.1.10', 'fe80::1%wlan0'],
    addresses: ['fe80::a1b2:c3ff:fed4:e5f6%wlan0', '192.168.1.42', '2001:db8::42', '127.0.0.1', '169.254.3.4'],
  });
  assert.deepEqual(addresses, ['192.168.1.42', '2001:db8::42']);
  // A link-local DNS server is real (routers often advertise one), so it stays.
  assert.deepEqual(dnsServers, ['192.168.1.10', 'fe80::1']);
});

test('tells the Private DNS settings apart', async () => {
  const mode = async (privateDnsActive: unknown, privateDnsServerName: unknown) =>
    (await network({ privateDnsActive, privateDnsServerName })).privateDns;
  assert.deepEqual(await mode(true, 'dns.example.com'), { mode: 'server', hostname: 'dns.example.com' });
  assert.deepEqual(await mode(true, null), { mode: 'automatic' });
  assert.deepEqual(await mode(false, null), { mode: 'off' });
  assert.deepEqual(await mode(null, null), { mode: 'unknown' });
});

test('missing or odd values give empty lists, not errors', async () => {
  assert.deepEqual(await network({ dnsServers: null, addresses: [1, '', null] }), {
    dnsServers: [],
    addresses: [],
    privateDns: { mode: 'unknown' },
  });
});

test('says why there is nothing to show', async () => {
  assert.deepEqual(await readPhoneNetworkFrom(null), { status: 'unsupported' });
  assert.deepEqual(await readPhoneNetworkFrom(reporting(null)), { status: 'offline' });
  const failing = { getNetworkInfo: () => Promise.reject(new Error('SecurityException')) };
  assert.deepEqual(await readPhoneNetworkFrom(failing), { status: 'failed' });
});
