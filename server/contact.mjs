import data from '../contact-data.js';
import { createClient } from '@libsql/client/web';
import { chatConfiguration, notifyChat } from './chat-notify.mjs';
import { mailConfiguration, missingMailSettings, notifySubmission } from './notify.mjs';
import { guardLimits, NOTIFY_ONLY, planMailFor } from './mail-guard.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POLICY = '2026-09-17-cloud';
const ACTION = 'contact';
// Turso uses both <database>.turso.io and <database>.<region>.turso.io.
const TURSO_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+turso\.io$/;

class ContactError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
function reject(status, code) { throw new ContactError(status, code); }
export function reply(status, body, headers = {}) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', ...headers,
  } });
}

// Turso の接続先。問い合わせと件数集計で同じ検査を使う（ホストは turso.io だけ）。
export function tursoDatabase(env) {
  try {
    if (!env?.TURSO_AUTH_TOKEN) return null;
    const url = new URL(env.TURSO_DATABASE_URL);
    if (!['libsql:', 'https:'].includes(url.protocol) || url.hostname.length > 253 || !TURSO_HOST.test(url.hostname) ||
        url.username || url.password || url.port || url.search || url.hash || !['', '/'].includes(url.pathname)) return null;
    return { url: `https://${url.hostname}` };
  } catch { return null; }
}

// Missing configuration always closes the cloud receiver. Never fall back to a
// local file, browser storage or a fake success response in a Pages deployment.
export function configuration(env, request) {
  try {
    if (env.CONTACT_ENABLED !== 'true' || !env.TURNSTILE_SECRET_KEY) return null;
    if (!/^0x[A-Za-z0-9_-]{10,100}$/.test(env.TURNSTILE_SITE_KEY || '')) return null;
    const database = tursoDatabase(env);
    if (!database) return null;
    const requestURL = new URL(request.url);
    const origins = (env.CONTACT_ALLOWED_ORIGINS || '').split(',').map(value => value.trim());
    if (requestURL.protocol !== 'https:' || !origins.includes(requestURL.origin)) return null;
    return { url: database.url, siteKey: env.TURNSTILE_SITE_KEY, origin: requestURL.origin, hostname: requestURL.hostname };
  } catch { return null; }
}

export function handleRuntime({ request, env }) {
  if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
  const config = configuration(env, request);
  return reply(200, {
    mode: 'cloud', ready: !!config, mail: !!(config && mailConfiguration(env)),
    ...(config ? { turnstileSiteKey: config.siteKey, policyVersion: POLICY } : {}),
  });
}

export async function readJSON(request, limit = 32768) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) reject(415, 'json_required');
  if (Number(request.headers.get('content-length')) > limit) reject(413, 'body_too_large');
  if (!request.body) reject(400, 'invalid_json');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); reject(413, 'body_too_large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { reject(400, 'invalid_json'); }
}

export function normalizeSubmission(body) {
  if (!body || Array.isArray(body) || typeof body !== 'object' || typeof body.id !== 'string' ||
      !UUID.test(body.id) || body.website !== '' || body.consent !== true || body.policyVersion !== POLICY ||
      (body.form !== undefined && body.form !== 'quick') ||
      !(body.form === 'quick' ? data.validQuickAnswers(body.answers) : data.validAnswers(body.answers))) reject(422, 'invalid_submission');
  const quick = body.form === 'quick';
  const hasPurpose = quick && body.answers.purpose !== undefined;
  const purpose = hasPurpose ? data.purposes[body.answers.purpose] : 'consult';
  const result = data.validateContactFields(body.contact, body.consent, quick ? 'quick' : undefined, purpose);
  if (Object.keys(result.errors).length) reject(422, 'invalid_submission');
  const keys = quick ? (hasPurpose ? data.quickRouteFor(purpose) : data.quickRoute) : data.route(body.answers);
  const answers = Object.fromEntries(keys.filter(key => data.questions[key]).map(key =>
    [key, Array.isArray(body.answers[key]) ? [...body.answers[key]].sort((a, b) => a - b) : body.answers[key]]));
  const memo = Object.fromEntries(Object.entries(answers).map(([key, value]) =>
    [data.questions[key].label, (Array.isArray(value) ? value : [value]).map(index => data.questions[key].options[index]).join('、')]));
  return {
    id: body.id.toLowerCase(), answers, contact: result.value, consent: true, policyVersion: POLICY,
    memo, theme: quick ? data.quickTheme(answers) : data.theme(answers), recommendation: quick ? data.quickRecommendation(answers) : data.recommendation(answers),
    ...(quick ? { form: 'quick' } : {}),
  };
}

