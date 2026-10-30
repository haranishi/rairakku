const assert = require('node:assert/strict');
const { createHash, createHmac } = require('node:crypto');
const { test } = require('node:test');
const crypto = require('node:crypto').webcrypto;
if (!globalThis.crypto) globalThis.crypto = crypto;
const FIXTURE_KEY = 'test-only-proxy-secret-with-at-least-32-characters';
const env = { HUNDRED_DAYS_API_PROXY_SECRET: FIXTURE_KEY };
const source = 'https://rairakku.com/api/day-030/windy?status=1';
const target = 'https://hundred-days.pages.dev/api/day-030/windy?status=1';

test('署名は接続元IPのハッシュ・時刻・メソッド・パス・クエリに結びつく', async () => {
  const { createClientProof } = await import('../../server/hundred-days-client.mjs');
  const request = new Request(source, { headers: { 'cf-connecting-ip': '203.0.113.7' } });
  const proof = await createClientProof(request, env, target, 1_800_000_000_000);
  const id = createHash('sha256').update('203.0.113.7').digest('hex');
  assert.equal(proof['x-hundred-client'], id);
  const message = JSON.stringify(['hundred-days-api-v1', '1800000000', id, 'GET', '/api/day-030/windy?status=1']);
  assert.equal(proof['x-hundred-signature'], createHmac('sha256', env.HUNDRED_DAYS_API_PROXY_SECRET).update(message).digest('hex'));
  assert.ok(!JSON.stringify(proof).includes('203.0.113.7'));
  assert.ok(!JSON.stringify(proof).includes(env.HUNDRED_DAYS_API_PROXY_SECRET));
  const changed = await createClientProof(request, env, target + '&id=4', 1_800_000_000_000);
  assert.notEqual(changed['x-hundred-signature'], proof['x-hundred-signature']);
});
test('X-Forwarded-For・利用者が持ち込んだ識別ヘッダーを身元に使わない', async () => {
  const { createClientProof } = await import('../../server/hundred-days-client.mjs');
  const a = new Request(source, { headers: { 'cf-connecting-ip': '2001:DB8::7' } });
  const b = new Request(source, { headers: { 'cf-connecting-ip': '2001:db8::7', 'x-forwarded-for': '192.0.2.9', 'x-hundred-client': 'fake' } });
  assert.deepEqual(await createClientProof(a, env, target, 1_800_000_000_000), await createClientProof(b, env, target, 1_800_000_000_000));
});
test('別の利用者は別の識別になり、別ゾーンWorker・IP欠落・短いキーは署名しない', async () => {
  const { createClientProof } = await import('../../server/hundred-days-client.mjs');
  const request = ip => new Request(source, { headers: ip ? { 'cf-connecting-ip': ip } : {} });
  const a = await createClientProof(request('203.0.113.7'), env, target);
  const b = await createClientProof(request('203.0.113.8'), env, target);
  assert.notEqual(a['x-hundred-client'], b['x-hundred-client']);
  for (const ip of [undefined, '2a06:98c0:3600::103']) await assert.rejects(createClientProof(request(ip), env, target));
  await assert.rejects(createClientProof(request('203.0.113.7'), { HUNDRED_DAYS_API_PROXY_SECRET: 'short' }, target));
  assert.equal(await createClientProof(request('203.0.113.7'), {}, target), null);
});
test('APIのブラウザ判定は同一オリジンだけを受ける', async () => {
  const { apiBrowserAllowed } = await import('../../server/hundred-days-client.mjs');
  for (const headers of [{}, { origin: 'https://rairakku.com' }, { 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-site': 'none' }]) {
    assert.equal(apiBrowserAllowed(new Request(source, { headers })), true);
  }
  for (const headers of [{ origin: 'https://other.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
    assert.equal(apiBrowserAllowed(new Request(source, { headers })), false);
  }
});
test('実際のAPI中継が署名を付け、Cookie・Authorization・偽の識別を送らない', async () => {
  const { handleDayApi } = await import('../../server/hundred-days-proxy.mjs');
  const original = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async (url, options) => { forwarded = { url, options }; return Response.json({ configured: true }); };
  try {
    const request = new Request(source, { headers: { 'cf-connecting-ip': '203.0.113.7', cookie: 'private', authorization: 'private',
      'x-hundred-client': 'forged', 'x-hundred-time': '0', 'x-hundred-signature': 'forged' } });
    assert.equal((await handleDayApi({ request, env })).status, 200);
    assert.equal(forwarded.options.headers.get('cookie'), null);
    assert.equal(forwarded.options.headers.get('authorization'), null);
    assert.equal(forwarded.options.headers.get('x-hundred-client'), createHash('sha256').update('203.0.113.7').digest('hex'));
    assert.match(forwarded.options.headers.get('x-hundred-signature'), /^[a-f0-9]{64}$/);
  } finally { globalThis.fetch = original; }
});
test('別サイト発・長大なURL・署名不能は中継先にアクセスしない', async () => {
  const { handleDayApi } = await import('../../server/hundred-days-proxy.mjs');
  const original = globalThis.fetch;
  let count = 0;
  globalThis.fetch = async () => { count++; return new Response('unexpected'); };
  try {
    for (const headers of [{ origin: 'https://other.example' }, { 'sec-fetch-site': 'cross-site' }]) {
      assert.equal((await handleDayApi({ request: new Request(source, { headers }), env })).status, 403);
    }
    assert.equal((await handleDayApi({ request: new Request(source + '&q=' + 'a'.repeat(8200)), env })).status, 414);
    assert.equal((await handleDayApi({ request: new Request(source), env })).status, 503);
    assert.equal(count, 0);
  } finally { globalThis.fetch = original; }
});
test('ページ・動画の中継には利用者識別を付けない', async () => {
  const { handlePages } = await import('../../server/hundred-days-proxy.mjs');
  const original = globalThis.fetch;
  let headers;
  globalThis.fetch = async (_url, options) => { headers = options.headers; return new Response('page'); };
  try {
    assert.equal((await handlePages({ request: new Request('https://rairakku.com/100days/day-080-fifth-prince/'), env })).status, 200);
    assert.equal(headers.get('x-hundred-client'), null);
    assert.equal(headers.get('x-hundred-signature'), null);
  } finally { globalThis.fetch = original; }
});
