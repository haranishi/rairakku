const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const path = require('node:path');

// 経緯（2026-10-29）: 正式URLを rairakku.pages.dev から独自ドメイン rairakku.com へ移した。
// 直す場所は3系統あり、どれかを忘れると静かに壊れる。画面のテストでは見つからないので、文字列として照合する。
//   1. canonical・OG・sitemap・robots・シェアリンクのURL（scripts/set-site-origin.mjs で一括）
//      → 忘れると、検索結果とSNSのプレビューに古いURLが残る。
//   2. 問い合わせの許可オリジン（wrangler.jsonc の CONTACT_ALLOWED_ORIGINS）
//      → 忘れると、新ドメインで /api/runtime が ready:false になり、フォームが閉じる。画面からは原因が分からない。
//   3. 旧 Vercel に残した転送の行き先（vercel.json。1 と同じスクリプトで直る）
//      → 忘れると、名刺のQRコードから来た人が、古いURL（pages.dev）に着く。2026-12-31 の点検で、移転のときの漏れが見つかった。
// ドメインをまた変えるときは、EXPECTED を意図して書き換える（README「ドメインを変えるとき」）。
const EXPECTED = 'https://rairakku.com';
const OLD_HOSTS = ['rairakku.pages.dev', 'rairakku.vercel.app']; // sihuto-app.vercel.app など他のアプリのURLは対象外
const WHY_URL = `正式URLを ${EXPECTED} に変えたのに、直し忘れがある。検索結果とSNSのプレビューに古いURLが残る。node scripts/set-site-origin.mjs ${EXPECTED} を流す。`;
const WHY_ORIGIN = `許可オリジンに ${EXPECTED} が無い。そのドメインで /api/runtime が ready:false になり、問い合わせフォームが閉じる（server/contact.mjs の configuration）。wrangler.jsonc の CONTACT_ALLOWED_ORIGINS に足す。`;

const root = path.resolve(__dirname, '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const pages = readdirSync(root).filter(file => file.endsWith('.html')).sort();
const canonical = html => (html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/) || [])[1];
const meta = (html, kind, name) => (html.match(new RegExp(`<meta\\s+${kind}="${name}"\\s+content="([^"]+)"`)) || [])[1];
const published = [
  ...pages,
  ...readdirSync(root).filter(file => /\.(?:js|css|xml|txt|webmanifest)$/.test(file)),
  ...readdirSync(path.join(root, 'server')).map(file => `server/${file}`),
  ...readdirSync(path.join(root, 'functions/api')).map(file => `functions/api/${file}`),
  'vercel.json',
];

test('各ページの canonical は、正式オリジン＋そのページのパス', () => {
  const withCanonical = pages.filter(file => canonical(read(file)));
  assert.ok(withCanonical.length >= 8, `canonical のあるページが少なすぎる（${withCanonical.length}件）。数え方が壊れていないか`);
  const wrong = [];
  for (const file of withCanonical) {
    const name = file.replace(/\.html$/, '');
    const want = EXPECTED + (name === 'index' ? '/' : `/${name}`);
    const got = canonical(read(file));
    if (got !== want) wrong.push(`${file}: ${got}（期待 ${want}）`);
  }
  assert.deepEqual(wrong, [], WHY_URL);
});

test('og:url・og:image・twitter:image も正式オリジン', () => {
  const wrong = [];
  for (const file of pages) {
    const html = read(file);
    if (!canonical(html)) continue;
    const ogUrl = meta(html, 'property', 'og:url');
    if (ogUrl !== canonical(html)) wrong.push(`${file}: og:url=${ogUrl}`);
    for (const [kind, name] of [['property', 'og:image'], ['name', 'twitter:image']]) {
      const value = meta(html, kind, name);
      if (!value || !value.startsWith(`${EXPECTED}/`)) wrong.push(`${file}: ${name}=${value}`);
    }
  }
  assert.deepEqual(wrong, [], WHY_URL);
});

test('公開するファイルに、旧ホスト（pages.dev・vercel.app）のURLが残っていない', () => {
  assert.ok(published.length > 20, `調べたファイルが少なすぎる（${published.length}件）`);
  const found = [];
  for (const file of published) {
    const text = read(file);
    for (const host of OLD_HOSTS) if (text.includes(host)) found.push(`${file}: ${host}`);
  }
  assert.deepEqual(found, [], WHY_URL);
});

test('sitemap.xml の loc と robots.txt の Sitemap は、すべて正式オリジン', () => {
  const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.ok(locs.length >= 6, `loc が少なすぎる（${locs.length}件）`);
  assert.deepEqual(locs.filter(url => !url.startsWith(`${EXPECTED}/`)), [], WHY_URL);
  assert.ok(read('robots.txt').split('\n').includes(`Sitemap: ${EXPECTED}/sitemap.xml`), `robots.txt の Sitemap 行が ${EXPECTED} ではない。${WHY_URL}`);
});

test('旧 Vercel の転送（名刺のQRコードの行き先）は、正式オリジンの同じ場所へ向く', () => {
  assert.deepEqual(JSON.parse(read('vercel.json')).redirects, [{ source: '/(.*)', destination: `${EXPECTED}/$1`, permanent: true }], WHY_URL);
});

test('一括の書き換えは、ページ・sitemap・robots・旧 Vercel の転送先をまとめて直す', t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'site-origin-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const files = ['index.html', 'sitemap.xml', 'robots.txt', 'vercel.json'];
  for (const file of files) copyFileSync(path.join(root, file), path.join(cwd, file));
  const run = spawnSync(process.execPath, [path.join(root, 'scripts/set-site-origin.mjs'), 'https://moved.example'], { cwd, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  for (const file of files) {
    const text = readFileSync(path.join(cwd, file), 'utf8');
    assert.ok(text.includes('https://moved.example/'), `${file} が書き換わらない`);
    assert.ok(!text.includes(EXPECTED), `${file} に元のURLが残る`);
  }
  assert.equal(JSON.parse(readFileSync(path.join(cwd, 'vercel.json'), 'utf8')).redirects[0].destination, 'https://moved.example/$1');
});

let contact;
before(async () => { contact = await import('../../server/contact.mjs'); });

test('本番の許可オリジンに正式オリジンが入り、問い合わせの受付判定が通る', () => {
  const source = read('wrangler.jsonc');
  const production = source.slice(source.indexOf('"production"'));
  const match = production.match(/"CONTACT_ALLOWED_ORIGINS"\s*:\s*"([^"]*)"/);
  assert.ok(match, 'wrangler.jsonc の env.production に CONTACT_ALLOWED_ORIGINS が無い');
  // 秘密に見える値はすべて動かない見本。本物のキーは入れない。
  const env = { CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: match[1], TURSO_DATABASE_URL: 'libsql://fixture.turso.io', TURSO_AUTH_TOKEN: 'fixture-not-a-token', TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret' };
  const config = contact.configuration(env, new Request(`${EXPECTED}/api/runtime`));
  assert.ok(config, WHY_ORIGIN);
  assert.equal(config.origin, EXPECTED, WHY_ORIGIN);
});
