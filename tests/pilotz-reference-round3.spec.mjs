// R3: 実行は設計役。代替フォントでも禁則と揃えの条件を変えない。
import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { openHome } from './pilotz-shared.mjs';
const require = createRequire(import.meta.url);
const { PROTECTED, NO_START, BANNED_PAIRS } = require('../scripts/phrase-rules.cjs');
const rules = { PROTECTED, NO_START, bannedSource: BANNED_PAIRS.source, bannedFlags: BANNED_PAIRS.flags };

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

// 全文のUTF-16オフセットを維持し、文字ごとのRangeから実際の行境界を得る。
// wbrの位置だけを検査すると、overflow-wrapによる語中改行を見逃すため、必ず実際の矩形を使う。
function lineViolations({ PROTECTED, NO_START, bannedSource, bannedFlags }) {
  const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });
  const banned = new RegExp(bannedSource, bannedFlags);
  const blocks = [...document.querySelectorAll('main .bx, .site-footer .bx')];
  const violations = [];
  let boundaries = 0;
  for (const el of blocks) {
    let text = '';
    const chars = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const base = text.length;
      text += node.data;
      for (let offset = 0; offset < node.length;) {
        const ch = String.fromCodePoint(node.data.codePointAt(offset));
        const range = document.createRange();
        range.setStart(node, offset); range.setEnd(node, offset + ch.length);
        if (!/\s/u.test(ch)) {
          const rect = [...range.getClientRects()].find(r => r.width > 0 && r.height > 0);
          // 文字が属する箱（ブロック）。見出しの英字ラベル（display:block）と題名のように、別の箱への切り替わりは自然な改行で、語中ではない。
          let box = node.parentElement;
          while (box && box !== el && ['inline', 'contents'].includes(getComputedStyle(box).display)) box = box.parentElement;
          if (rect) chars.push({ index: base + offset, end: base + offset + ch.length, ch, mid: (rect.top + rect.bottom) / 2, size: parseFloat(getComputedStyle(node.parentElement).fontSize), box: box || el });
        }
        offset += ch.length;
      }
    }
    const words = [...segmenter.segment(text)].filter(s => s.isWordLike && [...s.segment].length >= 2);
    const protectedRanges = [];
    for (const word of PROTECTED) for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) protectedRanges.push([at, at + word.length, word]);
    for (let i = 1; i < chars.length; i++) {
      const prev = chars[i - 1], next = chars[i];
      if (prev.box !== next.box) continue;
      if (Math.abs(next.mid - prev.mid) <= Math.min(next.size, prev.size) * .5) continue;
      boundaries++;
      const pos = next.index;
      const reasons = [];
      if (words.some(w => w.index < pos && pos < w.index + w.segment.length)) reasons.push('Intlの語中');
      if (protectedRanges.some(([start, end]) => start < pos && pos < end)) reasons.push('保護句の内側');
      if (banned.test(prev.ch + next.ch)) reasons.push('助詞の連なり');
      if (NO_START.some(w => text.slice(pos).startsWith(w))) reasons.push('行頭禁止句');
      if (reasons.length) violations.push({ tag: el.tagName, id: el.id, text: text.trim(), boundary: `${text.slice(Math.max(0, prev.end - 16), prev.end)}|${text.slice(pos, pos + 16)}`, reasons });
    }
  }
  return { blocks: blocks.length, boundaries, violations };
}

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`R3 文節: ${width}pxで全bxブロックの行境界に違反がない`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Chromiumで3幅を検査');
    await openHome(page, width, height, { still: true });
    const result = await page.evaluate(lineViolations, rules);
    expect(result.blocks).toBeGreaterThan(70);
    expect(result.boundaries).toBeGreaterThan(10);
    expect(result.violations).toEqual([]);
  });
}

test('R3 文節の検査は、強制した語中改行で違反を検出する', async ({ page }) => {
  await openHome(page, 390, 844, { still: true });
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.className = 'bx'; p.textContent = 'お問い合わせ';
    p.style.cssText = 'width:1em;font-size:20px;word-break:break-all;overflow-wrap:anywhere;white-space:normal';
    document.querySelector('main').prepend(p);
  });
  const result = await page.evaluate(lineViolations, rules);
  expect(result.violations.some(v => v.text === 'お問い合わせ' && v.reasons.includes('保護句の内側'))).toBe(true);
});

for (const width of [768, 1440]) {
  test(`R3 ヘッダー: ${width}pxの項目数・料金入口・相談ボタンの間隔`, async ({ page }) => {
    await openHome(page, width, 1024, { still: true });
    await expect(page.locator('.nav__pricing')).toBeVisible();
    if (width === 768) await expect(page.locator('.nav__contact')).toBeHidden();
    else await expect(page.locator('.nav__contact')).toBeVisible();
    const g = await page.evaluate(() => {
      const links = [...document.querySelectorAll('.nav a')].filter(a => a.getClientRects().length);
      return { count: links.length, gap: parseFloat(getComputedStyle(document.querySelector('.nav')).columnGap), ctaGap: document.querySelector('.header-cta').getBoundingClientRect().left - links.at(-1).getBoundingClientRect().right };
    });
    expect(g.count).toBe(width === 768 ? 5 : 6);
    expect(g.ctaGap + .1).toBeGreaterThanOrEqual(g.gap * 1.5);
  });

  test(`R3 揃え: ${width}pxで料金カード列と注記・詳細の両端が一致する`, async ({ page }) => {
    await openHome(page, width, 1024, { still: true });
    const g = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.price-card')].map(el => el.getBoundingClientRect());
      const left = Math.min(...cards.map(r => r.left)), right = Math.max(...cards.map(r => r.right));
      return { left, right, notes: [...document.querySelectorAll('.pricing-note, .pricing-details')].map(el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right }; }) };
    });
    expect(g.notes).toHaveLength(2);
    for (const note of g.notes) {
      expect(Math.abs(note.left - g.left)).toBeLessThan(1);
      expect(Math.abs(note.right - g.right)).toBeLessThan(1);
    }
  });
}

test('R3 お問い合わせ: 768pxで他の章の左端と揃う', async ({ page }) => {
  await openHome(page, 768, 1024, { still: true });
  const edges = await page.evaluate(() => ['#services .section__head', '#contact .contact-aside', '#contact .contact-wizard'].map(sel => document.querySelector(sel).getBoundingClientRect().left));
  for (const edge of edges) expect(Math.abs(edge - edges[0])).toBeLessThan(1);
});

test('R3 サービス・目印: 1440pxで詳しくボタンが本文に近く、番号が12px以上', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const g = await page.evaluate(() => ({
    gaps: [...document.querySelectorAll('.service-row')].map(row => row.querySelector('.service-row__cta').getBoundingClientRect().left - row.querySelector('p').getBoundingClientRect().right),
    sizes: [...document.querySelectorAll('.rail__no')].map(el => parseFloat(getComputedStyle(el).fontSize)),
  }));
  expect(g.gaps).toHaveLength(3);
  for (const gap of g.gaps) { expect(gap).toBeGreaterThanOrEqual(0); expect(gap).toBeLessThanOrEqual(120); }
  expect(g.sizes).toHaveLength(7);
  for (const size of g.sizes) expect(size).toBeGreaterThanOrEqual(12);
});
