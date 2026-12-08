// 件数の集計。個人情報は返さない。時刻は日本時間の日付境界で固定する。
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { createClient } = require('@libsql/client');
const data = require('../../contact-data.js');
let stats, schema;

const TOKEN = 'fixture-digest-token-32chars-min';
const REFERRALS = [...data.contactFields.referral.options, '未回答'];
const NOW = new Date('2026-12-04T15:00:00.000Z');
const BEFORE = new Date('2026-12-04T14:59:59.000Z');

before(async () => {
  stats = await import('../../server/digest-stats.mjs');
  schema = await readFile(new URL('../../migrations/001_contact_submissions.sql', 'file://' + __filename), 'utf8');
});

function zeros() {
  return Object.fromEntries(REFERRALS.map(key => [key, 0]));
}
function env(extra = {}) {
  return {
    TURSO_DATABASE_URL: 'libsql://fixture.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token',
    DIGEST_STATS_TOKEN: TOKEN, ...extra,
  };
}
function get(path, headers = {}) {
  return new Request('https://contact.example.invalid' + path, { headers });
}
const auth = { authorization: `Bearer ${TOKEN}` };

async function storage(t) {
  const client = createClient({ url: ':memory:' });
  await client.executeMultiple(schema);
  t.after(() => client.close());
  const queries = [];
  return {
    queries,
    async insert(id, at, payload) {
      await client.execute({
        sql: 'INSERT INTO contact_submissions (id, received_at, payload_hash, policy_version, payload_json) VALUES (?, ?, ?, ?, ?)',
        args: [id, at, 'hash', '2026-09-17-cloud', JSON.stringify(payload)],
      });
    },
    createClient() {
      return {
        execute(statement) { queries.push(statement); return client.execute(statement); },
        close() {},
      };
    },
  };
}

test('窓は日本時間の15時（UTC）で日付が変わる', () => {
  const after = stats.statWindows(NOW);
  assert.deepEqual(after.windows.yesterday, { from: '2026-12-03T15:00:00.000Z', to: '2026-12-04T15:00:00.000Z', inclusive: false });
  assert.deepEqual(after.windows.last7, { from: '2026-11-27T15:00:00.000Z', to: '2026-12-04T15:00:00.000Z', inclusive: false });
  assert.deepEqual(after.windows.last90, { from: '2026-09-05T15:00:00.000Z', to: '2026-12-04T15:00:00.000Z', inclusive: false });
  const before = stats.statWindows(BEFORE);
  assert.equal(before.windows.yesterday.from, '2026-12-02T15:00:00.000Z');
  assert.equal(before.windows.yesterday.to, '2026-12-03T15:00:00.000Z');
  const march = stats.statWindows(new Date('2026-03-01T14:59:59.000Z'));
  assert.equal(march.windows.yesterday.from, '2026-02-27T15:00:00.000Z');
  assert.equal(march.windows.yesterday.to, '2026-02-28T15:00:00.000Z');
  assert.equal(stats.statWindows(NOW, '2025-10-31').error, undefined);
  for (const since of ['2025-10-30', '2026-12-06', '2026-02-29', '2026-02-31', '2026-13-01', '2026/12/01', '2026-12-5', '']) {
    assert.equal(stats.statWindows(NOW, since).error, 'invalid_since', since);
  }
  assert.equal('since' in stats.statWindows(NOW).windows, false);
});

