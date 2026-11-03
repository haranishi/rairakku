const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 個人サイト（/lab/）の取り込み。仕様: requirements/REQ-ikki-mount-2026-11*.md
// lab/ はビルド済みの成果物。ここは「取り込みの仕組み」と「取り込まれた物」が壊れていないことを見張る。
const root = path.resolve(__dirname, '../..');
let headers;
let manifest;
before(async () => {
  headers = await import('../../scripts/build-headers.mjs');
  manifest = await import('../../scripts/check-ikki-manifest.mjs');
});

const sha = text => createHash('sha256').update(text).digest('hex');
const scratch = () => mkdtempSync(path.join(os.tmpdir(), 'ikki-mount-'));
function put(dir, file, text) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}
function* htmlFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(full);
    else if (entry.name.endsWith('.html')) yield full;
  }
}

// ---- CSP のハッシュ: /lab/ の下のインラインスクリプトを拾う -------------------------------------------------

test('render: トップ階層と lab/ の下のインラインスクリプトのハッシュを CSP に入れ、他のフォルダは読まない', () => {
  const dir = scratch();
  try {
    put(dir, 'top.html', '<script>top()</script>');
    put(dir, 'lab/index.html', '<script>ikkiHome()</script>');
    put(dir, 'lab/about/index.html', '<script>ikkiAbout()</script>');
    put(dir, 'node_modules/pkg/readme.html', '<script>vendor()</script>');
    put(dir, 'other/page.html', '<script>other()</script>');
    const template = path.join(dir, 'template');
    writeFileSync(template, `/*\n  Content-Security-Policy: script-src 'self' ${headers.PLACEHOLDER}\n`);
    const text = headers.render(dir, template);
    const hash = body => `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
    for (const body of ['top()', 'ikkiHome()', 'ikkiAbout()']) assert.ok(text.includes(hash(body)), `${body} のハッシュが CSP に無い`);
    for (const body of ['vendor()', 'other()']) assert.ok(!text.includes(hash(body)), `${body} は読んではいけない場所にある`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- manifest の検査 --------------------------------------------------------------------------------------

function sampleMount(dir) {
  const files = { 'index.html': '<h1>home</h1>', '_astro/app.js': 'console.log(1)', 'about/index.html': '<h1>about</h1>' };
  for (const [file, text] of Object.entries(files)) put(dir, file, text);
  put(dir, 'MOUNT-MANIFEST.json', JSON.stringify({
    source: 'ikki-nishihara-portfolio',
    version: '1.0.0',
    files: Object.entries(files).sort().map(([file, text]) => ({ path: file, bytes: Buffer.byteLength(text), sha256: sha(text) })),
  }));
  return files;
}

test('manifest: 一致していれば問題なし', () => {
  const dir = scratch();
  try { sampleMount(dir); assert.deepEqual(manifest.verifyManifest(dir), { problems: [], count: 3 }); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('manifest: 1ファイルの中身・余分なファイル・欠けたファイル・取り込み禁止のファイルを、それぞれ見つける', () => {
  const dir = scratch();
  try {
    sampleMount(dir);
    put(dir, 'index.html', '<h1>hxme</h1>'); // 同じ長さで中身だけ違う（ハッシュでしか見つからない）
    put(dir, 'about/index.html', '<h1>about, edited</h1>'); // 長さが違う
    put(dir, 'extra.html', 'x');
    put(dir, '_headers', '/*');
    rmSync(path.join(dir, '_astro/app.js'));
    const { problems } = manifest.verifyManifest(dir);
    for (const expected of ['内容が違う: index.html', 'サイズが違う: about/index.html', 'manifest に無いファイル: extra.html', 'manifest にあるのにファイルが無い: _astro/app.js', '取り込んではいけないファイル: _headers'])
      assert.ok(problems.includes(expected), `見つけられていない: ${expected}\n${problems.join('\n')}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('manifest: 404.html は取り込んでよい（見つからない /lab/… に、個人サイトの404を返すため）。manifest に無ければ見つける', () => {
  const dir = scratch();
  try {
    const files = sampleMount(dir);
    const withNotFound = { ...files, '404.html': '<h1>not found</h1>' };
    put(dir, '404.html', withNotFound['404.html']);
    put(dir, 'MOUNT-MANIFEST.json', JSON.stringify({
      source: 'ikki-nishihara-portfolio',
      version: '1.0.0',
      files: Object.entries(withNotFound).sort().map(([file, text]) => ({ path: file, bytes: Buffer.byteLength(text), sha256: sha(text) })),
    }));
    assert.deepEqual(manifest.verifyManifest(dir), { problems: [], count: 4 });
    // manifest に載っていない 404.html は、ほかの余分なファイルと同じく見つける
    const other = scratch();
    try { sampleMount(other); put(other, '404.html', 'x'); assert.ok(manifest.verifyManifest(other).problems.includes('manifest に無いファイル: 404.html')); } finally { rmSync(other, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('manifest: manifest 自体が無ければ止める', () => {
  const dir = scratch();
  try { put(dir, 'index.html', 'x'); assert.deepEqual(manifest.verifyManifest(dir).problems, ['MOUNT-MANIFEST.json がありません']); } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- 実物の lab/ と、組み立てた dist/ --------------------------------------------------------------------

test('実物の lab/: manifest と一致し、ルート絶対のリンクとアセットはすべて /lab/ の下を指す', () => {
  const dir = path.join(root, 'lab');
  assert.ok(existsSync(path.join(dir, 'index.html')), 'lab/index.html が無い（取り込みが消えている）');
  const { problems, count } = manifest.verifyManifest(dir);
  assert.deepEqual(problems, []);
  assert.ok(count > 5, `取り込みのファイル数が少なすぎる（${count}）`);
  // 見つからない /lab/… に返す404。無いと、ライラックの404が相対パスで崩れる（Cloudflare Pages は、いちばん近い 404.html を返す）。
  assert.ok(existsSync(path.join(dir, '404.html')), 'lab/404.html が無い（見つからない /lab/… がライラックの404になり、崩れる）');
  const stray = [];
  for (const file of htmlFiles(dir)) {
    const html = readFileSync(file, 'utf8');
    for (const [, url] of html.matchAll(/\s(?:href|src|action)="(\/[^"]*)"/g)) {
      // ライラックのドメイン直下の共有物（計測・プライバシー）だけは、/lab/ の外でよい。
      if (!url.startsWith('/lab/') && !url.startsWith('//') && url !== '/analytics.js' && url !== '/privacy') stray.push(`${path.relative(dir, file)}: ${url}`);
    }
    for (const [, url] of html.matchAll(/\ssrcset="([^"]*)"/g)) for (const part of url.split(',')) { const u = part.trim().split(/\s+/)[0]; if (u.startsWith('/') && !u.startsWith('/lab/')) stray.push(`${path.relative(dir, file)}: srcset ${u}`); }
  }
  assert.deepEqual(stray, [], 'base が付いていない住所がある（ドメイン直下を指すと、ライラックのページを開いてしまう）');
});

test('実物の lab/: canonical は https://rairakku.com/lab/ の下で、計測の読み込みが1つ・個人サイトを noindex にしていない', () => {
  for (const file of htmlFiles(path.join(root, 'lab'))) {
    const html = readFileSync(file, 'utf8');
    const rel = path.relative(path.join(root, 'lab'), file).split(path.sep).join('/');
    if (rel === '404.html') {
      assert.match(html, /<meta name="robots" content="[^"]*noindex/, '404ページは noindex にする');
      continue;
    }
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
    assert.ok(canonical?.startsWith('https://rairakku.com/lab/'), `${rel}: canonical が想定外 (${canonical})`);
    assert.equal((html.match(/<script[^>]+src="\/analytics\.js"/g) || []).length, 1, `${rel}: /analytics.js の読み込みが1つではない`);
    assert.ok(!/<meta name="robots" content="[^"]*noindex/.test(html), `${rel}: noindex になっている`);
  }
});

test('build-dist.sh: dist/lab/ に置き、manifest は公開せず、CSP に /lab/ のハッシュが入る', () => {
  execFileSync('bash', [path.join(root, 'scripts/build-dist.sh')], { cwd: root, stdio: 'pipe' });
  assert.ok(existsSync(path.join(root, 'dist/lab/index.html')));
  assert.ok(!existsSync(path.join(root, 'dist/lab/MOUNT-MANIFEST.json')), 'manifest は公開しない');
  const csp = readFileSync(path.join(root, 'dist/_headers'), 'utf8');
  const bodies = [];
  for (const file of htmlFiles(path.join(root, 'dist/lab'))) bodies.push(...headers.inlineScripts(readFileSync(file, 'utf8')));
  for (const body of bodies) assert.ok(csp.includes(`'sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64')}'`), `CSP に入っていないインラインスクリプトがある: ${body.slice(0, 40)}`);
});

test('robots.txt: /lab/sitemap.xml を載せ、_headers: /lab/_astro/ を1年キャッシュにする', () => {
  assert.match(readFileSync(path.join(root, 'robots.txt'), 'utf8'), /^Sitemap: https:\/\/rairakku\.com\/lab\/sitemap\.xml$/m);
  const rules = headers.parseRules(readFileSync(headers.TEMPLATE, 'utf8'));
  const rule = rules.find(r => r.pattern === '/lab/_astro/*');
  assert.ok(rule, '/lab/_astro/* のルールが無い');
  assert.equal(rule.set['cache-control'], 'public, max-age=31536000, immutable');
  assert.ok(rule.unset.includes('Cache-Control'), '先に Cache-Control を外さないと、/*.woff2 などの値と「,」で連結される');
});