export async function verifyChallenge(token, config, secret, fetcher = fetch) {
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) reject(403, 'challenge_required');
  const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret, response: token }), signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) reject(503, 'challenge_unavailable');
  let result;
  try { result = await readJSON(response, 8192); }
  catch { reject(503, 'challenge_unavailable'); }
  if (result?.success !== true || result.hostname !== config.hostname || result.action !== ACTION) reject(403, 'challenge_failed');
}

const HOUR = 3_600_000;
const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

async function sourceKeys(request, secret, now) {
  // Pages が付ける送信元だけを使う。ヘッダーが無い受付には共通の枠を適用する。
  const address = request.headers.get('CF-Connecting-IP')?.trim().toLowerCase() || 'unknown';
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hour = Math.floor(now.getTime() / HOUR);
  // 毎時識別子を変える。正時をまたいで保存順が前後しても、隣り合う時間帯は同じ枠に数える。
  return Promise.all([hour, hour - 1, hour + 1].map(async period =>
    hex(await crypto.subtle.sign('HMAC', key, encoder.encode(`contact/source/${period}/${address}`)))));
}

export async function saveSubmission(client, submission, now = new Date(), { keys = [], sourceLimit, attemptId } = {}) {
  const canonical = JSON.stringify({ answers: submission.answers, contact: submission.contact, consent: true, policyVersion: submission.policyVersion, ...(submission.form === 'quick' ? { form: 'quick' } : {}) });
  const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical)));
  const stored = { ...submission };
  if (keys.length) stored._source = keys[0];
  if (attemptId) stored._attempt = attemptId;
  const args = [submission.id, now.toISOString(), hash, submission.policyVersion, JSON.stringify(stored)];
  let allowed = '1';
  if (sourceLimit !== undefined) {
    allowed = `NOT EXISTS (SELECT 1 FROM contact_submissions WHERE received_at > ?
      AND json_extract(payload_json, '$._source') IN (?, ?, ?) LIMIT 1 OFFSET ?)`;
    args.push(new Date(now.getTime() - HOUR).toISOString(), ...keys, sourceLimit - 1);
  }
  // 同じ主DBの書き込みで枠を検査して保存する。再送と内容の衝突は満枠でも従来どおり判別する。
  const recovering = attemptId !== undefined && sourceLimit === undefined;
  // 通常は通知の印だけを取り出す。照合失敗後は JSON 関数に頼らず、保存した試行も確かめる。
  const receiptColumns = recovering ? 'payload_json' : "json_extract(payload_json, '$._notified') AS notified";
  const results = await client.batch([
    { sql: `INSERT INTO contact_submissions (id, received_at, payload_hash, policy_version, payload_json)
        SELECT ?, ?, ?, ?, ? WHERE ${allowed} ON CONFLICT(id) DO NOTHING`, args },
    { sql: `SELECT payload_hash, received_at, ${receiptColumns} FROM contact_submissions WHERE id = ?`, args: [submission.id] },
  ], 'write');
  const saved = results[1].rows[0];
  if (!saved) {
    if (sourceLimit !== undefined && results[0].rowsAffected === 0) return { status: 429, shouldNotify: false };
    throw new Error('missing_receipt');
  }
  if (saved.payload_hash !== hash) reject(409, 'id_conflict');
  // 書き込み済みで応答だけが失われた場合、自分が保存した行だけを新規受付として引き継ぐ。
  const recovered = recovering ? JSON.parse(saved.payload_json) : null;
  const created = results[0].rowsAffected === 1 || (recovering && recovered?._attempt === attemptId);
  const notified = recovering ? recovered?._notified : saved.notified;
  const age = now.getTime() - Date.parse(saved.received_at);
  return { status: created ? 201 : 200, shouldNotify: !notified && (created || (age >= 0 && age <= 24 * HOUR)) };
}

