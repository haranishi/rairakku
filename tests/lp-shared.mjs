import { expect } from '@playwright/test';

// 固定の相談ボタン: 「ヒーローの主CTAが見えている間は隠れ、画面から出たら現れ、相談欄では隠れる」（motion.js の判定）。
// 独立レビュー（2026-10-29）で、旧版が「ヒーローの途中（主CTAがまだ見えている）」を検査せず、初期位置から直接 #voices へ飛ぶだけだったため、
// 主CTAが見えているのに固定ボタンが出る不具合を見逃しうると指摘された。第2回（2026-10-30）で、CPU遅延の版（E10）が旧手順のままと指摘され、
// 手順を1つにして、E5（モバイル）と E10（CPU4倍遅延）の両方から使う。
// 前提: 375×812で LP を開いた直後（先頭）。
export async function floatingCtaScenario(page) {
  const fab = page.locator('.floating-cta');
  const scrollTo = y => page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), y);
  const ctaBottom = await page.locator('.lp-draft-steps').evaluate(el => el.getBoundingClientRect().bottom + window.scrollY);
  await expect(fab).toHaveClass(/is-hidden/);
  await scrollTo(Math.max(0, ctaBottom - 300));   // 主CTAがまだ画面に見えている（ヒーローの途中）
  await expect(fab).toHaveClass(/is-hidden/);
  await scrollTo(ctaBottom + 40);                 // 主CTAが画面の上へ出た
  await expect(fab).not.toHaveClass(/is-hidden/); await expect(fab).toBeVisible();
  await page.locator('#voices').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(fab).not.toHaveClass(/is-hidden/);
  await page.locator('#contact').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(fab).toHaveClass(/is-hidden/);
  await scrollTo(0);
  await expect(fab).toHaveClass(/is-hidden/);
}
