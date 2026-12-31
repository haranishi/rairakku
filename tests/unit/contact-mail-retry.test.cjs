// 通知メールのやり直しと、設定が欠けたときの記録。送信先は記録だけの差し替えで、Brevo へは接続しない。
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createClient } = require('@libsql/client');
let api, notify, schema;
before(async () => {
  api = await import('../../server/contact.mjs');
  notify = await import('../../server/notify.mjs');
  schema = await readFile(new URL('../../migrations/001_contact_submissions.sql', 'file://' + __filename), 'utf8');
});

// 資格情報はすべて、動かないダミー。
const origin = 'https://contact.example.invalid';
const env = (extra = {}) => ({
  CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: origin, TURSO_DATABASE_URL: 'libsql://fixture.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token',
  TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret',
  CONTACT_NOTIFY_FROM: 'owner@example.invalid', CONTACT_NOTIFY_TO: 'owner@example.invalid', BREVO_API_KEY: 'fixture-not-a-key', ...extra,
});
const payload = () => ({
  id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-challenge',
  answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 },
  contact: { name: 'Test', email: 'test@example.invalid', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' },
});
const request = body => new Request(origin + '/api/contact', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const timeout = (name = 'TimeoutError') => Object.assign(new Error('private upstream detail'), { name });

// 届いた数を数える Brevo の代役。同じ idempotencyKey の2回目は、受け取っても配達しない。
// outcomes は届け先ごとの1回目・2回目の応答。'lost' は、受け取ったのに応答だけが失われた場合。
function brevo(outcomes) {
  const calls = [], delivered = new Map(), attempts = {};
  const accept = message => { if (!delivered.has(message.headers.idempotencyKey)) delivered.set(message.headers.idempotencyKey, message); };
  const fetcher = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('api.brevo.com')) return Response.json({ success: true, hostname: 'contact.example.invalid', action: 'contact' });
    const message = JSON.parse(init.body);
    const part = message.to[0].email === 'owner@example.invalid' ? 'notify' : 'auto_reply';
    calls.push({ part, message, signal: init.signal });
    attempts[part] = (attempts[part] || 0) + 1;
    const outcome = outcomes[attempts[part] - 1] ?? 201;
    if (outcome instanceof Error) throw outcome;
    if (outcome === 'lost') { accept(message); throw timeout(); }
    if (outcome === 'lost-502') { accept(message); return new Response('upstream detail', { status: 502 }); }
    if (outcome < 300) accept(message);
    return new Response('{}', { status: outcome });
  };
  return { fetcher, calls, delivered: () => [...delivered.values()], keys: part => calls.filter(call => call.part === part).map(call => call.message.headers.idempotencyKey) };
}
const both = { notify: true, autoReply: true, reasons: [] };
const config = { from: 'owner@example.invalid', to: 'owner@example.invalid', key: 'fixture-not-a-key' };
const send = (service, plan = both) => notify.notifySubmission(config, api.normalizeSubmission(payload()), service.fetcher, plan);
// やり直しの前の待ちは、秒数だけ記録して先へ進める。
function skipPauses(t) {
  const pauses = [];
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { pauses.push(ms); callback(); });
  return pauses;
}

test('時間切れ・429・5xx は1回だけやり直し、届いたら成功にする', async t => {
  const pauses = skipPauses(t);
  for (const first of [timeout(), timeout('AbortError'), 429, 500, 502, 503, 504]) {
    const service = brevo([first, 201]);
    assert.deepEqual(await send(service), { sent: ['notify', 'auto_reply'], failed: [], skipped: [] }, String(first));
    assert.equal(service.calls.length, 4, '通知と自動返信を2回ずつ');
    assert.equal(service.delivered().length, 2);
  }
  assert.ok(pauses.every(ms => ms > 0 && ms <= 1000), '429・5xx は短く待ってからやり直す');
  assert.equal(pauses.length, 5 * 2, '時間切れは、もう待っているのですぐやり直す');
});

test('2回目も届かなければ、そこで止めて記録に残す（3回目は送らない）', async t => {
  skipPauses(t);
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  for (const outcomes of [[503, 503], [429, 500], [timeout(), timeout()], [timeout(), 400], [500, new Error('private upstream detail')]]) {
    const service = brevo(outcomes);
    assert.deepEqual(await send(service), { sent: [], failed: ['notify', 'auto_reply'], skipped: [] });
    assert.equal(service.calls.length, 4);
    assert.deepEqual(JSON.parse(logs.pop()), { event: 'notify_failed', parts: ['notify', 'auto_reply'] });
  }
  assert.equal(logs.length, 0);
});

