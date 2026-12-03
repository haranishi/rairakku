const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const pages = readdirSync(root).filter(name => name.endsWith('.html')).sort();
const htmlOf = name => readFileSync(path.join(root, name), 'utf8');
let build;
before(async () => { build = await import('../../scripts/build-headers.mjs'); });

// ---- 部品: インラインスクリプトの抽出とハッシュ ---------------------------------------------------------

test('実行されるインラインスクリプトだけを拾う（src付き・JSON-LD・空は除く）', () => {
  const html = [
    '<script>alert(1)</script>',
    '<script type="module">import "./x.js"</script>',
    '<script type="text/javascript">var a=1</script>',
    '<script defer src="app.js"></script>',
    '<script type="application/ld+json">{"@context":"https://schema.org"}</script>',
    '<script>   </script>',
  ].join('\n');
  assert.deepEqual(build.inlineScripts(html), ['alert(1)', 'import "./x.js"', 'var a=1']);
});

// ブラウザのHTML解釈とずれると、許可すべきスクリプトのハッシュが漏れて本番だけ壊れる（独立レビューで見つかった3例を含む）。
test('HTMLの解釈に合わせる: 属性名の部分一致・属性値の ">"・コメント・大文字・別要素', () => {
  const extract = html => build.inlineScripts(html);
  assert.deepEqual(extract('<script data-src="demo">alert(1)</script>'), ['alert(1)'], 'data-src は src ではない（外部扱いにしない）');
  assert.deepEqual(extract('<script data-note=">">alert(1)</script>'), ['alert(1)'], '属性値の ">" で開始タグが終わらない');
  assert.deepEqual(extract("<script data-note='>' >alert(1)</script>"), ['alert(1)'], 'シングルクォートも同様');
  assert.deepEqual(extract('<!-- <script>alert(1)</script> -->'), [], 'コメントの中は実行されない');
  assert.deepEqual(extract('<!-- c --><script>after</script>'), ['after'], 'コメントの後ろのスクリプトは拾う');
  assert.deepEqual(extract('<!-- 閉じないコメント <script>x</script>'), [], '閉じないコメントは、ブラウザも残りをコメントとして読む');
  assert.deepEqual(extract('<SCRIPT>alert(1)</SCRIPT>'), ['alert(1)'], '大文字のタグ');
  assert.deepEqual(extract('<scripts>alert(1)</scripts>'), [], '<scripts> は別の要素');
  assert.deepEqual(extract('<script SRC=a.js>x</script>'), [], 'SRC大文字・引用符なしでも外部扱い');
  assert.deepEqual(extract('<script type = "MODULE" >m</script>'), ['m'], 'type の大文字・空白');
  assert.deepEqual(extract('<script type="text/babel">x</script>'), [], '実行されない type はデータ');
  assert.deepEqual(extract('<script>a</script><p>x</p><script>b</script>'), ['a', 'b'], '複数を順に拾う');
  assert.throws(() => extract('<script>never closed'), /閉じられていない/, '閉じ忘れはビルドを止める');
});

test('ハッシュはブラウザと同じ計算（SHA-256のbase64・CRLFはLFにそろえる）', () => {
  // 期待値は openssl dgst -sha256 -binary | base64 で別に求めた。
  assert.equal(build.sourceFor('alert(1)'), "'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='");
  assert.equal(build.sourceFor('a\r\nb'), build.sourceFor('a\nb'));
  assert.equal(build.sourceFor('a\nb'), "'sha256-fhj3NzEbLcOy8mndeDlrA1HxT7Zu+oefdoyyMYGIPHg='");
  assert.deepEqual(build.hashesFor(['<script>alert(1)</script>', '<script>alert(1)</script>']), ["'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='"], '同じ中身は1件にまとめる');
});