test('不明なトークンと誤ったトークンは同じ401', async t => {
  let opened = false;
  const open = () => { opened = true; throw new Error('should not open'); };
  const missing = await stats.handleDigestStats({ request: get('/api/digest-stats'), env: env() }, { createClient: open, now: NOW });
  const wrong = await stats.handleDigestStats({ request: get('/api/digest-stats', { authorization: 'Bearer fixture-digest-token-32chars-xxx' }), env: env() }, { createClient: open, now: NOW });
  const bearer = await stats.handleDigestStats({ request: get('/api/digest-stats?since=not-a-date', { authorization: 'bearer ' + TOKEN }), env: env() }, { createClient: open, now: NOW });
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(bearer.status, 400, '正しいトークンのあとで since を拒む');
  assert.deepEqual(await missing.json(), await wrong.json());
  const body = await stats.handleDigestStats({ request: get('/api/digest-stats'), env: env() }, { createClient: open, now: NOW });
  const firstBody = await (await stats.handleDigestStats({ request: get('/api/digest-stats'), env: env() }, { createClient: open })).json();
  const wrongBody = await (await stats.handleDigestStats({ request: get('/api/digest-stats', { authorization: 'Bearer nope-but-different-value-here' }), env: env() }, { createClient: open })).json();
  assert.deepEqual(firstBody, { error: 'unauthorized' });
  assert.deepEqual(wrongBody, firstBody);
  assert.equal(body.status, 401);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal(missing.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(opened, false);
});

test('トークン未設定・上流の失敗は詳細なしの503、GET以外は405', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(String(message)));
  const short = await stats.handleDigestStats({ request: get('/api/digest-stats'), env: env({ DIGEST_STATS_TOKEN: 'short-token' }) }, { now: NOW });
  assert.equal(short.status, 503);
  assert.deepEqual(await short.json(), { error: 'digest_unavailable' });
  const posted = await stats.handleDigestStats({ request: new Request('https://contact.example.invalid/api/digest-stats', { method: 'POST' }), env: env() });
  assert.equal(posted.status, 405);
  assert.equal(posted.headers.get('allow'), 'GET');
  let opened = false;
  const badDb = await stats.handleDigestStats({
    request: get('/api/digest-stats', auth),
    env: env({ TURSO_DATABASE_URL: 'https://example.invalid/db' }),
  }, { createClient: () => { opened = true; }, now: NOW });
  assert.equal(badDb.status, 503);
  assert.equal(opened, false);
  const broken = await stats.handleDigestStats({ request: get('/api/digest-stats', auth), env: env() }, {
    now: NOW,
    createClient: () => ({ execute() { throw new Error('SELECT secret FROM contact_submissions'); }, close() {} }),
  });
  assert.equal(broken.status, 503);
  assert.deepEqual(await broken.json(), { error: 'digest_unavailable' });
  const logged = logs.join('\n');
  assert.ok(logged.includes('digest_stats_failed'));
  assert.equal(logged.includes('secret'), false);
  assert.equal(logged.includes('SELECT'), false);
});

test('件数だけを返し、自由記述のきっかけは未回答にまとめる', async t => {
  const db = await storage(t);
  const rows = [
    ['a', '2026-12-03T15:00:00.000Z', { contact: { referral: 'Instagram', name: 'Alice', email: 'alice@example.invalid' }, form: 'quick' }],
    ['b', '2026-12-03T14:59:59.000Z', { contact: { referral: '', name: 'Bob' } }],
    ['c', '2026-11-27T15:00:00.000Z', { contact: { referral: 'Google検索' } }],
    ['d', '2026-11-27T14:59:59.000Z', { contact: { referral: 'その他' }, form: 'quick' }],
    ['e', '2026-09-05T15:00:00.000Z', { contact: { referral: '' } }],
    ['f', '2026-09-05T14:59:59.000Z', { contact: { referral: 'Instagram', email: 'old@example.invalid' }, form: 'quick' }],
    ['g', '2026-12-04T15:00:00.000Z', { contact: { referral: 'https://evil.example', name: 'Carol' }, form: 'quick' }],
  ];
  for (const [id, at, payload] of rows) await db.insert(id, at, payload);
  const response = await stats.handleDigestStats({
    request: get('/api/digest-stats?since=2026-12-05', auth), env: env(),
  }, { createClient: db.createClient, now: NOW });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['generated_at', 'windows'], '契約どおり {generated_at, windows} の形');
  assert.equal(body.generated_at, NOW.toISOString());
  assert.deepEqual(Object.keys(body.windows).sort(), ['last7', 'last90', 'since', 'yesterday']);
  assert.deepEqual(Object.keys(body.windows.yesterday.by_referral), REFERRALS);
  assert.deepEqual(body.windows.yesterday, {
    from: '2026-12-03T15:00:00.000Z', to: '2026-12-04T15:00:00.000Z', total: 1,
    by_referral: { ...zeros(), Instagram: 1 }, by_form: { quick: 1, standard: 0 },
    // contact-purpose 仕様: 各窓に by_purpose を含める（purpose なしの行は consult）
    by_purpose: { consult: 1, estimate: 0, online: 0, sales: 0 },
  });
  assert.equal(body.windows.last7.total, 3);
  assert.equal(body.windows.last7.by_referral.Instagram, 1);
  assert.equal(body.windows.last7.by_referral['Google検索'], 1);
  assert.equal(body.windows.last7.by_referral['未回答'], 1);
  assert.deepEqual(body.windows.last7.by_form, { quick: 1, standard: 2 });
  assert.equal(body.windows.last90.total, 5);
  assert.equal(body.windows.last90.by_referral['その他'], 1);
  assert.equal(body.windows.last90.by_referral['未回答'], 2);
  assert.deepEqual(body.windows.last90.by_form, { quick: 2, standard: 3 });
  assert.deepEqual(body.windows.since, {
    from: '2026-12-04T15:00:00.000Z', to: NOW.toISOString(), total: 1,
    by_referral: { ...zeros(), 未回答: 1 }, by_form: { quick: 1, standard: 0 },
    by_purpose: { consult: 1, estimate: 0, online: 0, sales: 0 },
  });
  const text = JSON.stringify(body);
  for (const marker of ['Alice', 'Bob', 'Carol', 'alice@', 'old@', 'https://evil.example', 'name', 'email', 'payload']) {
    assert.equal(text.includes(marker), false, marker);
  }
  assert.ok(db.queries.length >= 4);
  for (const query of db.queries) {
    assert.equal(query.sql.includes('2026'), false);
    assert.equal(query.sql.includes('evil'), false);
    assert.ok(query.sql.includes('?'));
    assert.ok(query.args.every(arg => typeof arg === 'string'));
  }
  const earlier = await stats.handleDigestStats({
    request: get('/api/digest-stats', auth), env: env(),
  }, { createClient: db.createClient, now: BEFORE });
  const earlierBody = await earlier.json();
  assert.equal(earlierBody.windows.yesterday.by_referral.Instagram, 0, 'UTC 15:00 ちょうどは次の日の0時なので、前日に入れない');
  assert.equal(earlierBody.windows.yesterday.total, 1, '15:00 の1秒前は、まだ前日');
  assert.equal(earlierBody.windows.yesterday.by_referral['未回答'], 1);
  assert.equal('since' in earlierBody.windows, false);
});

