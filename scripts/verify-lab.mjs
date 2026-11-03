#!/usr/bin/env node
// 本番（既定は https://rairakku.com）の /lab/ を、実際の応答で確かめる。
//   node scripts/verify-lab.mjs                      … 本番
//   VERIFY_ORIGIN=https://xxxx.rairakku.pages.dev node scripts/verify-lab.mjs   … 別の配信先（プレビューなど）
// 決まり（requirements/REQ-ikki-mount-2026-11_本番反映.md）：
//  - UA の末尾に印（hosting-verify）を付ける。回数を数えて、上限（CAP）を超えたら止める。
//  - 版IDや git の SHA は証拠にしない。lab/ の全ファイルを取って、SHA-256 で manifest と照合する。
//  - JavaScript は実行しない（curl 相当）ので、GA4 には数えられない。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = (process.env.VERIFY_ORIGIN || 'https://rairakku.com').replace(/\/$/, '');
const preview = new URL(ORIGIN).hostname.endsWith('.pages.dev');
const UA = 'Mozilla/5.0 (compatible; rairakku-verify) hosting-verify';
const CAP = Number(process.env.VERIFY_CAP || 120);
let count = 0;
const failures = [];
const ok = (label) => console.log(`  ok   ${label}`);
const ng = (label, detail = '') => { failures.push(label); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); };
const check = (label, condition, detail) => (condition ? ok(label) : ng(label, detail));