async function recordNotification(client, id, jobs) {
  const results = await Promise.allSettled(jobs);
  // 自動返信や件数の集計だけでは、運営にこの受付が届いたことにはならない。
  if (!results.some(result => result.status === 'fulfilled' && result.value.sent.includes('notify'))) return;
  try {
    await client.batch([{
      sql: "UPDATE contact_submissions SET payload_json = json_set(payload_json, '$._notified', 1) WHERE id = ?",
      args: [id],
    }], 'write');
  } catch {
    console.error(JSON.stringify({ event: 'notify_mark_failed' }));
  }
}

export async function handleContact({ request, env, waitUntil }, dependencies = {}) {
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
  const config = configuration(env, request);
  if (!config) return reply(503, { error: 'contact_unavailable' });
  if (request.headers.get('origin') !== config.origin || ['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site'))) {
    return reply(403, { error: 'same_origin_required' });
  }
  let client;
  try {
    const body = await readJSON(request);
    const submission = normalizeSubmission(body);
    await verifyChallenge(body.turnstileToken, config, env.TURNSTILE_SECRET_KEY, dependencies.fetch || fetch);
    // Request-scoped client, HTTPS only. Credentials never enter public assets,
    // receipt responses or error logs. SDK HTTP calls have a bounded deadline.
    client = (dependencies.createClient || createClient)({
      url: config.url, authToken: env.TURSO_AUTH_TOKEN,
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
    });
    const now = new Date(), limits = guardLimits(env);
    const attemptId = crypto.randomUUID();
    let keys, receipt, guardFailed = false;
    try {
      keys = await sourceKeys(request, env.TURNSTILE_SECRET_KEY, now);
      receipt = await saveSubmission(client, submission, now, { keys, sourceLimit: limits.sourcePerHour, attemptId });
    } catch (error) {
      if (error instanceof ContactError) throw error;
      // 件数の照合ができなくても、保存が確認できた新規受付は運営へ届ける。
      guardFailed = true;
      console.error(JSON.stringify({ event: 'source_guard_failed' }));
      receipt = await saveSubmission(client, submission, now, { keys, attemptId });
    }
    const { status, shouldNotify } = receipt;
    if (status === 429) return reply(429, {
      error: 'source_rate_limited', message: '同じネットワークからの受付が続いています。1時間ほど待ってからもう一度お試しください。',
    }, { 'Retry-After': String(HOUR / 1000) });
    // 保存後に応答を失った場合も、未通知の再送には新規と同じ送信制限を適用する。
    // メールとチャットは独立。片方の設定が無くても、ある方は送る。
    const fetcher = dependencies.fetch || fetch;
    const mail = shouldNotify ? mailConfiguration(env) : null;
    const chat = shouldNotify ? chatConfiguration(env) : null;
    // 保存はできたのに運営へメールが届かない状態。気づけるように、足りない設定の名前だけを残す。
    if (status === 201 && !mail) console.error(JSON.stringify({ event: 'mail_unconfigured', missing: missingMailSettings(env) }));
    if (mail || chat) {
      const plan = guardFailed ? NOTIFY_ONLY : await planMailFor(client, submission, now, limits);
      const jobs = [];
      if (mail) jobs.push(notifySubmission(mail, submission, fetcher, plan));
      if (chat) jobs.push(notifyChat(chat, submission, plan, fetcher));
      const sending = recordNotification(client, submission.id, jobs);
      if (waitUntil) {
        // 受付番号は先に返し、印の書き込みが終わってから接続を閉じる。
        const pendingClient = client;
        waitUntil(sending.finally(() => pendingClient.close()));
        client = null;
      } else await sending;
    }
    return reply(status, { received: true, mode: 'cloud', id: submission.id });
  } catch (error) {
    // Do not forward SDK errors, URLs, tokens, bodies or PII to logs or callers.
    if (!(error instanceof ContactError)) console.error(JSON.stringify({ event: 'contact_failed', code: 'upstream_unavailable' }));
    return reply(error instanceof ContactError ? error.status : 503, { error: error instanceof ContactError ? error.code : 'contact_unavailable' });
  } finally { client?.close(); }
}
