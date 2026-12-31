import { test, expect } from '@playwright/test';
import { lineTexts } from './pilotz-shared.mjs';
import { floatingCtaScenario } from './lp-shared.mjs';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(/^https:\/\//, route => route.abort());
});
async function open(page, query = '') {
  await page.goto(`/lp.html?skip-loader${query}`);
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

for (const width of [320, 375, 390, 768, 1023, 1024, 1280, 1440, 1920]) test(`E1: ${width}pxの比較表とヒーローが画面に収まる`, async ({ page }) => {
  const height = width >= 1280 ? 800 : width === 375 ? 812 : 844;
  await page.setViewportSize({ width, height });
  await open(page, '&mo=off');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const rows = page.locator('#compare tr');
  await expect(rows).toHaveCount(8);
  // 全幅で4列の表を保ち、セル内のはみ出しや画面外への溢れが無いことを確かめる。
  for (const row of await rows.all()) {
    const cells = await row.locator('th, td').evaluateAll(nodes => nodes.map(cell => {
      const rect = cell.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width, top: rect.top, bottom: rect.bottom,
        overflow: cell.scrollWidth - cell.clientWidth };
    }));
    expect(cells).toHaveLength(4);
    cells.forEach((cell, i) => {
      expect(cell.width).toBeGreaterThan(0);
      expect(cell.left).toBeGreaterThanOrEqual(i === 0 ? 0 : cells[i - 1].right - 1);
      expect(cell.right).toBeLessThanOrEqual(width + 1);
      expect(cell.overflow).toBeLessThanOrEqual(1);
    });
  }
  await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(7);

  // ヘッダー: 1024px未満はロゴ+主ボタンのみ（ハンバーガーなし）、1024px以上はナビ5件+ボタン2つ。
  await expect(page.locator('#hamburger')).toHaveCount(0);
  const brand = await page.locator('#header .brand').boundingBox();
  const primaryBtn = await page.locator('#header .header-cta').boundingBox();
  expect(primaryBtn.x).toBeGreaterThanOrEqual(brand.x + brand.width - 1);
  expect(primaryBtn.x + primaryBtn.width).toBeLessThanOrEqual(width + 1);
  if (width < 1024) {
    await expect(page.locator('#header .nav')).toBeHidden();
    await expect(page.locator('#header .lpa-hbtn--ghost')).toBeHidden();
  } else {
    await expect(page.locator('#header .nav')).toBeVisible();
    await expect(page.locator('#header .nav a')).toHaveCount(5);
    await expect(page.locator('#header .lpa-hbtn--ghost')).toBeVisible();
  }

  // FV丸札3つは全幅で1行に横並び。
  const circles = page.locator('.lpa-fv__circles li');
  await expect(circles).toHaveCount(3);
  const boxes = await Promise.all((await circles.all()).map(c => c.boundingBox()));
  for (const [i, box] of boxes.entries()) {
    expect(Math.abs(box.y - boxes[0].y)).toBeLessThanOrEqual(1);
    expect(box.x).toBeGreaterThanOrEqual(i ? boxes[i - 1].x + boxes[i - 1].width - 1 : 0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  }

  const columns = selector => page.locator(selector).evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(await columns('.lpa-works')).toBe(width >= 1024 ? 2 : 1);
  expect(await columns('.lpa-pricing .pricing')).toBe(width >= 1024 ? 3 : 1);
  expect(await columns('.lpa-flow__steps')).toBe(width >= 1024 ? 6 : 1);

  if (width === 320) {
    const price = await lineTexts(page, '.lpa-fv__num');
    expect(price[0].lines).toEqual(['6,000']);
  }
});

for (const width of [375, 768, 1280]) test(`解決の節から代表の紹介を開ける（${width}px）`, async ({ page }) => {
  await page.setViewportSize({ width, height: 812 });
  await open(page, '&mo=off');
  const portrait = page.getByAltText('代表 西原 一輝の似顔絵');
  await portrait.scrollIntoViewIfNeeded();
  await expect(portrait).toHaveJSProperty('naturalWidth', 1000);
  const box = await portrait.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(Math.abs(box.height - box.width)).toBeLessThan(1);
  await page.locator('#solution').getByRole('link', { name: 'わたしについて' }).click();
  await expect(page).toHaveURL(/\/about(?:\.html)?(?:[?#].*)?$/);
});

// E5: 固定の相談ボタンは「ヒーローの主CTAが見えている間は隠れ、画面から出たら現れ、相談欄では隠れる」。手順は lp-shared.mjs（E10 と共通）。
test('E5: 固定CTAは主CTAが見える間は隠れ、出たら現れ、相談欄で隠れる', async ({ page }) => {
  await open(page);
  await floatingCtaScenario(page);
});

// E6: Reduced motion must expose content without requiring scroll-triggered reveals.
test('E6: 動きを減らす設定で全要素が最初から見える', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page);
  const states = await page.locator('main .reveal, main [data-mo-reveal], main h1, main h2').evaluateAll(nodes => nodes.map(el => ({ opacity: getComputedStyle(el).opacity, visibility: getComputedStyle(el).visibility, translate: getComputedStyle(el).translate })));
  expect(states.length).toBeGreaterThan(10);
  for (const s of states) { expect(s.opacity).toBe('1'); expect(s.visibility).toBe('visible'); expect(s.translate).toBe('none'); }
});

// E8: 実際に描かれた行を測り、保護語が行をまたいでいないかを、本文の全ての出現で確かめる（両エンジン）。
// 独立レビュー（2026-10-29）で、旧版が一部の要素（料金の注記など）だけを見ており、進め方・迷い・FAQ・相談の同じ語が割れても通ると指摘された。
// WebKit（iPhone）は、<wbr> だけの書き込みでは、「お見積もり」を行の途中で割ることがある（keep-all の規則が LP には無かった）。
test('E8: 375pxで保護語を行の途中で割らない（全ての出現）', async ({ page }) => {
  await open(page, '&mo=off');
  await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; })); // 閉じたFAQの答えも描いて測る
  const lines = await lineTexts(page, 'main p, main li, main dd, main dt, main h1, main h2, main h3, main summary, main figcaption, main .btn, main .textlink');
  for (const term of ['独自ドメイン', '取得・更新料', 'お見積もり', '19,800円', '2営業日以内', 'ご契約の月から']) {
    const count = s => s.split(term).length - 1;
    let seen = 0;
    for (const item of lines) {
      const whole = count(item.lines.join('')); if (!whole) continue;
      seen += whole;
      const intact = item.lines.reduce((n, line) => n + count(line), 0);
      expect(intact, `${term}: ${JSON.stringify(item.lines)}`).toBe(whole);
    }
    expect(seen, `${term} が本文に無い`).toBeGreaterThan(0);
  }
});

