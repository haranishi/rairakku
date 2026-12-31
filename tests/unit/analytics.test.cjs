const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');
const MAIN_PAGES = ['start', 'index', 'lp', 'services', 'works', 'about', 'news', 'blog', 'legal', 'privacy', '404'];
const EXCLUDED = ['privacy-mozaiker', 'privacy-sonomama-code', 'mozaiker', 'sonomama-code'];
const ADS = { id: 'AW-123456789', labels: { draft: 'AbCdEfGhIjK', consult: 'LmNoPqRsTuV' } };

// ブラウザの代わりに、最小の window・location・navigator・document を渡して、スクリプトを実行する。
function run(file, { hostname = 'rairakku.com', pathname = '/lp', search = '', dnt = null, gpc = undefined, ads, cookie, before = () => {} } = {}) {
  const appended = [], fetched = [];
  const sandbox = {
    location: { hostname, origin: `https://${hostname}`, pathname, search },
    navigator: { doNotTrack: dnt, globalPrivacyControl: gpc },
    document: { head: { appendChild: node => appended.push(node) }, createElement: () => ({}), addEventListener: () => {} },
    fetch: (...args) => { fetched.push(args); return Promise.resolve(); },
    URLSearchParams, encodeURIComponent, Date,
  };
  sandbox.window = sandbox;
  if (ads !== undefined) sandbox.LilacAdsConfig = ads;
  if (cookie !== undefined) sandbox.document.cookie = cookie;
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
    const { sandbox, appended, layer } = run('analytics.js', { hostname, ads: ADS, search: '?gclid=click' });
    assert.equal(appended.length, 0, hostname); assert.equal(layer.length, 0, hostname); assert.equal(sandbox.LilacAnalytics, undefined, hostname);
  }
});

test('analytics.js: Do Not Track・Global Privacy Control のときは、本番でも何も送らない', () => {
  for (const options of [{ dnt: '1' }, { gpc: true }, { dnt: '1', gpc: true }]) {
    const { sandbox, appended, layer } = run('analytics.js', { ...options, ads: ADS, search: '?gclid=click' });
    assert.equal(appended.length, 0); assert.equal(layer.length, 0); assert.equal(sandbox.LilacAnalytics, undefined);
  }
  // DNT が 0・未設定、GPC が false のときは送る（拒否の意思表示が無い）。
  assert.equal(run('analytics.js', { dnt: '0', gpc: false }).appended.length, 1);
});

test('広告設定または広告クリックの証跡がなければ、GA4 だけを従来の設定で使う', () => {
  const defaults = run('analytics.js').layer;
  const adVisit = { search: '?gclid=click', cookie: '_gcl_aw=value' };
  for (const options of [
    adVisit, { ...adVisit, ads: null }, { ads: ADS }, { ads: ADS, cookie: 123 },
    { ads: ADS, search: '?gclid=&gbraid&wbraid=', cookie: '_gcl_aw_extra=x; another=_gcl_dc=x' },
    // 値が空の広告Cookie・読み取りを拒否されたCookieは、広告経由とみなさない。
    ...['_gcl_aw=', '_gcl_gb=; _ga=1', '_ga=1; _gcl_dc=;'].map(cookie => ({ ads: ADS, cookie })),
    { ads: ADS, before: s => Object.defineProperty(s.document, 'cookie', { get() { throw new Error('cookie blocked'); } }) },
    ...[{ ...ADS, id: 'AW-1' }, { id: ADS.id }, { ...ADS, labels: {} },
      ...['has a space', '<invalid-label>', "AbCdEf'GhIjK", ['AbCdEfGhIjK']].map(draft => ({ id: ADS.id, labels: { draft } })),
    ].map(ads => ({ ...adVisit, ads })),
  ]) {
    const { sandbox, layer, appended } = run('analytics.js', options);
    assert.deepEqual([layer[0], ...layer.slice(2)], [defaults[0], defaults[2]]);
    assert.equal(appended.length, 1);
    sandbox.LilacAnalytics.conversion('draft');
    sandbox.LilacAnalytics.conversion('consult');
    assert.equal(sandbox.dataLayer.length, 3);
  }
});

