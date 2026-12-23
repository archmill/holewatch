import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PhoneNetwork } from './phoneNetwork';
import { checkSetup, describeProblem, type SetupFacts, type SetupProblem } from './troubleshootChecks';

const settings = { logsQueries: true, logsDomains: true, logsDevices: true, clockOffsetMs: 0 };
const phone: PhoneNetwork = {
  dnsServers: ['192.0.2.53'],
  addresses: ['192.0.2.1'],
  privateDns: { mode: 'automatic' },
};
const good: SetupFacts = {
  settings,
  blockingEnabled: true,
  deviceSeen: true,
  phone,
  serverUrls: ['http://192.0.2.53:8080'],
};
const codes = (facts: Partial<SetupFacts>) => checkSetup({ ...good, ...facts }).map((p) => p.code);

test('a good setup has nothing to report', () => {
  assert.deepEqual(codes({}), []);
});

test('server settings that hide what is needed stop the test', () => {
  assert.deepEqual(codes({ settings: { ...settings, logsQueries: false, logsDomains: false } }), ['log-off']);
  const hidden = checkSetup({ ...good, settings: { ...settings, logsDomains: false, logsDevices: false } });
  assert.deepEqual(hidden, [
    { code: 'domains-hidden', stops: true },
    { code: 'devices-hidden', stops: true },
  ]);
});

test('paused blocking and an unseen device are worth a look', () => {
  assert.deepEqual(codes({ blockingEnabled: false, deviceSeen: false }), ['blocking-paused', 'not-seen']);
});

test('a Private DNS server or another DNS server can bypass this one', () => {
  const problems = checkSetup({
    ...good,
    phone: {
      ...phone,
      dnsServers: ['192.0.2.53', '192.0.2.1', '2001:db8:0:0:0:0:0:53'],
      privateDns: { mode: 'server', hostname: 'dns.example.com' },
    },
    serverUrls: ['http://192.0.2.53', 'https://[2001:db8::53]:8443'],
  });
  assert.deepEqual(problems, [
    { code: 'private-dns', stops: false, hostname: 'dns.example.com' },
    { code: 'other-dns', stops: false, servers: ['192.0.2.1'] },
  ]);
});

test('says nothing about DNS servers it cannot compare', () => {
  assert.deepEqual(codes({ phone: undefined }), []);
  assert.deepEqual(codes({ serverUrls: ['http://pi.hole'], phone: { ...phone, dnsServers: ['192.0.2.1'] } }), []);
});

test('a warning names the servers it is about', () => {
  const privateDns: SetupProblem = { code: 'private-dns', stops: false, hostname: 'dns.example.com' };
  assert.match(describeProblem(privateDns), /dns\.example\.com/);
  const otherDns: SetupProblem = { code: 'other-dns', stops: false, servers: ['192.0.2.1', '192.0.2.2'] };
  assert.match(describeProblem(otherDns), /192\.0\.2\.1, 192\.0\.2\.2/);
});
