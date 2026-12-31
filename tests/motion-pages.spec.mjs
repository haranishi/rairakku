// T5 R12〜R14。ブラウザ実行・ちらつきの確認は親が行う。
import { test, expect } from '@playwright/test';
import { measureScroll } from './motion-shared.mjs';

const files = ['start', 'lp', 'index', 'about', 'services', 'works', 'news', 'blog', 'legal', 'privacy', 'privacy-mozaiker', 'privacy-sonomama-code', '404', 'mozaiker', 'sonomama-code'];
// /start deliberately has no motion engine or loader (advertising landing page).
const products = ['start', 'mozaiker', 'sonomama-code'];
test.beforeEach(async ({ page }) => { await page.route(/^https:\/\//, route => route.abort()); });
async function open(page, query = '', file = 'index.html') {
  const errors = [];
  page.on('console', m => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (/^Failed to load resource/.test(m.text()) && /^https:\/\//.test(m.location().url || '')) return;
    if (m.type() === 'warning' && /GPU stall due to ReadPixels/.test(m.text())) return;
    errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  await page.goto(`/${file}?skip-loader${query}`, { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

const frames = page => page.evaluate(() => new Promise(done => {
  setTimeout(done, 2000);
  requestAnimationFrame(() => requestAnimationFrame(done));
}));
const scrollTo = (page, y) => page.evaluate(top => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, top); }, y);
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const tier of ['full', 'lite', 'reduced']) for (const file of files) {
  test(`全ページ: ${file} / ${tier} エラー・横はみ出し0、共通資産`, async ({ page }) => {
    test.slow();
    const errors = await open(page, `&mo=${tier}`, `${file}.html`);
    if (products.includes(file)) {
      await expect(page.locator('link[href^="motion.css"],script[src^="motion.js"]')).toHaveCount(0);
    } else {
      await expect(page.locator('html')).toHaveAttribute('data-mo', tier);
      const dir = file === '404' ? '/' : ''; // 404 は、深いURL（/a/b など）でも表示されるので、先頭に / を付けて読む
      await expect(page.locator(`link[href="${dir}motion.css?v=3"]`)).toHaveCount(1);
      await expect(page.locator(`script[src="${dir}motion.js?v=3"]`)).toHaveCount(1);
    }
    await page.waitForTimeout(1800);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await scrollTo(page, await page.evaluate(() => document.documentElement.scrollHeight));
    await frames(page);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

for (const file of files.filter(f => f !== 'index' && !products.includes(f))) {
  test(`サブページ: ${file} の全出現が完了し、stillで配置を保つ`, async ({ page, browserName }) => {
    test.slow();
    const errors = await open(page, '&mo=full', `${file}.html`);
    if (browserName === 'chromium') await measureScroll(page);
    else {
      const { total, step } = await page.evaluate(() => ({ total: document.documentElement.scrollHeight - innerHeight, step: Math.round(innerHeight / 4) }));
      for (let y = 0; y <= total; y += step) { await scrollTo(page, y); await page.waitForTimeout(60); }
    }
    await scrollTo(page, await page.evaluate(() => document.documentElement.scrollHeight));
    await page.waitForTimeout(1800);
    expect(await page.locator('[data-mo-reveal],.reveal,[data-mo-split]').evaluateAll(els => els.filter(el => !el.classList.contains('mo-in') || getComputedStyle(el).opacity !== '1').map(el => el.outerHTML.slice(0, 100)))).toEqual([]);
    const geometry = () => page.locator('main h1,main h2,main .work-card,main .price-card,main .profile').evaluateAll(els => els.map(el => { const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }));
    const before = await geometry();
    await page.evaluate(() => document.documentElement.classList.remove('mo'));
    await frames(page);
    const after = await geometry();
    before.forEach((b, i) => b.forEach((v, j) => expect(Math.abs(v - after[i][j])).toBeLessThanOrEqual(3)));
    expect(errors).toEqual([]);
  });
}

for (const file of ['legal', 'privacy', 'privacy-mozaiker', 'privacy-sonomama-code']) test(`読み物: ${file} はフェードだけ・遅延0`, async ({ page }) => {
  await open(page, '&mo=full', `${file}.html`);
  await expect(page.locator('main [data-mo-split]')).toHaveCount(0);
  expect(await page.locator('main [data-mo-reveal]').evaluateAll(els => els.length > 0 && els.every(el => {
    const s = getComputedStyle(el);
    return el.dataset.moReveal === 'fade' && s.translate === 'none' && s.transitionDelay === '0s';
  }))).toBe(true);
});

test('ヘッダー: 下で隠れ上で出る、先頭・フォーカス・アンカー・メニューは表示', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '&mo=full', 'services.html');
  await page.waitForTimeout(900);
  const header = page.locator('#header');
  await scrollTo(page, 400); await page.waitForTimeout(300);
  await scrollTo(page, 800);
  await expect(header).toHaveClass(/mo-hidden/);
  await scrollTo(page, 600); await page.waitForTimeout(300);
  await scrollTo(page, 400);
  await expect(header).not.toHaveClass(/mo-hidden/);
  await page.locator('#header .brand').focus();
  await scrollTo(page, 800); await page.waitForTimeout(300);
  await scrollTo(page, 1000); await frames(page); // エンジンが1000の位置を読んでから、次へ進む（読まれないまま跳ぶと、800→900 の下向きに見える）
  await expect(header).not.toHaveClass(/mo-hidden/);
  await page.evaluate(() => document.activeElement.blur());
  await scrollTo(page, 900);
  await page.waitForFunction(() => { const h = document.getElementById('header'); return !h.classList.contains('mo-hidden') && Math.round(h.getBoundingClientRect().top) >= 0; });
  await page.locator('#hamburger').click();
  await expect(page.locator('#menu')).toHaveClass(/is-open/);
  await expect(header).not.toHaveClass(/mo-hidden/);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.activeElement.blur(); location.hash = 'web'; });
  await frames(page);
  await expect(header).not.toHaveClass(/mo-hidden/);
  await scrollTo(page, 0); await frames(page);
  await expect(header).not.toHaveClass(/mo-hidden/);
});

test('ヘッダー: 進行線は0→1に単調、reduced・offは常時表示で線なし', async ({ page }) => {
  test.slow();
  await open(page, '&mo=lite', 'services.html');
  const values = [];
  const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (const k of [0, .25, .5, .75, 1]) {
    await scrollTo(page, max * k); await frames(page);
    values.push(await page.locator('#header').evaluate(el => +el.style.getPropertyValue('--prog')));
  }
  expect(values[0]).toBe(0); expect(values.at(-1)).toBe(1);
  values.forEach((v, i) => { if (i) expect(v).toBeGreaterThanOrEqual(values[i - 1]); });
  await expect(page.locator('.mo-progress')).toHaveAttribute('aria-hidden', 'true');
  for (const tier of ['reduced', 'off']) {
    await open(page, `&mo=${tier}`, 'services.html');
    await scrollTo(page, 800); await frames(page);
    await expect(page.locator('#header')).not.toHaveClass(/mo-hidden/);
    expect(await page.locator('.mo-progress').evaluate(el => getComputedStyle(el).display)).toBe('none');
  }
});

test('停止ボタン: サブページで選んだ停止を別ページで共有し再開できる', async ({ page }) => {
  await open(page, '', 'about.html');
  await page.locator('#mo-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'reduced');
  await open(page, '', 'services.html');
  await expect(page.locator('#mo-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'reduced');
  await page.locator('#mo-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'full');
});

test('遷移: リンク・戻る・進む、再訪ホームのloaderスキップとアンカー', async ({ page }) => {
  test.slow();
  const errors = await open(page);
  await page.evaluate(() => sessionStorage.setItem('lilac-loader-seen', '1'));
  const nav = async href => {
    const burger = page.locator('#hamburger');
    if (await burger.isVisible()) { await burger.click(); await page.locator(`.menu-overlay a[href="${href}"]`).first().click(); }
    else await page.locator(`#header a[href="${href}"]`).first().click();
  };
  await nav('works.html');
  await expect(page).toHaveURL(/works(?:\.html)?$/);
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/index\.html/);
  await expect(page.locator('#loader')).toHaveCount(0);
  await expect(page.locator('body')).toHaveClass(/is-loaded/);
  await page.goForward();
  await expect(page).toHaveURL(/works(?:\.html)?$/);
  await page.locator('#header .brand').click();
  await expect(page.locator('#loader')).toHaveCount(0);
  await nav('#contact');
  await expect(page).toHaveURL(/#contact$/);
  expect(errors).toEqual([]);
});