test('広告クリックの各クエリ・Cookie は広告計測を有効にし、GA4 の URL には utm だけを残す', () => {
  for (const options of [
    ...['gclid', 'gbraid', 'wbraid'].map(key => ({ search: `?utm_source=ad&${key}=&${key}=click` })),
    ...['_gcl_aw', '_gcl_gb', '_gcl_dc'].map(name => ({ search: '?utm_source=ad', cookie: `_ga=x; ${name}=value` })),
  ]) {
    const { layer, appended } = run('analytics.js', { ...options, ads: ADS });
    assert.deepEqual(layer[0], ['consent', 'default', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'denied', analytics_storage: 'granted' }]);
    assert.equal(layer[1][0], 'js');
    assert.deepEqual(layer[2], ['config', 'G-8HNY6JM9BG', { page_location: 'https://rairakku.com/lp?utm_source=ad', allow_google_signals: false, allow_ad_personalization_signals: false }]);
    assert.deepEqual(layer[3], ['config', ADS.id, { allow_ad_personalization_signals: false }]);
    assert.equal(layer.length, 4);
    assert.deepEqual(appended.map(node => node.src), ['https://www.googletagmanager.com/gtag/js?id=G-8HNY6JM9BG']);
  }
});

test('広告には有効な完了種別を表示ごとに1回送り、通常のイベントは GA4 だけに送る', () => {
  for (const labels of [ADS.labels, { draft: ADS.labels.draft }, { draft: ADS.labels.draft, consult: 'bad' }]) {
    const { sandbox } = run('analytics.js', { search: '?gclid=click', ads: { id: ADS.id, labels } });
    const analytics = sandbox.LilacAnalytics;
    analytics.event('quick_start', { site_page: 'lp' });
    for (const kind of ['toString', '__proto__', undefined, '', 'draft', 'draft', 'consult', 'consult']) analytics.conversion(kind);
    const events = JSON.parse(JSON.stringify(sandbox.dataLayer.slice(4).map(item => Array.from(item))));
    const expected = [
      ['event', 'quick_start', { site_page: 'lp', send_to: 'G-8HNY6JM9BG' }],
      ['event', 'conversion', { send_to: ADS.id + '/' + ADS.labels.draft }],
    ];
    if (labels.consult === ADS.labels.consult) expected.push(['event', 'conversion', { send_to: ADS.id + '/' + ADS.labels.consult }]);
    assert.deepEqual(events, expected);
  }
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
  local.sandbox.LilacMetrics.track('quick_success', { lead: 'draft' });
  assert.deepEqual(JSON.parse(local.fetched[2][1].body), { event: 'quick_success', page: 'lp' });
  const production = run('site-events.js', { hostname: 'rairakku.com', pathname: '/lp' });
  production.sandbox.LilacMetrics.track('contact_click', { placement: 'phone' });
  assert.equal(production.fetched.length, 0, '本番では /api/events へ送らない');
});

test('site-events.js: 固定ボタンの #draft も floating として数え、ほかの #draft は数えない（#contact は今までどおり）', () => {
  let onClick;
  const { fetched } = run('site-events.js', { hostname: '127.0.0.1', pathname: '/lp-b.html',
    before: s => { s.document.addEventListener = (type, fn) => { if (type === 'click') onClick = fn; }; } });
  const click = (href, inside = []) => onClick({ target: { closest: sel => sel !== 'a[href]' ? null
    : { getAttribute: () => href, closest: s2 => (inside.includes(s2) ? {} : null) } } });
  const sent = () => fetched.slice(1).map(call => JSON.parse(call[1].body));
  click('#draft', ['.floating-cta']);
  click('#draft', ['header']);
  click('#draft');
  click('#contact', ['.floating-cta']);
  click('#contact');
  assert.deepEqual(sent(), [
    { event: 'contact_click', page: 'lp-b', placement: 'floating' },
    { event: 'contact_click', page: 'lp-b', placement: 'floating' },
    { event: 'contact_click', page: 'lp-b', placement: 'body' },
  ]);
});