// E12m: 相談欄は、見出し → かんたん相談 → 連絡先3枚の順。入力は16px以上・高さ48px以上、同意の行とボタンも押せる大きさ。
for (const width of [320, 375, 768]) test(`E12m: ${width}pxの相談欄の並び・入力の大きさ・横はみ出しなし`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, '&mo=off#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await page.locator('.lpa-form-extra summary').click();
  const r = await page.evaluate(() => {
    const rect = s => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, width: b.width }; };
    return {
      over: document.documentElement.scrollWidth - innerWidth,
      intro: rect('.lp-contact__intro'), quick: rect('#contact-quick'), channels: rect('.lp-channels'),
      inputs: [...document.querySelectorAll('#contact-quick input:not([hidden]):not([type="checkbox"]),#contact-quick select,#contact-quick textarea')]
        .map(n => ({ id: n.id, font: parseFloat(getComputedStyle(n).fontSize), height: n.getBoundingClientRect().height })),
      consentRow: document.querySelector('#contact-quick .wizard-consent').getBoundingClientRect().height,
      button: document.querySelector('#quick-submit').getBoundingClientRect().height,
    };
  });
  expect(r.over).toBeLessThanOrEqual(0);
  expect(r.inputs).toHaveLength(7);
  for (const input of r.inputs) { expect(input.font, input.id).toBeGreaterThanOrEqual(16); expect(input.height, input.id).toBeGreaterThanOrEqual(48); }
  expect(r.consentRow).toBeGreaterThanOrEqual(48); expect(r.button).toBeGreaterThanOrEqual(52);
  expect(r.intro.bottom).toBeLessThanOrEqual(r.quick.top);
  expect(r.quick.bottom).toBeLessThanOrEqual(r.channels.top);
});

