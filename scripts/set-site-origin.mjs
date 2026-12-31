#!/usr/bin/env node
// 公開URL（オリジン）を一括で書き換える。ドメインを変えるときに1回だけ使う。
//   node scripts/set-site-origin.mjs https://rairakku.pages.dev
// 対象: 直下の *.html（canonical / og:url / og:image / twitter:image / 絶対リンク）、sitemap.xml、robots.txt、
//       vercel.json（旧 Vercel に残した転送の行き先。書き換えたあと、旧 Vercel 側の再公開も要る）。
// README や requirements/ の記述は履歴として残すので対象外。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const next = process.argv[2] ?? '';
if (!/^https:\/\/[a-z0-9.-]+$/i.test(next)) {
  console.error('使い方: node scripts/set-site-origin.mjs https://example.com （末尾スラッシュなし）');
  process.exit(1);
}
const KNOWN = ['rairakku.vercel.app', 'rairakku.pages.dev', 'rairakku.com', 'www.rairakku.com'];
const re = new RegExp(`https://(${KNOWN.map((h) => h.replace(/\./g, '\\.')).join('|')})(?=[/"'\\s<])`, 'g');
const files = [...readdirSync('.').filter((f) => f.endsWith('.html')).sort(), 'sitemap.xml', 'robots.txt', 'vercel.json'];

// シェアリンク（x.com/intent, LINE）の中は URL エンコード済みなので、その形も合わせて置換する。
// 4つ目は「rairakku.vercel.app」と素で書いてあるホスト名（実績カードの表示文字・aria-label）。
const nextHost = new URL(next).host;
const hostAlt = KNOWN.map((h) => h.replace(/\./g, '\\.')).join('|');
const passes = [
  [re, next],
  [new RegExp(`https%3A%2F%2F(${hostAlt})`, 'g'), encodeURIComponent(next)],
  [new RegExp(`https%3A//(${hostAlt})`, 'g'), `https%3A//${nextHost}`],
  [new RegExp(`(?<![A-Za-z0-9.-])(${hostAlt})(?![A-Za-z0-9-])`, 'g'), nextHost],
];

let total = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  let out = src;
  let n = 0;
  for (const [pattern, replacement] of passes) {
    out = out.replace(pattern, () => { n += 1; return replacement; });
  }
  if (out !== src) { writeFileSync(f, out); console.log(`${f}: ${n}`); }
  total += n;
}
console.log(`合計 ${total} 箇所 → ${next}`);
