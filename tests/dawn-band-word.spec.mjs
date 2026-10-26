// 夜明けの帯の合言葉「届ける。」（2026-10-26 本人の指示「合言葉は届けるかな。夜明けの帯に。」）
// 帯の上側の暗い所にだけ置く・1行・中央・読める濃さ。中間色の上には置かない（コントラストが崩れる）。
import { test, expect } from '@playwright/test';
import { openHome } from './pilotz-shared.mjs';

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

const lin = c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = c => c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);

// 帯の色: 上の夜（--scene-night-2）から、52%の位置で深いライラック（--scene-dusk）へ。
const NIGHT2 = hex('#16111f');
const DUSK = hex('#3a2c55');
const DARK_STOP = .52;
const LIMIT = .45;

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`夜明けの帯の合言葉: ${width}pxで1行・中央・暗い所に収まり、読める濃さ`, async ({ page }) => {
    await openHome(page, width, height, { still: true });
    const g = await page.evaluate(() => {
      const band = document.querySelector('.dawn').getBoundingClientRect();
      const word = document.querySelector('.dawn__word strong');
      const label = document.querySelector('.dawn__label');
      const w = word.getBoundingClientRect();
      const css = el => getComputedStyle(el);
      return {
        text: document.querySelector('.dawn__word').textContent.replace(/\s/g, ''),
        band: { top: band.top + scrollY, height: band.height },
        word: { bottom: w.bottom + scrollY, center: (w.left + w.right) / 2, height: w.height, size: parseFloat(css(word).fontSize), line: parseFloat(css(word).lineHeight), color: css(word).color },
        labelColor: css(label).color,
        vw: document.documentElement.clientWidth,
        aria: document.querySelector('.dawn').getAttribute('aria-hidden'),
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    expect(g.text).toBe('合言葉届ける。');
    expect(g.aria, '飾りではなく、読ませる文字').toBeNull();
    expect(g.band.height).toBeGreaterThanOrEqual(320);
    expect(g.word.height, '1行に収まる').toBeLessThanOrEqual(g.word.line * 1.2);
    expect(g.word.size).toBeGreaterThanOrEqual(44);
    expect(Math.abs(g.word.center - g.vw / 2), '中央').toBeLessThanOrEqual(6);
    const limit = g.band.top + g.band.height * LIMIT;
    expect(g.word.bottom, `合言葉の下端が帯の上から${LIMIT * 100}%（暗い所）に収まる`).toBeLessThanOrEqual(limit);
    const bg = mix(NIGHT2, DUSK, Math.min(1, LIMIT / DARK_STOP)); // その位置でいちばん明るい地の色
    expect(ratio(rgb(g.word.color), bg), '合言葉の文字').toBeGreaterThanOrEqual(7);
    expect(ratio(rgb(g.labelColor), bg), '「合言葉」の小さなラベル').toBeGreaterThanOrEqual(4.5);
    expect(g.overflowX).toBe(false);
  });
}

test('夜明けの帯の合言葉: 帯の色の定義が、検査の前提（上から52%まで暗い）と一致している', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const bg = await page.evaluate(() => getComputedStyle(document.querySelector('.dawn')).backgroundImage);
  // 2番目の色の止め位置が52%であること（これが変わったら、上の暗い所の前提と、文字の置き場所を見直す）
  expect(bg).toMatch(/rgb\(58, 44, 85\) 52%/);
  expect(bg).toMatch(/rgb\(22, 17, 31\) 0%/);
});
