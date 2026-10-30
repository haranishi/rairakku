// 100日チャレンジ（hundred-days）を、rairakku.com/100days/ の下に出すための中継。
// 仕様 → requirements/REQ-100days-mount-2026-10_設計.md §2。関数のファイルは薄い入口で、ここが本体。

import { apiBrowserAllowed, createClientProof } from './hundred-days-client.mjs';

const PREFIX = '/100days';
const DEFAULT_ORIGIN = 'https://hundred-days.pages.dev';
const API_PATH = /^\/api\/day-\d{3}\//;
// 行き先へ渡すのは、中身を決める最小限だけ。Cookie・Authorization は渡さない（同じオリジンの認証情報を守る）。
const FORWARD = ['accept', 'accept-language', 'if-none-match', 'if-modified-since', 'range', 'if-range', 'user-agent'];
// 返事（ヘッダー）を待つ長さ。ページはすぐ返るので短く、APIは初回の計算が重いもの（Day023は約24秒）があるので長く。
const PAGE_TIMEOUT_MS = 25000;
const API_TIMEOUT_MS = 60000;

const text = (status, body, extra = {}) => new Response(body, {
  status,
  headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra },
});

// 行き先のオリジンは設定で固定する。リクエストからは作らない。https だけ（ローカル検証のループバックは http も可）。
export function resolveOrigin(env) {
  const raw = (env && env.HUNDRED_DAYS_ORIGIN) || DEFAULT_ORIGIN;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

// `/100days` の後ろ（'' または '/…'）が安全か。行き先のホストを変えうる形・区切りの隠し方・制御文字は通さない。
export function isSafeRest(rest) {
  if (rest !== '' && !rest.startsWith('/')) return false;
  if (rest.includes('//') || rest.includes('\\')) return false;
  if (/%(?:2f|5c|2e|[01][0-9a-f]|7f)/i.test(rest)) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(rest)) return false;
  return !rest.split('/').some(segment => segment === '..' || segment === '.');
}

// 行き先が返す Location を、見えているURLの形へ直す。Pages は `/x` や `https://hundred-days.pages.dev/x` を返すため、
// 直さないと `/100days` が抜けて、ライラック側のURLへ飛ぶ。
export function rewriteLocation(location, upstreamOrigin, publicOrigin, prefix) {
  if (location.startsWith('//')) return location;
  if (location.startsWith('/')) return `${prefix}${location}`;
  let url;
  try { url = new URL(location); } catch { return location; }
  if (url.origin !== upstreamOrigin) return location;
  return `${publicOrigin}${prefix}${url.pathname}${url.search}${url.hash}`;
}

async function relay(context, { upstreamPath, prefix, extraHeaders, timeoutMs, signApiClient = false }) {
  const { request, env } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'GET と HEAD だけ使えます。', { allow: 'GET, HEAD' });
  const origin = resolveOrigin(env);
  if (!origin) return text(502, '中継の設定に誤りがあります。');
  const incoming = new URL(request.url);
  const upstream = new URL(`${origin}${upstreamPath}${incoming.search}`);
  if (upstream.origin !== origin) return text(400, '不正なパスです。');

  const headers = new Headers();
  for (const name of FORWARD) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('x-via-rairakku', '1');
  if (signApiClient) {
    try {
      const proof = await createClientProof(request, env, upstream);
      for (const [name, value] of Object.entries(proof || {})) headers.set(name, value);
    } catch {
      return text(503, 'APIの中継を準備できません。時間をおいて、もう一度お試しください。', { 'retry-after': '10' });
    }
  }

  // 待つのは「返事（ヘッダー）が来るまで」だけ。動画のような長い本文の途中で切らない（返事が来たら時計を止める）。
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(upstream, { method: request.method, headers, redirect: 'manual', signal: controller.signal });
  } catch (error) {
    const timeout = error && error.name === 'AbortError';
    return text(timeout ? 504 : 502, '100日チャレンジに接続できませんでした。時間をおいて、もう一度お試しください。');
  } finally {
    clearTimeout(timer);
  }
  // ヘッダーを書き換えるときは、本文をつないだ新しい Response を作る（Workers の定石。圧縮の扱いを壊さない）
  const relayed = new Response(request.method === 'HEAD' ? null : response.body, response);
  relayed.headers.delete('set-cookie');
  const location = relayed.headers.get('location');
  if (location && prefix) relayed.headers.set('location', rewriteLocation(location, origin, incoming.origin, prefix));
  relayed.headers.set('x-100days-proxy', '1');
  for (const [name, value] of Object.entries(extraHeaders || {})) relayed.headers.set(name, value);
  return relayed;
}

// /100days と /100days/*
export async function handlePages(context) {
  const url = new URL(context.request.url);
  if (url.pathname === PREFIX) {
    return new Response(null, { status: 301, headers: { location: `${PREFIX}/${url.search}`, 'cache-control': 'public, max-age=3600' } });
  }
  if (!url.pathname.startsWith(`${PREFIX}/`)) return context.next();
  const rest = url.pathname.slice(PREFIX.length);
  if (!isSafeRest(rest)) return text(400, '不正なパスです。');
  return relay(context, { upstreamPath: rest, prefix: PREFIX, timeoutMs: PAGE_TIMEOUT_MS });
}

// /api/day-NNN/…（Dayのコードを触らずに動かすため、同じオリジンのAPIとして中継する）。それ以外の /api/* は今までどおり。
export async function handleDayApi(context) {
  const url = new URL(context.request.url);
  if (!API_PATH.test(url.pathname)) return context.next();
  if (context.request.url.length > 8192) return text(414, 'URLが長すぎます。');
  if (!apiBrowserAllowed(context.request)) return text(403, 'このサイトからAPIを利用してください。');
  if (!isSafeRest(url.pathname)) return text(400, '不正なパスです。');
  return relay(context, { upstreamPath: url.pathname, prefix: '', extraHeaders: { 'x-robots-tag': 'noindex' }, timeoutMs: API_TIMEOUT_MS, signApiClient: true });
}
