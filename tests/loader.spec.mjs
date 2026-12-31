// REQ-loader-firefly-bloom §6 — Bloom ローディング画面の受け入れテスト。
// 各 test() は要件の受け入れ条件と 1:1 で対応する。
// ローダーは index.html だけが .loader--bloom（黒地＋動画背景）で、
// 他10ページは従来の紙色ローダーのまま。最後のテストがそれを固定する。
import { test, expect } from '@playwright/test';

/** 動画背景がある index を、閉じない状態（?loader-hold）で開く。 */
async function openHeld(page) {
  await page.goto('/index.html?loader-hold', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.loader--bloom')).toBeVisible();
}

test('1. 前面の要素（エンブレム／ワードマーク／リング／進捗／タグライン／スキップ）が揃っている', async ({ page }) => {
  await openHeld(page);

  const loader = page.locator('.loader--bloom');
  await expect(loader.locator('.loader__video')).toHaveCount(1);
  await expect(loader.locator('.loader__ring-track')).toHaveCount(1);
  await expect(loader.locator('.loader__ring-fill')).toHaveCount(1);
  await expect(loader.locator('.loader__bar-fill')).toHaveCount(1);
  await expect(loader.locator('.loader__pct-num')).toHaveCount(1);
  await expect(loader.locator('#loader-skip')).toBeVisible();
  await expect(loader.locator('.loader__name')).toHaveText('Lilac');
  await expect(loader.locator('.loader__jp')).toHaveText('ライラック');
  await expect(loader.locator('.loader__tag')).toHaveText('BLOOM YOUR CONNECTION');

  // 黒地に置ける白抜きエンブレム。紙色用の emblem-trans.webp は白板が焼き付いていて使えない。
  const emblem = loader.locator('.loader__emblem');
  await expect(emblem).toHaveAttribute('src', 'assets/loader/emblem-dark.webp');

  // 幕の地色。styles.css を待たずに head のインライン CSS が塗る色。
  await expect(loader).toHaveCSS('background-color', 'rgb(11, 8, 18)');

  // img { height: auto } を壊していない＝正方形のまま（過去に楕円化した）。
  const box = await emblem.boundingBox();
  expect(Math.abs(box.width - box.height)).toBeLessThan(1.5);

  // スキップの当たりは 44px 以上。
  const skip = await loader.locator('#loader-skip').boundingBox();
  expect(skip.height).toBeGreaterThanOrEqual(44);
  expect(skip.width).toBeGreaterThanOrEqual(44);
});

test('2. ?loader-hold は進捗 68% で止まり、リングとバーもそこで揃う', async ({ page }) => {
  await openHeld(page);

  await expect(page.locator('.loader__pct-num')).toHaveText('68', { timeout: 5000 });

  // 数字の丸めとCSSの補間は別タイミング。線の描画が68%へ収束するまで
  // 待つことで、実行環境の負荷で補間途中を拾う偽の失敗を防ぐ。
  await expect.poll(() => page.locator('.loader__bar-fill').evaluate((el) => {
    const track = el.parentElement.getBoundingClientRect().width;
    return el.getBoundingClientRect().width / track;
  })).toBeCloseTo(0.68, 2);

  // リングは pathLength=100 なので、残り 32 が dashoffset。
  await expect.poll(() => page.locator('.loader__ring-fill')
    .evaluate((el) => parseFloat(getComputedStyle(el).strokeDashoffset)))
    .toBeCloseTo(32, 0);

  // hold は自動で閉じない（安全フェードも切ってある）。
  await page.waitForTimeout(1200);
  await expect(page.locator('.loader')).toBeVisible();
});

test('3. ?show-loader は 浮きながら消えて閉じ、ヒーローが見える', async ({ page }) => {
  await page.goto('/index.html?show-loader', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.loader')).toBeVisible();

  // 退場は24pxの浮き上がりとフェード。1.2s 後にノードを外す。
  // MIN 3.2s ＋ 100% の見せ 0.3s ＋ 退場1.2s。読み込み開始のずれを見て 5.5s。
  await expect(page.locator('.loader')).toHaveCount(0, { timeout: 5500 });
  await expect(page.locator('#hero-title')).toBeInViewport();

  // スクロールロックが解けている。
  await expect(page.locator('html')).not.toHaveClass(/loading/);
});

test('4. スキップと Esc はどちらもその場で閉じる', async ({ page }) => {
  await openHeld(page);
  await page.locator('#loader-skip').click();
  await expect(page.locator('.loader')).toHaveCount(0, { timeout: 2000 });

  await openHeld(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.loader')).toHaveCount(0, { timeout: 2000 });
});

test('5. 背景動画は muted / playsinline / autoplay なしで、src は JS が付ける', async ({ page }) => {
  await openHeld(page);
  const video = page.locator('.loader__video');

  const attrs = await video.evaluate((el) => ({
    muted: el.muted,
    mutedAttr: el.hasAttribute('muted'),
    playsInline: el.playsInline,
    playsInlineAttr: el.hasAttribute('playsinline'),
    autoplayAttr: el.hasAttribute('autoplay'),
    preload: el.getAttribute('preload'),
    poster: el.getAttribute('poster'),
    dataSrc: el.getAttribute('data-src'),
    src: el.getAttribute('src'),
  }));

  expect(attrs).toEqual({
    muted: true,
    mutedAttr: true,
    playsInline: true,
    playsInlineAttr: true,
    autoplayAttr: false,
    preload: 'auto',
    poster: 'assets/loader/bloom-poster.jpg',
    dataSrc: 'assets/loader/bloom-2x-720.mp4',
    src: 'assets/loader/bloom-2x-720.mp4',   // app.js が data-src から付けた
  });
});

test('6. saveData のときは <video> に src が付かない（mp4 を取りに行かない）', async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true, effectiveType: '4g' },
      configurable: true,
    });
  });

  const requested = [];
  await page.route('**/assets/loader/*', (route) => {
    requested.push(route.request().url());
    return route.continue();
  });

  await openHeld(page);
  const video = page.locator('.loader__video');
  await expect(video).toHaveAttribute('data-src', 'assets/loader/bloom-2x-720.mp4');
  expect(await video.evaluate((el) => el.getAttribute('src'))).toBeNull();

  // ポスターと黒地だけ。mp4 は一度も要求されない。
  await page.waitForTimeout(600);
  expect(requested.filter((u) => u.includes('bloom-2x-720.mp4'))).toEqual([]);
});

