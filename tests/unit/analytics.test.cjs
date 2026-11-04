const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');
const MAIN_PAGES = ['start', 'index', 'lp', 'services', 'works', 'about', 'news', 'blog', 'legal', 'privacy', '404'];
const EXCLUDED = ['privacy-mozaiker', 'privacy-sonomama-code', 'mozaiker', 'sonomama-code'];

// ブラウザの代わりに、最小の window・location・navigator・document を渡して、スクリプトを実行する。
function run(file, { hostname = 'rairakku.com', pathname = '/lp', search = '', dnt = null, gpc = undefined, before = () => {} } = {}) {
  const appended = [], fetched = [];
  const sandbox = {
    location: { hostname, origin: `https://${hostname}`, pathname, search },
    navigator: { doNotTrack: dnt, globalPrivacyControl: gpc },
    document: { head: { appendChild: node => appended.push(node) }, createElement: () => ({}), addEventListener: () => {} },
    fetch: (...args) => { fetched.push(args); return Promise.resolve(); },
    URLSearchParams, encodeURIComponent, Date,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  before(sandbox);
  vm.runInContext(read(file), sandbox);
  // vm の中で作られたオブジェクトは、プロトタイプが別物で、deepEqual が一致しない。JSON を通して、ただの値にそろえる。
  return { sandbox, appended, fetched, layer: JSON.parse(JSON.stringify((sandbox.dataLayer || []).map(item => Array.from(item)))) };
}

test('analytics.js: 本番では、広告向けを切った設定で、GA4（gtag.js）を1回だけ読み込む', () => {
  const { sandbox, appended, layer } = run('analytics.js');
  assert.deepEqual(layer[0], ['consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' }]);
  assert.equal(layer[1][0], 'js');
  assert.deepEqual(layer[2], ['config', 'G-8HNY6JM9BG', { page_location: 'https://rairakku.com/lp', allow_google_signals: false, allow_ad_personalization_signals: false }]);
  assert.equal(layer.length, 3);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-8HNY6JM9BG');
  assert.equal(appended[0].async, true);
  assert.equal(typeof sandbox.LilacAnalytics.event, 'function');
});

test('analytics.js: ページのURLには、流入元を示す utm_* だけを残し、ほかのクエリは送らない', () => {
  const { layer } = run('analytics.js', { search: '?skip-loader&utm_source=x&utm_medium=social&email=a%40b.c&mo=off&utm_campaign=%E6%97%A5%E6%9C%AC' });
  assert.equal(layer[2][2].page_location, 'https://rairakku.com/lp?utm_source=x&utm_medium=social&utm_campaign=%E6%97%A5%E6%9C%AC');
});

test('analytics.js: 本番のホスト名以外では、何も読み込まず、何も用意しない', () => {
  for (const hostname of ['localhost', '127.0.0.1', 'rairakku.pages.dev', '59c1258b.rairakku.pages.dev', 'www.rairakku.com', 'rairakku.com.evil.example', 'evil-rairakku.com']) {
    const { sandbox, appended, layer } = run('analytics.js', { hostname });
    assert.equal(appended.length, 0, hostname); assert.equal(layer.length, 0, hostname); assert.equal(sandbox.LilacAnalytics, undefined, hostname);
  }
});

test('analytics.js: Do Not Track・Global Privacy Control のときは、本番でも何も送らない', () => {
  for (const options of [{ dnt: '1' }, { gpc: true }, { dnt: '1', gpc: true }]) {
    const { sandbox, appended, layer } = run('analytics.js', options);
    assert.equal(appended.length, 0); assert.equal(layer.length, 0); assert.equal(sandbox.LilacAnalytics, undefined);
  }
  // DNT が 0・未設定、GPC が false のときは送る（拒否の意思表示が無い）。
  assert.equal(run('analytics.js', { dnt: '0', gpc: false }).appended.length, 1);
});

test('site-events.js: GA4へは、許可された名前と値だけを、入力内容を含めずに渡す', () => {
  const calls = [];
  const { sandbox } = run('site-events.js', { pathname: '/index.html', before: s => { s.LilacAnalytics = { event: (name, params) => calls.push([name, JSON.parse(JSON.stringify(params))]) }; } });
  const track = sandbox.LilacMetrics.track;
  track('page_view');                                                    // page_view は GA4 が自分で送る
  track('contact_click', { placement: 'email' });
  track('wizard_step', { step: 'industry', placement: 'nowhere', value: 'secret@example.com' });   // 許可外の値・キーは捨てる
  track('quick_success');
  track('not_allowed', { placement: 'email' });                          // 許可外のイベント名は送らない
  assert.deepEqual(calls, [
    ['contact_click', { site_page: 'index', placement: 'email' }],
    ['wizard_step', { site_page: 'index', step: 'industry' }],
    ['quick_success', { site_page: 'index' }],
  ]);
});

test('site-events.js: GA4が無い環境でも壊れず、ローカルの記録は今までどおり（本番のホストではローカルへ送らない）', () => {
  const local = run('site-events.js', { hostname: '127.0.0.1', pathname: '/lp.html' });
  assert.equal(local.fetched.length, 1, 'ローカルでは page_view を /api/events へ送る');
  local.sandbox.LilacMetrics.track('contact_click', { placement: 'phone' });
  assert.equal(local.fetched.length, 2);
  const production = run('site-events.js', { hostname: 'rairakku.com', pathname: '/lp' });
  production.sandbox.LilacMetrics.track('contact_click', { placement: 'phone' });
  assert.equal(production.fetched.length, 0, '本番では /api/events へ送らない');
});

test('analytics.js は、主なページだけが、site-events.js より前に読む（製品ページ・そのプライバシーページは読まない）', () => {
  for (const page of MAIN_PAGES) {
    const html = read(`${page}.html`);
    const a = html.indexOf('<script defer src="analytics.js?v=1"></script>'), b = html.indexOf('<script defer src="site-events.js?v=2"></script>');
    assert.ok(a > 0 && b > a, `${page}: analytics.js を site-events.js の前に読む`);
    assert.equal(html.split('analytics.js').length - 1, 1, `${page}: 1回だけ`);
  }
  for (const page of EXCLUDED) assert.ok(!read(`${page}.html`).includes('analytics.js'), `${page}: 読まない（製品のポリシーを変えない）`);
});

test('analytics.js を、公開物・ローカルサーバーの一覧に入れ、CSPのGA4の許可先とプライバシーポリシーを一致させる', () => {
  assert.match(read('scripts/build-dist.sh'), /\banalytics\.js\b/);
  assert.match(read('scripts/local-server.mjs'), /'analytics\.js'/);
  const csp = read('cloudflare/_headers').match(/Content-Security-Policy:\s*(.+)/)[1];
  assert.match(csp, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.doesNotMatch(csp, /'unsafe-inline'[^;]*;\s*style/, 'script-src に unsafe-inline を入れない');
  const policy = read('privacy.html');
  for (const phrase of ['Google アナリティクス 4', 'Do Not Track', 'Global Privacy Control', '14か月', 'Google シグナル', 'オプトアウト', 'モザイカー・そのままコード', '個人サイト（rairakku.com/lab/）も、当サイトの一部として、上に書いた Google アナリティクスを同じ条件で使います']) assert.ok(policy.includes(phrase), `privacy.html §5 に「${phrase}」`);
  assert.doesNotMatch(policy, /外部アクセス解析サービスへの送信は行いません/, '古い約束が残っていない');
  assert.ok(read('analytics.js').includes('G-8HNY6JM9BG'));
});
