const { test, beforeEach, afterEach, before } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

// 100日チャレンジを rairakku.com/100days/ の下に出す中継（server/hundred-days-proxy.mjs）。
// 仕様 → requirements/REQ-100days-mount-2026-10_設計.md §2・タスクとテスト §2。偽の fetch で、送る要求と返す応答を照合する。
const root = path.resolve(__dirname, '../..');
const ORIGIN = 'https://hundred-days.pages.dev';
const ENV = { HUNDRED_DAYS_ORIGIN: ORIGIN };
const realFetch = globalThis.fetch;
const calls = [];
let proxy;

before(async () => { proxy = await import('../../server/hundred-days-proxy.mjs'); });
beforeEach(() => { calls.length = 0; });
afterEach(() => { globalThis.fetch = realFetch; });

const stub = respond => { globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return respond(String(url), init); }; };
const ctx = (url, { method = 'GET', headers = {}, env = ENV } = {}) => ({
  request: new Request(url, { method, headers }),
  env,
  next: async () => new Response('NEXT'),
});

test('U-P1 /100days/ と深いパスが、行き先の同じパスへ。クエリもそのまま', async () => {
  stub(() => new Response('ok'));
  await proxy.handlePages(ctx('https://rairakku.com/100days/'));
  await proxy.handlePages(ctx('https://rairakku.com/100days/day-001-focus-timer/?a=1&b=%E3%81%82'));
  assert.deepEqual(calls.map(call => call.url), [`${ORIGIN}/`, `${ORIGIN}/day-001-focus-timer/?a=1&b=%E3%81%82`]);
});

test('U-P2 /100days（スラッシュなし）は 301 で /100days/ へ。クエリは残り、行き先へは行かない', async () => {
  stub(() => new Response('should not be called'));
  const response = await proxy.handlePages(ctx('https://rairakku.com/100days?utm_source=x'));
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), '/100days/?utm_source=x');
  assert.equal(calls.length, 0);
});

test('U-P3 GET・HEAD 以外は405と Allow（ページもAPIも）。行き先へは行かない', async () => {
  stub(() => new Response('should not be called'));
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const page = await proxy.handlePages(ctx('https://rairakku.com/100days/x/', { method }));
    const api = await proxy.handleDayApi(ctx('https://rairakku.com/api/day-023/trend', { method }));
    for (const response of [page, api]) {
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get('allow'), 'GET, HEAD');
    }
  }
  assert.equal(calls.length, 0);
});

test('U-P4 区切りの偽装・制御文字を含むパスは400。行き先のホストを変える要求は作らない', async () => {
  stub(() => new Response('should not be called'));
  for (const url of [
    'https://rairakku.com/100days//evil.example/x',
    'https://rairakku.com/100days/a%2fb',
    'https://rairakku.com/100days/a%5Cb',
    'https://rairakku.com/100days/%00',
    'https://rairakku.com/100days/a%2e/b',
  ]) {
    const response = await proxy.handlePages(ctx(url));
    assert.equal(response.status, 400, url);
  }
  assert.equal(calls.length, 0);
  assert.equal(proxy.isSafeRest('/../x'), false);
  assert.equal(proxy.isSafeRest('/a/./b'), false);
  assert.equal(proxy.isSafeRest('x'), false);
  assert.equal(proxy.isSafeRest(''), true);
  assert.equal(proxy.isSafeRest('/day-001-focus-timer/%E3%81%82.png'), true);
});

test('U-P5 Range・If-None-Match などは送り、Cookie・Authorization は送らない', async () => {
  stub(() => new Response('ok'));
  await proxy.handlePages(ctx('https://rairakku.com/100days/day-064-x/demo.mp4', { headers: {
    range: 'bytes=0-99',
    'if-none-match': '"abc"',
    'accept-language': 'ja',
    cookie: 'session=secret',
    authorization: 'Bearer secret',
  } }));
  const sent = calls[0].init.headers;
  assert.equal(sent.get('range'), 'bytes=0-99');
  assert.equal(sent.get('if-none-match'), '"abc"');
  assert.equal(sent.get('accept-language'), 'ja');
  assert.equal(sent.get('cookie'), null);
  assert.equal(sent.get('authorization'), null);
  assert.equal(sent.get('x-via-rairakku'), '1');
  assert.equal(calls[0].init.redirect, 'manual');
});

