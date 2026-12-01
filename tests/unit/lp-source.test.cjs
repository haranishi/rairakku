const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, existsSync, statSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');
let lp, home;
const attr = (n, key) => n.attrs?.find(a => a.name === key)?.value;
const has = (n, cls) => (attr(n, 'class') || '').split(/\s+/).includes(cls);
function all(n, predicate) { return [...(predicate(n) ? [n] : []), ...(n.childNodes || []).flatMap(c => all(c, predicate))]; }
const one = (n, predicate) => { const found = all(n, predicate); assert.ok(found.length, 'missing expected element'); return found[0]; };
const byClass = (n, cls) => all(n, x => has(x, cls));
const byId = id => one(lp, x => attr(x, 'id') === id);
function text(n) { return ['script', 'style', 'noscript', 'template'].includes(n.tagName) || attr(n, 'aria-hidden') === 'true' ? '' : n.nodeName === '#text' ? n.value : (n.childNodes || []).map(text).join(''); }
const norm = n => (typeof n === 'string' ? n : text(n)).replace(/\s+/g, '');
const findText = (n, cls) => norm(one(n, x => has(x, cls)));
before(async () => { const { parse } = await import('parse5'); lp = parse(read('lp.html')); home = parse(read('index.html')); });

test('名刺は実画像と同じ寸法を予約し、表裏の説明と原寸へのリンクを持つ', async () => {
  const { parse } = await import('parse5');
  const about = parse(read('about.html'));
  for (const [page, sides] of [[about, ['front', 'back']], [lp, ['front']]]) {
    const cards = all(page, n => n.tagName === 'img' && /^assets\/card-/.test(attr(n, 'src')));
    assert.equal(cards.length, sides.length);
    cards.forEach((card, index) => {
      const side = sides[index], file = `assets/card-${side}.png`;
      const png = readFileSync(path.join(root, file));
      assert.deepEqual([Number(attr(card, 'width')), Number(attr(card, 'height'))], [png.readUInt32BE(16), png.readUInt32BE(20)]);
      assert.equal(attr(card, 'src'), file + '?v=2');
      assert.equal(attr(card.parentNode, 'href'), attr(card, 'src'));
      assert.match(attr(card, 'alt'), side === 'front' ? /連絡先.*二次元コード/ : /ロゴ/);
      if (side === 'front') {
        const contacts = one(card.parentNode.parentNode, n => has(n, 'card-contacts'));
        assert.deepEqual(all(contacts, n => n.tagName === 'a').map(a => attr(a, 'href')),
          ['mailto:lilac.webstudio00@gmail.com', 'tel:08084777876']);
      }
    });
  }
});

const monthlyPlans = [
  ['Website', 'ホームページ', '6,000'],
  ['Booking', 'ホームページ＋予約', '8,000'],
  ['Articles', '記事サポート', '19,800'],
];
test('U1: 月額3プラン・詳細・FAQ・特商法で金額と条件が一致する', async () => {
  const { parse } = await import('parse5');
  const rows = doc => byClass(doc, 'pricing-details')[0].childNodes.filter(n => n.tagName === 'div').map(norm);
  const homeRows = rows(home);
  assert.equal(homeRows.length, 5);
  assert.deepEqual(rows(lp).slice(0, -1), homeRows);
  assert.ok(rows(lp).at(-1).startsWith('無料の範囲'));
  const services = parse(read('services.html'));
  assert.deepEqual(rows(services), homeRows);
  const features = doc => byClass(doc, 'price-card').map(card => all(card, n => n.tagName === 'li').map(text));
  for (const doc of [lp, home, services]) {
    const cards = byClass(doc, 'price-card');
    assert.deepEqual(cards.map(c => [findText(c, 'plan-en'), findText(c, 'plan'), findText(c, 'amount')]),
      monthlyPlans.map(([en, name, price]) => [en, name, '¥' + price + '/月・税込']));
    assert.deepEqual(cards.map(c => has(c, 'is-featured')), [false, true, false]);
    for (const c of cards) assert.doesNotMatch(text(c), /人気/);
    assert.deepEqual(features(doc).map(items => items.length), [4, 4, 4]);
    assert.deepEqual(features(doc), features(home));
    const note = byClass(doc, 'pricing-note')[0];
    assert.equal(norm(note).replaceAll('／', ''), '制作費0円最低利用期間なし解約後はサイトを停止（データは税込5万円で買い取り可）');
  }
  const question = data().find(s => s['@type'] === 'FAQPage').mainEntity.find(q => q.name === '費用の総額は、どう決まりますか？');
  assert.ok(question.acceptedAnswer.text.includes('月額（' + monthlyPlans.map(p => p[2] + '円').join('・') + '、税込）'));
  const legal = parse(read('legal.html'));
  const row = one(legal, n => n.tagName === 'th' && text(n) === '販売価格').parentNode;
  assert.ok(text(row).includes('月額プラン（税込・制作費0円）：' + monthlyPlans.map(([, name, price]) => name + ' ' + price + '円').join('、') + '。'));
});

