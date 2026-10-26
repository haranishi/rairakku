// REQ-pilotz-reference-2026-10 T2: 章の目印を、デスクトップ幅の WebKit でも測る。
// 縦書き（writing-mode: vertical-rl）の箱は、WebKit だけ寸法がずれてはみ出すことがある（技術の罠）。
// browserName は describe の中では切り替えられない（Playwright の制約）ので、このファイルだけを WebKit で動かす。
import { test, expect } from '@playwright/test';
import { railGeometry, expectRailInside } from './pilotz-shared.mjs';

test.use({ browserName: 'webkit', viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

test('T2 章の目印は、WebKitでも本文に重ならず画面の中に収まり、ラベルは縦書きのまま（1440px）', async ({ page }) => {
  await page.goto('/index.html?skip-loader', { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  expectRailInside(await railGeometry(page));
});
