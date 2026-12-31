// 受付とメールの上限をメモリ上のSQLiteと送信記録で確かめる。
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
const request = (body, headers = {}) => new Request(origin + '/api/contact', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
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
  const inserts = Array.from({ length: total }, (_, i) => ({
    sql: 'INSERT INTO contact_submissions (id, received_at, payload_hash, policy_version, payload_json) VALUES (?, ?, ?, ?, ?)',
    args: [randomUUID(), at, 'seed', '2026-09-17-cloud', JSON.stringify({ contact: { email: email(i) } })],
  }));
  await client.batch(inserts, 'write');
  return { id: inserts.at(-1).args[0] };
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
  const last = await seed(client, 2, { email: (i) => `New${i}@Example.invalid`, hoursAgo: 2 });
  const rows = await guard.recentRows(client, last);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(item => item.email).sort(), ['new0@example.invalid', 'new1@example.invalid']);
});
test('読む行数は121件で頭打ちになる（荒らされても読む量が増えない）', async t => {
  const client = await database(t);
  const last = await seed(client, 150);
  assert.equal((await guard.recentRows(client, last)).length, 121);
});
test('受付時刻の索引で引く。全件の走査も、並べ替えの一時領域も使わない', async t => {
  const client = await database(t);
  const { rows } = await client.execute({ sql: `EXPLAIN QUERY PLAN ${guard.RECENT_SQL}`, args: [ago(24), me.id, 121] });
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
test('通知済みの受付の再送（200）にはメールを送らない', async t => {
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
test('個別通知の上限に達したら運営に集計を送る。受付と保存は成立する', async t => {
  t.mock.method(console, 'warn', () => {});
  const client = await database(t);
  await seed(client, 120);
  const { deps, sent } = mailDependencies(client);
  const body = payload();
  const response = await api.handleContact({ request: request(body), env: env() }, deps);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { received: true, mode: 'cloud', id: body.id });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, [{ email: env().CONTACT_NOTIFY_TO }]);
  assert.match(sent[0].textContent, /受付は121件.*うち1件/);
  assert.ok(!JSON.stringify(sent[0]).includes(body.contact.email.trim()));
  assert.ok(!JSON.stringify(sent[0]).includes(body.id));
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
test('宛先の読み取りに失敗したら運営だけに送り、失敗は残す（詳細は出さない）', async t => {
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  const client = await database(t);
  const { deps, sent } = mailDependencies(client, (handle) => ({
    batch: (statements, mode) => { if (statements[0].sql === guard.RECENT_SQL) throw new Error('private upstream detail'); return handle.batch(statements, mode); },
    close() {},
  }));
  const response = await api.handleContact({ request: request(payload()), env: env() }, deps);
  assert.equal(response.status, 201);
  assert.deepEqual(names(sent), ['notify']);
  assert.ok(logs.join('').includes('mail_guard_failed'));
  assert.ok(!logs.join('').includes('private upstream detail'));
});
test('設定が欠けていてメールを送らないときは、判断のための読み取りもしない', async t => {
  const client = await database(t);
  let reads = 0;
  const { deps } = mailDependencies(client, (handle) => ({ batch: (statements, mode) => { if (statements[0].sql === guard.RECENT_SQL) reads += 1; return handle.batch(statements, mode); }, close() {} }));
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
test('notifySubmission は送り分けを指定し忘れても自動返信を送らない', async () => {
  const { sent, result } = await run(undefined);
  assert.deepEqual(names(sent), ['notify']);
  assert.deepEqual(result, { sent: ['notify'], failed: [], skipped: ['auto_reply'] });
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

test('Gmail系の別名は同時受付でも自動返信1通。実際の宛先と返信先は入力どおり', async t => {
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  const addresses = ['Fi.Rst+shop@Gmail.com', 'first+work@googlemail.com'];
  const responses = await Promise.all(addresses.map(email =>
    api.handleContact({ request: request(payload(email)), env: env() }, deps)));
  assert.deepEqual(responses.map(r => r.status), [201, 201]);
  const owner = sent.filter(m => m.to[0].email === env().CONTACT_NOTIFY_TO);
  assert.deepEqual(owner.map(m => m.replyTo.email).sort(), [...addresses].sort());
  const replies = sent.filter(m => m.to[0].email !== env().CONTACT_NOTIFY_TO);
  assert.equal(replies.length, 1);
  assert.ok(addresses.includes(replies[0].to[0].email));
});

test('旧形式の行でも一般ドメインの+タグをまとめ、ドットの有無は区別する', async t => {
  const client = await database(t);
  await seed(client, 1, { email: () => 'A.B+old@example.invalid' });
  const { deps, sent } = mailDependencies(client);
  for (const email of ['a.b+new@example.invalid', 'ab@example.invalid']) {
    assert.equal((await api.handleContact({ request: request(payload(email)), env: env() }, deps)).status, 201);
  }
  assert.deepEqual(names(sent), ['notify', 'notify', 'auto_reply']);
});

test('送信元の上限は並列受付とフォームをまたぎ、再送200・衝突409を保つ', async t => {
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  const settings = { ...env(), CONTACT_SOURCE_PER_HOUR: '1' };
  const ip = '192.0.2.17', headers = { 'CF-Connecting-IP': ip };
  const bodies = [payload(), { ...payload(), form: 'quick', answers: { industry: 0, deliverable: 1 },
    contact: { name: 'Quick', email: 'quick@example.invalid', company: '', notes: '' } }];
  const post = (body, h = headers) => api.handleContact({ request: request(body, h), env: settings }, deps);
  const responses = await Promise.all(bodies.map(body => post(body)));
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 429]);
  const accepted = bodies[responses.findIndex(r => r.status === 201)];
  const blocked = responses.find(r => r.status === 429);
  assert.equal(blocked.headers.get('retry-after'), '3600');
  assert.match((await blocked.json()).message, /1時間/);
  assert.equal((await post(accepted)).status, 200);
  assert.equal((await post({ ...accepted, contact: { ...accepted.contact, name: 'Changed' } })).status, 409);
  assert.equal((await post(payload(), { ...headers, 'X-Forwarded-For': '192.0.2.18' })).status, 429);
  assert.equal(await count(client), 1);
  assert.deepEqual(names(sent), ['notify', 'auto_reply']);
  assert.equal((await post(payload(), { 'CF-Connecting-IP': '192.0.2.18' })).status, 201);
  const { rows } = await client.execute('SELECT * FROM contact_submissions');
  const keys = rows.map(row => JSON.parse(row.payload_json)._source);
  for (const key of keys) assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(keys[0], keys[1]);
  assert.doesNotMatch(JSON.stringify(rows), /192\.0\.2\.|fixture-not-a-secret/);
});

test('正時をまたいでも直近1時間を数え、時間が過ぎたら別の識別子で受け付ける', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW.getTime() - 60_000 });
  const client = await database(t);
  const { deps } = mailDependencies(client);
  const settings = { ...env(), CONTACT_SOURCE_PER_HOUR: '1' };
  const post = () => api.handleContact({ request: request(payload(), { 'CF-Connecting-IP': '2001:db8::5' }), env: settings }, deps);
  assert.equal((await post()).status, 201);
  t.mock.timers.tick(2 * 60_000);
  assert.equal((await post()).status, 429);
  t.mock.timers.tick(58 * 60_000);
  assert.equal((await post()).status, 201);
  const { rows } = await client.execute('SELECT payload_json FROM contact_submissions');
  assert.notEqual(JSON.parse(rows[0].payload_json)._source, JSON.parse(rows[1].payload_json)._source);
});

test('正時直前の受付が直後の受付より遅れて保存に進んでも同じ枠を使う', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW.getTime() - 1000 });
  const client = await database(t);
  const waiting = Promise.withResolvers(), resume = Promise.withResolvers();
  const delayed = mailDependencies(client, handle => ({
    ...handle, async batch(statements, mode) {
      waiting.resolve();
      await resume.promise;
      return handle.batch(statements, mode);
    },
  }));
  const settings = { ...env(), CONTACT_SOURCE_PER_HOUR: '1' };
  const post = deps => api.handleContact({ request: request(payload(), { 'CF-Connecting-IP': '192.0.2.19' }), env: settings }, deps);
  const before = post(delayed.deps);
  await waiting.promise;
  t.mock.timers.tick(2000);
  const after = await post(mailDependencies(client).deps);
  resume.resolve();
  assert.equal(after.status, 201);
  assert.equal((await before).status, 429);
  assert.equal(await count(client), 1);
});