test('U-P6 206・304・404 は、状態も本文もそのまま。HEAD は本文なし', async () => {
  stub((url, init) => {
    if (url.endsWith('/video.mp4')) return new Response('abc', { status: 206, headers: { 'content-range': 'bytes 0-2/10', 'accept-ranges': 'bytes' } });
    if (url.endsWith('/etag')) return new Response(null, { status: 304 });
    if (url.endsWith('/head')) return new Response('行き先が本文を付けても捨てる', { status: 200, headers: { 'content-length': '5' } });
    return new Response('not found', { status: 404 });
  });
  const partial = await proxy.handlePages(ctx('https://rairakku.com/100days/video.mp4'));
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 0-2/10');
  assert.equal(await partial.text(), 'abc');
  assert.equal((await proxy.handlePages(ctx('https://rairakku.com/100days/etag'))).status, 304);
  const missing = await proxy.handlePages(ctx('https://rairakku.com/100days/nothing'));
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'not found');
  const head = await proxy.handlePages(ctx('https://rairakku.com/100days/head', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(calls.at(-1).init.method, 'HEAD');
  assert.equal(await head.text(), '');
});

test('U-P7 Location を見えているURLの形に直す。外部URLはそのまま', async () => {
  const locations = {
    '/a': '/day-001-focus-timer/',
    '/b': `${ORIGIN}/privacy?x=1#top`,
    '/c': 'https://example.com/elsewhere',
    '/d': '//cdn.example/x',
    '/e': 'child/',
  };
  stub(url => new Response(null, { status: 308, headers: { location: locations[new URL(url).pathname] } }));
  const get = async p => (await proxy.handlePages(ctx(`https://rairakku.com/100days${p}`))).headers.get('location');
  assert.equal(await get('/a'), '/100days/day-001-focus-timer/');
  assert.equal(await get('/b'), 'https://rairakku.com/100days/privacy?x=1#top');
  assert.equal(await get('/c'), 'https://example.com/elsewhere');
  assert.equal(await get('/d'), '//cdn.example/x');
  assert.equal(await get('/e'), 'child/');
});

test('U-P8 Set-Cookie は捨て、CSP などはそのまま。印を付ける', async () => {
  stub(() => new Response('<p>x</p>', { headers: {
    'set-cookie': 'a=b; Path=/',
    'content-security-policy': "default-src 'self'",
    'cache-control': 'public, max-age=0, must-revalidate',
    'content-type': 'text/html; charset=utf-8',
  } }));
  const response = await proxy.handlePages(ctx('https://rairakku.com/100days/day-001-focus-timer/'));
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'");
  assert.equal(response.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  assert.equal(response.headers.get('x-100days-proxy'), '1');
});

test('U-P9 行き先に届かないときは502（no-store）。時間切れは504', async () => {
  globalThis.fetch = async () => { throw new TypeError('network'); };
  const failed = await proxy.handlePages(ctx('https://rairakku.com/100days/'));
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  globalThis.fetch = async () => { const error = new Error('aborted'); error.name = 'AbortError'; throw error; };
  assert.equal((await proxy.handlePages(ctx('https://rairakku.com/100days/'))).status, 504);
});

test('U-P10 /api/day-NNN/ だけ中継し（noindex）、ほかの /api/* は next()', async () => {
  stub(() => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
  const relayed = await proxy.handleDayApi(ctx('https://rairakku.com/api/day-023/trend?q=a'));
  assert.equal(calls[0].url, `${ORIGIN}/api/day-023/trend?q=a`);
  assert.equal(relayed.headers.get('x-robots-tag'), 'noindex');
  assert.equal(await relayed.text(), '{"ok":true}');
  calls.length = 0;
  for (const p of ['/api/contact', '/api/runtime', '/api/day-23/x', '/api/day-0230/x', '/api/day-023', '/api/other']) {
    assert.equal(await (await proxy.handleDayApi(ctx(`https://rairakku.com${p}`))).text(), 'NEXT', p);
  }
  assert.equal(calls.length, 0);
});

test('U-P11 行き先の設定: https 以外・パスつきは502。未設定なら既定。ループバックの http は許す', async () => {
  stub(() => new Response('ok'));
  for (const bad of ['http://hundred-days.pages.dev', 'https://hundred-days.pages.dev/sub', 'ftp://x', 'not a url', 'https://user:pw@hundred-days.pages.dev']) {
    assert.equal((await proxy.handlePages(ctx('https://rairakku.com/100days/', { env: { HUNDRED_DAYS_ORIGIN: bad } }))).status, 502, bad);
  }
  assert.equal(calls.length, 0);
  await proxy.handlePages(ctx('https://rairakku.com/100days/x', { env: {} }));
  assert.equal(calls[0].url, 'https://hundred-days.pages.dev/x');
  await proxy.handlePages(ctx('https://rairakku.com/100days/x', { env: { HUNDRED_DAYS_ORIGIN: 'http://127.0.0.1:8790' } }));
  assert.equal(calls[1].url, 'http://127.0.0.1:8790/x');
  assert.equal(proxy.resolveOrigin({ HUNDRED_DAYS_ORIGIN: 'http://example.com' }), null);
});

test('U-P13 返事が来たら時計を止める（動画のような長い本文を、途中で切らない）', async () => {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const set = [];
  const cleared = [];
  globalThis.setTimeout = (fn, ms) => { const handle = realSet(() => {}, 0); set.push({ handle, ms }); return handle; };
  globalThis.clearTimeout = handle => { cleared.push(handle); realClear(handle); };
  try {
    stub(() => new Response('ok'));
    await proxy.handlePages(ctx('https://rairakku.com/100days/'));
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  assert.equal(set.length, 1);
  assert.equal(set[0].ms, 25000);
  assert.deepEqual(cleared, [set[0].handle]);
});

test('U-P14 APIは長く待つ（Day023は初回の計算に約24秒）。ページより短くしない', async () => {
  const realSet = globalThis.setTimeout;
  const waits = [];
  globalThis.setTimeout = (fn, ms) => { waits.push(ms); return realSet(() => {}, 0); };
  try {
    stub(() => new Response('ok'));
    await proxy.handlePages(ctx('https://rairakku.com/100days/'));
    await proxy.handleDayApi(ctx('https://rairakku.com/api/day-023/trend?q=a'));
  } finally {
    globalThis.setTimeout = realSet;
  }
  assert.equal(waits.length, 2);
  assert.ok(waits[1] >= 60000 && waits[1] > waits[0], `ページ ${waits[0]}ms・API ${waits[1]}ms`);
});

test('U-P12 配線: _routes.json・関数のファイル・wrangler の変数が揃っている', () => {
  const routes = JSON.parse(readFileSync(path.join(root, 'cloudflare/_routes.json'), 'utf8'));
  for (const route of ['/api/*', '/100days', '/100days/*']) assert.ok(routes.include.includes(route), `_routes.json の include に ${route} が無い`);
  for (const [file, handler] of [['functions/100days/[[path]].js', 'handlePages'], ['functions/api/[[path]].js', 'handleDayApi']]) {
    assert.ok(existsSync(path.join(root, file)), `${file} が無い`);
    const source = readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /export const onRequest = /);
    assert.ok(source.includes(handler) && source.includes('server/hundred-days-proxy.mjs'), `${file} が ${handler} を呼んでいない`);
  }
  const wrangler = readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8');
  const origins = [...wrangler.matchAll(/"HUNDRED_DAYS_ORIGIN":\s*"([^"]+)"/g)].map(match => match[1]);
  assert.ok(origins.length >= 3, `HUNDRED_DAYS_ORIGIN が top・preview・production の3か所に要る（${origins.length}件）`);
  for (const origin of origins) assert.equal(proxy.resolveOrigin({ HUNDRED_DAYS_ORIGIN: origin }), origin);
});
