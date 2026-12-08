const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, statSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
const has = (node, name) => (attr(node, 'class') || '').split(/\s+/).includes(name);
function all(node, match) {
  return [...(match(node) ? [node] : []), ...(node.childNodes || []).flatMap(child => all(child, match))];
}
function one(node, match) {
  const found = all(node, match);
  assert.equal(found.length, 1, String(match));
  return found[0];
}
const id = (node, value) => one(node, n => attr(n, 'id') === value);
const tags = (node, tag) => all(node, n => n.tagName === tag);
const text = node => node.value ?? (node.childNodes || []).map(text).join('');
const links = node => tags(node, 'a').map(a => attr(a, 'href'));
let page, original, serialize;
before(async () => {
  const parse5 = await import('parse5');
  page = parse5.parse(read('lp-b.html'));
  original = parse5.parse(read('lp.html'));
  serialize = parse5.serializeOuter;
});

test('9つの節とFAQに見出しがあり、ヘッダーから無料案へ進める', () => {
  const sections = id(page, 'main').childNodes.filter(n => n.tagName === 'section');
  assert.deepEqual(sections.map(n => attr(n, 'id')),
    ['top', 'empathy', 'risk', 'benefit', 'service', 'projects', 'flow', 'closing', 'faq', 'contact']);
  for (const section of sections) {
    assert.equal(id(section, attr(section, 'aria-labelledby')).tagName, attr(section, 'id') === 'top' ? 'h1' : 'h2');
  }
  const headings = tags(page, 'h1');
  assert.equal(headings.length, 1);
  assert.deepEqual(headings[0].childNodes.filter(n => n.tagName === 'span').map(text),
    ['秋田で小さなお店・事業所を営む、あなたへ', '“思いを形に”', '制作費0円、月額6,000円（税込）〜', 'ホームページ制作＆運用代行']);
  assert.equal(all(page, n => n.tagName === 'nav' || ['menu', 'hamburger'].includes(attr(n, 'id'))).length, 0);
  const header = id(page, 'header');
  assert.deepEqual(links(header), ['#draft']);
  assert.equal(text(tags(header, 'a')[0]), '無料で案を作る');
  assert.equal(tags(id(page, 'empathy'), 'li').length, 6);
  assert.equal(tags(id(page, 'risk'), 'li').length, 3);
  assert.equal(tags(id(page, 'benefit'), 'li').length, 4);
  assert.equal(tags(id(page, 'closing'), 'li').length, 3);
  const flat = node => text(node).replace(/\s+/g, '');
  const cards = tags(one(id(page, 'closing'), n => has(n, 'lp-b-assurances')), 'li');
  assert.deepEqual(cards.map(li => flat(tags(li, 'h3')[0])), ['契約の前に、案を見られる', '合わなければ、契約しなくて大丈夫', '最低契約期間なし']);
  // 解約と返金の文は、現行LPのお支払いと解約の説明と同じ（ここだけ別の条件を書かない）。
  for (const sentence of ['次の支払日の前日に終了し', 'お客様のご都合の解約では、公開前でも支払い済みの月額は返金しません。']) {
    assert.ok(flat(cards[2]).includes(sentence), sentence);
    assert.ok(flat(id(original, 'main')).includes(sentence), sentence);
  }
});

test('自己canonical、noindexとOGPを持ち、計測とフォームのスクリプトを引き継ぐ', () => {
  const value = (tree, key, name) => attr(one(tree, n => n.tagName === 'meta' && attr(n, key) === name), 'content');
  const url = 'https://rairakku.com/lp-b';
  assert.equal(value(page, 'name', 'robots'), 'noindex,nofollow');
  assert.equal(attr(one(page, n => attr(n, 'rel') === 'canonical'), 'href'), url);
  assert.equal(value(page, 'property', 'og:url'), url);
  assert.equal(value(page, 'property', 'og:type'), 'website');
  assert.equal(value(page, 'property', 'og:image'), 'https://rairakku.com/assets/og-lp.png');
  assert.equal(value(page, 'property', 'og:title'), text(tags(page, 'title')[0]));
  assert.equal(value(page, 'property', 'og:description'), value(page, 'name', 'description'));
  const scripts = doc => tags(doc, 'script').map(s => attr(s, 'src')).filter(Boolean);
  assert.deepEqual(scripts(page), scripts(original));
  const css = doc => tags(doc, 'link').filter(l => attr(l, 'rel') === 'stylesheet').map(l => attr(l, 'href'));
  assert.deepEqual(css(page).map(href => href.split('?')[0]), [...css(original).map(href => href.split('?')[0]), 'lp-b.css']);
  assert.doesNotMatch(read('sitemap.xml'), /\/lp-b/);
  // 計測のページ名の許可一覧に無いと、GA4のイベントが site_page=404 になり、ほかの404と混ざる。
  assert.match(read('site-events.js'), /var pages = \[[^\]]*'lp-b'/);
});

