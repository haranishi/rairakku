const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createClient } = require('@libsql/client');
let api, schema;
// local-server と同じ値。ブラウザ側の照合にも使う。
const quickExpected = {
  answers: { industry: 1, deliverable: 6 },
  contact: { name: 'Quick Name', email: 'quick@example.invalid', company: 'Quick Shop', url: '', phone: '', notes: 'Quick Notes https://example.invalid/notes', area: '', referral: '', links: '' },
  memo: { 業種: '美容・サロン・治療院', 作りたいもの: 'その他・相談して決めたい' },
  theme: 'かんたん相談：その他・相談して決めたい',
  recommendation: { kind: 'consult', name: 'まずは、やりたいことを一緒に整理', description: '30分の無料相談で、今の状況と優先したいことを整理します。作るものが決まっていなくても大丈夫です。', plan: '無料相談', price: '相談・お見積もり無料', minPrice: null, period: '内容と素材の状況でご案内', notes: [] },
};
const quickPayload = () => ({
  ...payload(), id: '12345678-1234-4234-8234-123456789abc', form: 'quick',
  answers: { industry: 1, deliverable: 6, goal: 0, extra: '捨てる' },
  contact: { name: ' Quick Name ', email: ' quick@example.invalid ', company: ' Quick Shop ', notes: ' Quick Notes https://example.invalid/notes ' },
});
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
test('quickの正規化と保存は固定した期待値に一致する', async t => {
  const body = quickPayload(), normalized = api.normalizeSubmission(body);
  assert.deepEqual(normalized, { id: body.id, ...quickExpected, consent: true, policyVersion: body.policyVersion, form: 'quick' });
  const client = await database(t), deps = dependencies(client);
  assert.equal((await api.handleContact({ request: request(body), env: env() }, deps)).status, 201);
  assert.equal((await api.handleContact({ request: request(body), env: env() }, deps)).status, 200);
  assert.equal((await api.handleContact({ request: request({ ...body, contact: { ...body.contact, notes: '違う内容' } }), env: env() }, deps)).status, 409);
  const { rows } = await client.execute('SELECT * FROM contact_submissions');
  assert.equal(rows.length, 1);
  const { _source, _attempt, ...saved } = JSON.parse(rows[0].payload_json);
  assert.match(_source, /^[0-9a-f]{64}$/);
  assert.match(_attempt, /^[0-9a-f-]{36}$/);
  assert.deepEqual(saved, normalized);
  const canonical = { answers: quickExpected.answers, contact: quickExpected.contact, consent: true, policyVersion: body.policyVersion };
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  assert.equal(rows[0].payload_hash, hash({ ...canonical, form: 'quick' }));
  assert.notEqual(rows[0].payload_hash, hash(canonical));
});
test('quickのお店のリンクは、正規化して保存し、通知にだけ載せる。自動返信には載せない', async t => {
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  const body = quickPayload();
  body.contact = { ...body.contact, links: ' https://example.invalid/shop?utm=1#top \n\nhttps://www.instagram.com/shop.lk/\nhttps://example.invalid/shop ' };
  const normalized = api.normalizeSubmission(body);
  assert.equal(normalized.contact.links, 'https://example.invalid/shop\nhttps://www.instagram.com/shop.lk/');
  assert.equal((await api.handleContact({ request: request(body), env: mailEnv() }, deps)).status, 201);
  const { rows } = await client.execute('SELECT payload_json, payload_hash FROM contact_submissions');
  assert.equal(JSON.parse(rows[0].payload_json).contact.links, normalized.contact.links);
  // 重複判定のハッシュはリンクを含む（同じ番号でリンクだけ変えると409）
  assert.equal((await api.handleContact({ request: request({ ...body, contact: { ...body.contact, links: 'https://other.example.invalid/' } }), env: mailEnv() }, deps)).status, 409);
  const [notify, reply] = sent.map(item => item.message);
  assert.ok(notify.textContent.includes('お店のリンク:\n  https://example.invalid/shop\n  https://www.instagram.com/shop.lk/\n'));
  assert.ok(!notify.textContent.includes('utm=1'));
  for (const marker of ['お店のリンク', 'example.invalid/shop', 'instagram.com']) {
    assert.ok(!reply.textContent.includes(marker), marker);
    assert.ok(!reply.subject.includes(marker), marker);
  }
});
test('quickの不正なお店のリンクは422', async () => {
  const bad = ['example.invalid/shop', '@shop.lk', 'javascript:alert(1)', 'https://user:pw@example.invalid/', 'https://localhost/', Array.from({ length: 6 }, (_, i) => 'https://e' + i + '.example.invalid/').join('\n'), 'x'.repeat(601), 123, ['https://example.invalid/']];
  for (const links of bad) {
    const body = quickPayload();
    body.contact = { ...body.contact, links };
    assert.throws(() => api.normalizeSubmission(body), error => error.status === 422 && error.code === 'invalid_submission', String(links).slice(0, 30));
  }
});
test('相談メモの送信にお店のリンクを付けても、保存しない', () => {
  const body = payload();
  body.contact = { ...body.contact, links: 'https://example.invalid/shop' };
  assert.equal('links' in api.normalizeSubmission(body).contact, false);
});
test('不正なformは422で、DBと外部確認へ進まない', async () => {
  for (const form of ['wizard', 1, null, [], {}, false, '']) {
    const response = await api.handleContact({ request: request({ ...payload(), form }), env: env() }, { fetch: () => assert.fail('検証前に通信した'), createClient: () => assert.fail('DBを開いた') });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'invalid_submission' });
  }
});
test('quickの不正な入力とハニーポットは422', async () => {
  const base = quickPayload();
  const invalid = [
    { ...base, website: 'bot' }, { ...base, website: null }, { ...base, consent: false },
    ...[null, [], {}, { industry: 8, deliverable: 6 }, { industry: 1, deliverable: 7 }].map(answers => ({ ...base, answers })),
    ...Object.entries({ url: 'https://example.invalid/', phone: '0123456789', area: '県外・オンラインを希望', referral: 'Instagram', name: '', email: 'invalid', notes: 'a\u202eb' }).map(([key, value]) => ({ ...base, contact: { ...base.contact, [key]: value } })),
  ];
  for (const body of invalid) {
    assert.equal((await api.handleContact({ request: request(body), env: env() }, { fetch: () => assert.fail('検証前に通信した') })).status, 422);
  }
});
test('相談メモの保存形とハッシュを変えない', async t => {
  const body = { ...payload(), id: '12345678-1234-4234-8234-123456789abc' };
  const answers = { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 };
  const contact = { name: 'Test', email: 'test@example.invalid', company: '', url: 'https://example.invalid/', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' };
  const normalized = api.normalizeSubmission(body);
  assert.deepEqual(normalized.answers, answers);
  assert.deepEqual(normalized.contact, contact);
  assert.deepEqual(Object.keys(normalized).sort(), ['answers', 'consent', 'contact', 'id', 'memo', 'policyVersion', 'recommendation', 'theme']);
  const client = await database(t);
  await api.saveSubmission(client, normalized);
  const { rows } = await client.execute('SELECT * FROM contact_submissions');
  const policyVersion = '2026-09-17-cloud';
  const expectedHash = createHash('sha256').update(JSON.stringify({ answers, contact, consent: true, policyVersion })).digest('hex');
  assert.equal(rows[0].payload_hash, expectedHash);
  assert.deepEqual(JSON.parse(rows[0].payload_json), normalized);
});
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
test('quickの通知に入口と見出しがあり、自動返信に自由記述がない', async t => {
  const client = await database(t), body = quickPayload();
  const { deps, sent } = mailDependencies(client);
  assert.equal((await api.handleContact({ request: request(body), env: mailEnv() }, deps)).status, 201);
  assert.equal(sent.length, 2);
  const [notify, reply] = sent.map(item => item.message);
  for (const message of [notify, reply]) {
    assert.ok(message.textContent.includes('受付番号: ' + body.id + '\n入口: かんたん相談（短いフォーム）\n\n'));
    assert.ok(message.textContent.includes('— ご入力の内容 —'));
    assert.ok(!message.textContent.includes('— 相談メモ —'));
  }
  assert.equal(notify.subject, '【相談】Quick Name 様 / 無料相談 / かんたん相談：その他・相談して決めたい');
  for (const marker of Object.values(quickExpected.contact).filter(Boolean)) {
    assert.ok(notify.textContent.includes(marker));
    assert.ok(!reply.textContent.includes(marker));
    assert.ok(!reply.subject.includes(marker));
  }
  assert.deepEqual(reply.to, [{ email: quickExpected.contact.email }]);
  for (const marker of ['Quick Name', 'Quick Shop', 'Quick Notes', 'example.invalid/notes']) assert.ok(!JSON.stringify(reply).includes(marker));
  // 受付が拒む欄でも、通知側から自由記述が漏れないようにする。
  const { notifySubmission } = await import('../../server/notify.mjs');
  const messages = [];
  const submission = api.normalizeSubmission(body);
  await notifySubmission({ from: 'owner@example.invalid', to: 'owner@example.invalid', key: 'fixture-not-a-key' }, {
    ...submission, contact: { ...submission.contact, url: 'https://example.invalid/URL-MARKER', phone: '0123-45-6789' },
  }, async (url, init) => { messages.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); },
  { notify: true, autoReply: true, reasons: [] });
  for (const marker of ['https://example.invalid/URL-MARKER', '0123-45-6789']) {
    assert.ok(messages[0].textContent.includes(marker));
    assert.ok(!messages[1].textContent.includes(marker));
    assert.ok(!messages[1].subject.includes(marker));
  }
});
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
  body.answers.budget = 1;
  body.answers.deliverable = 2;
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
    assert.ok(message.textContent.includes('プラン: ホームページ＋予約（月8,000円）'));
    assert.ok(message.textContent.includes('ホームページ＋予約 / 月8,000円（税込） / 内容と素材の状況でご案内'));
    assert.deepEqual(Object.keys(message.headers), ['idempotencyKey'], 'Brevoは空のheadersを400で拒む。入れるのは二重送信を防ぐ鍵だけ');
    assert.match(message.headers.idempotencyKey, /^[0-9a-f-]{36}$/);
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
  const badTo = { ...mailEnv(), CONTACT_NOTIFY_TO: 'not-an-email', CONTACT_SOURCE_PER_HOUR: '4' };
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

