const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { DatabaseSync } = require('node:sqlite');
const { Miniflare, convertV4MiniflareOptions } = require('miniflare');
const { randomUUID } = require('node:crypto');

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

for (const runtime of ['workerd', 'Node']) test(`compiled Pages routes → real web SDK → local SQL (${runtime}, all external requests intercepted)`, async t => {
  // Wrangler builds a multipart module bundle. Read it without publishing it.
  const bundle = await readFile('.local/pages-worker.mjs');
  const boundary = bundle.toString('utf8').split('\r\n', 1)[0].slice(2);
  const parts = await new Response(bundle, { headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } }).formData();
  const metadata = JSON.parse(parts.get('metadata'));
  const script = await parts.get(metadata.main_module).text();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(await readFile('migrations/001_contact_submissions.sql', 'utf8'));
  let dbCalls = 0, challengeCalls = 0, challengeOK = true, dbOK = true;
  let fixtureError;
  const sent = [], mailEvents = new EventEmitter();
  const statements = new Map();
  function condition(value, results) {
    if (!value) return true;
    if (value.type === 'ok') return results[value.step] !== null;
    if (value.type === 'not') return !condition(value.cond, results);
    if (value.type === 'and') return value.conds.every(item => condition(item, results));
    if (value.type === 'or') return value.conds.some(item => condition(item, results));
    throw new Error('Unsupported fixture condition');
  }
  const bindings = {
    CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: 'https://contact.example.invalid',
    TURSO_DATABASE_URL: 'libsql://fixture.aws-ap-northeast-1.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token',
    TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret',
    CONTACT_SOURCE_PER_HOUR: '2', CONTACT_NOTIFY_PER_DAY: '2',
    CONTACT_NOTIFY_FROM: 'forms@example.invalid', CONTACT_NOTIFY_TO: 'owner@example.invalid', BREVO_API_KEY: 'fixture-not-a-key',
  };
  const dispatch = await dispatchFor(runtime, t, {
    modules: true, script, compatibilityDate: '2026-09-15', compatibilityFlags: ['nodejs_compat'], bindings,
    cf: false, host: '127.0.0.1', port: 0,
    outboundService: async request => {
      try {
      const url = new URL(request.url);
      if (url.hostname === 'challenges.cloudflare.com') {
        assert.equal(url.pathname, '/turnstile/v0/siteverify'); challengeCalls++;
        return Response.json({ success: challengeOK, hostname: 'contact.example.invalid', action: 'contact' });
      }
      if (url.hostname === 'api.brevo.com') {
        assert.equal(url.pathname, '/v3/smtp/email');
        sent.push(await request.json());
        mailEvents.emit('sent');
        return new Response('{}', { status: 201 });
      }
      assert.equal(url.hostname, 'fixture.aws-ap-northeast-1.turso.io', 'unexpected external traffic must not escape the fixture');
      assert.equal(url.pathname, '/v2/pipeline'); dbCalls++;
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-not-a-token');
      if (!dbOK) return new Response('fixture unavailable', { status: 503 });
      const body = await request.json();
      const results = body.requests.map(item => {
        if (item.type === 'close') return { type: 'ok', response: { type: 'close' } };
        if (item.type === 'store_sql') { statements.set(item.sql_id, item.sql); return { type: 'ok', response: { type: 'store_sql' } }; }
        if (item.type === 'close_sql') { statements.delete(item.sql_id); return { type: 'ok', response: { type: 'close_sql' } }; }
        assert.equal(item.type, 'batch');
        const steps = [];
        for (const step of item.batch.steps) {
          if (!condition(step.condition, steps)) { steps.push(null); continue; }
          const statement = db.prepare(step.stmt.sql || statements.get(step.stmt.sql_id)), columns = statement.columns();
          const args = (step.stmt.args || []).map(arg => arg.value ?? null);
          if (columns.length) {
            const rows = statement.all(...args);
            const values = rows.map(row => columns.map(({ name }) => {
              const value = row[name];
              if (typeof value === 'number') return { type: 'integer', value: String(value) };
              return value === null ? { type: 'null' } : { type: 'text', value };
            }));
            steps.push({ cols: columns.map(column => ({ name: column.name })), rows: values, affected_row_count: 0, last_insert_rowid: '0' });
          } else {
            const result = statement.run(...args);
            steps.push({ cols: [], rows: [], affected_row_count: Number(result.changes), last_insert_rowid: String(result.lastInsertRowid) });
          }
        }
        return { type: 'ok', response: { type: 'batch', result: { step_results: steps, step_errors: steps.map(() => null) } } };
      });
      return Response.json({ baton: null, base_url: null, results });
      } catch (error) { fixtureError = error; return new Response('fixture failed', { status: 500 }); }
    },
  });
  const origin = 'https://contact.example.invalid';
  const config = await dispatch(origin + '/api/runtime');
  assert.equal((await config.json()).ready, true);
  const preview = await dispatch('https://preview.example.invalid/api/runtime');
  assert.equal((await preview.json()).ready, false);
  const body = { id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-token', answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: 'Fixture', email: 'T.Est+one@gmail.com', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } };
  const submit = (payload = body, ip = '192.0.2.1') => dispatch(origin + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': ip }, body: JSON.stringify(payload) });
  const first = await submit();
  if (fixtureError) throw fixtureError;
  assert.equal(first.status, 201, JSON.stringify({ dbCalls, challengeCalls }));
  assert.deepEqual(await first.json(), { received: true, mode: 'cloud', id: body.id });
  assert.equal((await submit()).status, 200);
  assert.equal((await submit({ ...body, contact: { ...body.contact, notes: 'changed' } })).status, 409);
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 1);
  assert.equal(dbCalls, 4);
  challengeOK = false;
  assert.equal((await submit()).status, 403); assert.equal(dbCalls, 4);
  challengeOK = true; dbOK = false;
  const failed = await submit({ ...body, id: randomUUID() });
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'contact_unavailable' });
  assert.equal(db.prepare('SELECT count(*) AS total FROM contact_submissions').get().total, 1);
  assert.equal(challengeCalls, 5);
  dbOK = true;
  const quick = { ...body, id: randomUUID(), form: 'quick', answers: { industry: 1, deliverable: 6 }, contact: { name: 'Quick', email: 'test+two@googlemail.com', company: '', url: '', phone: '', notes: '', area: '', referral: '' } };
  const quickResponse = await submit(quick);
  if (fixtureError) throw fixtureError;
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
