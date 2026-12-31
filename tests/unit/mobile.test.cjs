const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, statSync } = require('node:fs');
const path = require('node:path');

// スマホ対応（2026-10）の、静的に確かめられる部分。表示の挙動は tests/mobile.spec.mjs が実ブラウザで見る。
const root = path.resolve(__dirname, '../..');
const pages = readdirSync(root).filter(name => name.endsWith('.html')).sort();
const html = name => readFileSync(path.join(root, name), 'utf8');
const links = text => [...text.replace(/<noscript>[\s\S]*?<\/noscript>/g, '').matchAll(/<link\b[^>]*>/gi)].map(match => match[0]);

test('Google Fonts の定義CSSは、全ページで描画を止めない形（preload + fonts.js + noscript）で読み込む', () => {
  // 定義CSSは約700KB（圧縮後180KB）あり、描画を止める書き方だと、遅い回線で最初の描画が4.4秒遅れた。
  assert.equal(pages.length, 16);
  for (const page of pages) {
    const text = html(page);
    const gf = links(text).filter(tag => /fonts\.googleapis\.com\/css2/.test(tag));
    assert.deepEqual(gf.filter(tag => /rel\s*=\s*["']?stylesheet/i.test(tag)), [], `${page}: 描画を止める <link rel="stylesheet"> でGoogle Fontsを読んでいる`);
    assert.equal(gf.length, 1, `${page}: Google Fontsの <link> が1本`);
    assert.match(gf[0], /rel="preload"/); assert.match(gf[0], /as="style"/); assert.match(gf[0], /data-async-css/);
    const url = /href="([^"]+)"/.exec(gf[0])[1];
    assert.ok(text.includes(`<noscript><link rel="stylesheet" href="${url}"`), `${page}: JavaScriptが使えない環境の代替（noscript）が、preloadと同じURLで無い`);
    const dir = page === '404.html' ? '/' : ''; // 404 は、深いURL（/a/b など）でも表示されるので、先頭に / を付けて読む
    assert.match(text, new RegExp(`<script defer src="${dir}fonts\\.js\\?v=\\d+"></script>`), `${page}: fonts.js を読んでいない`);
  }
});

test('fonts.js は公開物とローカルサーバーの両方に載っている', () => {
  assert.match(readFileSync(path.join(root, 'scripts/build-dist.sh'), 'utf8'), /\bfonts\.js\b/);
  assert.match(readFileSync(path.join(root, 'scripts/local-server.mjs'), 'utf8'), /'fonts\.js'/);
});

test('ローディングの主役の画像は軽く、読み込みの優先度が高い。背後の同じ画像は低い', () => {
  const kb = file => statSync(path.join(root, file)).size / 1024;
  assert.ok(kb('assets/loader/emblem-dark.webp') <= 90, `emblem-dark.webp が重い（${kb('assets/loader/emblem-dark.webp').toFixed(0)}KB）。元のPNGは158KB`);
  assert.ok(kb('assets/emblem-trans.webp') <= 70, `emblem-trans.webp が重い（${kb('assets/emblem-trans.webp').toFixed(0)}KB）。元のPNGは171KB`);
  for (const page of pages) {
    const text = html(page);
    assert.doesNotMatch(text, /emblem-trans\.png|emblem-dark\.png/, `${page}: 旧PNGを参照している`);
    for (const img of text.match(/<img\b[^>]*class="loader__emblem"[^>]*>/g) || []) assert.match(img, /fetchpriority="high"/, `${page}: ローディングのエンブレムは優先度を上げる`);
    for (const img of text.match(/<img\b[^>]*emblem-trans\.webp[^>]*>/g) || []) if (!/loader__emblem/.test(img)) assert.match(img, /fetchpriority="low"/, `${page}: 背後のエンブレムは優先度を下げる`);
  }
});

test('スマホ用の変更はPCの見た目を動かさない（規則が全て、画面幅の条件の中にある）', () => {
  const css = readFileSync(path.join(root, 'styles.css'), 'utf8');
  const at = css.indexOf('スマホの読みやすさと押しやすさ（2026-10）');
  assert.ok(at > 0, '該当のブロックが見つからない');
  const end = css.indexOf('/* スマホの読みやすさと押しやすさ: ここまで */', at);
  assert.ok(end > at, '該当ブロックの終端がある');
  const block = css.slice(css.lastIndexOf('/*', at), end).replace(/\/\*[\s\S]*?\*\//g, ''); // コメントの先頭から切り出す
  assert.ok(block.length > 100);
  // 波括弧の深さを数える。深さ0で開く { は、画面幅の条件（@media (max-width: 760px)）だけに許す。
  let depth = 0, head = '';
  for (const ch of block) {
    if (ch === '{') {
      if (depth === 0) assert.match(head.trim(), /^@media \(max-width: 760px\)$/, `画面幅の条件の外に規則がある: ${head.trim().slice(0, 40)}`);
      depth++; head = '';
    } else if (ch === '}') { depth--; assert.ok(depth >= 0, '波括弧が合わない'); head = ''; }
    else if (depth === 0) head += ch;
  }
  assert.equal(depth, 0, '波括弧が閉じていない');
});

test('hero-gl.js は motion.js が ?v= 付きで差し込み、公開物・ローカルサーバー・キャッシュの規則に載っている', () => {
  // HTML には書かない（条件がそろう PC だけ、load の後に motion.js が自サイトの src で差し込む）。
  // 公開物・ローカルサーバーに載せ忘れると、本番では読み込めず、テストでは404になる（T2a の申し送り）。
  const motion = readFileSync(path.join(root, 'motion.js'), 'utf8');
  const srcs = [...motion.matchAll(/hero-gl\.js(\?v=\d+)?/g)].map(match => match[0]);
  assert.ok(srcs.length > 0, 'motion.js に hero-gl.js の差し込みが無い');
  assert.ok(srcs.every(src => /\?v=\d+$/.test(src)), `hero-gl.js の差し込みに ?v= が無い: ${srcs}`);
  assert.equal(new Set(srcs).size, 1, `hero-gl.js の ?v= がそろっていない: ${[...new Set(srcs)]}`);
  for (const page of pages) assert.doesNotMatch(html(page), /hero-gl\.js/, `${page}: hero-gl.js は HTML に直接書かない`);
  assert.match(readFileSync(path.join(root, 'scripts/build-dist.sh'), 'utf8'), /\bhero-gl\.js\b/);
  assert.match(readFileSync(path.join(root, 'scripts/local-server.mjs'), 'utf8'), /'hero-gl\.js'/);
  assert.match(readFileSync(path.join(root, 'cloudflare/_headers'), 'utf8'), /^\/hero-gl\.js\n {2}Cache-Control: public, max-age=86400, must-revalidate$/m);
});

test('CSS・JSのキャッシュ識別子（?v=）が、全ページでそろっている', () => {
  // styles.css を変えたのに ?v= を上げ忘れ、再訪者に最大24時間古いCSSが出た事故（2026-08）の再発防止。
  // contact-data.js は上限（5000字）を持つので、ページごとに版がずれると、古い1000字の上限が配られ続ける（2026-12-05）。
  for (const asset of ['styles.css', 'app.js', 'contact.css', 'contact-data.js', 'contact.js', 'contact-quick.js', 'lp-draft.js', 'site-events.js', 'analytics.js', 'fonts.js', 'motion.css', 'motion.js']) {
    const versions = new Set();
    for (const page of pages) for (const match of html(page).matchAll(new RegExp(`${asset.replace('.', '\\.')}\\?v=(\\d+)`, 'g'))) versions.add(match[1]);
    assert.ok(versions.size <= 1, `${asset} の ?v= が、ページごとに違う: ${[...versions]}`);
  }
});