test('本文のリンクは申込み・相談と、再利用した事例・フォームのリンクに限る', () => {
  for (const section of ['benefit', 'projects', 'closing']) {
    const actions = one(id(page, section), n => has(n, 'lp-center'));
    assert.deepEqual(tags(actions, 'a').map(a => [text(a), attr(a, 'href')]),
      [['ホームページ案を無料で作る', '#draft'], ['相談だけする', '#contact']]);
  }
  const works = id(page, 'projects');
  // 事例のカードの外部リンクは、新しいタブで開く（このページは開いたまま残る）。
  const external = tags(works, 'a').filter(a => /^https:/.test(attr(a, 'href')));
  assert.equal(external.length, 4);
  for (const a of external) { assert.equal(attr(a, 'target'), '_blank'); assert.equal(attr(a, 'rel'), 'noopener'); }
  const projects = tags(works, 'article');
  assert.equal(projects.length, 4);
  const footer = doc => one(doc, n => n.tagName === 'footer');
  const fab = doc => one(doc, n => has(n, 'floating-cta'));
  assert.deepEqual(links(page), ['#draft', ...links(id(page, 'draft')), '#draft', '#contact',
    ...projects.flatMap(links), '#draft', '#contact', '#draft', '#contact',
    ...links(id(page, 'contact')), ...links(footer(page)), 'tel:08084777876', '#draft']);
  // フッターは、サイトの他のページへ回るメニュー列を外し、連絡先と法的表示を残す。
  const menu = ['works.html', 'services.html', 'index.html#pricing', 'about.html'];
  for (const href of menu) assert.ok(!links(footer(page)).includes(href), href);
  assert.deepEqual(links(footer(page)).filter(href => /privacy|legal/.test(href)), ['privacy.html', 'legal.html']);
  // 固定ボタンの主ボタンは、ページの主な行動（案を作る）にそろえる。新LPは「無料で相談する」で相談欄へ進む。
  assert.deepEqual(tags(fab(page), 'a').map(a => [text(a), attr(a, 'href')]), [['電話', 'tel:08084777876'], ['無料で案を作る', '#draft']]);
  assert.deepEqual(tags(fab(original), 'a').map(a => attr(a, 'href')), ['tel:08084777876', '#contact']);
});

test('料金・契約条件・日数と、再利用部品の文言・注釈を保つ', () => {
  for (const name of ['draft', 'faq', 'contact']) assert.ok(id(page, name), name);
  for (const name of ['pricing', 'lp-price-mark', 'pricing-note', 'lp-price-more', 'lp-compare',
    'lp-compare-mark', 'lp-closing', 'lp-flow__note', 'lp-solution', 'lp-hero__chips', 'lp-issue-icon']) {
    assert.ok(all(page, n => has(n, name)).length > 0, name);
  }
  const steps = tags(id(page, 'flow'), 'ol');
  assert.deepEqual(steps.map(group => tags(group, 'li').length), [3, 3]);
  assert.equal(attr(steps[1], 'start'), '4');
  const faq = tags(id(page, 'faq'), 'details');
  assert.equal(faq.length, 11);
  assert.ok(faq.every(n => attr(n, 'open') === undefined));
  const body = text(id(page, 'main'));
  for (const term of ['6,000円', '8,000円', '19,800円', '最短3日', '最短1週間', '5ページまで', '次の支払日の前日']) {
    assert.ok(body.includes(term) && text(id(original, 'main')).includes(term), term);
  }
  assert.doesNotMatch(text(tags(page, 'body')[0]), /先着|今だけ|期間限定|返金保証|全額返金|お客様の声|No\.1|最安|唯一|一人で完結|初期費用0円|全部解決/i);
});

// なぜ必要か: /lp-b は旧LPの部品を再利用していて、新しい /lp と見た目も構造も違う。それでも、料金・解約・FAQの文は同じでなければならない
// （片方だけ古い条件が残ると、広告の飛び先ごとに契約条件が食い違う）。構造は問わず、文だけを一字ずつ比べる。
test('FAQ・料金の条件・注の文は、新しい /lp と一字ずつ同じ', () => {
  const flat = node => text(node).replace(/\s+/g, '');
  const faq = doc => all(doc, n => n.tagName === 'details' && has(n, 'lp-faq__item'))
    .map(d => [flat(tags(d, 'summary')[0]).replace(/^Q\d+/, ''), flat(one(d, n => has(n, 'lp-faq__a')))])
    .sort((a, b) => a[0].localeCompare(b[0], 'ja'));
  assert.equal(faq(page).length, 11);
  assert.deepEqual(faq(original), faq(page));
  const rows = doc => tags(one(doc, n => has(n, 'pricing-details')), 'div').map(flat);
  assert.equal(rows(page).length, 6);
  assert.deepEqual(rows(original), rows(page));
  assert.equal(flat(one(original, n => has(n, 'lp-price-mark'))), flat(one(page, n => has(n, 'lp-price-mark'))));
  // 「制作費0円／最低契約期間なし／解約すると公開は停止します」
  const chips = flat(one(original, n => has(n, 'lpa-pricing__chips')));
  assert.equal(flat(one(page, n => has(n, 'pricing-note'))).replaceAll('／', ''), chips);
});