// --- ご用件（purpose）の保存と通知 -------------------------------------------
test('4用件の正規化・保存形・拒否条件、および旧形式（purposeなし）の完全互換', async t => {
  const base = quickPayload();
  // 旧形式（purposeなし）は answers に purpose を足さず、contact に slots も入らない
  const legacy = api.normalizeSubmission(base);
  assert.equal('purpose' in legacy.answers, false);
  assert.equal('slots' in legacy.contact, false);
  // 相談（purpose: 0）
  const consult = api.normalizeSubmission({ ...base, answers: { purpose: 0, industry: 1, deliverable: 6 } });
  assert.deepEqual(consult.answers, { purpose: 0, industry: 1, deliverable: 6 });
  assert.equal(consult.memo['ご用件'], 'まずは相談したい');
  assert.equal(consult.theme, 'かんたん相談：その他・相談して決めたい');
  assert.equal('slots' in consult.contact, false);
  // 見積もり（purpose: 1）
  const estimate = api.normalizeSubmission({ ...base, answers: { purpose: 1, industry: 0, deliverable: 0 } });
  assert.deepEqual(estimate.answers, { purpose: 1, industry: 0, deliverable: 0 });
  assert.equal(estimate.memo['ご用件'], '見積もりを依頼したい');
  assert.equal(estimate.theme, '見積もり依頼：ホームページ（複数ページ）');
  // オンライン（purpose: 2）
  const online = api.normalizeSubmission({
    ...base,
    answers: { purpose: 2, industry: 2, deliverable: 2 },
    contact: { ...base.contact, slots: ' 12/15（火）午後、12/16（水）19時以降 ' },
  });
  assert.deepEqual(online.answers, { purpose: 2, industry: 2, deliverable: 2 });
  assert.equal(online.memo['ご用件'], 'オンラインで話したい');
  assert.equal(online.contact.slots, '12/15（火）午後、12/16（水）19時以降');
  assert.equal(online.theme, 'オンライン相談：予約・問い合わせの仕組み');
  // 営業（purpose: 3）: 業種なしでも通り、余分な回答は落とす
  const sales = api.normalizeSubmission({
    ...base,
    answers: { purpose: 3, industry: 1, deliverable: 6 },
    contact: { name: 'Sales Person', email: 'sales@example.invalid', company: '株式会社テスト', notes: 'サービスのご提案です。' },
  });
  assert.deepEqual(sales.answers, { purpose: 3 });
  assert.deepEqual(sales.memo, { ご用件: '営業・ご提案のご連絡' });
  assert.equal(sales.theme, '営業・ご提案のご連絡');
  assert.deepEqual(sales.recommendation, {
    kind: 'sales', name: '営業・ご提案のご連絡', plan: '営業', price: '-', period: '-', description: '', notes: [],
  });
  assert.equal('slots' in sales.contact, false);
  // 不正な組み合わせは 422
  const badCases = [
    { ...base, answers: { purpose: 0 } }, // 相談で業種なし
    { ...base, answers: { purpose: 1 } }, // 見積もりで業種なし
    { ...base, answers: { purpose: 2, industry: 1, deliverable: 6 } }, // オンラインで slots なし
    { ...base, answers: { purpose: 0, industry: 1, deliverable: 6 }, contact: { ...base.contact, slots: '12/15' } }, // 相談に slots
    { ...base, answers: { purpose: 3 }, contact: { name: 'A', email: 'a@example.invalid', company: '', notes: '提案' } }, // 営業で会社名なし
    { ...base, answers: { purpose: 3 }, contact: { name: 'A', email: 'a@example.invalid', company: 'A社', notes: '' } }, // 営業で提案なし
    { ...base, answers: { purpose: 4, industry: 1, deliverable: 6 } }, // 不正な purpose
    { ...base, answers: { purpose: '3' } }, // 文字列 purpose
    { ...base, answers: { purpose: null, industry: 1, deliverable: 6 } }, // null purpose
  ];
  for (const bad of badCases) {
    assert.throws(() => api.normalizeSubmission(bad), error => error.status === 422 && error.code === 'invalid_submission');
  }
});