// E15: 明るい面（ヘッダー・固定の相談ボタン）のフォーカス枠は、白地との比が3:1以上。
test('E15: ヘッダーと固定の相談ボタンのフォーカス枠は、白地との比が3:1以上', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit does not Tab to links by default');
  await open(page);
  const measure = locator => locator.evaluate(el => {
    const channel = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    const lum = ([r, g, b]) => .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b);
    const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const white = [255, 255, 255];
    const style = getComputedStyle(el), [hi, lo] = [lum(rgb(style.outlineColor)), lum(white)].sort((x, y) => y - x);
    return { visible: el.matches(':focus-visible'), width: parseFloat(style.outlineWidth), ratio: (hi + .05) / (lo + .05) };
  });
  const viaKeyboard = async (first, second) => {
    await expect(async () => { await first.focus(); await expect(first).toBeFocused({ timeout: 100 }); }).toPass();
    await page.keyboard.press('Tab'); await expect(second).toBeFocused(); await page.keyboard.press('Shift+Tab'); await expect(first).toBeFocused();
  };
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: 'instant' }));
  const fab = page.locator('.floating-cta a');
  await expect(page.locator('.floating-cta')).not.toHaveClass(/is-hidden/);
  await viaKeyboard(fab.first(), fab.nth(1));
  const fab1 = await measure(fab.first());
  expect(fab1.visible, '固定CTA(電話): :focus-visible').toBe(true); expect(fab1.width).toBeGreaterThanOrEqual(2); expect(fab1.ratio, '固定CTA(電話)').toBeGreaterThanOrEqual(3);
  await page.keyboard.press('Tab');
  await expect(fab.nth(1)).toBeFocused();
  const fab2 = await measure(fab.nth(1));
  expect(fab2.visible, '固定CTA(相談): :focus-visible').toBe(true); expect(fab2.width).toBeGreaterThanOrEqual(2); expect(fab2.ratio, '固定CTA(相談)').toBeGreaterThanOrEqual(3);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const brand = page.locator('#header .brand');
  const cta = page.locator('#header .header-cta');
  await viaKeyboard(brand, cta);
  const mBrand = await measure(brand);
  expect(mBrand.visible, 'ヘッダーロゴ: :focus-visible').toBe(true); expect(mBrand.width).toBeGreaterThanOrEqual(2); expect(mBrand.ratio, 'ヘッダーロゴ').toBeGreaterThanOrEqual(3);
  await page.keyboard.press('Tab');
  await expect(cta).toBeFocused();
  const mCta = await measure(cta);
  expect(mCta.visible, 'ヘッダーCTA: :focus-visible').toBe(true); expect(mCta.width).toBeGreaterThanOrEqual(2); expect(mCta.ratio, 'ヘッダーCTA').toBeGreaterThanOrEqual(3);
});

// E1b: 比較表のスマホ表示で、大きな数字（「0円」「6,000円〜」）が1行に収まり、条件の語も行の途中で割れない。
for (const width of [320, 360, 390, 430]) test(`E1b: ${width}pxの比較表は数値・条件の語を割らずに収まる`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await open(page, '&mo=off');
  const bigPrices = await page.locator('#compare .lpa-cmp__big').evaluateAll(nodes => nodes.map(el => ({
    text: el.textContent.trim(),
    height: el.getBoundingClientRect().height,
    numSize: parseFloat(getComputedStyle(el.querySelector('.lpa-cmp__num')).fontSize),
  })));
  expect(bigPrices.map(p => p.text)).toEqual(['0円', '6,000円〜']);
  // 1行の高さは文字の約1.55〜1.7倍（WebKitは混在した小さい文字の分だけ少し高い）。2行に折れると3倍を超える
  for (const p of bigPrices) expect(p.height, p.text).toBeLessThan(p.numSize * 2);
  // 文字の大きさの下限（13px）は E1c で、すべての条件の注について確かめる。
  const lines = await lineTexts(page, '#compare .lpa-cmp__em, #compare .lp-sub, #compare tbody td:nth-child(n+3)');
  for (const term of ['最短3日', '5ページまで', 'ドメイン代別', '月額内', '保証しません', '月590円〜']) {
    const count = s => s.split(term).length - 1;
    let seen = 0;
    for (const item of lines) {
      const whole = count(item.lines.join('')); if (!whole) continue;
      seen += whole;
      const intact = item.lines.reduce((n, line) => n + count(line), 0);
      expect(intact, `${term}: ${JSON.stringify(item.lines)}`).toBe(whole);
    }
    expect(seen, `${term} が比較表に無い`).toBeGreaterThan(0);
  }
});