test('差し込み口はハッシュに置き換わり、コメント行や他の行は触らない', () => {
  const template = '# 差し込み口は {{INLINE_SCRIPT_HASHES}} です\n/*\n  Content-Security-Policy: script-src \'self\' {{INLINE_SCRIPT_HASHES}}; object-src \'none\'\n';
  assert.equal(build.renderHeaders(template, ["'sha256-AAA='", "'sha256-BBB='"]),
    "# 差し込み口は {{INLINE_SCRIPT_HASHES}} です\n/*\n  Content-Security-Policy: script-src 'self' 'sha256-AAA=' 'sha256-BBB='; object-src 'none'\n");
  assert.match(build.renderHeaders(template, []), /script-src 'self'; object-src/, 'ハッシュが無いときも壊れない');
});

test('差し込み口が無い・1行が2,000文字を超える雛形はビルドを止める', () => {
  assert.throws(() => build.renderHeaders('/*\n  X-Test: 1\n', []), /差し込み口|INLINE_SCRIPT_HASHES/);
  const long = `/*\n  Content-Security-Policy: {{INLINE_SCRIPT_HASHES}}\n`;
  const many = Array.from({ length: 40 }, (_, i) => `'sha256-${String(i).padStart(2, '0')}${'x'.repeat(41)}='`);
  assert.throws(() => build.renderHeaders(long, many), /2000|2,000/);
});

test('_headers を「パターンごとの設定」に読み直せる', () => {
  const rules = build.parseRules('# 先頭コメント\n/*\n  X-A: 1\n  X-B: a: b\n\n/x/*\n  ! Cache-Control\n  Cache-Control: no-store\n');
  assert.deepEqual(rules, [
    { pattern: '/*', set: { 'x-a': '1', 'x-b': 'a: b' }, unset: [] },
    { pattern: '/x/*', set: { 'cache-control': 'no-store' }, unset: ['Cache-Control'] },
  ]);
});

// ---- 本物のサイト: 公開される _headers が、守るべき水準を満たしているか --------------------------------

function published() {
  const text = build.render(root, build.TEMPLATE);
  const rules = build.parseRules(text);
  const all = rules.find(rule => rule.pattern === '/*').set;
  const csp = Object.fromEntries(all['content-security-policy'].split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [name, ...sources] = part.split(/\s+/);
    return [name, sources];
  }));
  return { text, rules, all, csp };
}