test('完了したフォームに応じて広告ラベルを選び、GA4 の lead_kind はかんたん相談の許可値だけにする', () => {
  const events = [], conversions = [];
  const { sandbox } = run('site-events.js', { before(s) {
    s.LilacAnalytics = { event: (event, params) => events.push([event, { ...params }]), conversion: kind => conversions.push(kind) };
  } });
  for (const lead of ['draft', 'consult', 'estimate', 'online', 'sales', '不正値', undefined]) sandbox.LilacMetrics.track('quick_success', { lead });
  sandbox.LilacMetrics.track('vendor_pitch_success', { lead: 'draft' });
  sandbox.LilacMetrics.track('wizard_success', { lead: 'draft' });
  sandbox.LilacMetrics.track('quick_error', { lead: 'consult' });
  assert.deepEqual(events, [
    ['quick_success', { site_page: 'lp', lead_kind: 'draft' }], ['quick_success', { site_page: 'lp', lead_kind: 'consult' }],
    ['quick_success', { site_page: 'lp', lead_kind: 'estimate' }], ['quick_success', { site_page: 'lp', lead_kind: 'online' }],
    ['quick_success', { site_page: 'lp' }], ['quick_success', { site_page: 'lp' }], ['quick_success', { site_page: 'lp' }],
    ['vendor_pitch_success', { site_page: 'lp' }],
    ['wizard_success', { site_page: 'lp' }], ['quick_error', { site_page: 'lp' }],
  ]);
  // 営業（vendor_pitch_success）では広告の完了計測（conversion）を呼ばない
  assert.deepEqual(conversions, ['draft', 'consult', 'consult', 'consult', 'consult', 'consult', 'consult', 'consult']);
});

test('ホームページ案の挿入見出しと、送信した notes を判定する文字列が一致する', () => {
  const marker = read('contact-quick.js').match(/result\.value\.notes\.includes\('([^']+)'\)/)[1];
  assert.equal(marker, '【無料のホームページ案の申し込み】');
  assert.ok(read('lp-draft.js').includes("'" + marker + "',"));
});

test('analytics.js は、主なページだけが、site-events.js より前に読む（製品ページ・そのプライバシーページは読まない）', () => {
  for (const page of MAIN_PAGES) {
    const html = read(`${page}.html`);
    // 404 は、深いURL（/a/b など）でも表示されるので、先頭に / を付けて読む。
    const tag = file => `<script defer src="${page === '404' ? '/' : ''}${file}"></script>`;
    assert.ok(html.replace(/>\s+</g, '><').includes(tag('ads-config.js') + tag('analytics.js?v=2')), `${page}: ads-config.js を analytics.js の直前に読む`);
    assert.equal(html.split('ads-config.js').length - 1, 1);
    const a = html.indexOf(tag('analytics.js?v=2')), b = html.indexOf(tag('site-events.js?v=4'));
    assert.ok(a > 0 && b > a, `${page}: analytics.js を site-events.js の前に読む`);
    assert.equal(html.split('analytics.js').length - 1, 1, `${page}: 1回だけ`);
  }
  for (const page of EXCLUDED) assert.doesNotMatch(read(`${page}.html`), /analytics\.js|ads-config\.js/, page);
});

test('GA4の説明に、案の申し込み・お悩みの番号と分類・相談メモの段階・リンクの位置と種類を含める', () => {
  const ga = read('privacy.html').match(/<p>当サイト（rairakku\.com）では、[^<]*Google アナリティクス 4[^<]*<\/p>/)?.[0] || '';
  assert.match(ga, /ホームページ案の申し込み/);
  assert.match(ga, /「お悩み」[^。]*番号と分類/);
  assert.match(ga, /相談メモ[^。]*段階/);
  assert.match(ga, /連絡先リンク[^。]*位置[^。]*種類/);
});

test('Google 広告の説明に、計測を有効にしている期間と広告経由の方に限ることを明記する', () => {
  const ads = read('privacy.html').match(/Google 広告の効果測定：[^。]+/)?.[0] || '';
  assert.match(ads, /計測を有効にしている期間に限り/);
  assert.match(ads, /Google 広告をクリックして当サイトに来られた方/);
});