test('7. reduced-motion では動画が非表示で、再生も読み込みもしない', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHeld(page);

  // hold は reduced より先に効くのでローダーは出たまま。動画だけが消える。
  await expect(page.locator('.loader__video')).toBeHidden();
  await expect(page.locator('.loader__video')).toHaveCSS('display', 'none');
  expect(await page.locator('.loader__video').evaluate((el) => el.getAttribute('src'))).toBeNull();
});

test('8. reduced-motion の通常表示は素早く閉じる', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/index.html?show-loader', { waitUntil: 'domcontentloaded' });
  // 0.4s で close() → 動かさず0.2s後に削除。
  await expect(page.locator('.loader')).toHaveCount(0, { timeout: 2500 });
});

test('R16: 最短3.2秒を守り、退場とヒーロー導入が重なる。退場は1.2秒・24pxの浮き上がり', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const loader = document.getElementById('loader');
      if (loader && !window.__loaderAt) window.__loaderAt = performance.now();
      if (document.body?.classList.contains('is-loaded') && !window.__loadedAt) window.__loadedAt = performance.now();
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
  await page.goto('/index.html?show-loader&mo=full', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.classList.contains('mo-hero-go'));
  expect(await page.evaluate(() => window.__loadedAt - window.__loaderAt)).toBeGreaterThanOrEqual(3200);
  const loader = page.locator('#loader');
  await expect(loader).toHaveCount(1);
  expect(await page.locator('#hero-title .mo-u').evaluateAll(els => els.some(el => el.getAnimations().some(a => a.playState === 'running')))).toBe(true);
  await expect.poll(() => loader.evaluate(el => el.getAnimations().some(a => a.transitionProperty === 'translate'))).toBe(true);
  const exit = await loader.evaluate(el => {
    const animations = el.getAnimations().filter(a => a instanceof CSSTransition);
    const move = animations.find(a => a.transitionProperty === 'translate');
    animations.forEach(a => { a.pause(); a.currentTime = 1190; });
    const c = getComputedStyle(el);
    return { duration: move.effect.getComputedTiming().duration, opacity: +c.opacity, y: parseFloat(c.translate.split(' ')[1]), transform: c.transform };
  });
  expect(exit.duration).toBeGreaterThanOrEqual(1100);
  expect(exit.duration).toBeLessThanOrEqual(1300);
  expect(exit.opacity).toBeLessThan(.01);
  expect(exit.y).toBeCloseTo(-24, 0);
  expect(exit.transform).toBe('none');
  await expect(loader).toHaveCount(0, { timeout: 2000 });
});

