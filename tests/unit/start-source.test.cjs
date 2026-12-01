const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = name => readFileSync(path.join(root, name), 'utf8');
const html = read('start.html');
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
const all = (node, check) => [...(check(node) ? [node] : []), ...(node.childNodes || []).flatMap(c => all(c, check))];
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');
let tree;
before(async () => { tree = (await import('parse5')).parse(html); });
const byId = id => all(tree, n => attr(n, 'id') === id)[0];

test('v3 §4-3: 確定コピー、順序、月額と注記を保つ', () => {
  const visible = text(tree).replace(/\s/g, '');
  const copies = [
    'WEBSITE PRODUCTION · AKITA', 'Website', 'ホームページ制作', 'お店のことを、ちゃんと届ける。',
    '秋田・由利本荘｜相談・見積もりは無料です。', 'こんなお悩みはありませんか？',
    '新しいお客さんが増えない', '問い合わせ・予約につながらない', 'ホームページが古い・スマホで見づらい',
    'SNSだけでは、お店のことが伝わらない', '何を頼めばいいか、費用が分からない',
    '当てはまるものを選ぶと、相談にそのまま引き継がれます。',
    'One Window', '窓口ひとつ', '企画から公開後まで、西原ひとりが担当します。',
    'Honest Price', '料金は先に', 'ご相談・お見積もり・簡単なご提案は無料です。制作費は0円です。',
    'Terms', '縛りなし', '最低契約期間はありません。解約すると公開は停止し、サイトのデータのお渡しはありません。',
    'ご相談から公開まで', 'STEP 01', 'ご希望と状況をお聞きします。', 'STEP 02', 'プランと範囲、別料金の有無をお伝えします。',
    'STEP 03', '途中で実際の画面をお見せします。', 'STEP 04', '公開・運用', '公開後も、改善に伴走します。', 'ご契約後',
    'GT-R体験ドライブ「GTR TOKYO」', '訪日ゲスト向けの多言語サイト。表示の高速化からGA4計測まで、運用を支援。',
    'サイトを見る ↗', '月額プラン', 'ホームページ', 'ホームページ＋予約', '記事サポート',
    'サーバー代は月額に含みます。独自ドメインの取得・更新料は別料金です。', 'ご契約の月から月額が始まります。別料金の作業は事前にお見積もりします。',
    '窓口は、西原ひとり。', '秋田・由利本荘から、全国オンラインで対応します。',
    'まずは、気軽にご相談ください。メール・電話・Instagramでも受け付けています。',
    '選んだ内容', '選び直す', 'お仕事は？（必須）', '＋ 希望の時期・ひとことを足す（任意）',
    'すぐ', '3か月以内', '半年以内', '未定', '2営業日以内に返信。しつこい営業はしません。',
    'Bloom your connection', '屋号 Lilac　代表 西原 一輝　秋田県由利本荘市　2026年開業。',
  ];
  for (const copy of copies) assert.ok(visible.includes(copy.replace(/\s/g, '')), copy);
  const sections = all(tree, n => n.tagName === 'section');
  assert.deepEqual(sections.map(n => text(all(n, x => x.tagName === 'h2')[0] || {})), ['', 'Problem', 'Strength', 'Flow', 'Works', 'Price', 'Contact']);
  const lp = read('lp.html').replace(/<[^>]+>/g, '').replace(/\s/g, '');
  for (const amount of ['¥6,000', '¥8,000', '¥19,800']) { assert.ok(visible.includes(amount + '月額（税込）')); assert.ok(lp.includes(amount)); }
  assert.ok(lp.includes('制作費0円'));
  for (const banned of ['買い切り', '月額なし', '無料試作']) assert.ok(!visible.includes(banned), banned);
});

test('GTRリンク・広告専用メタ情報・CSP・画像の公開配線', () => {
  const link = all(tree, n => n.tagName === 'a' && attr(n, 'href') === 'https://gtrtokyo.com/')[0];
  assert.equal(attr(link, 'target'), '_blank'); assert.equal(attr(link, 'rel'), 'noopener noreferrer');
  assert.equal(all(link, n => n.tagName === 'img').length, 2);
  assert.match(html, /name="robots" content="noindex,follow"/);
  assert.match(html, /rel="canonical" href="https:\/\/rairakku.com\/start"/);
  assert.ok(!read('sitemap.xml').includes('/start'));
  assert.equal(all(tree, n => attr(n, 'style') !== undefined || n.tagName === 'style' || n.tagName === 'script' && !attr(n, 'src')).length, 0);
  assert.ok(!html.includes('id="loader"')); assert.ok(!html.includes('motion.js')); assert.ok(!html.includes('app.js'));
  for (const node of all(tree, n => n.tagName === 'img' || n.tagName === 'script')) {
    const src = attr(node, 'src'); assert.ok(existsSync(path.join(root, src.split('?')[0])), src);
  }
  for (const file of ['start.css', 'start.js']) assert.ok(read('scripts/build-dist.sh').includes(file));
  for (const file of ['start.html', 'start.css', 'start.js']) assert.ok(read('scripts/local-server.mjs').includes("'" + file + "'"));
  assert.ok(read('scripts/phrase-wrap.mjs').includes("'start.html'"));
});

