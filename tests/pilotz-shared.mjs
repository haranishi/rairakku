// pilotz-reference.spec.mjs・pilotz-reference-webkit.spec.mjs・pilotz-reference-sections.spec.mjs が共有する部品（テストではない）。
import { expect } from '@playwright/test';

/** ホームを開く（ローディングなし・外部への通信は呼び出し側で遮断する）。
 *  still: true なら、動き（html.mo。古い .js も）を外して、出現の途中の位置ずれの無い、止まった配置を測れるようにする。 */
export async function openHome(page, width, height, { still = false } = {}) {
  await page.setViewportSize({ width, height });
  await page.goto('/index.html?skip-loader', { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  if (still) await page.evaluate(() => document.documentElement.classList.remove('js', 'mo'));
}

/** 滑らかなスクロールを切って、その位置で止める。app.js の更新（rAF）が済むまで2コマ待つ。 */
export async function scrollToY(page, y) {
  await page.evaluate((top) => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, top); }, y);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** selector に当たる各要素を、実際に折り返された行ごとの文字列にする（空白は除く）。
 *  1文字ずつの矩形の縦の中心で行を分ける（和文と欧文で箱の上端がずれても、同じ行にまとまる）。 */
export function lineTexts(page, selector) {
  return page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => {
    const size = parseFloat(getComputedStyle(el).fontSize);
    const lines = [];
    let center = null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      for (let i = 0; i < node.textContent.length; i++) {
        if (/\s/.test(node.textContent[i])) continue;
        const range = document.createRange();
        range.setStart(node, i); range.setEnd(node, i + 1);
        const box = [...range.getClientRects()].find(r => r.width > 0 && r.height > 0);
        if (!box) continue;
        const mid = (box.top + box.bottom) / 2;
        if (center === null || Math.abs(mid - center) > size * 0.5) { lines.push(''); center = mid; }
        lines[lines.length - 1] += node.textContent[i];
      }
    }
    return { text: el.textContent.trim().slice(0, 24), lines };
  }), selector);
}

/** 1文字だけの行（句読点・閉じ括弧を除いて数える）や、「ー」で始まる行が無いこと。 */
export function expectNoOrphans(items, label) {
  expect(items.length, `${label}: 対象が見つかる`).toBeGreaterThan(0);
  for (const { text, lines } of items) {
    for (const line of lines) {
      expect(line.replace(/[。、，．・」』）)!！?？]/g, '').length, `${label}「${text}」に1文字だけの行: ${lines.join(' / ')}`).toBeGreaterThan(1);
      expect(line, `${label}「${text}」に「ー」で始まる行: ${lines.join(' / ')}`).not.toMatch(/^ー/);
    }
  }
}

/** Services の章まで進めて、章の目印・本文の右端・目印の部品の矩形を測る。 */
export async function railGeometry(page) {
  await scrollToY(page, await page.evaluate(() => document.getElementById('services').offsetTop));
  await expect(page.locator('.rail')).toHaveClass(/is-visible/);
  return page.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { name: el.getAttribute('class'), l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
    const container = document.querySelector('#services > .container');
    return {
      vw: innerWidth, vh: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      header: document.getElementById('header').getBoundingClientRect().bottom,
      contentRight: container.getBoundingClientRect().right - parseFloat(getComputedStyle(container).paddingRight),
      rail: box(document.querySelector('.rail')),
      parts: [...document.querySelectorAll('.rail__bloom, .rail__no, .rail .is-current .rail__label')].map(box),
    };
  });
}

/** 目印が本文（コンテナの中身）に重ならず、部品が全部、目印の中と画面の中にある。 */
export function expectRailInside(g) {
  expect(g.rail.l, `目印の左端 ${Math.round(g.rail.l)}px が本文の右端 ${Math.round(g.contentRight)}px に重なる`).toBeGreaterThan(g.contentRight);
  expect(g.rail.r).toBeLessThanOrEqual(g.vw - 8);
  expect(g.rail.t).toBeGreaterThanOrEqual(g.header);
  expect(g.rail.b).toBeLessThanOrEqual(g.vh);
  expect(g.parts.length).toBe(9);
  for (const p of g.parts) {
    expect(p.l, `${p.name} の左端`).toBeGreaterThanOrEqual(g.rail.l - 1);
    expect(p.r, `${p.name} の右端`).toBeLessThanOrEqual(g.rail.r + 1);
    expect(p.t, `${p.name} の上端`).toBeGreaterThanOrEqual(g.rail.t - 1);
    expect(p.b, `${p.name} の下端`).toBeLessThanOrEqual(g.rail.b + 1);
  }
  const label = g.parts.find(p => /rail__label/.test(p.name));
  expect(label.h, '縦書きのラベルは縦に長い').toBeGreaterThan(label.w * 3);
  expect(g.scrollWidth, '横スクロールが出ない').toBeLessThanOrEqual(g.vw + 1);
}
