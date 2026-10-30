// 迷惑な大量送信への備え（server/mail-guard.mjs）。受付は止めず、メールだけを抑える。
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createClient } = require('@libsql/client');
let api, guard, notify, schema;
before(async () => {
  api = await import('../../server/contact.mjs');
  guard = await import('../../server/mail-guard.mjs');
  notify = await import('../../server/notify.mjs');
  schema = await readFile(new URL('../../migrations/001_contact_submissions.sql', 'file://' + __filename), 'utf8');
});

// 資格情報はすべて、動かないダミー。
const origin = 'https://contact.example.invalid';
const env = () => ({
  CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: origin, TURSO_DATABASE_URL: 'libsql://fixture.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token',
  TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret',
  CONTACT_NOTIFY_FROM: 'owner@example.invalid', CONTACT_NOTIFY_TO: 'owner@example.invalid', BREVO_API_KEY: 'fixture-not-a-key',
});
const payload = (email = 'test@example.invalid') => ({
  id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-challenge',
  answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 },
  contact: { name: ' Test ', email: ` ${email} `, company: '', url: 'https://example.invalid/?discard=yes#private', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' },
});
const request = (body) => new Request(origin + '/api/contact', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const challenge = async () => Response.json({ success: true, hostname: 'contact.example.invalid', action: 'contact' });
async function database(t) {
  const client = createClient({ url: ':memory:' });
  await client.executeMultiple(schema);
  t.after(() => client.close());
  return client;
}
// Turnstileの確認とBrevoの送信を1つのfetchで振り分け、Brevoへの呼び出しだけ記録する。
function mailDependencies(client, wrap = (c) => c) {
  const sent = [];
  const fetcher = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('api.brevo.com')) return challenge();
    sent.push(JSON.parse(init.body));
    return new Response('{}', { status: 201 });
  };
  const handle = { batch: (...args) => client.batch(...args), close() {} };
  return { deps: { fetch: fetcher, createClient: () => wrap(handle) }, sent };
}
const count = async (client) => Number((await client.execute('SELECT count(*) AS total FROM contact_submissions')).rows[0].total);
// 直接入れる。ふだんの受付と同じ形（payload_json に contact.email がある）。
async function seed(client, total, { email = (i) => `seed${i}@example.invalid`, hoursAgo = 1 } = {}) {
  const at = new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  await client.batch(Array.from({ length: total }, (_, i) => ({
    sql: 'INSERT INTO contact_submissions (id, received_at, payload_hash, policy_version, payload_json) VALUES (?, ?, ?, ?, ?)',
    args: [randomUUID(), at, 'seed', '2026-09-17-cloud', JSON.stringify({ contact: { email: email(i) } })],
  })), 'write');
}
const names = (sent) => sent.map(message => (message.to[0].email === 'owner@example.invalid' ? 'notify' : 'auto_reply'));

// ---- 判断そのもの（DBなし）
const NOW = new Date('2026-10-30T12:00:00.000Z');
const ago = (hours) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const row = (id, email, hours) => ({ id, email, received_at: ago(hours) });
const me = { id: 'me', contact: { email: 'Me@Example.invalid' } };
const many = (total, hours = 1) => Array.from({ length: total }, (_, i) => row(`other-${i}`, `o${i}@example.invalid`, hours));