test('公開ページの本文・メタ情報・構造化データ・フォームに旧料金や人気の札を載せない', () => {
  const oldTerms = /¥(?:50,000|300,000|500,000|3,000)|(?:5万円|50,000円)[〜～]|50,000円から|30万円|50万円|月額?3,000|お渡し・縛りなし|お渡し＝|「人気」の札|class="price-badge/;
  const files = [...readdirSync(root).filter(f => f.endsWith('.html')),
    ...readdirSync(path.join(root, 'lab'), { recursive: true }).filter(f => f.endsWith('.html')).map(f => path.join('lab', f)),
    'contact-data.js', 'contact.js'];
  for (const f of files) {
    const source = read(f);
    assert.doesNotMatch(source, oldTerms, f);
    assert.doesNotMatch(source.replace(/<[^>]*>/g, ''), oldTerms, f);
  }
});
// 禁止表現は、可視テキストだけでなく、検索結果・共有画面・読み上げに出る所（title・meta・alt・title属性・aria-label・構造化データ）にも持ち込まない。
// 独立レビュー（2026-10-29）で、似顔絵の alt を「補助金で完全無料」に変えても旧検査が通ることが分かり、対象を広げた。
const FORBIDDEN = /買い切り|月額なし|月額0|(?<![\d,])0円|完全無料|無料試作|試作|最短\d|先着|モニター|紹介特典|追加費用なし|追加料金なし|インボイス|補助金|株式会社|SNS運用|自動化|Webアプリ|システム開発|アプリ開発|CROSSROAD|クロスロード|交差点|まちの店/i;
function jsonStrings(v) { return typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(jsonStrings) : []; }
function publicStrings() {
  const out = [norm(one(lp, n => n.tagName === 'body')), norm(one(lp, n => n.tagName === 'title'))];
  for (const n of all(lp, x => x.attrs)) {
    for (const key of ['alt', 'title', 'aria-label', 'aria-description', 'placeholder']) if (attr(n, key)) out.push(attr(n, key).replace(/\s+/g, ''));
    if (n.tagName === 'meta' && attr(n, 'content')) out.push(attr(n, 'content').replace(/\s+/g, ''));
  }
  for (const s of data()) out.push(...jsonStrings(s).map(x => x.replace(/\s+/g, '')));
  return out;
}
test('U2: 公開される文字列（本文・title・meta・alt・aria-label・構造化データ）に禁止表現を持ち込まない', () => {
  for (const s of publicStrings()) {
    const checked = s.replace(/制作費(?:は)?0円/g, '').replaceAll('Webアプリや業務システム、自動化も内容をうかがってお見積もりします。', '');
    assert.doesNotMatch(checked, FORBIDDEN, s.slice(0, 40));
  }
});
test('U3: 無料は相談・見積もり・提案の範囲に限る', () => {
  const body = one(lp, n => n.tagName === 'body');
  for (const node of all(body, n => n.nodeName === '#text' && n.value.includes('無料'))) {
    if (['script', 'style'].includes(node.parentNode.tagName) || all(node.parentNode, n => attr(n, 'aria-hidden') === 'true').includes(node.parentNode)) continue;
    let scope = node.parentNode;
    while (scope && !has(scope, 'lp-tile') && !['li', 'p', 'dd', 'details', 'article', 'a', 'button'].includes(scope.tagName)) scope = scope.parentNode;
    assert.ok(scope, `無料の範囲がない: ${node.value}`);
    assert.match(norm(scope), /相談|見積もり|ご提案/);
  }
  // 制作費と毎月の支払い開始時期を、各節の文として検査する。
  const sentences = {
    top: ['ご相談・お見積もり・簡単なご提案までは、費用がかかりません。', '制作費は0円です。ご契約の月から月額が始まります。'],
    flow: ['制作費は0円です。ご契約の月から月額が始まります。'],
    pricing: ['ご相談・お見積もり・簡単なご提案までは無料です。制作費は0円で、ご契約の月から月額が始まります。'],
    faq: ['ご相談・お見積もり・簡単なご提案までは無料です。制作費は0円で、ご契約の月から月額が始まります。'],
  };
  for (const [id, list] of Object.entries(sentences)) for (const s of list) assert.ok(norm(byId(id)).includes(norm(s)), `${id}: ${s}`);
  // 進め方は、切り取り線の上の段に「ここまで無料」、下の段に「ここから月額」の札を持つ。独立レビュー第2回（2026-10-30）で、
  // この札を消しても旧U3が通ると指摘されたため、札そのものを検査する（契約の前後の一文だけでは、無料の範囲の脱落を見逃す）。
  assert.deepEqual(byClass(byId('flow'), 'lp-step__tag').slice(0, 2).map(norm), ['ここまで無料', 'ここから月額']);
});
function data() { return all(lp, n => n.tagName === 'script' && attr(n, 'type') === 'application/ld+json').map(n => JSON.parse(n.childNodes.map(c => c.value || '').join(''))); }
test('U4: FAQ・価格・パンくずが構造化データと一致', () => {
  const schemas = data(); assert.equal(schemas.length, 4);
  const faq = schemas.find(s => s['@type'] === 'FAQPage'); assert.equal(faq.mainEntity.length, 9);
  const screen = byClass(lp, 'lp-faq__item').map(n => [text(one(n, x => x.tagName === 'summary')), text(byClass(n, 'lp-faq__a')[0])]);
  assert.deepEqual(faq.mainEntity.map(q => [q.name, q.acceptedAnswer.text]), screen);
  const service = schemas.find(s => s['@type'] === 'Service');
  assert.deepEqual(service.offers.map(o => o.priceSpecification.price), byClass(lp, 'amount').map(n => Number(norm(n).replace(/\D/g, ''))));
  assert.deepEqual(service.offers.map(o => [o.name, o.priceSpecification.priceCurrency, o.priceSpecification.unitCode, o.priceSpecification.valueAddedTaxIncluded]),
    monthlyPlans.map(([, name]) => [name, 'JPY', 'MON', true]));
  assert.equal(schemas.find(s => s['@type'] === 'BreadcrumbList').itemListElement.at(-1).item, 'https://rairakku.com/lp');
});
test('U5: メタデータ・言語・見出し・画像寸法', () => {
  const meta = key => attr(one(lp, n => n.tagName === 'meta' && (attr(n, 'property') === key || attr(n, 'name') === key)), 'content');
  const title = 'ホームページ制作｜Lilac（ライラック）秋田・由利本荘';
  assert.equal(text(one(lp, n => n.tagName === 'title')), title);
  for (const key of ['og:title', 'twitter:title']) assert.equal(meta(key), title);
  const description = '秋田・由利本荘のホームページ制作 Lilac（ライラック）。制作費0円・月額6,000円（税込）から。ご相談・お見積もり・簡単なご提案は無料。最低利用期間はありません。';
  for (const key of ['description', 'og:description', 'twitter:description']) assert.equal(meta(key), description);
  assert.equal(attr(one(lp, n => attr(n, 'rel') === 'canonical'), 'href'), 'https://rairakku.com/lp');
  assert.equal(meta('og:url'), 'https://rairakku.com/lp');
  for (const key of ['og:image', 'twitter:image']) assert.equal(meta(key), 'https://rairakku.com/assets/og-lp.png');
  assert.equal(meta('og:image:width'), '1200'); assert.equal(meta('og:image:height'), '630');
  assert.equal(attr(one(lp, n => n.tagName === 'html'), 'lang'), 'ja'); assert.equal(all(lp, n => n.tagName === 'h1').length, 1);
  for (const img of all(lp, n => n.tagName === 'img')) {
    assert.notEqual(attr(img, 'alt'), undefined); for (const key of ['width', 'height']) assert.ok(Number(attr(img, key)) > 0);
  }
});
test('U6: アンカー・ローカル参照が実在し、インライン実行なし', () => {
  const ids = new Set(all(lp, n => attr(n, 'id')).map(n => attr(n, 'id')));
  for (const node of all(lp, n => n.attrs)) {
    for (const key of ['href', 'src', 'srcset']) {
      let values = attr(node, key); if (!values) continue;
      values = key === 'srcset' ? values.split(',').map(s => s.trim().split(/\s+/)[0]) : [values];
      for (const value of values) {
        if (value.startsWith('#')) { assert.ok(ids.has(value.slice(1)), value); continue; }
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) continue;
        const file = decodeURIComponent(value.split(/[?#]/)[0]).replace(/^\//, '');
        assert.ok(existsSync(path.join(root, file)), value);
      }
    }
    assert.ok(!node.attrs.some(a => /^on/i.test(a.name)), 'inline event handler');
    if (node.tagName === 'script' && !attr(node, 'src')) assert.equal(attr(node, 'type'), 'application/ld+json');
  }
  for (const a of all(lp, n => n.tagName === 'a' && /相談/.test(text(n)))) assert.equal(attr(a, 'href'), '#contact');
});
test('U7: ビルド・ローカル配信・計測・サイトマップへの登録', () => {
  assert.match(read('scripts/build-dist.sh'), /cp lp\.css dist\//);
  const server = read('scripts/local-server.mjs');
  assert.match(server, /\['lp\.html', 'lp\.css'\]\.forEach\(f => files\.add\(f\)\);\nconst pages/);
  assert.match(read('sitemap.xml'), /<loc>https:\/\/rairakku\.com\/lp<\/loc>/);
  assert.match(read('site-events.js'), /var pages = \[[^\]]*'lp'/);
  assert.match(read('scripts/phrase-wrap.mjs'), /DEFAULT_FILES = \['index.html', 'lp.html', 'start.html'\]/);
  assert.ok(statSync(path.join(root, 'lp.css')).size <= 24 * 1024);
});
// なぜ失敗したか: 最初の実装は、セクションのIDを #process・#works にしていた。ホームの styles.css・motion.css には、この2つのIDに掛かる規則
// （夜の舞台: 4段階を同じ場所に重ねて段階的に薄くする／枠なしの帯）が大量にあり、LPにも効いた。動きの段階 full では、進め方の3ステップが出現後も
// 不透明にならず（motion-pages の検査で発覚）、見た目を戻す !important が24個に増えた。IDを分け、衝突そのものを無くした。
test('U9: ホームのID付き規則と衝突するIDを使わない／LPのCSSに !important を使わない', () => {
  const ids = new Set(all(lp, n => attr(n, 'id')).map(n => attr(n, 'id')));
  for (const id of ['process', 'works', 'rail', 'scene', 'services']) assert.ok(!ids.has(id), `#${id} はホームのID付き規則に当たる`);
  // 見るのは宣言だけ（コメントで理由を書いても、検査に引っかからないようにする）。
  assert.doesNotMatch(read('lp.css').replace(/\/\*[\s\S]*?\*\//g, ''), /!important/, 'lp.css に !important（共通CSSとの衝突を力で押し返す書き方）がある');
});
test('U8: 必須の主張と特商法へのリンクが残る', () => {
  const copy = norm(one(lp, n => n.tagName === 'body'));
  for (const term of ['お見積もり', 'ご契約の月から', '独自ドメイン1件', '縛りなし', '税込5万円', '2営業日以内', '個人事業']) assert.ok(copy.includes(term), term);
  assert.ok(all(lp, n => n.tagName === 'a' && attr(n, 'href') === 'legal.html' && /特定商取引法/.test(text(n))).length);
});
// なぜ必要か: 「かんたん相談」のフォームは、ページを開いた時点（JS前）から画面にある静的なHTMLで、ホームとLPに同じものが2つある。
// 片方だけ直すと、項目・必須・文字数・自動入力・説明文がずれ、サーバーの検査（contact-data.js）と食い違う。
// LPは、ホームページ制作に絞った訴求なので、「ご希望」の選択肢から Webアプリ・自動化の2つだけを外す（D2）。それ以外は、ホームと一字一句同じにする。
test('U10: LPのかんたん相談フォームは、ホームのものから「Webアプリ」「自動化」の2択を除いただけ', () => {
  const OMIT = new Set(['Webアプリ・業務システム', '自動化・データ集計']);
  const form = doc => one(doc, n => attr(n, 'id') === 'contact-quick');
  const ser = n => n.nodeName === '#text' ? n.value.replace(/\s+/g, ' ')
    : n.nodeName === '#comment' ? ''
      : n.tagName === 'option' && OMIT.has(text(n).trim()) ? ''
        : `<${n.tagName}${(n.attrs || []).map(a => ` ${a.name}="${a.value}"`).join('')}>${(n.childNodes || []).map(ser).join('')}</${n.tagName}>`;
  const [lpForm, homeForm] = [ser(form(lp)), ser(form(home))];
  assert.ok(lpForm.length > 3000, 'フォームが空');
  assert.equal(lpForm, homeForm);
  const labels = all(form(lp), n => n.tagName === 'option').map(text);
  for (const omitted of OMIT) assert.ok(!labels.includes(omitted), omitted);
  assert.equal(labels.filter(l => l === '相談して決めたい（未定でOK）').length, 1);
});