test('配信用の追加CSSを14KB以内に収め、ローカル配信とビルドに含める', () => {
  assert.ok(statSync(path.join(root, 'lp-b.css')).size <= 14 * 1024);
  assert.match(read('scripts/build-dist.sh'), /^cp .*\blp-b\.css\b.* dist\/$/m);
  for (const file of ['lp-b.css', 'lp-b.html']) assert.ok(read('scripts/local-server.mjs').includes("'" + file + "'"));
});

// 現行 lp.html の U9 と同じ理由。ホームの styles.css・motion.css にID付きで掛かる規則（#works は計25件）があるIDをLPに使うと、
// その規則がLPにも効く。lp-b は最初 #works を使い、上書きCSSを重ねて抑えていた。IDを #projects に分け、衝突そのものを無くした。
test('ホームのID付き規則に当たるIDは、現行LPと共通のもの（問い合わせ欄）だけを使い、追加CSSに !important を使わない', () => {
  const home = read('styles.css') + read('motion.css');
  const mine = all(page, n => attr(n, 'id')).map(n => attr(n, 'id'));
  const current = new Set(all(original, n => attr(n, 'id')).map(n => attr(n, 'id')));
  const collide = mine.filter(name => new RegExp('#' + name + '(?![\\w-])').test(home) && !current.has(name));
  assert.deepEqual(collide, []);
  for (const name of ['process', 'works', 'rail', 'scene', 'services']) assert.ok(!mine.includes(name), '#' + name);
  const css = read('lp-b.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /!important/);
  assert.doesNotMatch(css, /#(?:works|process|rail|scene|services)\b/);
});

// 禁止表現は、見える本文だけでなく、検索結果・共有画面・読み上げに出る所（title・meta・alt・aria-label・placeholder・構造化データ）にも持ち込まない。
const BANNED = /先着|今だけ|期間限定|返金保証|全額返金|お客様の声|No[.．]\s*1|最安|唯一|一人で完結|初期費用0円|全部解決|完全無料|月額0|必ず|100[%％]|絶対|業界初/i;
function visibleText(node) {
  if (['script', 'style', 'noscript'].includes(node.tagName)) return '';
  return node.value ?? (node.childNodes || []).map(visibleText).join('');
}
function publicStrings(doc) {
  const flat = value => value.replace(/\s+/g, '');
  const out = [flat(visibleText(tags(doc, 'body')[0])), flat(visibleText(tags(doc, 'title')[0]))];
  for (const n of all(doc, x => x.attrs)) {
    for (const key of ['alt', 'title', 'aria-label', 'aria-description', 'placeholder']) if (attr(n, key)) out.push(flat(attr(n, key)));
    if (n.tagName === 'meta' && attr(n, 'content')) out.push(flat(attr(n, 'content')));
    if (n.tagName === 'script' && attr(n, 'type') === 'application/ld+json') out.push(flat(text(n)));
  }
  return out;
}
test('公開される文字列のどこにも、書いてはいけない表現を持ち込まない', () => {
  const strings = publicStrings(page);
  assert.ok(strings.length > 20);
  for (const value of strings) assert.doesNotMatch(value, BANNED, value.slice(0, 40));
  // 検査が空振りしていないことの確認: 同じ検査を、禁止語を混ぜた文字列に掛けると見つける。
  assert.match('title属性の「完全無料」', BANNED);
});

test('IDは重複せず、参照先が無い aria・for を増やさず、インラインのイベント属性を使わない', () => {
  const idsOf = doc => all(doc, n => attr(n, 'id')).map(n => attr(n, 'id'));
  const ids = idsOf(page);
  assert.deepEqual(ids.filter((value, i) => ids.indexOf(value) !== i), []);
  assert.deepEqual(all(page, n => n.attrs?.some(a => /^on/i.test(a.name))).map(n => n.tagName), []);
  const dangling = doc => {
    const known = new Set(idsOf(doc));
    return all(doc, n => n.attrs).flatMap(n => n.attrs
      .filter(a => ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for'].includes(a.name))
      .flatMap(a => a.value.split(/\s+/).filter(token => token && !known.has(token)).map(token => a.name + '=' + token)));
  };
  const inherited = new Set(dangling(original));
  assert.deepEqual(dangling(page).filter(item => !inherited.has(item)), []);
});
