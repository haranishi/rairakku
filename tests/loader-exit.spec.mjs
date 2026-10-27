// なぜ失敗したか: 退場が全体の透明度だけだったため、300msでも文字が約23%残り、
// ヒーローの見出しに重なった（2026-10-27 の採点）。
// 終わった入場の動きまで巻き戻すと、消えるはずの字が戻って見える。
// そのため実行中・開始待ち（running / pending）だけを止めて300msに合わせる。
import { test, expect } from '@playwright/test';

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`退場300ms: 文字は消え、エンブレムの余韻は残る（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.route(/^https:\/\//, route => route.abort());
    await page.goto('/index.html?show-loader&mo=full', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body'), '退場未開始: is-loadedからの重なりを測る').toHaveClass(/is-loaded/);
    const sample = await page.locator('.loader--bloom').evaluate(loader => {
      const active = loader.getAnimations({ subtree: true }).filter(a => a.playState === 'running' || a.playState === 'pending' || a.pending);
      active.forEach(a => { a.pause(); a.currentTime = 300; });
      const opacity = name => Number(getComputedStyle(loader.querySelector(`.loader__${name}`)).opacity);
      const chrome = ['caption', 'word', 'jp', 'tag', 'skip', 'progress'].map(name => [name, opacity(name)]);
      const emblem = opacity('emblem-wrap');
      return { chrome, emblem, visibleEmblem: emblem * Number(getComputedStyle(loader).opacity), active: active.length };
    });
    expect(sample.active, '採取の不備: 退場中のアニメーションを300msに合わせる').toBeGreaterThan(0);
    for (const [name, opacity] of sample.chrome) {
      expect(opacity, `文字の残像: ${name}がヒーローの見出しに重なる`).toBeLessThan(.05);
    }
    expect(sample.emblem, '余韻の欠落: エンブレムを文字と一緒に消さない').toBeGreaterThan(.1);
    expect(sample.visibleEmblem, '余韻の欠落: 親の透明度を含めてもエンブレムが見える').toBeGreaterThan(.1);
  });
}