test('信頼できるヘッダーがない受付は同じ枠を使う', async t => {
  const client = await database(t);
  const { deps } = mailDependencies(client);
  const settings = { ...env(), CONTACT_SOURCE_PER_HOUR: '1' };
  const post = value => api.handleContact({ request: request(payload(), { 'X-Forwarded-For': value }), env: settings }, deps);
  assert.equal((await post('192.0.2.11')).status, 201);
  assert.equal((await post('192.0.2.12')).status, 429);
});

test('送信元の照合だけが故障しても保存し、運営だけに通知する', async t => {
  const logs = []; t.mock.method(console, 'error', m => logs.push(m));
  const client = await database(t);
  const { deps, sent } = mailDependencies(client, handle => ({
    ...handle, batch(statements, mode) {
      if (statements[0].sql.includes("'$._source'")) throw new Error('private fixture detail');
      return handle.batch(statements, mode);
    },
  }));
  const body = payload();
  const post = () => api.handleContact({ request: request(body), env: env() }, deps);
  assert.equal((await post()).status, 201);
  assert.equal((await post()).status, 200);
  assert.equal(await count(client), 1);
  assert.deepEqual(names(sent), ['notify']);
  assert.match(logs.join(''), /source_guard_failed/);
  assert.doesNotMatch(logs.join(''), /private fixture detail/);
});