test('全ページに掛かる防御ヘッダーが揃っている', () => {
  const { all } = published();
  assert.equal(all['x-content-type-options'], 'nosniff');
  assert.equal(all['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.match(all['strict-transport-security'], /^max-age=(\d{8,})$/, 'HSTSは1年(31536000秒)以上、includeSubDomainsは付けない');
  assert.ok(Number(all['strict-transport-security'].split('=')[1]) >= 31536000);
  assert.equal(all['x-frame-options'], 'DENY');
  assert.match(all['permissions-policy'], /camera=\(\).*microphone=\(\).*geolocation=\(\)/);
  assert.equal(all['cross-origin-opener-policy'], 'same-origin');
});

test('CSP: 危険な許可を入れず、守りの指示が揃っている', () => {
  const { csp } = published();
  assert.deepEqual(csp['default-src'], ["'self'"]);
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'self'"]);
  assert.deepEqual(csp['form-action'], ["'self'"]);
  assert.deepEqual(csp['frame-ancestors'], ["'none'"], '他サイトの枠に入れさせない');
  assert.deepEqual(csp['frame-src'], ['https://challenges.cloudflare.com'], 'iframeはTurnstileだけ');
  // Google 広告の追加先はホスト名を限定する。広げるときは privacy.html の §5 も確かめる。
  const ads = ['https://www.googleadservices.com', 'https://googleads.g.doubleclick.net', 'https://pagead2.googlesyndication.com', 'https://www.google.com', 'https://www.google.co.jp'];
  assert.deepEqual(csp['connect-src'], ["'self'", 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com', ...ads, 'https://ad.doubleclick.net']);
  assert.deepEqual(csp['img-src'], ["'self'", 'data:', 'https://*.google-analytics.com', 'https://*.googletagmanager.com', ...ads]);
  const scripts = csp['script-src'];
  for (const forbidden of ["'unsafe-inline'", "'unsafe-eval'", '*', 'https:', 'http:', 'data:', 'blob:']) assert.ok(!scripts.includes(forbidden), `script-src に ${forbidden} を入れない`);
  const plain = scripts.filter(source => !source.startsWith("'sha256-"));
  assert.deepEqual(plain, ["'self'", 'https://challenges.cloudflare.com', 'https://www.googletagmanager.com', 'https://www.googleadservices.com', 'https://www.google.com']);
  for (const name of ['style-src', 'font-src', 'img-src', 'media-src']) assert.ok(!csp[name].includes('*') && !csp[name].includes('http:'), `${name} は広く開けない`);
});

test('公開する全HTMLのインラインスクリプトが、CSPのハッシュで許可されている', () => {
  const { csp } = published();
  let checked = 0;
  for (const page of pages) {
    for (const script of build.inlineScripts(htmlOf(page))) {
      assert.ok(csp['script-src'].includes(build.sourceFor(script)), `${page} のインラインスクリプトが許可されていない（本番でブロックされる）`);
      checked++;
    }
  }
  assert.ok(checked >= 6, `製品ページのインラインスクリプトを確認できていない（${checked}件）`);
});

test('HTMLに、CSPで黙って壊れる書き方（on*= 属性・javascript: URL）が無い', () => {
  for (const page of pages) {
    const html = htmlOf(page).replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+\s*=/i, `${page} にインラインイベント属性`);
    assert.doesNotMatch(html, /(?:href|src|action)\s*=\s*["']\s*javascript:/i, `${page} に javascript: URL`);
  }
});

test('外部から読み込むスクリプト・CSS・画像・動画・iframeは、CSPが許す先だけ', () => {
  // 自サイトの絶対URL（canonical と同じホスト）は 'self' にあたる。ドメインを変えても追従する。
  const site = /rel="canonical"\s+href="https:\/\/([^\/"]+)/.exec(htmlOf('index.html'))[1];
  const allowed = new Set([site, 'fonts.googleapis.com']);
  const tag = /<(script|link|img|iframe|video|audio|source|embed|object)\b[^>]*>/gi;
  for (const page of pages) {
    for (const [element, name] of htmlOf(page).matchAll(tag)) {
      if (name.toLowerCase() === 'link' && !/rel\s*=\s*["']?(stylesheet|preload|icon|apple-touch-icon|manifest)/i.test(element)) continue; // preconnect・canonicalなどは読み込みではない
      for (const [, url] of element.matchAll(/(?:src|href|data)\s*=\s*["'](https?:\/\/[^"']+)/gi)) {
        assert.ok(allowed.has(new URL(url).hostname), `${page}: ${new URL(url).hostname} をCSPに足していない（${element.slice(0, 80)}）`);
      }
    }
  }
});

test('キャッシュの規則は雛形のまま残っている', () => {
  const { rules } = published();
  const byPattern = Object.fromEntries(rules.map(rule => [rule.pattern, rule]));
  assert.match(byPattern['/*.webp'].set['cache-control'], /immutable/);
  assert.match(byPattern['/app.js'].set['cache-control'], /must-revalidate/);
  for (const asset of ['/motion.js', '/motion.css', '/hero-gl.js']) assert.match(byPattern[asset].set['cache-control'], /must-revalidate/, `${asset} のキャッシュの規則が無い`);
  assert.deepEqual(byPattern['/assets/loader/*'].unset, ['Cache-Control']);
  const configPath = '/ads-config.js';
  const configRules = rules.filter(({ pattern }) => {
    const [prefix, suffix] = pattern.split('*');
    return suffix === undefined ? configPath === pattern : configPath.startsWith(prefix) && configPath.endsWith(suffix);
  });
  assert.deepEqual(configRules.map(rule => rule.set['cache-control']).filter(Boolean), ['no-cache']);
});