test('用件ごとのメール件名・本文・自動返信の送り分け（営業は自動返信なし、オンラインは自動返信に日時を載せない）', async t => {
  t.mock.method(console, 'warn', () => {});
  const client = await database(t);
  const { deps, sent } = mailDependencies(client);
  const settings = { ...mailEnv(), CONTACT_SOURCE_PER_HOUR: '10' };

  // 1. 見積もり
  const estBody = {
    ...quickPayload(), id: randomUUID(),
    answers: { purpose: 1, industry: 0, deliverable: 0 },
    contact: { name: 'Estimate User', email: 'est@example.invalid', company: '', notes: '見積もり希望' },
  };
  assert.equal((await api.handleContact({ request: request(estBody), env: settings }, deps)).status, 201);
  assert.equal(sent.length, 2);
  assert.ok(sent[0].message.subject.startsWith('【見積もり】'));
  assert.ok(sent[0].message.textContent.includes('見積もり依頼が届きました'));
  assert.ok(sent[1].message.subject.includes('見積もりのご依頼を受け付けました'));

  // 2. オンライン相談
  sent.length = 0;
  const onlBody = {
    ...quickPayload(), id: randomUUID(),
    answers: { purpose: 2, industry: 1, deliverable: 6 },
    contact: { name: 'Online User', email: 'onl@example.invalid', company: '', slots: 'SLOT-MARKER 12/15午後', notes: '' },
  };
  assert.equal((await api.handleContact({ request: request(onlBody), env: settings }, deps)).status, 201);
  assert.equal(sent.length, 2);
  assert.ok(sent[0].message.subject.startsWith('【オンライン相談】'));
  assert.ok(sent[0].message.textContent.includes('ご希望の日時: SLOT-MARKER 12/15午後'));
  assert.ok(sent[1].message.subject.includes('オンライン相談のお申し込みを受け付けました'));
  assert.ok(sent[1].message.textContent.includes('オンライン相談の日程は、ご希望の日時をもとに、メールで調整します。'));
  assert.equal(sent[1].message.textContent.includes('SLOT-MARKER'), false, '自動返信に希望日時（自由記述）を載せない');
  // 項目の行（「ご希望の日時: …」）は載せない。案内文の「ご希望の日時をもとに」は載せてよい。
  assert.equal(sent[1].message.textContent.includes('ご希望の日時:'), false);

  // 3. 営業（通知のみ、自動返信は送らない）
  sent.length = 0;
  const salesBody = {
    ...quickPayload(), id: randomUUID(),
    answers: { purpose: 3 },
    contact: { name: '営業 太郎', email: 'sales@example.invalid', company: 'サンプル営業株式会社', notes: 'ご提案の本文', links: 'https://example.invalid/deck' },
  };
  assert.equal((await api.handleContact({ request: request(salesBody), env: settings }, deps)).status, 201);
  assert.equal(sent.length, 1, '営業は運営通知だけで自動返信を送らない');
  assert.equal(sent[0].message.to[0].email, 'owner@example.invalid');
  assert.equal(sent[0].message.subject, '【営業】サンプル営業株式会社（営業 太郎 様）');
  assert.ok(sent[0].message.textContent.includes('営業・ご提案のご連絡が届きました'));
  assert.ok(sent[0].message.textContent.includes('— ご提案の内容 —'));
  assert.ok(sent[0].message.textContent.includes('ご提案の本文'));
});
