// REQ-pilotz-reference-2026-10 T2: 章の目印を、デスクトップ幅の WebKit でも測る。T3: 実績・進め方・事業概要の折り返しも WebKit で見る。
// 縦書き（writing-mode: vertical-rl）の箱は、WebKit だけ寸法がずれてはみ出すことがある（技術の罠）。
// browserName は describe の中では切り替えられない（Playwright の制約）ので、このファイルだけを WebKit で動かす。
import { test, expect } from '@playwright/test';
import { railGeometry, expectRailInside, openHome, lineTexts, expectNoOrphans } from './pilotz-shared.mjs';

test.use({ browserName: 'webkit', viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

test('T2 章の目印は、WebKitでも本文に重ならず画面の中に収まり、ラベルは縦書きのまま（1440px）', async ({ page }) => {
  await page.goto('/index.html?skip-loader', { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  expectRailInside(await railGeometry(page));
});

// T3: WebKit には文節で折り返す指定（word-break: auto-phrase）が無い。iPhone の Safari と同じエンジンで、
// 説明の最後の行に1文字だけ残らないこと（text-wrap: pretty が効いていること）と、横にはみ出さないことを見る。
test('T3 実績・進め方・事業概要は、WebKitでも1文字だけの行を作らず、横にはみ出さない（390px）', async ({ page }) => {
  await openHome(page, 390, 844, { still: true });
  for (const [selector, label] of [
    ['#works .work-card h3, #works .work-card__body > p:not(.work-card__result), #works .note small', '実績'],
    ['#process .process-step h3, #process .process-step__word, #process .process-step__body > p:last-child', '進め方'],
    ['#about .profile__title, #about .profile dd', '事業概要'],
  ]) expectNoOrphans(await lineTexts(page, selector), `WebKit 390px ${label}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
