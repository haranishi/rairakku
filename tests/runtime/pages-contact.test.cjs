const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { DatabaseSync } = require('node:sqlite');
const { Miniflare, convertV4MiniflareOptions } = require('miniflare');
const { randomUUID } = require('node:crypto');
const { contactFields } = require('../../contact-data.js');

function cell(value) {
  if (typeof value === 'number' || typeof value === 'bigint') return { type: 'integer', value: String(value) };
  return value === null ? { type: 'null' } : { type: 'text', value };
}

function waitUntil(ready, emitter, event) {
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(5000);
    const done = () => {
      emitter.off(event, onEvent);
      signal.removeEventListener('abort', onAbort);
    };
    const onEvent = () => { if (ready()) { done(); resolve(); } };
    const onAbort = () => { done(); reject(signal.reason); };
    emitter.on(event, onEvent);
    signal.addEventListener('abort', onAbort, { once: true });
    if (ready()) { done(); resolve(); }
  });
}

function waitForCount(list, count, emitter, event) {
  return waitUntil(() => list.length >= count, emitter, event);
}

function jstDate(now = new Date()) {
  const shifted = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${month}-${day}`;
}

async function dispatchFor(runtime, t, options) {
  if (runtime === 'workerd') {
    const mf = new Miniflare(convertV4MiniflareOptions(options));
    t.after(() => mf.dispose());
    return (input, init) => mf.dispatchFetch(input, init);
  }
  // Run the same bundle, SDK and SQL fixture where the process cannot open a loopback port.
  t.mock.method(globalThis, 'fetch', (input, init) => options.outboundService(new Request(input, init)));
  const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(options.script).toString('base64'));
  return async (input, init) => {
    const pending = [];
    const response = await worker.fetch(new Request(input, init), options.bindings, {
      waitUntil(promise) { pending.push(promise); }, passThroughOnException() {},
    });
    await Promise.all(pending);
    return response;
  };
}

function condition(value, results) {
  if (!value) return true;
  if (value.type === 'ok') return results[value.step] !== null;
  if (value.type === 'not') return !condition(value.cond, results);
  if (value.type === 'and') return value.conds.every(item => condition(item, results));
  if (value.type === 'or') return value.conds.some(item => condition(item, results));
  throw new Error('Unsupported fixture condition');
}

const baseBindings = {
  CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: 'https://contact.example.invalid',
  TURSO_DATABASE_URL: 'libsql://fixture.aws-ap-northeast-1.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token',
  TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret',
  CONTACT_SOURCE_PER_HOUR: '2', CONTACT_NOTIFY_PER_DAY: '2',
  CONTACT_NOTIFY_FROM: 'forms@example.invalid', CONTACT_NOTIFY_TO: 'owner@example.invalid', BREVO_API_KEY: 'fixture-not-a-key',
};

async function openRuntime(runtime, t, extraBindings = {}) {
  const bundle = await readFile('.local/pages-worker.mjs');
  const boundary = bundle.toString('utf8').split('\r\n', 1)[0].slice(2);
  const parts = await new Response(bundle, { headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } }).formData();
  const metadata = JSON.parse(parts.get('metadata'));
  const script = await parts.get(metadata.main_module).text();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(await readFile('migrations/001_contact_submissions.sql', 'utf8'));
  const state = { dbCalls: 0, challengeCalls: 0, challengeOK: true, dbOK: true, chatStatus: 201, fixtureError: undefined };
  const sent = [], chats = [], mailEvents = new EventEmitter(), chatEvents = new EventEmitter();
  // workerd は通知の完了を待たずに受付番号を返す。通知済みの再送は書き込み後に試す。
  const dbEvents = new EventEmitter();
  const notification = db.prepare("SELECT json_extract(payload_json, '$._notified') AS notified FROM contact_submissions WHERE id = ?");
  const waitForNotification = id => waitUntil(() => notification.get(id)?.notified, dbEvents, 'batch');
  const statements = new Map();
  const bindings = { ...baseBindings, ...extraBindings };
  function runStatement(stmt) {
    const statement = db.prepare(stmt.sql || statements.get(stmt.sql_id)), columns = statement.columns();
    const args = (stmt.args || []).map(arg => arg.value ?? null);
    if (columns.length) {
      const rows = statement.all(...args);
      const values = rows.map(row => columns.map(({ name }) => cell(row[name])));
      return { cols: columns.map(column => ({ name: column.name })), rows: values, affected_row_count: 0, last_insert_rowid: '0' };
    }
    const result = statement.run(...args);
    return { cols: [], rows: [], affected_row_count: Number(result.changes), last_insert_rowid: String(result.lastInsertRowid) };
  }
  const dispatch = await dispatchFor(runtime, t, {
    modules: true, script, compatibilityDate: '2026-09-15', compatibilityFlags: ['nodejs_compat'], bindings,
    cf: false, host: '127.0.0.1', port: 0,
    outboundService: async request => {
      try {
      const url = new URL(request.url);
      if (url.hostname === 'challenges.cloudflare.com') {
        assert.equal(url.pathname, '/turnstile/v0/siteverify'); state.challengeCalls++;
        return Response.json({ success: state.challengeOK, hostname: 'contact.example.invalid', action: 'contact' });
      }
      if (url.hostname === 'api.brevo.com') {
        assert.equal(url.pathname, '/v3/smtp/email');
        const message = await request.json();
        sent.push(message);
        mailEvents.emit('sent');
        return await state.mail?.(message) ?? new Response('{}', { status: 201 });
      }
      if (bindings.CHAT_WEBHOOK_URL && url.hostname === new URL(bindings.CHAT_WEBHOOK_URL).hostname) {
        assert.equal(url.href, bindings.CHAT_WEBHOOK_URL);
        chats.push({ authorization: request.headers.get('authorization'), body: await request.json() });
        chatEvents.emit('chat');
        return new Response(state.chatBody ?? '{}', { status: state.chatStatus });
      }
      assert.equal(url.hostname, 'fixture.aws-ap-northeast-1.turso.io', 'unexpected external traffic must not escape the fixture');
      assert.equal(url.pathname, '/v2/pipeline'); state.dbCalls++;
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-not-a-token');
      if (!state.dbOK) return new Response('fixture unavailable', { status: 503 });
      const body = await request.json();
      const results = body.requests.map(item => {
        if (item.type === 'close') return { type: 'ok', response: { type: 'close' } };
        if (item.type === 'store_sql') { statements.set(item.sql_id, item.sql); return { type: 'ok', response: { type: 'store_sql' } }; }
        if (item.type === 'close_sql') { statements.delete(item.sql_id); return { type: 'ok', response: { type: 'close_sql' } }; }
        if (item.type === 'execute') return { type: 'ok', response: { type: 'execute', result: runStatement(item.stmt) } };
        assert.equal(item.type, 'batch');
        const steps = [];
        for (const step of item.batch.steps) {
          if (!condition(step.condition, steps)) { steps.push(null); continue; }
          steps.push(runStatement(step.stmt));
        }
        return { type: 'ok', response: { type: 'batch', result: { step_results: steps, step_errors: steps.map(() => null) } } };
      });
      dbEvents.emit('batch');
      return Response.json({ baton: null, base_url: null, results });
      } catch (error) { state.fixtureError = error; return new Response('fixture failed', { status: 500 }); }
    },
  });
  return { dispatch, db, state, sent, chats, mailEvents, chatEvents, bindings, waitForNotification };
}

for (const runtime of ['workerd', 'Node']) test(`compiled Pages routes → real web SDK → local SQL (${runtime}, all external requests intercepted)`, async t => {
  const { dispatch, db, state, sent, mailEvents, bindings, waitForNotification } = await openRuntime(runtime, t);
  const origin = 'https://contact.example.invalid';
  const config = await dispatch(origin + '/api/runtime');
  assert.equal((await config.json()).ready, true);
  const preview = await dispatch('https://preview.example.invalid/api/runtime');
  assert.equal((await preview.json()).ready, false);
  const body = { id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-token', answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: 'Fixture', email: 'T.Est+one@gmail.com', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } };
  const submit = (payload = body, ip = '192.0.2.1') => dispatch(origin + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': ip }, body: JSON.stringify(payload) });
  const first = await submit();
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(first.status, 201, JSON.stringify({ dbCalls: state.dbCalls, challengeCalls: state.challengeCalls }));
  assert.deepEqual(await first.json(), { received: true, mode: 'cloud', id: body.id });
  await waitForNotification(body.id);
  assert.equal((await submit()).status, 200);
  assert.equal((await submit({ ...body, contact: { ...body.contact, notes: 'changed' } })).status, 409);
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 1);
  assert.equal(state.dbCalls, 5); // 保存・通知制限・通知済みの更新・再送・衝突
  state.challengeOK = false;
  assert.equal((await submit()).status, 403); assert.equal(state.dbCalls, 5);
  state.challengeOK = true; state.dbOK = false;
  const failed = await submit({ ...body, id: randomUUID() });
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'contact_unavailable' });
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 1);
  assert.equal(state.challengeCalls, 5);
  state.dbOK = true;
  const quick = { ...body, id: randomUUID(), form: 'quick', answers: { industry: 1, deliverable: 6 }, contact: { name: 'Quick', email: 'test+two@googlemail.com', company: '', url: '', phone: '', notes: '', area: '', referral: '' } };
  const quickResponse = await submit(quick);
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(quickResponse.status, 201);
  assert.deepEqual(await quickResponse.json(), { received: true, mode: 'cloud', id: quick.id });
  const row = db.prepare('SELECT payload_json FROM contact_submissions WHERE id = ?').get(quick.id);
  assert.ok(row.payload_json.includes('"form":"quick"'));
  assert.equal(JSON.parse(row.payload_json).form, 'quick');
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 2);
  const extra = { ...quick, id: randomUUID() };
  const limited = await submit(extra);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '3600');
  assert.equal((await limited.json()).error, 'source_rate_limited');
  await waitForNotification(quick.id);
  assert.equal((await submit(quick)).status, 200);
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 2);
  assert.equal((await submit(extra, '192.0.2.2')).status, 201);
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 3);
  // workerd can return the receipt while waitUntil is still delivering the operator's summary.
  const deadline = AbortSignal.timeout(5000);
  while (sent.length < 4) await once(mailEvents, 'sent', { signal: deadline });
  assert.deepEqual(sent.filter(m => m.to[0].email !== bindings.CONTACT_NOTIFY_TO).map(m => m.to[0].email), [body.contact.email]);
  const operator = sent.filter(m => m.to[0].email === bindings.CONTACT_NOTIFY_TO);
  assert.deepEqual(operator.filter(m => m.replyTo).map(m => m.replyTo.email).sort(), [body.contact.email, quick.contact.email].sort());
  assert.match(operator.find(m => !m.replyTo).textContent, /受付は3件.*うち1件/);
});

function longSubmission(quick) {
  const url = 'https://example.invalid/';
  const link = char => url.padEnd(299, char);
  const emailSuffix = '@' + ('e'.repeat(60) + '.').repeat(3) + 'invalid';
  const contact = {
    name: '名'.repeat(contactFields.name.max), company: '店'.repeat(contactFields.company.max),
    email: (quick ? 'q' : 'w').repeat(contactFields.email.max - emailSuffix.length) + emailSuffix,
    notes: 'あ'.repeat(contactFields.notes.max - 1) + '終',
    url: quick ? '' : url.padEnd(contactFields.url.max, '道'),
    phone: quick ? '' : '1'.repeat(contactFields.phone.max),
    area: quick ? '' : contactFields.area.options[0], referral: quick ? '' : '紹介・口コミ',
  };
  // 2本のURLとCRLFで600字。各行は300字以内、JSONでは改行がエスケープされる。
  if (quick) contact.links = link('道') + '\r\n' + link('店');
  return {
    id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud',
    turnstileToken: 'T'.repeat(2048), contact,
    ...(quick ? { form: 'quick', answers: { industry: 7, deliverable: 6 } }
      : { answers: { intent: 2, industry: 7, role: 2, current: 5, pain: [0, 1, 2, 3, 4, 5], goal: 5, timing: 3, budget: 4 } }),
  };
}

test('3バイト文字で全欄を埋めた場合もJSON本文が32768バイトに収まる', t => {
  // 実際のフォームでは共存しない欄やURLのASCII部分も、容量の試算ではすべて含める。
  const body = longSubmission(false);
  body.form = 'quick';
  body.answers.deliverable = 6;
  for (const [key, field] of Object.entries(contactFields)) body.contact[key] = 'あ'.repeat(field.max);
  body.contact.links = 'あ'.repeat(600);
  const bytes = Buffer.byteLength(JSON.stringify(body));
  t.diagnostic('全欄を含む容量の試算: ' + bytes + ' bytes');
  assert.ok(bytes < 32768);
});

for (const runtime of ['workerd', 'Node']) test(`上限の相談文を保存・通知し、超過した本文は拒否する (${runtime})`, async t => {
  const { dispatch, db, sent, mailEvents, bindings, waitForNotification } = await openRuntime(runtime, t);
  const origin = 'https://contact.example.invalid';
  const post = body => dispatch(origin + '/api/contact', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body,
  });
  for (const quick of [true, false]) {
    const body = longSubmission(quick), json = JSON.stringify(body);
    const bytes = Buffer.byteLength(json);
    t.diagnostic((quick ? 'かんたん相談' : '相談メモ') + ': ' + bytes + ' bytes');
    assert.ok(bytes < 32768);
    if (quick) {
      assert.equal(body.contact.links.length, 600);
      assert.ok(json.includes('\\r\\n'));
    }
    assert.equal((await post(json)).status, 201);
    await waitForNotification(body.id);
    assert.equal((await post(json)).status, 200);
    const row = db.prepare('SELECT payload_json FROM contact_submissions WHERE id = ?').get(body.id);
    assert.equal(JSON.parse(row.payload_json).contact.notes, body.contact.notes);
    await waitUntil(() => sent.filter(mail => mail.textContent.includes(body.id)).length === 2, mailEvents, 'sent');
    const notice = sent.find(mail => mail.to[0].email === bindings.CONTACT_NOTIFY_TO && mail.textContent.includes(body.id));
    assert.ok(notice.textContent.includes('\n— 補足 —\n' + body.contact.notes + '\n'));
    const reply = sent.find(mail => mail.to[0].email === body.contact.email);
    assert.ok(reply.textContent.includes(body.id));
    assert.ok(!reply.textContent.includes('ああ'));
    const invalid = { ...body, id: randomUUID(), contact: { ...body.contact, notes: body.contact.notes + '超' } };
    assert.equal((await post(JSON.stringify(invalid))).status, 422);
  }
  const json = JSON.stringify(longSubmission(true));
  const oversized = json + ' '.repeat(32769 - Buffer.byteLength(json));
  assert.equal(Buffer.byteLength(oversized), 32769);
  assert.equal((await post(oversized)).status, 413);
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 2);
});

// 時間切れは実行環境が投げる例外の名前で見分けるので、実際の workerd で5秒待って確かめる。
for (const [runtime, first] of [['workerd', '時間切れ'], ['workerd', 503], ['Node', 503]]) test(`メールが1回目で送れなければ、同じ鍵で1回だけやり直す (${runtime}・${first})`, async t => {
  const { dispatch, state, sent, mailEvents } = await openRuntime(runtime, t);
  const seen = new Set();
  state.mail = async message => {
    const key = message.headers.idempotencyKey;
    if (seen.has(key)) return;
    seen.add(key);
    if (first !== '時間切れ') return new Response('{}', { status: first });
    await new Promise(resolve => setTimeout(resolve, 6000));
  };
  const origin = 'https://contact.example.invalid';
  const body = { id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-token', answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: 'Fixture', email: 'fixture@example.invalid', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } };
  const created = await dispatch(origin + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(created.status, 201);
  await waitForCount(sent, 2, mailEvents, 'sent');
  if (first === '時間切れ') await new Promise(resolve => setTimeout(resolve, 4000));
  await waitForCount(sent, 4, mailEvents, 'sent');
  await new Promise(resolve => setTimeout(resolve, 1500));
  const attempts = Object.values(Object.groupBy(sent, mail => mail.headers.idempotencyKey));
  assert.deepEqual(attempts.map(mails => mails.length), [2, 2], '通知と自動返信を2回ずつ。3回目は送らない');
  for (const [once, again] of attempts) assert.deepEqual(again, once);
});

const CHAT_URL = 'https://chat.example.org/api/hooks/42/messages';
const CHAT_TOKEN = 'rwh_fixture_do_not_log';
const DIGEST_TOKEN = 'fixture-digest-token-32chars-min';

for (const runtime of ['workerd', 'Node']) test(`チャットは新規の1回だけ、失敗しても受付とメールは残る。件数の口は401 (${runtime})`, async t => {
  const { dispatch, state, sent, chats, mailEvents, chatEvents, waitForNotification } = await openRuntime(runtime, t, {
    CONTACT_SOURCE_PER_HOUR: '20', CONTACT_NOTIFY_PER_DAY: '20',
    CHAT_WEBHOOK_URL: CHAT_URL, CHAT_WEBHOOK_TOKEN: CHAT_TOKEN, DIGEST_STATS_TOKEN: DIGEST_TOKEN,
  });
  const origin = 'https://contact.example.invalid';
  const missing = await dispatch(origin + '/api/digest-stats');
  const wrong = await dispatch(origin + '/api/digest-stats', { headers: { authorization: 'Bearer fixture-digest-token-32chars-xxx' } });
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(await missing.json(), { error: 'unauthorized' });
  assert.deepEqual(await wrong.json(), { error: 'unauthorized' });
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  const posted = await dispatch(origin + '/api/digest-stats', { method: 'POST' });
  assert.equal(posted.status, 405);
  assert.equal(posted.headers.get('allow'), 'GET');
  const empty = await dispatch(origin + '/api/digest-stats', { headers: { authorization: `Bearer ${DIGEST_TOKEN}` } });
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(empty.status, 200);
  const emptyBody = await empty.json();
  assert.equal(emptyBody.windows.yesterday.total, 0);
  assert.equal(emptyBody.windows.last7.total, 0);
  assert.equal(emptyBody.windows.last90.total, 0);
  assert.equal(typeof emptyBody.generated_at, 'string');
  assert.equal(Object.hasOwn(emptyBody.windows, 'since'), false);
  assert.equal(empty.headers.get('x-content-type-options'), 'nosniff');

  const body = { id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-token', answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: 'Fixture', email: 'fixture@example.invalid', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } };
  const submit = payload => dispatch(origin + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.9' }, body: JSON.stringify(payload) });
  const created = await submit(body);
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(created.status, 201);
  await waitForCount(chats, 1, chatEvents, 'chat');
  assert.equal(chats.length, 1);
  assert.equal(chats[0].authorization, `Bearer ${CHAT_TOKEN}`);
  assert.equal(chats[0].body.client_id, body.id);
  assert.equal(chats[0].body.text.includes('Fixture'), false);
  assert.equal(chats[0].body.text.includes('fixture@example.invalid'), false);
  await waitForNotification(body.id);
  assert.equal((await submit(body)).status, 200);
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(chats.length, 1, '再送ではチャットしない');

  state.chatStatus = 500;
  const second = { ...body, id: randomUUID() };
  const failedChat = await submit(second);
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(failedChat.status, 201);
  assert.deepEqual(await failedChat.json(), { received: true, mode: 'cloud', id: second.id });
  await waitForCount(chats, 3, chatEvents, 'chat');
  assert.equal(chats.length, 3);
  assert.equal(chats[1].body.client_id, second.id);
  assert.equal(chats[2].body.client_id, second.id);
  await waitUntil(() => sent.some(mail => mail.textContent.includes(second.id)), mailEvents, 'sent');

  const counted = await dispatch(origin + `/api/digest-stats?since=${jstDate()}`, { headers: { authorization: `Bearer ${DIGEST_TOKEN}` } });
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(counted.status, 200);
  const countedBody = await counted.json();
  assert.ok(countedBody.windows.since.total >= 1);
  const text = JSON.stringify(countedBody);
  assert.equal(text.includes('Fixture'), false);
  assert.equal(text.includes('@'), false);
  assert.equal(text.includes('fixture@example.invalid'), false);
});

// 本番の送り先（Slack）の経路を、実際の Workers 実行環境（workerd）でも通す。
// 実在の URL ではない。リポジトリに URL 形の文字列を残さないよう、部品から組み立てる。
const SLACK_FIXTURE_URL = ['https://hooks.slack.com/services', 'T00000000', 'B00000000', 'X'.repeat(24)].join('/');

for (const runtime of ['workerd', 'Node']) test(`Slack の送り先は、新規の1回だけ・認証なし・再送なしで、失敗しても受付とメールは残る (${runtime})`, async t => {
  const { dispatch, state, sent, chats, mailEvents, chatEvents, waitForNotification } = await openRuntime(runtime, t, {
    CONTACT_SOURCE_PER_HOUR: '20', CONTACT_NOTIFY_PER_DAY: '20', CHAT_WEBHOOK_URL: SLACK_FIXTURE_URL,
  });
  state.chatStatus = 200;
  state.chatBody = 'ok';
  const origin = 'https://contact.example.invalid';
  const body = { id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-token', answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: 'Fixture', email: 'fixture@example.invalid', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } };
  const submit = payload => dispatch(origin + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.9' }, body: JSON.stringify(payload) });

  const created = await submit(body);
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(created.status, 201);
  await waitForCount(chats, 1, chatEvents, 'chat');
  assert.equal(chats.length, 1);
  assert.equal(chats[0].authorization, null, 'Slack へ Authorization は送らない');
  assert.deepEqual(Object.keys(chats[0].body), ['text'], 'Slack へは text だけを送る（client_id は付けない）');
  assert.match(chats[0].body.text, /^📩 \*新しい相談が届きました\*/);
  assert.equal(chats[0].body.text.includes('Fixture'), false);
  assert.equal(chats[0].body.text.includes('fixture@example.invalid'), false);
  assert.equal(/[<>]/.test(chats[0].body.text), false, 'Slack の本文に生の < > を残さない');
  await waitForNotification(body.id);
  assert.equal((await submit(body)).status, 200);
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(chats.length, 1, '再送ではチャットしない');

  state.chatStatus = 500;
  state.chatBody = 'server error';
  const second = { ...body, id: randomUUID() };
  const failedChat = await submit(second);
  if (state.fixtureError) throw state.fixtureError;
  assert.equal(failedChat.status, 201);
  assert.deepEqual(await failedChat.json(), { received: true, mode: 'cloud', id: second.id });
  await waitForCount(chats, 2, chatEvents, 'chat');
  await waitUntil(() => sent.some(mail => mail.textContent.includes(second.id)), mailEvents, 'sent');
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(chats.length, 2, 'Slack は二重投稿を避けるため、失敗しても再送しない');
});

for (const runtime of ['workerd', 'Node']) test(`4用件の保存・通知（営業は自動返信なし）・ダイジェスト集計 (${runtime})`, async t => {
  const { dispatch, db, state, sent, mailEvents, bindings } = await openRuntime(runtime, t, {
    CONTACT_SOURCE_PER_HOUR: '20', CONTACT_NOTIFY_PER_DAY: '20', DIGEST_STATS_TOKEN: DIGEST_TOKEN,
  });
  const origin = 'https://contact.example.invalid';
  const submit = payload => dispatch(origin + '/api/contact', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.15' },
    body: JSON.stringify(payload),
  });
  const base = () => ({ id: randomUUID(), form: 'quick', website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-token' });

  // 1. オンライン相談（slots 保存、通知に載せ自動返信に載せない）
  const online = { ...base(), answers: { purpose: 2, industry: 1, deliverable: 6 }, contact: { name: 'Online', email: 'onl@例え.invalid', company: '', slots: '12/15午後', notes: '' } };
  assert.equal((await submit(online)).status, 201);
  // 2. 営業（業種なし通過、自動返信なし）
  const sales = { ...base(), answers: { purpose: 3 }, contact: { name: 'Sales', email: 'sales@example.invalid', company: '営業株式会社', notes: 'ご提案' } };
  assert.equal((await submit(sales)).status, 201);
  // 3. 旧形式（purpose なし -> answers に purpose を足さない）
  const legacy = { ...base(), answers: { industry: 0, deliverable: 0 }, contact: { name: 'Legacy', email: 'leg@example.invalid', company: '', notes: '' } };
  assert.equal((await submit(legacy)).status, 201);
  // 4. 不正な purpose は 422
  assert.equal((await submit({ ...base(), answers: { purpose: 9, industry: 0, deliverable: 0 }, contact: { name: 'Bad', email: 'bad@example.invalid', company: '', notes: '' } })).status, 422);

  if (state.fixtureError) throw state.fixtureError;
  // online(2通) + sales(1通: 自動返信なし) + legacy(2通) = 計5通
  await waitForCount(sent, 5, mailEvents, 'sent');
  assert.equal(sent.length, 5);
  assert.equal(sent.some(m => m.to[0].email === 'sales@example.invalid'), false, '営業には自動返信を送らない');
  const onlineReply = sent.find(m => m.to[0].email === 'onl@xn--r8jz45g.invalid');
  assert.ok(onlineReply && !onlineReply.textContent.includes('12/15午後'));
  const legacyRow = JSON.parse(db.prepare('SELECT payload_json FROM contact_submissions WHERE id = ?').get(legacy.id).payload_json);
  assert.equal('purpose' in legacyRow.answers, false);
  const salesRow = JSON.parse(db.prepare('SELECT payload_json FROM contact_submissions WHERE id = ?').get(sales.id).payload_json);
  assert.deepEqual(salesRow.answers, { purpose: 3 });

  const statsRes = await dispatch(origin + `/api/digest-stats?since=${jstDate()}`, { headers: { authorization: `Bearer ${DIGEST_TOKEN}` } });
  assert.equal(statsRes.status, 200);
  const { since } = (await statsRes.json()).windows;
  assert.equal(since.total, 2, '営業を除いた2件');
  assert.deepEqual(since.by_purpose, { consult: 1, estimate: 0, online: 1, sales: 1 });
});
