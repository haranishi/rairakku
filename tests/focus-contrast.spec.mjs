// キーボードの枠（:focus-visible）は、明るい地でも暗い地でも、地の色と 3:1 以上（WCAG 1.4.11）。
// 枠を出していない画面を撮り、枠が乗る位置の実際の画素と、枠の色を比べる（グラデーションや画像の上でもそのまま測れる）。
import { test, expect } from '@playwright/test';

const PAGES = ['index.html', 'works.html', 'services.html', 'about.html', 'news.html', 'blog.html', 'legal.html', 'privacy.html',
  'privacy-sonomama-code.html', 'privacy-mozaiker.html', '404.html', 'start.html', 'lp.html', 'lp-b.html'];
const FIXED = '.site-header, .menu-overlay, .floating-cta';

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

async function open(page, file, width, height) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/${file}?skip-loader`, { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
}

/** scope の中で Tab が届く部品ごとに、枠の色と、枠が乗る位置の画素の比を測る。
 *  low = 比が3未満の点の割合（隣の行の文字や写真が枠の一部にかかることはあるので、割合で見る）。 */
async function measure(page, scope, { except = '', fullPage = false } = {}) {
  await page.evaluate(() => document.activeElement?.blur()); // 開いたメニューの1つ目など、すでに出ている枠を写さない
  const png = await page.screenshot({ fullPage, animations: 'disabled' });
  return page.evaluate(async ([b64, scope, except, fullPage]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const lum = rgb => rgb.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0);
    const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((m, n) => n - m); return (hi + .05) / (lo + .05); };
    const out = [];
    for (const el of document.querySelectorAll(`${scope} :is(a[href], button, input, select, textarea, summary, [tabindex])`)) {
      if (el.tabIndex < 0 || el.disabled || el.closest('[inert]') || (except && el.closest(except)) || getComputedStyle(el).visibility === 'hidden') continue;
      el.focus({ preventScroll: true });
      if (document.activeElement !== el) continue;
      // 位置はフォーカスした状態で測る（「本文へ」は、フォーカスしたときだけ画面に出る）。
      const rects = [...el.getClientRects()].filter(r => r.width > 1 && r.height > 1).map(r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }));
      if (!rects.length) continue;
      const style = getComputedStyle(el);
      const ring = { color: style.outlineColor.match(/[\d.]+/g).slice(0, 3).map(Number), width: parseFloat(style.outlineWidth), drawn: el.matches(':focus-visible') && style.outlineStyle !== 'none' };
      const gap = parseFloat(style.outlineOffset) + ring.width / 2;
      el.blur();
      const dy = fullPage ? scrollY : 0, points = [];
      for (const box of rects) {
        const [l, t, r, b] = [box.l - gap, box.t - gap + dy, box.r + gap, box.b + gap + dy];
        for (let x = l; x <= r; x += 6) points.push([x, t], [x, b]);
        for (let y = t; y <= b; y += 6) points.push([l, y], [r, y]);
      }
      const seen = points.map(([x, y]) => [Math.round(x), Math.round(y)]).filter(([x, y]) => x >= 0 && y >= 0 && x < canvas.width && y < canvas.height)
        .map(([x, y]) => { const i = (y * canvas.width + x) * 4; return [data[i], data[i + 1], data[i + 2]]; });
      const ratios = seen.map(rgb => ratio(ring.color, rgb)).sort((m, n) => m - n);
      out.push({ name: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${el.className || '-'}「${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 16)}」`,
        drawn: ring.drawn, width: ring.width, color: ring.color.join(','), median: ratios[Math.floor(ratios.length / 2)] ?? 0, low: ratios.filter(v => v < 3).length / (ratios.length || 1) });
    }
    return out;
  }, [png.toString('base64'), scope, except, fullPage]);
}

function expectVisible(rings, least) {
  expect(rings.length, '測れた部品の数').toBeGreaterThanOrEqual(least);
  const bad = rings.filter(r => !r.drawn || r.width < 2 || r.median < 3 || r.low > .25)
    .map(r => `${r.name} 枠 rgb(${r.color}) ${r.width}px 比の中央値 ${r.median.toFixed(2)}・3未満の点 ${Math.round(r.low * 100)}%`);
  expect(bad, `枠が地の色に埋もれる部品:\n${bad.join('\n')}`).toEqual([]);
}

for (const [width, height] of [[1440, 900], [390, 844]]) for (const file of PAGES) {
  test(`枠と地の比 3:1 以上: ${file}（${width}px）`, async ({ page }) => {
    await open(page, file, width, height);
    // 本文とフッター。固定の部品は、下で状態ごとに測る。
    await page.evaluate(() => { document.documentElement.classList.remove('js', 'mo'); document.querySelectorAll('details').forEach(el => { el.open = true; }); });
    const hide = await page.addStyleTag({ content: `:is(${FIXED}) { visibility: hidden !important; }` });
    expectVisible(await measure(page, 'body', { except: FIXED, fullPage: true }), file === '404.html' ? 1 : 8);
    await hide.evaluate(el => el.remove());
    if (await page.locator('.site-header').count()) expectVisible(await measure(page, '.site-header'), 1);
  });
}

test('枠と地の比 3:1 以上: ホームのヘッダーは、暗いヒーローの上でも、明るい章の上でも', async ({ page }) => {
  await open(page, 'index.html', 1440, 900);
  const header = page.locator('#header');
  await expect(header).toHaveClass(/is-on-dark/);
  expectVisible(await measure(page, '.site-header'), 7);
  await page.evaluate(() => document.getElementById('services').scrollIntoView({ behavior: 'instant' }));
  await expect(header).not.toHaveClass(/is-on-dark/);
  await expect(header).toBeInViewport();
  expectVisible(await measure(page, '.site-header'), 7);
});

for (const file of ['index.html', 'services.html']) {
  test(`枠と地の比 3:1 以上: ${file} のスマホのメニュー`, async ({ page }) => {
    await open(page, file, 390, 844);
    // マウスで押すと、その直後のフォーカスには枠が出ない（ブラウザの判断）。キーボードで開く。
    await page.locator('#hamburger').press('Enter');
    await expect(page.locator('#menu')).toHaveClass(/is-open/);
    expectVisible(await measure(page, '.menu-overlay'), 6);
    expectVisible(await measure(page, '.site-header'), 1); // 開いている間に触れるのは、閉じるボタンだけ
  });
}

for (const file of ['index.html', 'lp.html', 'lp-b.html']) {
  test(`枠と地の比 3:1 以上: ${file} のスマホの固定ボタン`, async ({ page }) => {
    await open(page, file, 390, 844);
    await page.evaluate(() => scrollTo({ top: innerHeight * 2, behavior: 'instant' }));
    await expect(page.locator('.floating-cta')).not.toHaveClass(/is-hidden/);
    expectVisible(await measure(page, '.floating-cta'), 2);
  });
}