// E1c: 「0円」「6,000円」などに付く条件（5ページまで・ドメイン代別・税込・解約後の扱いなど）は、どの幅でも13px以上で読める。
// 大きな数字だけが伝わって条件が読み飛ばされないように（打消し表示）。/lp-b と同じ下限。
for (const width of [320, 375, 430, 768, 1024, 1440]) test(`E1c: ${width}pxで、料金・期間・範囲の条件は13px以上`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await open(page, '&mo=off');
  await page.locator('.lpa-pricing__details').evaluate(el => { el.open = true; });
  const notes = await page.evaluate(selectors => selectors.map(selector => {
    const found = [...document.querySelectorAll(selector)];
    return { selector, visible: found.length > 0 && found.every(el => el.getClientRects().length > 0), smallest: Math.min(...found.map(el => parseFloat(getComputedStyle(el).fontSize))) };
  }), ['.lpa-fv__tax', '.lpa-fv__note', '.lpa-lead', '.price-card .amount small', '.lpa-plan__list li', '.lp-price-mark', '.lpa-pricing__chips li', '.lpa-pricing__details dd', '#compare .lp-sub', '.lp-compare-mark', '.lp-flow__note', '.lpa-form-note']);
  for (const note of notes) {
    expect(note.visible, note.selector).toBe(true);
    expect(note.smallest, note.selector).toBeGreaterThanOrEqual(13);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

for (const width of [320, 390, 768, 1024, 1280]) test(`公開の流れに直接移動できる（${width}px）`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/lp#flow');
  const section = page.locator('#flow');
  const title = section.getByRole('heading', { level: 2 });
  await expect(title).toBeInViewport();
  await expect.poll(async () => {
    const header = await page.locator('#header').boundingBox();
    return (await title.boundingBox()).y >= header.y + header.height;
  }).toBe(true);
  const grid = section.locator('.lpa-flow__steps');
  expect(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(width >= 1024 ? 6 : 1);
  const items = grid.getByRole('listitem');
  await expect(items).toHaveCount(6);
  for (const item of await items.all()) {
    await item.scrollIntoViewIfNeeded();
    await expect(item.getByRole('heading')).toBeInViewport();
    const box = await item.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('FAQのキーボードフォーカス枠は開閉しても親の内側に収まる', async ({ page }) => {
  await open(page, '&mo=off#faq');
  const summary = page.locator('.lp-faq__item > summary').first();
  await summary.focus();
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await expect(summary).toBeFocused();
    const ring = await summary.evaluate(node => {
      const style = getComputedStyle(node);
      return { width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset) };
    });
    expect(ring.width).toBeGreaterThan(0);
    expect(ring.width + ring.offset).toBeLessThanOrEqual(0);
  }
});

test('対面相談・乗り換えのFAQをキーボードで開閉できる', async ({ page }) => {
  await open(page, '&mo=off#faq');
  // Q7〜Q11は入れ子の「ほかの質問も見る」の中にある。まずキーボードで開く。
  const more = page.locator('.lpa-faq__more');
  const moreBtn = more.locator('> summary');
  await moreBtn.focus();
  await expect(moreBtn).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('open', '');
  for (const name of ['秋田県内なら、会って相談できますか？', '他社で作ったホームページから、乗り換えられますか？']) {
    const item = page.locator('.lp-faq__item').filter({ has: page.locator('summary', { hasText: name }) });
    const summary = item.locator('summary');
    await summary.focus();
    await expect(summary).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(item.locator('p')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(item.locator('p')).toBeHidden();
  }
});

for (const width of [320, 360, 390, 430]) test(`新しい案内に孤立行と行頭の句読点がない（${width}px）`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await open(page, '&mo=off');
  await page.locator('.lp-faq details').evaluateAll(nodes => nodes.forEach(el => { el.open = true; }));
  const items = await lineTexts(page, [
    '#flow :is(h2, h3, p)', '.lpa-form-note',
    // 質問の番号（Q6など）は別の箱で、行ではないので、質問の文（.lpa-faq__t）だけを測る
    '.lp-faq > .lp-faq__item:nth-of-type(6) :is(p, .lpa-faq__t)',
    '.lpa-faq__more-list .lp-faq__item:is(:nth-child(3), :nth-child(5)) :is(p, .lpa-faq__t)',
  ].join(', '));
  expect(items.length).toBeGreaterThanOrEqual(20);
  const seen = { '最短3日': 0, '最短1週間': 0, '制作費は0円': 0, '5ページまで': 0 };
  for (const { text, lines } of items) {
    expect(lines.length, text).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line, text).not.toMatch(/^[、。）]/);
      if (lines.length > 1) expect(line.length, lines.join(' / ')).toBeGreaterThan(3);
    }
    for (const term of Object.keys(seen)) {
      const whole = lines.join('').split(term).length - 1;
      expect(lines.reduce((n, l) => n + l.split(term).length - 1, 0), text).toBe(whole);
      seen[term] += whole;
    }
  }
  for (const [term, count] of Object.entries(seen)) expect(count, term).toBeGreaterThan(0);
});