test('R16: 入りは28px・1.3秒、エンブレムから文言まで120msずつ浮き上がる', async ({ page }) => {
  await openHeld(page);
  const intro = await page.evaluate(() => ['emblem-wrap', 'caption', 'pct', 'progress-copy'].map(name => {
    const el = document.querySelector(`.loader__${name}`);
    const a = el.getAnimations().find(a => a.animationName === 'loader-float');
    const timing = a.effect.getTiming();
    a.pause(); a.currentTime = 0;
    return { duration: timing.duration, delay: timing.delay, y: parseFloat(getComputedStyle(el).translate.split(' ')[1]) };
  }));
  expect(intro.map(s => s.delay)).toEqual([0, 120, 240, 360]);
  for (const s of intro) {
    expect(s.duration).toBeGreaterThanOrEqual(1200);
    expect(s.duration).toBeLessThanOrEqual(1400);
    expect(s.y).toBeGreaterThanOrEqual(24);
    expect(s.y).toBeLessThanOrEqual(32);
  }
});

test('R16: スキップは即削除し、reducedの入りと終わりは位置を動かさない', async ({ page }) => {
  await openHeld(page);
  await page.locator('#loader-skip').click();
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 500 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHeld(page);
  expect(await page.locator('#loader, #loader *').evaluateAll(els => els.every(el => !el.getAnimations().some(a => a.animationName !== 'loader-safety')))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#loader')).toHaveCSS('translate', 'none');
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 600 });
});

test('9. 他ページのローダーは従来のまま（Bloom は index だけ）', async ({ page }) => {
  for (const file of ['works.html', 'services.html', 'about.html', '404.html']) {
    await page.goto(`/${file}?loader-hold`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.loader')).toBeVisible();
    await expect(page.locator('.loader--bloom')).toHaveCount(0);
    await expect(page.locator('.loader__video')).toHaveCount(0);
    // 404 は、深いURL（/a/b など）でも表示されるので、先頭に / を付けて読む。
    await expect(page.locator('.loader__emblem')).toHaveAttribute('src', `${file === '404.html' ? '/' : ''}assets/emblem-trans.webp`);
  }
});

// スクリーンショットで確認した端末幅を固定する。装飾の花は意図的に
// 画面外へ広がるため除外し、操作・文字・進捗の矩形を検証する。
for (const [width, height] of [[320, 568], [390, 844], [568, 320], [844, 390], [768, 1024], [1440, 900]]) {
  test(`10. ローダーの文字と操作が画面内に収まり重ならない — ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openHeld(page);
    await expect(page.locator('.loader__pct-num')).toHaveText('68');
    await page.evaluate(() => document.fonts.ready);

    const bounds = {};
    for (const name of ['caption', 'skip', 'emblem-wrap', 'word', 'jp', 'tag', 'progress-copy', 'pct', 'bar']) {
      const element = page.locator(`.loader--bloom .loader__${name}`);
      await expect(element).toBeVisible();
      const box = await element.boundingBox();
      expect(box.x, `${name}: 左端`).toBeGreaterThanOrEqual(-1);
      expect(box.y, `${name}: 上端`).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width, `${name}: 右端`).toBeLessThanOrEqual(width + 1);
      expect(box.y + box.height, `${name}: 下端`).toBeLessThanOrEqual(height + 1);
      bounds[name] = box;
    }

    expect(bounds.caption.x + bounds.caption.width).toBeLessThan(bounds.skip.x);
    expect(bounds.skip.y + bounds.skip.height).toBeLessThan(bounds['emblem-wrap'].y);
    expect(bounds.tag.y + bounds.tag.height).toBeLessThan(bounds['progress-copy'].y);
    expect(bounds['progress-copy'].x + bounds['progress-copy'].width).toBeLessThan(bounds.pct.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