test('必須3項目と明示同意、単一業種・任意時期、初期未選択', () => {
  const industry = all(tree, n => attr(n, 'name') === 'industry');
  assert.equal(industry.length, 8);
  assert.deepEqual(industry.map(n => attr(n, 'value')), ['0', '1', '2', '3', '4', '5', '6', '7']);
  for (const radio of industry) { assert.equal(attr(radio, 'type'), 'radio'); assert.notEqual(attr(radio, 'required'), undefined); assert.equal(attr(radio, 'checked'), undefined); }
  for (const id of ['quick-name', 'quick-email', 'quick-consent']) assert.notEqual(attr(byId(id), 'required'), undefined);
  assert.equal(attr(byId('quick-consent'), 'checked'), undefined);
  assert.match(text(tree), /相談への回答・見積もりのために情報を利用することと、/);
  assert.ok(text(tree).includes('同意します。'));
  assert.ok(byId('quick-policy-cloud')); assert.ok(byId('quick-policy-local'));
  for (const n of all(tree, n => attr(n, 'data-need-id'))) assert.equal(attr(n, 'aria-pressed'), 'false');
  assert.notEqual(attr(byId('start-selected'), 'hidden'), undefined);
});

test('任意欄の＋は装飾として隠し、表示文を保つ', () => {
  const plus = all(tree, n => attr(n, 'class')?.split(' ').includes('start-plus'));
  assert.equal(plus.length, 1);
  assert.equal(plus[0].tagName, 'span');
  assert.equal(attr(plus[0], 'aria-hidden'), 'true');
  assert.equal(text(plus[0]), '＋');
  const summary = all(tree, n => n.tagName === 'summary')[0];
  assert.equal(text(summary), '＋ 希望の時期・ひとことを足す（任意）');
});