test('保存後にDBの応答を失っても、同じ受付の運営通知は1通だけ届く', async t => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['Date'], now: NOW.getTime() });
  const client = await database(t);
  const { deps, sent } = mailDependencies(client, handle => ({
    ...handle, async batch(statements, mode) {
      const result = await handle.batch(statements, mode);
      if (statements[0].sql.includes("'$._source'")) throw new Error('fixture lost response');
      return result;
    },
  }));
  const body = payload();
  const post = () => api.handleContact({ request: request(body), env: env() }, deps);
  const responses = await Promise.all([post(), post()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201]);
  assert.equal((await post()).status, 200);
  assert.equal(await count(client), 1);
  assert.deepEqual(names(sent), ['notify']);
});

test('保存後にDBの応答を2回失ったら、同じ内容の再送で通知し、印と元のハッシュを残す', async t => {
  t.mock.method(console, 'error', () => {});
  const client = await database(t), body = payload();
  let lost = 0;
  const { deps, sent } = mailDependencies(client, handle => ({
    ...handle, async batch(statements, mode) {
      const result = await handle.batch(statements, mode);
      if (lost < 2) { lost++; throw new Error('lost response'); }
      return result;
    },
  }));
  const post = (data = body) => api.handleContact({ request: request(data), env: env() }, deps);
  const row = async () => (await client.execute('SELECT payload_hash, payload_json FROM contact_submissions')).rows[0];
  assert.equal((await post()).status, 503);
  assert.equal(lost, 2);
  const before = await row();
  assert.equal((await post({ ...body, contact: { ...body.contact, notes: '変更' } })).status, 409);
  assert.equal(sent.length, 0);
  assert.equal((await post()).status, 200);
  assert.deepEqual(names(sent), ['notify', 'auto_reply']);
  const after = await row();
  assert.equal(after.payload_hash, before.payload_hash);
  const { _notified, ...rest } = JSON.parse(after.payload_json);
  assert.ok(_notified);
  assert.deepEqual(rest, JSON.parse(before.payload_json));
  assert.equal((await post()).status, 200);
  assert.equal(sent.length, 2);
  assert.equal(await count(client), 1);
});

test('保存の応答を待つ間に別の再送で通知済みになったら、復旧時に重ねて送らない', async t => {
  t.mock.method(console, 'error', () => {});
  const client = await database(t), body = payload();
  let first = true;
  const { deps, sent } = mailDependencies(client, handle => ({
    ...handle, async batch(statements, mode) {
      const result = await handle.batch(statements, mode);
      if (first) {
        first = false;
        await post();
        throw new Error('lost response');
      }
      return result;
    },
  }));
  const post = () => api.handleContact({ request: request(body), env: env() }, deps);
  assert.equal((await post()).status, 201);
  assert.deepEqual(names(sent), ['notify', 'auto_reply']);
});

test('未通知の再送は元の受付から24時間ちょうどまで。自動返信の制限も適用する', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW.getTime() });
  const client = await database(t), { deps, sent } = mailDependencies(client);
  const post = body => api.handleContact({ request: request(body), env: { ...env(), CONTACT_AUTO_REPLY_PER_DAY: '0' } }, deps);
  const expired = payload(), recent = payload();
  await api.saveSubmission(client, api.normalizeSubmission(expired), new Date(NOW.getTime() - 24 * 3_600_000 - 1));
  await api.saveSubmission(client, api.normalizeSubmission(recent), new Date(ago(24)));
  assert.equal((await post(expired)).status, 200);
  assert.equal(sent.length, 0);
  assert.equal((await post(recent)).status, 200);
  assert.deepEqual(names(sent), ['notify']);
});

test('通知の印を書けなくても受付は成立し、次の再送で再び通知できる', async t => {
  const logs = []; t.mock.method(console, 'error', message => logs.push(message));
  const client = await database(t), body = payload();
  let failed = false;
  const { deps, sent } = mailDependencies(client, handle => ({
    ...handle, batch(statements, mode) {
      if (!failed && statements[0].sql.includes("'$._notified'")) {
        failed = true;
        throw new Error('private fixture detail');
      }
      return handle.batch(statements, mode);
    },
  }));
  const post = () => api.handleContact({ request: request(body), env: env() }, deps);
  const first = await post();
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), { received: true, mode: 'cloud', id: body.id });
  assert.equal(failed, true);
  assert.doesNotMatch(logs.join(''), /private fixture detail/);
  assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 200);
  assert.deepEqual(names(sent), ['notify', 'auto_reply', 'notify', 'auto_reply']);
});

