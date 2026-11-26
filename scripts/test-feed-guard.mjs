// Run: node scripts/test-feed-guard.mjs   (Node >= 22.18 strips TS types natively)
import assert from 'node:assert/strict';
import { validateFeedUrl, isPrivateIPv4, isPrivateIPv6, hostResolvesPublic } from '../functions/api/_feedGuard.ts';

const blocked = [
  'http://192.168.1.1/f', 'http://127.0.0.1/', 'http://127.1/', 'http://127.0x0.0x1/', 'http://0xC0.0xA8.0.1/', 'http://127.0.0.01/',
  'http://2130706433/', 'http://0x7f000001/', 'http://017700000001/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
  'http://[0:0:0:0:0:ffff:7f00:1]/', 'http://[fd00::1]/', 'http://localhost/', 'http://a.localhost/', 'http://x.internal/',
  'http://example.com:8080/', 'http://example.com:22/', 'http://1.2.3.4/', 'http://10.1.2.3.4/', 'http://example.123/',
];
for (const u of blocked) assert.ok(validateFeedUrl(u).error, `should block ${u}`);
for (const u of ['file:///etc/passwd', 'ftp://example.com/', 'http://u:p@example.com/', 'javascript:alert(1)', '', null])
  assert.ok(validateFeedUrl(u).error, `should reject ${u}`);
for (const u of ['https://hnrss.org/frontpage', 'http://example.com/feed.xml', 'https://a-b.example.co.uk:443/x?y=1'])
  assert.ok(validateFeedUrl(u).url, `should allow ${u}`);

for (const ip of ['0.0.0.0', '10.0.0.1', '100.64.0.1', '100.127.255.255', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.0.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255'])
  assert.ok(isPrivateIPv4(ip), ip);
for (const ip of ['1.1.1.1', '8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '169.253.0.1'])
  assert.ok(!isPrivateIPv4(ip), ip);
for (const ip of ['::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'garbage'])
  assert.ok(isPrivateIPv6(ip), ip);
for (const ip of ['2606:4700:4700::1111', '2a00:1450:4009:81f::200e'])
  assert.ok(!isPrivateIPv6(ip), ip);

// DoH logic with a stub
const stub = (a, aaaa, status = 0) => async (url) => {
  const type = new URL(url).searchParams.get('type');
  const data = type === 'A' ? a : aaaa;
  return new Response(JSON.stringify({ Status: status, Answer: data.map((d) => ({ type: type === 'A' ? 1 : 28, data: d })) }), { status: 200 });
};
assert.equal(await hostResolvesPublic('x.example.com', stub(['93.184.216.34'], ['2606:2800::1'])), true);
assert.equal(await hostResolvesPublic('x.example.com', stub(['169.254.169.254'], [])), false);
assert.equal(await hostResolvesPublic('x.example.com', stub(['93.184.216.34'], ['::ffff:10.0.0.1'])), false);
assert.equal(await hostResolvesPublic('x.example.com', stub([], [])), false);
assert.equal(await hostResolvesPublic('x.example.com', async () => new Response('', { status: 500 })), false);
assert.equal(await hostResolvesPublic('x.example.com', async () => { throw new Error('net'); }), false);

// Live DoH (skipped when offline)
try {
  assert.equal(await hostResolvesPublic('hnrss.org'), true);
  assert.equal(await hostResolvesPublic('127.0.0.1.nip.io'), false);
  console.log('live DoH ok');
} catch (e) { console.log('live DoH skipped/failed:', e.message); }
console.log('feed guard tests passed');
