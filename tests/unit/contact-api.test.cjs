const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createClient } = require('@libsql/client');
let api, schema;
before(async () => {
  api = await import('../../server/contact.mjs');
  schema = await readFile(new URL('../../migrations/001_contact_submissions.sql', 'file://' + __filename), 'utf8');
});
// All credentials below are deliberately non-working fixtures, never real keys.
const origin = 'https://contact.example.invalid';
const env = () => ({ CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: origin, TURSO_DATABASE_URL: 'libsql://fixture.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token', TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret' });
const payload = () => ({ id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-challenge', answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: ' Test ', email: ' test@example.invalid ', company: '', url: 'https://example.invalid/?discard=yes#private', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } });
function request(body = payload(), options = {}) {
  return new Request(origin + '/api/contact', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...options.headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
const challenge = async () => Response.json({ success: true, hostname: 'contact.example.invalid', action: 'contact' });
async function database(t) {
  const client = createClient({ url: ':memory:' });
  await client.executeMultiple(schema);
  t.after(() => client.close());
  return client;
}
function dependencies(client, fetch = challenge) {
  return { fetch, createClient: () => ({ batch: (...args) => client.batch(...args), close() {} }) };
}
test('runtime only publishes readiness, public site key and policy version', async () => {
  const response = api.handleRuntime({ request: new Request(origin + '/api/runtime'), env: env() });
  assert.deepEqual(await response.json(), { mode: 'cloud', ready: true, mail: false, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
for (const key of Object.keys(env())) {
  test(`missing ${key} closes the receiver without network calls`, async () => {
    const settings = env(); delete settings[key];
    const response = await api.handleContact({ request: request(), env: settings });
    assert.equal(response.status, 503);
    const runtime = await api.handleRuntime({ request: new Request(origin + '/api/runtime'), env: settings }).json();
    assert.deepEqual(runtime, { mode: 'cloud', ready: false, mail: false });
  });
}
test('unapproved preview, insecure origins, public test keys and invalid DB URLs are disabled', () => {
  for (const url of ['http://contact.example.invalid', 'https://preview.example.invalid']) assert.equal(api.configuration(env(), new Request(url)), null);
  for (const url of ['http://fixture.turso.io', 'file:private.db', 'https://example.invalid', 'libsql://fixture.turso.io?auth=discard', 'https://fixture.turso.io/other', 'libsql://fixture.turso.io:1234', 'https://turso.io', 'https://fixture.turso.io.example.invalid', 'https://fixture-turso.io', 'libsql://fixture..turso.io', 'libsql://-fixture.turso.io', 'libsql://fixture-.turso.io', 'libsql://user:password@fixture.aws-ap-northeast-1.turso.io', 'libsql://fixture.aws-ap-northeast-1.turso.io#fragment']) assert.equal(api.configuration({ ...env(), TURSO_DATABASE_URL: url }, request()), null);
  for (const key of ['1x00000000000000000000AA', '', '<site-key>']) assert.equal(api.configuration({ ...env(), TURNSTILE_SITE_KEY: key }, request()), null);
});
test('legacy and regional Turso endpoints are accepted and normalized to HTTPS', () => {
  for (const host of ['fixture.turso.io', 'fixture.aws-ap-northeast-1.turso.io', 'fixture.aws-us-east-1.turso.io']) {
    for (const protocol of ['libsql:', 'https:']) {
      const config = api.configuration({ ...env(), TURSO_DATABASE_URL: `${protocol}//${host}` }, request());
      assert.equal(config?.url, `https://${host}`);
    }
  }
});
test('methods, CORS and content type are rejected without DB access', async () => {
  for (const method of ['GET', 'PUT', 'OPTIONS', 'DELETE']) {
    const response = await api.handleContact({ request: new Request(origin + '/api/contact', { method }), env: env() });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
  }
  for (const headers of [{ Origin: '' }, { Origin: 'https://other.example.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    const response = await api.handleContact({ request: request(payload(), { headers }), env: env() });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  assert.equal((await api.handleContact({ request: request('{}', { headers: { 'Content-Type': 'text/plain' } }), env: env() })).status, 415);
});
test('invalid and oversized JSON is bounded including streamed bodies', async () => {
  for (const [body, status] of [['{', 400], ['x'.repeat(32769), 413]]) {
    assert.equal((await api.handleContact({ request: request(body), env: env() })).status, status);
  }
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(20000)); controller.enqueue(new Uint8Array(20000)); controller.close(); } });
  await assert.rejects(api.readJSON(new Request(origin, { method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'application/json' } })), { status: 413 });
});
test('validation rejects malformed answers, contact fields, consent, policy and honeypot', async () => {
  const base = payload();
  for (const body of [null, [], {}, { ...base, id: '../escape' }, { ...base, website: 'bot' }, { ...base, consent: false }, { ...base, policyVersion: 'old' }, { ...base, answers: {} }, { ...base, contact: { ...base.contact, email: 'invalid' } }]) {
    assert.equal((await api.handleContact({ request: request(JSON.stringify(body)), env: env() })).status, 422);
  }
});
test('challenge is checked server-side; wrong host/action and expired tokens cannot write', async () => {
  for (const result of [{ success: false }, { success: true, hostname: 'evil.example.invalid', action: 'contact' }, { success: true, hostname: 'contact.example.invalid', action: 'other' }]) {
    const response = await api.handleContact({ request: request(), env: env() }, { fetch: async () => Response.json(result), createClient: () => assert.fail('must not open database') });
    assert.equal(response.status, 403);
  }
  for (const token of [null, '', 'x'.repeat(2049)]) assert.equal((await api.handleContact({ request: request({ ...payload(), turnstileToken: token }), env: env() })).status, 403);
});
test('successful receipt follows a real SQL commit, preserves safe normalized data only', async t => {
  const client = await database(t), body = payload();
  const response = await api.handleContact({ request: request(body), env: env() }, dependencies(client, async (url, options) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.deepEqual(JSON.parse(options.body), { secret: 'fixture-not-a-secret', response: 'fixture-challenge' });
    return challenge();
  }));
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { received: true, mode: 'cloud', id: body.id });
  const { rows } = await client.execute('SELECT * FROM contact_submissions');
  assert.equal(rows.length, 1);
  const stored = JSON.parse(rows[0].payload_json);
  assert.equal(stored.contact.name, 'Test'); assert.equal(stored.contact.url, 'https://example.invalid/');
  assert.ok(stored.theme && stored.memo && stored.recommendation);
  assert.ok(!rows[0].payload_json.includes('fixture-challenge'));
  assert.ok(!rows[0].payload_json.includes('discard=yes'));
  assert.match(rows[0].received_at, /^\d{4}-/);
});
test('retries and concurrent duplicates produce one row; changed payload returns 409', async t => {
  const client = await database(t), body = payload(), deps = dependencies(client);
  const responses = await Promise.all(Array.from({ length: 4 }, () => api.handleContact({ request: request(body), env: env() }, deps)));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 200, 200, 201]);
  const changed = { ...body, contact: { ...body.contact, notes: 'different' } };
  assert.equal((await api.handleContact({ request: request(changed), env: env() }, deps)).status, 409);
  assert.equal((await client.execute('SELECT count(*) AS total FROM contact_submissions')).rows[0].total, 1);
});
test('database and verification failures never report success or leak upstream errors', async t => {
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  for (const deps of [
    { fetch: async () => { throw new Error('private upstream detail'); } },
    { fetch: challenge, createClient: () => ({ batch: async () => { throw Object.assign(new Error('private upstream detail'), { code: 'private upstream detail', status: 401 }); }, close() {} }) },
  ]) {
    const response = await api.handleContact({ request: request(), env: env() }, deps);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'contact_unavailable' });
  }
  assert.ok(!logs.join('').includes('private upstream detail'));
});
test('schema can be applied twice without deleting receipts', async t => {
  const client = await database(t);
  await api.saveSubmission(client, api.normalizeSubmission(payload()));
  await client.executeMultiple(schema);
  assert.equal((await client.execute('SELECT count(*) AS total FROM contact_submissions')).rows[0].total, 1);
});

// --- 受付通知と自動返信 ------------------------------------------------------
// 送信先は fixture のみ。実際のBrevoへは接続しない。
const mailEnv = () => ({ ...env(), CONTACT_NOTIFY_FROM: 'owner@example.invalid', CONTACT_NOTIFY_TO: 'owner@example.invalid', BREVO_API_KEY: 'fixture-not-a-key' });
// Turnstileの確認とBrevoの送信を1つのfetchで振り分け、Brevoへの呼び出しだけ記録する。
function mailDependencies(client, brevo = async () => new Response('{}', { status: 201 })) {
  const sent = [];
  const fetcher = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('api.brevo.com')) return challenge();
    sent.push({ headers: init.headers, message: JSON.parse(init.body) });
    return brevo();
  };
  return { deps: { ...dependencies(client, fetcher) }, sent };
}
test('新規保存のときだけ、通知と自動返信を送る', async t => {
  const client = await database(t), body = payload();
  const { deps, sent } = mailDependencies(client);
  assert.equal((await api.handleContact({ request: request(body), env: mailEnv() }, deps)).status, 201);
  assert.equal(sent.length, 2, '通知と自動返信の2通');
  const [notify, reply] = sent;
  assert.equal(notify.headers['api-key'], 'fixture-not-a-key');
  assert.equal(notify.message.to[0].email, 'owner@example.invalid', '通知はサイト運営者宛て');
  assert.equal(notify.message.replyTo.email, 'test@example.invalid', '通知に返信すると相談者へ届く');
  assert.equal(reply.message.to[0].email, 'test@example.invalid', '自動返信は相談者宛て');
  assert.ok(reply.message.subject.includes(body.id), '受付番号が件名に入る');
  for (const { message } of sent) {
    assert.ok(message.textContent.includes(body.id));
    assert.ok(!('headers' in message), 'Brevoは空のheadersを400で拒むのでキーごと省く');
  }
  // 同じ内容の再送では行が増えず、自動返信も重ねて届かない。
  assert.equal((await api.handleContact({ request: request(body), env: mailEnv() }, deps)).status, 200);
  assert.equal(sent.length, 2, '再送で二重送信しない');
});
test('自動返信には、入力欄に自由に書ける文字列を一切載せない（任意の宛先へ任意の文章を送る中継にさせない）。通知には載せる', async t => {
  const client = await database(t), body = payload();
  // 名前も50文字あれば誘導文とURLを書ける。メールアドレスも宛先の中に文字を仕込める。
  Object.assign(body.contact, {
    name: 'NAME-MARKER https://evil.invalid/x', company: 'COMPANY-MARKER', url: 'https://example.invalid/URL-MARKER', phone: '0123-45-6789',
    notes: 'NOTES-MARKER http://phishing.invalid/login', referral: 'Instagram',
  });
  const { deps, sent } = mailDependencies(client);
  assert.equal((await api.handleContact({ request: request(body), env: mailEnv() }, deps)).status, 201);
  const [notify, reply] = sent;
  const markers = ['NAME-MARKER', 'evil.invalid', 'COMPANY-MARKER', 'URL-MARKER', '0123-45-6789', 'NOTES-MARKER', 'phishing.invalid', 'test@example.invalid'];
  for (const marker of markers) assert.ok(notify.message.textContent.includes(marker), `通知（運営者向け）には ${marker} を載せる`);
  for (const marker of markers) {
    assert.ok(!reply.message.textContent.includes(marker), `自動返信の本文に ${marker} を載せない`);
    assert.ok(!reply.message.subject.includes(marker), `自動返信の件名に ${marker} を載せない`);
  }
  // 宛先の表示名（To: "○○" <...>）も受信ソフトに出る。付けない。宛先のアドレスそのものは当然使う。
  assert.deepEqual(reply.message.to, [{ email: 'test@example.invalid' }]);
  assert.ok(!JSON.stringify(reply.message).includes('NAME-MARKER'));
  // 選択肢で決まる内容・サーバーが決めた提案・受付番号は、確認として載せる。
  for (const kept of [body.id, '県外・オンラインを希望', 'Instagram', '相談のテーマ', '提案した内容', '— 相談メモ —', '自由記述は、このメールには載せていません'])
    assert.ok(reply.message.textContent.includes(kept), `自動返信に ${kept} がある`);
});
test('名前などに制御文字・方向制御文字を入れた送信は422で、DBにもメールにも届かない', async t => {
  const client = await database(t);
  for (const bad of ['a\u202eb', 'a\u0000b', 'a\r\nBcc: x@example.invalid']) {
    const body = payload(); body.contact.name = bad;
    const { deps, sent } = mailDependencies(client);
    const response = await api.handleContact({ request: request(body), env: mailEnv() }, deps);
    assert.equal(response.status, 422, JSON.stringify(bad));
    assert.equal(sent.length, 0);
  }
  assert.equal((await client.execute('SELECT count(*) AS total FROM contact_submissions')).rows[0].total, 0);
});
test('メールが落ちても受付は成立し、宛先も本文もログに出さない', async t => {
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  const client = await database(t), body = payload();
  const { deps, sent } = mailDependencies(client, async () => { throw new Error('private upstream detail'); });
  const response = await api.handleContact({ request: request(body), env: mailEnv() }, deps);
  assert.equal(response.status, 201, '保存が真実。メールの失敗で受付を失敗にしない');
  assert.deepEqual(await response.json(), { received: true, mode: 'cloud', id: body.id });
  assert.equal((await client.execute('SELECT count(*) AS total FROM contact_submissions')).rows[0].total, 1);
  assert.equal(sent.length, 2, '通知と自動返信は独立して試みる');
  const logged = logs.join('');
  assert.ok(logged.includes('notify_failed'), '気づけるように失敗は残す');
  for (const leak of ['private upstream detail', 'test@example.invalid', 'owner@example.invalid', 'fixture-not-a-key'])
    assert.ok(!logged.includes(leak), `ログに ${leak} を出さない`);
});
test('設定が欠けていればメールは送らず、runtime も送らないと申告する', async t => {
  const client = await database(t);
  for (const missing of ['CONTACT_NOTIFY_FROM', 'CONTACT_NOTIFY_TO', 'BREVO_API_KEY']) {
    const broken = mailEnv(); delete broken[missing];
    const runtime = await api.handleRuntime({ request: new Request(origin + '/api/runtime'), env: broken }).json();
    assert.equal(runtime.mail, false, `${missing} が無いのに送る気でいる`);
    const { deps, sent } = mailDependencies(client);
    assert.equal((await api.handleContact({ request: request(), env: broken }, deps)).status, 201);
    assert.equal(sent.length, 0, `${missing} が無いのに送信した`);
  }
  // 宛先が壊れている場合も送らない（本番の宛先へ誤爆させない）。
  const badTo = { ...mailEnv(), CONTACT_NOTIFY_TO: 'not-an-email' };
  const { deps, sent } = mailDependencies(client);
  assert.equal((await api.handleContact({ request: request(), env: badTo }, deps)).status, 201);
  assert.equal(sent.length, 0);
  assert.equal((await api.handleRuntime({ request: new Request(origin + '/api/runtime'), env: mailEnv() }).json()).mail, true);
});
test('waitUntil があれば送信の完了を待たずに受付番号を返す', async t => {
  const client = await database(t);
  let release; const held = new Promise(resolve => { release = resolve; });
  const { deps } = mailDependencies(client, async () => { await held; return new Response('{}', { status: 201 }); });
  const pending = [];
  const response = await api.handleContact({ request: request(), env: mailEnv(), waitUntil: p => pending.push(p) }, deps);
  assert.equal(response.status, 201, '送信中でも受付番号は先に返る');
  assert.equal(pending.length, 1, '送信は waitUntil に預ける');
  release(); await Promise.all(pending);
});