test('自動返信だけが成功しても運営に通知済みとはしない', async t => {
  t.mock.method(console, 'error', () => {});
  const client = await database(t), body = payload();
  const { deps, sent } = mailDependencies(client);
  const fetcher = deps.fetch;
  deps.fetch = async (url, init) => {
    if (url.includes('api.brevo.com') && JSON.parse(init.body).to[0].email === env().CONTACT_NOTIFY_TO) {
      return new Response(null, { status: 400 });
    }
    return fetcher(url, init);
  };
  const post = () => api.handleContact({ request: request(body), env: env() }, deps);
  assert.equal((await post()).status, 201);
  assert.deepEqual(names(sent), ['auto_reply']);
  deps.fetch = fetcher;
  assert.equal((await post()).status, 200);
  assert.deepEqual(names(sent), ['auto_reply', 'notify', 'auto_reply']);
});

test('集計の照合に失敗した受付は運営だけに個別通知する', async t => {
  t.mock.method(console, 'error', () => {});
  const client = await database(t);
  const { deps, sent } = mailDependencies(client, handle => ({
    ...handle, batch(statements, mode) {
      if (statements[0].sql.includes("'$._notice'")) throw new Error('fixture unavailable');
      return handle.batch(statements, mode);
    },
  }));
  const body = payload();
  const response = await api.handleContact({ request: request(body), env: { ...env(), CONTACT_NOTIFY_PER_DAY: '0' } }, deps);
  assert.equal(response.status, 201);
  assert.deepEqual(names(sent), ['notify']);
  assert.equal(sent[0].replyTo.email, body.contact.email.trim());
  assert.equal(await count(client), 1);
});

test('集計は並列受付でも時間内に1通。次の集計では抑えた全件を数える', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW.getTime() });
  const client = await database(t);
  const settings = { ...env(), CONTACT_NOTIFY_PER_DAY: '1', CONTACT_SUMMARY_INTERVAL_HOURS: '2', CONTACT_SOURCE_PER_HOUR: '10' };
  const { deps, sent } = mailDependencies(client);
  const post = () => api.handleContact({ request: request(payload()), env: settings }, deps);
  assert.equal((await post()).status, 201);
  sent.length = 0;
  const responses = await Promise.all([post(), post(), post()]);
  assert.ok(responses.every(response => response.status === 201));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, [{ email: settings.CONTACT_NOTIFY_TO }]);
  t.mock.timers.tick(2 * 3_600_000 + 1);
  assert.equal((await post()).status, 201);
  assert.equal(sent.length, 2);
  assert.match(sent[1].textContent, /受付は5件.*うち4件/);
  assert.ok(!JSON.stringify(sent).includes('test@example.invalid'));
});

test('宛先別・全体の自動返信上限を上書きでき、不正な設定は既定値に戻る', async t => {
  assert.deepEqual(guard.guardLimits({ CONTACT_SOURCE_PER_HOUR: '0', CONTACT_AUTO_REPLY_PER_DAY: 'invalid',
    CONTACT_NOTIFY_PER_DAY: '2.5', CONTACT_AUTO_REPLY_PER_ADDRESS: '-1', CONTACT_SUMMARY_INTERVAL_HOURS: '999999' }), guard.LIMITS);
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  const settings = { ...env(), CONTACT_AUTO_REPLY_PER_ADDRESS: '2', CONTACT_AUTO_REPLY_PER_DAY: '2' };
  for (const email of ['a+x@example.invalid', 'a+y@example.invalid', 'b@example.invalid']) {
    assert.equal((await api.handleContact({ request: request(payload(email)), env: settings }, deps)).status, 201);
  }
  assert.deepEqual(names(sent), ['notify', 'auto_reply', 'notify', 'auto_reply', 'notify']);
});

test('営業（purpose=3）は初回アドレスでも自動返信せず reasons に sales を返す。日次通知上限は従来どおり', () => {
  const sales = { id: 'me', answers: { purpose: 3 }, contact: { email: 'sales@example.invalid' } };
  assert.deepEqual(guard.planMail([row('me', 'sales@example.invalid', 0)], sales, NOW), {
    notify: true, autoReply: false, reasons: ['sales'],
  });
  assert.deepEqual(guard.planMail([row('me', 'sales@example.invalid', 0), ...many(120)], sales, NOW), {
    notify: false, autoReply: false, reasons: ['daily_limit'],
  });
});
