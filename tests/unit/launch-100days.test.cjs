const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

// 100日チャレンジの入口（公開C）。仕様 → requirements/REQ-100days-mount-2026-10.md の D6・D7・D8。
const root = path.resolve(__dirname, '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const LINK = '<a href="/100days/">100日チャレンジ</a>';
const WITH_LINK = ['index', 'works', 'services', 'about', 'legal', 'privacy'];

const menuColumn = html => {
  const start = html.indexOf('<h4>Menu</h4>');
  return start < 0 ? '' : html.slice(start, html.indexOf('</div>', start));
};

test('L1 フッターの Menu 列に入口がある（主な6ページ）', () => {
  for (const page of WITH_LINK) {
    assert.ok(menuColumn(read(`${page}.html`)).includes(LINK), `${page}.html の Menu 列に ${LINK} が無い`);
  }
});

test('L2 メインのナビ・LP・製品ページには出さない（ホームページ制作の訴求を薄めない）', () => {
  for (const page of ['mozaiker', 'sonomama-code', 'privacy-mozaiker', 'privacy-sonomama-code']) {
    assert.ok(!read(`${page}.html`).includes('/100days'), `${page}.html に /100days へのリンクがある`);
  }
  // LPは、制作実績で紹介する個別のアプリ（2026-12-02 本人の依頼）だけを許す。一覧ページへの入口は置かない。
  assert.deepEqual(read('lp.html').match(/[^"'\s]*\/100days[^"'\s]*/g), ['https://rairakku.com/100days/day-097-sabakiba/']);
  for (const page of WITH_LINK) {
    const html = read(`${page}.html`);
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.ok(!header.includes('/100days'), `${page}.html のヘッダー（ナビ）に /100days がある`);
  }
});

test('L3 robots.txt に、100日チャレンジのサイトマップがあり、/100days を拒否していない', () => {
  const lines = read('robots.txt').split('\n');
  assert.ok(lines.includes('Sitemap: https://rairakku.com/sitemap.xml'));
  assert.ok(lines.includes('Sitemap: https://rairakku.com/100days/sitemap.xml'));
  assert.ok(!lines.some(line => /^Disallow:\s*\/(?:100days)?/i.test(line) && line.trim() !== 'Disallow:'), 'Disallow が入っている');
});

test('L4 プライバシーポリシーに、100日チャレンジの計測の扱いが書いてある', () => {
  const html = read('privacy.html');
  const paragraph = (html.match(/<p>100日チャレンジ（rairakku\.com\/100days\/）.*?<\/p>/) || [])[0] || '';
  assert.ok(paragraph, '100日チャレンジの段落が無い');
  assert.match(paragraph, /一覧ページだけが/);
  assert.match(paragraph, /各アプリのページでは計測しません/);
  assert.match(paragraph, /Do Not Track または Global Privacy Control/);
  assert.match(paragraph, /href="\/100days\/privacy"/);
});