test('やり直しても変わらない失敗（ほかの4xx・通信の失敗）は、やり直さない', async t => {
  skipPauses(t);
  t.mock.method(console, 'error', () => {});
  for (const first of [400, 401, 402, 403, 404, 422, new Error('private upstream detail'), new TypeError('fetch failed')]) {
    const service = brevo([first, 201]);
    assert.deepEqual((await send(service)).failed, ['notify', 'auto_reply'], String(first));
    assert.equal(service.calls.length, 2, String(first));
  }
});

test('受け取られたのに応答だけ失われても、同じ鍵でやり直すので二重に届かない', async t => {
  skipPauses(t);
  for (const lost of ['lost', 'lost-502']) {
    const service = brevo([lost, 201]);
    assert.deepEqual((await send(service)).sent, ['notify', 'auto_reply']);
    assert.equal(service.calls.length, 4);
    assert.equal(service.delivered().length, 2, '通知1通と自動返信1通だけ');
    for (const part of ['notify', 'auto_reply']) {
      const [first, second] = service.keys(part);
      assert.match(first, /^[0-9a-f-]{36}$/);
      assert.equal(second, first, 'やり直しは同じ鍵');
    }
  }
});

test('鍵は1通ごとに違い、別の受付・別の宛先のメールを重複と取り違えない', async () => {
  const service = brevo([]);
  await send(service); await send(service);
  const keys = service.calls.map(call => call.message.headers.idempotencyKey);
  assert.equal(new Set(keys).size, 4);
  assert.equal(service.delivered().length, 4);
  for (const { message } of service.calls) assert.deepEqual(Object.keys(message.headers), ['idempotencyKey']);
});

test('1回ごとに5秒で打ち切る', async t => {
  skipPauses(t);
  const limits = [], signals = [];
  t.mock.method(AbortSignal, 'timeout', ms => { limits.push(ms); const { signal } = new AbortController(); signals.push(signal); return signal; });
  const service = brevo([503, 201]);
  await send(service);
  assert.deepEqual(limits, [5000, 5000, 5000, 5000]);
  assert.deepEqual(new Set(service.calls.map(call => call.signal)), new Set(signals), 'やり直しは新しい時計で測る');
});

async function receiver(t, service) {
  const client = createClient({ url: ':memory:' });
  await client.executeMultiple(schema);
  t.after(() => client.close());
  return { fetch: service.fetcher, createClient: () => ({ batch: (...args) => client.batch(...args), close() {} }) };
}

test('受付の流れでも1回やり直し、同じ内容の再送では送らない', async t => {
  skipPauses(t);
  const service = brevo(['lost', 201]), deps = await receiver(t, service), body = payload();
  assert.equal((await api.handleContact({ request: request(body), env: env() }, deps)).status, 201);
  assert.equal(service.calls.length, 4);
  assert.equal(service.delivered().length, 2);
  assert.equal((await api.handleContact({ request: request(body), env: env() }, deps)).status, 200);
  assert.equal(service.calls.length, 4, '再送では1通も送らない');
});

test('メール設定が欠けたまま受け付けたら、足りない設定の名前だけを記録に残す', async t => {
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  const names = ['CONTACT_NOTIFY_FROM', 'CONTACT_NOTIFY_TO', 'BREVO_API_KEY'];
  const broken = [
    ...names.map(name => [{ [name]: undefined }, [name]]),
    [Object.fromEntries(names.map(name => [name, ''])), names],
    [{ CONTACT_NOTIFY_TO: 'not-an-email' }, ['CONTACT_NOTIFY_TO']],
  ];
  for (const [extra, missing] of broken) {
    const service = brevo([]), deps = await receiver(t, service), body = payload();
    assert.equal((await api.handleContact({ request: request(body), env: env(extra) }, deps)).status, 201, '受付は止めない');
    assert.equal(service.calls.length, 0);
    assert.deepEqual(logs.splice(0).map(line => JSON.parse(line)), [{ event: 'mail_unconfigured', missing }], '名前だけで、値も相談の中身も出さない');
    assert.equal((await api.handleContact({ request: request(body), env: env(extra) }, deps)).status, 200);
    assert.deepEqual(logs.splice(0), [], '再送では残さない');
  }
  const service = brevo([]);
  assert.equal((await api.handleContact({ request: request(payload()), env: env() }, await receiver(t, service))).status, 201);
  assert.deepEqual(logs, [], '設定がそろっていれば残さない');
});