test('need_selectは定義したIDと種別のみを送信し、自由入力は除外する', () => {
  const sent = [], ga = [];
  const context = { location: { hostname: 'localhost', pathname: '/start' }, navigator: {}, document: { addEventListener() {} }, fetch: (_, init) => { sent.push(JSON.parse(init.body)); return Promise.resolve(); } };
  context.window = { LilacAnalytics: { event: (name, params) => ga.push({ name, params }) } };
  vm.runInNewContext(read('site-events.js'), context);
  context.window.LilacMetrics.track('need_select', { need_id: 'n01', need_kind: 'latent', name: 'private', notes: 'private' });
  context.window.LilacMetrics.track('need_select', { need_id: 'n03', need_kind: 'latent' });
  context.window.LilacMetrics.track('need_select', { need_id: 'arbitrary', need_kind: 'explicit' });
  assert.deepEqual(sent, [{ event: 'page_view', page: 'start' }, { event: 'need_select', page: 'start', need_id: 'n01', need_kind: 'latent' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(ga)), [{ name: 'need_select', params: { site_page: 'start', page: 'start', need_id: 'n01', need_kind: 'latent' } }]);
});

test('フォーム順序、可視見出し、安全確認文と同意の法的コピーを維持する', async () => {
  const nodes = all(byId('quick-fields'), () => true);
  const order = ['start-selected', 'quick-industry', 'quick-name', 'quick-email', 'quick-notes', 'quick-consent', 'quick-consent-error', 'quick-security', 'quick-offline', 'quick-error', 'quick-hint', 'quick-submit'];
  for (let i = 1; i < order.length; i++) assert.ok(nodes.indexOf(byId(order[i - 1])) < nodes.indexOf(byId(order[i])), order[i]);
  const honeypot = nodes.find(n => attr(n, 'name') === 'website');
  assert.ok(nodes.indexOf(honeypot) > nodes.indexOf(byId('quick-notes')));
  assert.ok(nodes.indexOf(honeypot) < nodes.indexOf(byId('quick-consent')));
  const assure = nodes.find(n => attr(n, 'class')?.split(' ').includes('start-assure'));
  assert.ok(nodes.indexOf(assure) > nodes.indexOf(byId('quick-submit')));
  for (const [id, label, placeholder] of [['quick-name', 'お名前（必須）', '例）山田 太郎'], ['quick-email', 'メールアドレス（必須）', '例）you@example.com']]) {
    const labels = all(tree, n => n.tagName === 'label' && attr(n, 'for') === id);
    assert.equal(labels.length, 1); assert.equal(text(labels[0]), label);
    assert.ok(!attr(labels[0], 'class')?.includes('sr-only'));
    assert.equal(attr(byId(id), 'placeholder'), placeholder);
  }
  assert.equal(text(byId('quick-hint')), '入力を始めると安全確認が自動で行われ、ボタンが押せるようになります。');
  assert.ok(attr(byId('quick-hint'), 'class').split(' ').includes('sr-only'));
  const lpTree = (await import('parse5')).parse(read('lp.html'));
  const consentSmall = root => all(root, n => n.tagName === 'label' && attr(n, 'for') === 'quick-consent').flatMap(n => all(n, c => c.tagName === 'small'))[0];
  assert.equal(text(consentSmall(tree)), text(consentSmall(lpTree)));
});

test('Problemの注記・グループ名・相談導線と保護句', () => {
  const problem = byId('problem');
  const hasClass = (n, cls) => attr(n, 'class')?.split(' ').includes(cls);
  const title = all(problem, n => hasClass(n, 'start-title'))[0];
  assert.equal(text(all(title, n => hasClass(n, 'start-note'))[0]), '当てはまるものを選ぶと、相談にそのまま引き継がれます。');
  const card = all(problem, n => hasClass(n, 'start-problems'))[0];
  assert.equal(attr(card, 'role'), 'group');
  assert.equal(text(byId(attr(card, 'aria-labelledby'))), 'こんなお悩みはありませんか？');
  const cta = all(card, n => n.tagName === 'a')[0];
  assert.equal(attr(cta, 'href'), '#contact'); assert.equal(text(cta), '無料で相談する');
  for (const phrase of ['制作費は0円です。', '表示の高速化', '運用を支援。']) assert.equal(all(tree, n => hasClass(n, 'nb') && text(n) === phrase).length, 1);
  assert.equal(attr(all(tree, n => hasClass(n, 'start-header'))[0], 'id'), 'header');
});

test('無効な送信ボタンの白文字は白地に重ねても4.5:1以上', () => {
  const css = read('start.css');
  assert.match(css, /\.start-form #quick-submit:disabled\s*\{[^}]*opacity:\.62;[^}]*cursor:not-allowed;[^}]*background:var\(--ink\);[^}]*color:var\(--surface\)/);
  const ink = read('styles.css').match(/--ink:\s*#([\da-f]{6})/i)[1];
  const blended = ink.match(/../g).map(hex => .62 * parseInt(hex, 16) + .38 * 255);
  const linear = blended.map(c => { const s = c / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; });
  const luminance = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  const ratio = 1.05 / (luminance + .05);
  assert.ok(ratio >= 4.5, `contrast ${ratio.toFixed(3)}:1`);
});


test('無効な送信ボタンは安全確認の状態を示し、再送ラベルとローカル表示を保つ', () => {
  const source = read('start.js');
  const update = source.slice(source.indexOf('  function updateButton()'), source.indexOf('  function removeChallenge()'));
  const hint = {}, retry = { hidden: true }, attributes = {};
  const context = {
    cloudReady: true, challengeToken: '', checking: false, sending: false, finished: false, focused: false,
    idleLabel: '無料で相談する', ready: () => true,
    node: id => id === 'hint' ? hint : retry,
    submit: { setAttribute: (key, value) => { attributes[key] = value; }, removeAttribute: key => { delete attributes[key]; } },
  };
  vm.createContext(context); vm.runInContext(update, context);
  const check = (label, disabled) => {
    context.updateButton(); assert.equal(context.submit.textContent, label); assert.equal(context.submit.disabled, disabled);
  };
  check('入力を始めると押せます', true);
  assert.equal(hint.hidden, false); assert.equal(attributes['aria-describedby'], 'quick-hint');
  context.focused = true; check('安全確認中…', true);
  retry.hidden = false; check('安全確認をやり直してください', true);
  retry.hidden = true; check('安全確認中…', true);
  context.challengeToken = 'token'; check('無料で相談する', false);
  assert.equal(hint.hidden, true); assert.equal(attributes['aria-describedby'], undefined);
  context.sending = true; context.submit.textContent = '送信しています…'; check('送信しています…', true);
  context.sending = false; context.idleLabel = 'もう一度、相談を送信する'; context.challengeToken = '';
  check('安全確認中…', true);
  context.challengeToken = 'retry'; check('もう一度、相談を送信する', false);
  context.finished = true; context.submit.textContent = '完了'; check('完了', false);
  context.finished = false; context.cloudReady = false; context.idleLabel = 'このPCに確認用として保存';
  check('このPCに確認用として保存', false);
  assert.match(source, /idleLabel = localReady \? 'もう一度、このPCに保存' : 'もう一度、相談を送信する'/);
});

test('料金注記の直後に同じコンテナ内の無料相談リンクを置く', () => {
  const price = byId('price');
  const hasClass = (node, cls) => attr(node, 'class')?.split(' ').includes(cls);
  const note = all(price, node => hasClass(node, 'start-cost-note'))[0];
  const ctas = all(price, node => hasClass(node, 'start-price-cta'));
  assert.equal(ctas.length, 1);
  const cta = ctas[0];
  assert.equal(cta.tagName, 'a');
  assert.equal(attr(cta, 'href'), '#contact');
  assert.equal(text(cta), '無料で相談する');
  assert.ok(hasClass(cta, 'start-button'));
  assert.equal(cta.parentNode, note.parentNode);
  assert.ok(hasClass(cta.parentNode, 'start-container'));
  const siblings = note.parentNode.childNodes.filter(node => node.tagName);
  assert.equal(siblings[siblings.indexOf(note) + 1], cta);
});
