// pilotz-reference.spec.mjs と pilotz-reference-webkit.spec.mjs が共有する部品（テストではない）。
import { expect } from '@playwright/test';

/** 滑らかなスクロールを切って、その位置で止める。app.js の更新（rAF）が済むまで2コマ待つ。 */
export async function scrollToY(page, y) {
  await page.evaluate((top) => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, top); }, y);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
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