test('初めてのアドレスなら、通知も自動返信も送る', () => {
  assert.deepEqual(guard.planMail([row('me', 'me@example.invalid', 0)], me, NOW), { notify: true, autoReply: true, reasons: [] });
});
test('同じアドレスの別の受付が24時間以内にあれば、自動返信だけ止める（大文字小文字は区別しない）', () => {
  const plan = guard.planMail([row('me', 'me@example.invalid', 0), row('earlier', 'me@example.invalid', 3)], me, NOW);
  assert.deepEqual(plan, { notify: true, autoReply: false, reasons: ['same_address'] });
});
test('同じアドレスでも、24時間より前の受付は数えない', () => {
  const plan = guard.planMail([row('me', 'me@example.invalid', 0), row('old', 'me@example.invalid', 25)], me, NOW);
  assert.equal(plan.autoReply, true);
});
test('今の受付自身は、同じアドレスの数に入れない', () => {
  assert.equal(guard.planMail([row('me', 'me@example.invalid', 0)], me, NOW).autoReply, true);
});
test('別のアドレスは、たくさんあっても同じアドレスとは数えない', () => {
  assert.equal(guard.planMail([row('me', 'me@example.invalid', 0), ...many(30)], me, NOW).autoReply, true);
});
test('24時間の受付が40件までは送り、41件目から自動返信を止める。通知は送る', () => {
  assert.equal(guard.planMail([row('me', 'me@example.invalid', 0), ...many(39)], me, NOW).autoReply, true, '40件目');
  const plan = guard.planMail([row('me', 'me@example.invalid', 0), ...many(40)], me, NOW);
  assert.deepEqual(plan, { notify: true, autoReply: false, reasons: ['daily_limit'] });
});
test('24時間の受付が120件までは通知を送り、121件目から通知も止める', () => {
  assert.equal(guard.planMail([row('me', 'me@example.invalid', 0), ...many(119)], me, NOW).notify, true, '120件目');
  const plan = guard.planMail([row('me', 'me@example.invalid', 0), ...many(120)], me, NOW);
  assert.deepEqual(plan, { notify: false, autoReply: false, reasons: ['daily_limit'] });
});
test('24時間より前の受付は、件数に入れない', () => {
  assert.equal(guard.planMail([row('me', 'me@example.invalid', 0), ...many(200, 30)], me, NOW).autoReply, true);
});

// ---- 引き方（実SQL）
test('直近24時間の行だけを、新しい順に、メールを小文字にして返す', async t => {
  const client = await database(t);
  await seed(client, 1, { email: () => 'Old@Example.invalid', hoursAgo: 30 });
  await seed(client, 2, { email: (i) => `New${i}@Example.invalid`, hoursAgo: 2 });
  const rows = await guard.recentRows(client);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(item => item.email).sort(), ['new0@example.invalid', 'new1@example.invalid']);
});
test('読む行数は121件で頭打ちになる（荒らされても読む量が増えない）', async t => {
  const client = await database(t);
  await seed(client, 150);
  assert.equal((await guard.recentRows(client)).length, 121);
});
test('受付時刻の索引で引く。全件の走査も、並べ替えの一時領域も使わない', async t => {
  const client = await database(t);
  const { rows } = await client.execute({ sql: `EXPLAIN QUERY PLAN ${guard.RECENT_SQL}`, args: [ago(24), 121] });
  const plan = rows.map(item => String(item.detail)).join(' / ');
  assert.match(plan, /USING INDEX contact_submissions_received_at/, plan);
  assert.doesNotMatch(plan, /TEMP B-TREE/, plan);
});

