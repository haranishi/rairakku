// 金とライラックの役割、と花の形（2026-10-27 採点・第2周〜第3周）。
//
// なぜ失敗したか:
// 1. 本人の決定「金＝構造（章のラベル・番号・箇条の印・枠）、ライラック＝1画面に1つの強調（見出しの強調語・主要なリンク・花）」を、
//    最初は事例のタグとプラン名だけに当てた。採点（第3周）は、サービスの箇条の印・「わたしについて」の統計の語・事業概要の見出しの印・
//    表内のリンクがライラックのまま残り、1画面に7か所並ぶと指摘した。要素を1つずつ直しても、同じ型の取りこぼしを見つける検査が無かった。
// 2. 進め方の満開の花は四弁に直したのに、ローディングの背景は長い楕円を回した形（原子の軌道に見える）のまま残った。
//    同じ花の形が複数の場所にあるのに、場所ごとに直していた。
// 検査: 役割の表（要素 → 金／墨／ライラック）を、実際に描画された色で測る。ライラックを新しく使うときは、この表にも足す。
//       足さないまま使うと、1画面のライラックが増えても気づけない。
import { test, expect } from '@playwright/test';

// [説明, セレクタ, 疑似要素, プロパティ, トークン]
const ROLES = [
  ['事例のタグ（墨の文字）', '.work-card__tags .tag', null, 'color', '--ink'],
  ['料金のプラン名の英字（金＝構造）', '.price-card .plan-en', null, 'color', '--gold-ink'],
  ['サービスの英字ラベル（金＝構造）', '.service-row h3 .en', null, 'color', '--gold-ink'],
  ['サービスの箇条の印（金＝箇条の印）', '.service-row .meta span', '::before', 'backgroundColor', '--gold'],
  ['料金の注記の太字（墨）', '.pricing-note b', null, 'color', '--ink'],
  ['「わたしについて」の統計の語（墨）', '.about-stats div strong', null, 'color', '--ink'],
  ['事業概要の見出しの印（金）', '.profile__title', '::before', 'backgroundColor', '--gold'],
  ['事業概要の表内のリンク（墨）', '.profile a', null, 'color', '--ink'],
  // ライラックのまま残すもの（1画面に1つの強調）
  ['見出しの強調語（ライラック）', '.display em', null, 'color', '--lilac-d'],
  ['主要なリンク（ライラック）', '.textlink', null, 'color', '--lilac-d'],
];

async function measure(page, role) {
  const [, selector, pseudo, prop, token] = role;
  return page.evaluate(([selector, pseudo, prop, token]) => {
    const el = document.querySelector(selector);
    if (!el) return { found: false };
    const probe = document.createElement('i');
    probe.style[prop] = `var(${token})`;
    document.body.appendChild(probe);
    const expected = getComputedStyle(probe)[prop];
    probe.remove();
    return { found: true, actual: getComputedStyle(el, pseudo)[prop], expected };
  }, [selector, pseudo, prop, token]);
}

test('金とライラックの役割: 役割の表どおりの色で描かれている（ホーム）', async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto('/index.html?skip-loader&mo=off', { waitUntil: 'load' });
  for (const role of ROLES) {
    const r = await measure(page, role);
    expect(r.found, `${role[0]}: ${role[1]} が見つかる`).toBe(true);
    expect(r.actual, `${role[0]}（${role[1]}${role[2] || ''}）は ${role[4]} の色。型: ライラックの使い方が役割の表から外れた（1画面のライラックが増える）`).toBe(r.expected);
  }
});

test('金とライラックの役割: 事例のタグは、全部同じ見た目（ライラックの塗りと金の枠の組を作らない）', async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto('/index.html?skip-loader&mo=off', { waitUntil: 'load' });
  const look = await page.evaluate(() => {
    const get = el => { const c = getComputedStyle(el); return [c.color, c.backgroundColor, c.borderTopColor, c.borderTopWidth].join(' | '); };
    return { special: get(document.querySelector('.work-card__tags .tag--lilac')), plain: get(document.querySelector('.work-card__tags .tag:not(.tag--lilac)')) };
  });
  expect(look.special, 'タグの見た目: tag--lilac も、ほかのタグと同じ（金の細い枠・墨の文字・透明な地）。型: 1種類だけ別の塗りに戻った').toBe(look.plain);
});

test('金とライラックの役割: 事例詳細の項目名は金（works）', async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto('/works.html?skip-loader&mo=off', { waitUntil: 'load' });
  const r = await measure(page, ['事例詳細の項目名（金）', '.case-detail dt', null, 'color', '--gold-ink']);
  expect(r.found, '事例詳細の項目名が見つかる').toBe(true);
  expect(r.actual, '事例詳細の項目名は --gold-ink。型: 構造のラベルがライラックに戻った').toBe(r.expected);
});

test('花の形: ローディングの背景は丸い花弁4枚（楕円ではない）。サービスのアイコンは小花の部品を使う', async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto('/index.html?mo=off', { waitUntil: 'domcontentloaded' });
  const r = await page.evaluate(() => ({
    loaderPetals: document.querySelectorAll('.loader__bloom .loader__petals path').length,
    loaderEllipses: document.querySelectorAll('.loader__bloom ellipse').length,
    floret: document.querySelectorAll('defs path#i-floret').length,
    icons: ['i-web', 'i-app', 'i-auto'].map(id => document.querySelectorAll(`symbol#${id} use[href="#i-floret"]`).length),
  }));
  expect(r.loaderEllipses, 'ローディングの花: 楕円は使わない。型: 長い楕円の重なりは原子の軌道に見える（2026-10-27 の採点）').toBe(0);
  expect(r.loaderPetals, 'ローディングの花: 丸い花弁が4枚').toBe(4);
  expect(r.floret, 'サービスのアイコン: 共有の小花の部品 #i-floret が1つある').toBe(1);
  expect(r.icons.every(n => n >= 1), `サービスのアイコン3つ（ウェブ・アプリ・自動化）は #i-floret を使う（使っている数: ${r.icons}）。型: 汎用アイコンに戻った`).toBe(true);
});