test('since の不正は認証のあとで同じ400', async t => {
  const db = await storage(t);
  const future = await stats.handleDigestStats({ request: get('/api/digest-stats?since=2026-12-06', auth), env: env() }, { createClient: db.createClient, now: NOW });
  const bogus = await stats.handleDigestStats({ request: get('/api/digest-stats?since=2026-02-31', auth), env: env() }, { createClient: db.createClient, now: NOW });
  assert.equal(future.status, 400);
  assert.equal(bogus.status, 400);
  assert.deepEqual(await future.json(), { error: 'invalid_since' });
  assert.deepEqual(await bogus.json(), { error: 'invalid_since' });
  assert.equal(db.queries.length, 0);
});

test('by_purposeは4種すべてを持ち、total・by_referral・by_formは営業を除き、purposeなしはconsultに数える', async t => {
  const db = await storage(t);
  const at = '2026-12-03T16:00:00.000Z';
  await db.insert('legacy', at, { form: 'quick', answers: { industry: 0, deliverable: 6 }, contact: { referral: '' } });
  await db.insert('p0', at, { form: 'quick', answers: { purpose: 0, industry: 0, deliverable: 6 }, contact: { referral: '' } });
  await db.insert('p1', at, { form: 'quick', answers: { purpose: 1, industry: 0, deliverable: 0 }, contact: { referral: '' } });
  await db.insert('p2', at, { form: 'quick', answers: { purpose: 2, industry: 0, deliverable: 0 }, contact: { referral: '' } });
  await db.insert('p3a', at, { form: 'quick', answers: { purpose: 3 }, contact: { referral: 'Instagram' } });
  await db.insert('p3b', at, { form: 'quick', answers: { purpose: 3 }, contact: { referral: '' } });
  const response = await stats.handleDigestStats({ request: get('/api/digest-stats', auth), env: env() }, { createClient: db.createClient, now: NOW });
  assert.equal(response.status, 200);
  const { yesterday } = (await response.json()).windows;
  assert.equal(yesterday.total, 4, '営業2件を除いた4件だけ');
  assert.deepEqual(yesterday.by_purpose, { consult: 2, estimate: 1, online: 1, sales: 2 });
  assert.deepEqual(yesterday.by_form, { quick: 4, standard: 0 });
  assert.equal(yesterday.by_referral.Instagram, 0, '営業のreferralは数えない');
  assert.equal(yesterday.by_referral['未回答'], 4);
});