// ---- 受付の流れ
test('同じアドレスの2通目は、受付は成立し、運営者への通知だけが届く', async t => {
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  assert.equal((await api.handleContact({ request: request(payload()), env: env() }, deps)).status, 201);
  assert.deepEqual(names(sent), ['notify', 'auto_reply']);
  sent.length = 0;
  const second = await api.handleContact({ request: request(payload()), env: env() }, deps);
  assert.equal(second.status, 201, '受付は止めない');
  assert.deepEqual(names(sent), ['notify'], '自動返信は2通目に送らない');
  assert.equal(await count(client), 2);
});
test('別のアドレスなら、どちらにも自動返信が届く', async t => {
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  await api.handleContact({ request: request(payload('a@example.invalid')), env: env() }, deps);
  await api.handleContact({ request: request(payload('b@example.invalid')), env: env() }, deps);
  assert.deepEqual(names(sent), ['notify', 'auto_reply', 'notify', 'auto_reply']);
});
test('同じアドレスでも、24時間より前の受付があるだけなら、自動返信は届く', async t => {
  const client = await database(t);
  await seed(client, 1, { email: () => 'test@example.invalid', hoursAgo: 25 });
  const { deps, sent } = mailDependencies(client);
  await api.handleContact({ request: request(payload()), env: env() }, deps);
  assert.deepEqual(names(sent), ['notify', 'auto_reply']);
});
test('同じ内容の再送（200）は、これまでどおりメールを送らない', async t => {
  const client = await database(t), body = payload();
  const { deps, sent } = mailDependencies(client);
  assert.equal((await api.handleContact({ request: request(body), env: env() }, deps)).status, 201);
  sent.length = 0;
  assert.equal((await api.handleContact({ request: request(body), env: env() }, deps)).status, 200);
  assert.equal(sent.length, 0);
});
test('1日の受付が多いときは自動返信を止め、通知は送る。受付は成立する', async t => {
  const logs = []; t.mock.method(console, 'warn', message => logs.push(message));
  const client = await database(t);
  await seed(client, 40);
  const { deps, sent } = mailDependencies(client);
  const response = await api.handleContact({ request: request(payload()), env: env() }, deps);
  assert.equal(response.status, 201);
  assert.deepEqual(names(sent), ['notify']);
  assert.equal(await count(client), 41);
  assert.ok(logs.join('').includes('mail_limited') && logs.join('').includes('daily_limit'), '止めたことは残す');
});
test('さらに多いときは通知も止める。それでも受付と保存は成立する', async t => {
  t.mock.method(console, 'warn', () => {});
  const client = await database(t);
  await seed(client, 120);
  const { deps, sent } = mailDependencies(client);
  const body = payload();
  const response = await api.handleContact({ request: request(body), env: env() }, deps);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { received: true, mode: 'cloud', id: body.id });
  assert.equal(sent.length, 0);
  assert.equal(await count(client), 121, '行は残る（運営者はDBで見られる）');
});
test('止めたことはログに残るが、宛先も本文も出さない', async t => {
  const logs = []; t.mock.method(console, 'warn', message => logs.push(message));
  const client = await database(t);
  const { deps } = mailDependencies(client);
  await api.handleContact({ request: request(payload()), env: env() }, deps);
  await api.handleContact({ request: request(payload()), env: env() }, deps);
  const logged = logs.join('');
  assert.ok(logged.includes('same_address'));
  for (const leak of ['test@example.invalid', 'owner@example.invalid', 'fixture-not-a-key']) assert.ok(!logged.includes(leak), `ログに ${leak} を出さない`);
});
test('判断に失敗したら、これまでどおり両方送り、失敗は残す（詳細は出さない）', async t => {
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  const client = await database(t);
  const { deps, sent } = mailDependencies(client, (handle) => ({
    batch: (statements, mode) => { if (JSON.stringify(statements).includes('json_extract')) throw new Error('private upstream detail'); return handle.batch(statements, mode); },
    close() {},
  }));
  const response = await api.handleContact({ request: request(payload()), env: env() }, deps);
  assert.equal(response.status, 201);
  assert.deepEqual(names(sent), ['notify', 'auto_reply']);
  assert.ok(logs.join('').includes('mail_guard_failed'));
  assert.ok(!logs.join('').includes('private upstream detail'));
});
test('設定が欠けていてメールを送らないときは、判断のための読み取りもしない', async t => {
  const client = await database(t);
  let reads = 0;
  const { deps } = mailDependencies(client, (handle) => ({ batch: (statements, mode) => { if (mode === 'read') reads += 1; return handle.batch(statements, mode); }, close() {} }));
  const broken = env(); delete broken.BREVO_API_KEY;
  assert.equal((await api.handleContact({ request: request(payload()), env: broken }, deps)).status, 201);
  assert.equal(reads, 0);
});

// ---- 送り分け
const config = { from: 'owner@example.invalid', to: 'owner@example.invalid', key: 'fixture-not-a-key' };
const submission = () => api.normalizeSubmission(payload());
async function run(plan) {
  const sent = [];
  const result = await notify.notifySubmission(config, submission(), async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); }, plan);
  return { sent, result };
}
test('notifySubmission は、plan を省けばこれまでどおり2通送る', async () => {
  const { sent, result } = await run(undefined);
  assert.equal(sent.length, 2);
  assert.deepEqual(result, { sent: ['notify', 'auto_reply'], failed: [], skipped: [] });
});
test('notifySubmission は、止めた分を送らず、止めた分を返す', async t => {
  t.mock.method(console, 'warn', () => {});
  const onlyNotify = await run({ notify: true, autoReply: false, reasons: ['same_address'] });
  assert.deepEqual(names(onlyNotify.sent), ['notify']);
  assert.deepEqual(onlyNotify.result, { sent: ['notify'], failed: [], skipped: ['auto_reply'] });
  const none = await run({ notify: false, autoReply: false, reasons: ['daily_limit'] });
  assert.equal(none.sent.length, 0);
  assert.deepEqual(none.result, { sent: [], failed: [], skipped: ['notify', 'auto_reply'] });
});