async function get(pathname, init = {}) {
  if (++count > CAP) throw new Error(`リクエストが上限（${CAP}）を超えた`);
  // 1回の要求に時間切れ（20秒）を付ける。止まった要求で、検査全体が固まらないように。
  return fetch(ORIGIN + pathname, { redirect: 'manual', signal: AbortSignal.timeout(20000), ...init, headers: { 'user-agent': UA, 'accept-encoding': 'identity', ...(init.headers || {}) } });
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

console.log(`確かめる先: ${ORIGIN}${preview ? '（プレビュー：noindex が付く）' : ''}`);

// 1) ページの応答
console.log('\n1. ページの応答');
const pages = ['/lab/', '/lab/about/', '/lab/links/', '/lab/projects/', '/lab/projects/zaridasu/', '/lab/sitemap.xml', '/lab/favicon.svg', '/lab/og-v3.png'];
for (const p of pages) { const r = await get(p); check(`${p} → 200`, r.status === 200, `status ${r.status}`); }
{
  const r = await get('/lab');
  check('/lab → 308 /lab/', r.status === 308 && new URL(r.headers.get('location') || '', ORIGIN).pathname === '/lab/', `status ${r.status} location ${r.headers.get('location')}`);
  for (const p of ['/lab/MOUNT-MANIFEST.json', '/lab/_headers']) { const x = await get(p); check(`${p} → 404（公開されていない）`, x.status === 404, `status ${x.status}`); }
  const missing = await get('/lab/zzz/not-there/');
  const body = await missing.text();
  check('見つからない /lab/… → 404 で、個人サイトの404', missing.status === 404 && body.includes('ページが見つかりません｜西原 一輝'), `status ${missing.status}`);
}

// 2) lab/ の全ファイルを SHA-256 で照合（manifest ＝ 書き出したそのもの）
console.log('\n2. lab/ の全ファイルを、本番から取って SHA-256 で照合');
const manifest = JSON.parse(readFileSync(path.join(root, 'lab/MOUNT-MANIFEST.json'), 'utf8'));
let matched = 0;
for (const file of manifest.files) {
  // index.html はディレクトリの住所で配られる。404.html は直接は配られないので、見つからないページの本文で照合する。
  const url = file.path === '404.html' ? '/lab/zzz/not-there/' : file.path.endsWith('index.html') ? `/lab/${file.path.slice(0, -'index.html'.length)}` : `/lab/${file.path}`;
  const r = await get(url);
  const bytes = Buffer.from(await r.arrayBuffer());
  const same = sha(bytes) === file.sha256 && bytes.length === file.bytes;
  if (same) matched += 1; else ng(`SHA-256 が違う: ${file.path}`, `status ${r.status}・${bytes.length}B（期待 ${file.bytes}B）`);
}
check(`manifest の ${manifest.files.length} ファイルすべてが一致`, matched === manifest.files.length, `${matched}/${manifest.files.length}`);

// 3) ヘッダー・canonical・OGP・robots・sitemap
console.log('\n3. ヘッダーと検索まわり');
{
  const r = await get('/lab/');
  const html = await r.text();
  const h = r.headers;
  const csp = h.get('content-security-policy') || '';
  check('CSP が付いている', csp.includes("script-src 'self'"));
  // 取り込んだページのインラインスクリプトが、すべて CSP のハッシュで許可されている
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => !/type="application\/ld\+json"/.test(m[0])).map((m) => m[1]);
  const missing = inline.filter((body) => !csp.includes(`'sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64')}'`));
  check(`インラインスクリプト ${inline.length} 件が、CSP のハッシュに入っている`, inline.length > 0 && missing.length === 0, `${missing.length} 件が未登録`);
  check('HSTS・nosniff・frame DENY が付いている', /max-age=\d+/.test(h.get('strict-transport-security') || '') && h.get('x-content-type-options') === 'nosniff' && (h.get('x-frame-options') || '').toUpperCase() === 'DENY');
  check(preview ? 'プレビューは noindex（想定どおり）' : '本番は noindex になっていない', preview ? /noindex/.test(h.get('x-robots-tag') || '') : !/noindex/.test(h.get('x-robots-tag') || ''), `x-robots-tag: ${h.get('x-robots-tag')}`);
  check('HTML はキャッシュさせない（max-age=0）', /max-age=0/.test(h.get('cache-control') || ''), `cache-control: ${h.get('cache-control')}`);
  check('canonical が https://rairakku.com/lab/', html.includes('rel="canonical" href="https://rairakku.com/lab/"'));
  check('og:image が https://rairakku.com/lab/og-v3.png', html.includes('content="https://rairakku.com/lab/og-v3.png"'));
  check('計測（/analytics.js）の読み込みが1つ', (html.match(/<script[^>]+src="\/analytics\.js"/g) || []).length === 1);
  check('プライバシーポリシーへのリンクがある', html.includes('href="https://rairakku.com/privacy"'));
  const css = html.match(/href="(\/lab\/_astro\/[^"]+\.css)"/)?.[1];
  if (css) { const c = await get(css); check('/lab/_astro/*.css は1年 immutable', /max-age=31536000/.test(c.headers.get('cache-control') || '') && /immutable/.test(c.headers.get('cache-control') || ''), `cache-control: ${c.headers.get('cache-control')}`); }
  const robots = await (await get('/robots.txt')).text();
  check('robots.txt に /lab/sitemap.xml がある', robots.includes('Sitemap: https://rairakku.com/lab/sitemap.xml'));
  const sitemap = await (await get('/lab/sitemap.xml')).text();
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check(`sitemap の ${locs.length} ページがすべて https://rairakku.com/lab/ の下`, locs.length >= 5 && locs.every((u) => u.startsWith('https://rairakku.com/lab/')));
}

// 4) ライラックの既存のページが壊れていない
console.log('\n4. ライラックの既存のページ');
for (const p of ['/', '/works', '/services', '/about', '/lp', '/privacy', '/legal', '/mozaiker', '/sonomama-code', '/blog', '/news', '/100days/']) {
  const r = await get(p); check(`${p} → 200`, r.status === 200, `status ${r.status}`);
}
{
  const about = await (await get('/about')).text();
  check('/about に、個人サイトの年表（/lab/about/）へのリンクがある', about.includes('href="/lab/about/"'));
  const rt = await get('/api/runtime');
  const json = await rt.json().catch(() => ({}));
  check('/api/runtime が応答する（問い合わせの受付の状態が変わっていない）', rt.status === 200 && typeof json === 'object', `status ${rt.status}`);
  if (!preview) check('本番の問い合わせは受付可能（ready: true）', json.ready === true, JSON.stringify(json));
}

console.log(`\nリクエスト数: ${count}（上限 ${CAP}）／UA の末尾: hosting-verify`);
if (failures.length) { console.log(`\n不合格 ${failures.length} 件:\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('\n合格');
