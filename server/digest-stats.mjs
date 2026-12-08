// 日次ダイジェストが相談件数だけを読む口。個人情報は返さない。
// 窓は日本時間（UTC+9、夏時間なし）の暦日。since の to は現在時刻で、その時刻を含む。
// 昨日・7日・90日の to は今日の0時で、その時刻は含まない。

import { createClient } from '@libsql/client/web';
import data from '../contact-data.js';
import { reply, tursoDatabase } from './contact.mjs';

const JST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const SINCE_LIMIT_DAYS = 400;
const TOKEN_MIN = 32;
const REFERRALS = Object.freeze([...data.contactFields.referral.options, '未回答']);

const COUNT_BEFORE = `SELECT COALESCE(json_extract(payload_json, '$.contact.referral'), '') AS referral,
  COALESCE(json_extract(payload_json, '$.form'), '') AS form,
  COALESCE(json_extract(payload_json, '$.answers.purpose'), 0) AS purpose,
  COUNT(*) AS total
  FROM contact_submissions
  WHERE received_at >= ? AND received_at < ?
  GROUP BY referral, form, purpose`;
const COUNT_UNTIL = `SELECT COALESCE(json_extract(payload_json, '$.contact.referral'), '') AS referral,
  COALESCE(json_extract(payload_json, '$.form'), '') AS form,
  COALESCE(json_extract(payload_json, '$.answers.purpose'), 0) AS purpose,
  COUNT(*) AS total
  FROM contact_submissions
  WHERE received_at >= ? AND received_at <= ?
  GROUP BY referral, form, purpose`;

function jstParts(now) {
  const shifted = new Date(now.getTime() + JST_MS);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() + 1, d: shifted.getUTCDate() };
}

function shiftParts(parts, days) {
  const utc = new Date(Date.UTC(parts.y, parts.m - 1, parts.d));
  utc.setUTCDate(utc.getUTCDate() + days);
  return { y: utc.getUTCFullYear(), m: utc.getUTCMonth() + 1, d: utc.getUTCDate() };
}

function startIso(parts) {
  return new Date(Date.UTC(parts.y, parts.m - 1, parts.d) - JST_MS).toISOString();
}

function dayNumber(parts) {
  return Math.round(Date.UTC(parts.y, parts.m - 1, parts.d) / DAY_MS);
}

function parseYmd(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) return null;
  return { y, m, d };
}

function closedWindow(from, to) {
  return { from: startIso(from), to: startIso(to), inclusive: false };
}

// since を省略したときは yesterday / last7 / last90 だけ。不正な since は error を返す。
export function statWindows(now, since) {
  const today = jstParts(now);
  const windows = {
    yesterday: closedWindow(shiftParts(today, -1), today),
    last7: closedWindow(shiftParts(today, -7), today),
    last90: closedWindow(shiftParts(today, -90), today),
  };
  if (since === undefined) return { windows };
  const parsed = parseYmd(since);
  const age = parsed ? dayNumber(today) - dayNumber(parsed) : null;
  if (age === null || age < 0 || age > SINCE_LIMIT_DAYS) return { error: 'invalid_since' };
  windows.since = { from: startIso(parsed), to: now.toISOString(), inclusive: true };
  return { windows };
}

function emptyReferral() {
  return Object.fromEntries(REFERRALS.map(key => [key, 0]));
}

function emptyPurpose() {
  return Object.fromEntries(data.purposes.map(key => [key, 0]));
}

function bucket(rows) {
  const by_referral = emptyReferral();
  const by_form = { quick: 0, standard: 0 };
  const by_purpose = emptyPurpose();
  let total = 0;
  for (const row of rows) {
    const count = Number(row.total) || 0;
    const purpose = data.purposes[Number(row.purpose)] || 'consult';
    by_purpose[purpose] += count;
    if (purpose === 'sales') continue;
    total += count;
    const referral = data.contactFields.referral.options.includes(row.referral) ? row.referral : '未回答';
    by_referral[referral] += count;
    by_form[row.form === 'quick' ? 'quick' : 'standard'] += count;
  }
  return { total, by_referral, by_form, by_purpose };
}

function presentedToken(request) {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([!-~]{1,256})$/i.exec(header);
  return match ? match[1] : '';
}

async function sameSecret(presented, expected) {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(presented)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function clock(dependencies) {
  const value = dependencies.now;
  if (value instanceof Date) return new Date(value.getTime());
  if (typeof value === 'function') {
    const called = value();
    if (called instanceof Date) return new Date(called.getTime());
  }
  return new Date();
}

async function countWindow(client, window) {
  const result = await client.execute({
    sql: window.inclusive ? COUNT_UNTIL : COUNT_BEFORE,
    args: [window.from, window.to],
  });
  return { from: window.from, to: window.to, ...bucket(result.rows) };
}

export async function handleDigestStats({ request, env }, dependencies = {}) {
  try {
    if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
    const expected = env?.DIGEST_STATS_TOKEN || '';
    if (expected.length < TOKEN_MIN) return reply(503, { error: 'digest_unavailable' });
    if (!(await sameSecret(presentedToken(request), expected))) return reply(401, { error: 'unauthorized' });
    const now = clock(dependencies);
    const url = new URL(request.url);
    const since = url.searchParams.has('since') ? url.searchParams.get('since') : undefined;
    const planned = statWindows(now, since);
    if (planned.error) return reply(400, { error: 'invalid_since' });
    const database = tursoDatabase(env);
    if (!database) return reply(503, { error: 'digest_unavailable' });
    const client = (dependencies.createClient || createClient)({
      url: database.url,
      authToken: env.TURSO_AUTH_TOKEN,
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
    });
    try {
      const windows = {};
      for (const [name, window] of Object.entries(planned.windows)) windows[name] = await countWindow(client, window);
      return reply(200, { generated_at: now.toISOString(), windows });
    } finally {
      try { client?.close(); } catch { /* 集計の成否とは別 */ }
    }
  } catch {
    // 失敗の詳細も、上流の本文も残さない。起きたことだけを残す。
    console.error(JSON.stringify({ event: 'digest_stats_failed' }));
    return reply(503, { error: 'digest_unavailable' });
  }
}