test('analytics.js を、公開物・ローカルサーバーの一覧に入れ、CSPのGA4の許可先とプライバシーポリシーを一致させる', () => {
  assert.match(read('scripts/build-dist.sh'), /\banalytics\.js\b/);
  assert.match(read('scripts/local-server.mjs'), /'analytics\.js'/);
  assert.match(read('scripts/build-dist.sh'), /^cp [^\n]*\bads-config\.js\b[^\n]* dist\/$/m);
  assert.match(read('scripts/local-server.mjs'), /const files = new Set\(\[[^\]]*'ads-config\.js'/);
  assert.equal(run('ads-config.js').sandbox.LilacAdsConfig, null);
  const csp = read('cloudflare/_headers').match(/Content-Security-Policy:\s*(.+)/)[1];
  assert.match(csp, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.match(csp, /script-src [^;]*https:\/\/www\.googleadservices\.com/);
  assert.doesNotMatch(csp, /'unsafe-inline'[^;]*;\s*style/, 'script-src に unsafe-inline を入れない');
  const policy = read('privacy.html');
  for (const phrase of ['Google シグナルと広告のパーソナライズは使いません', 'Google 広告の効果測定', '_gcl_aw', '最長90日間', 'リマーケティング', 'https://adssettings.google.com/']) assert.ok(policy.includes(phrase), phrase);
  for (const phrase of ['Google アナリティクス 4', 'Do Not Track', 'Global Privacy Control', '14か月', 'Google シグナル', 'オプトアウト', 'モザイカー・そのままコード', '個人サイト（rairakku.com/lab/）も、当サイトの一部として、上に書いた Google アナリティクスを同じ条件で使います']) assert.ok(policy.includes(phrase), `privacy.html §5 に「${phrase}」`);
  assert.doesNotMatch(policy, /外部アクセス解析サービスへの送信は行いません/, '古い約束が残っていない');
  assert.ok(read('analytics.js').includes('G-8HNY6JM9BG'));
  // contact-purpose 仕様: ローカルの許可イベントとプライバシーポリシーの追記
  assert.match(read('scripts/local-server.mjs'), /'vendor_pitch_success'/);
  for (const phrase of [
    'オンライン相談をお申し込みの場合は、ご希望の日時',
    '営業・ご提案のご連絡をいただく場合は、会社名、お名前、メールアドレス、ご提案の内容、資料やサイトのURL',
    'Google Meet などのビデオ通話サービス',
    '完了したときの「ご用件」の種類（相談・見積もり・オンライン相談・営業のどれか。選ばれたことだけで、入力した文章は含みません）',
    '（営業・ご提案のご連絡の完了は、送りません）',
    '営業・ご提案のご連絡でお預かりした情報は、当方の営業や広告、第三者への提供には使いません。',
    '営業・ご提案のご連絡には、確認メールを送りません。',
    '営業・ご提案のご連絡をされる方へ：フォームの「ご用件」で「営業・ご提案のご連絡」をお選びください。',
    'ほかのご用件で送られると、当サイトの問い合わせ件数や広告の成果の計測が、実際とずれてしまいます。',
    'オンライン相談の日程は、フォームでいただいたご希望の日時をもとに、メールで調整します。',
    // 通知と確認メールの中身は server/notify.mjs（lines の freeText）、省く条件は server/mail-guard.mjs と同じ説明にする。
    '通知メールには、お名前、メールアドレス、ご相談内容など、フォームにご入力いただいた内容が含まれます。',
    'お名前、メールアドレス、文章でご記入いただいた内容は、確認メールには載せません。',
    '続けてご連絡いただいた場合などは、確認メールを省くことがあります。',
    '最終更新日：2026年12月31日',
  ]) assert.ok(policy.includes(phrase), `privacy.html に「${phrase}」`);
  // 開発のときの確認用の文は、訪れた人には関係がなく、「このPC内だけに保存」と誤解させる。
  assert.doesNotMatch(policy, /ローカル(?:環境|確認)|このPC|架空の情報|確認版/);
});
