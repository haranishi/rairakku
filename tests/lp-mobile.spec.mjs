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

for (const width of [320, 375, 390, 768, 980, 981, 1280]) test(`E1: ${width}pxの比較表とヒーローが画面に収まる`, async ({ page }) => {
  const height = width === 1280 ? 800 : width === 375 ? 812 : 844;
  await page.setViewportSize({ width, height });
  await open(page, '&mo=off');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const rows = page.locator('#compare tr');
  await expect(rows).toHaveCount(7);
  // スマホ（639px以下）は、項目名を行の上に出して3列。それより広い画面は4列の表のまま。
  const stacked = width < 640;
  for (const [r, row] of (await rows.all()).entries()) {
    const cells = await row.locator('th, td').evaluateAll(nodes => nodes.map(cell => {
      const rect = cell.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width, top: rect.top, bottom: rect.bottom,
        overflow: cell.scrollWidth - cell.clientWidth, font: parseFloat(getComputedStyle(cell).fontSize) };
    }));
    expect(cells).toHaveLength(4);
    const columns = stacked ? cells.slice(1) : cells;
    columns.forEach((cell, i) => {
      expect(cell.width).toBeGreaterThan(0);
      expect(cell.left).toBeGreaterThanOrEqual(i === 0 ? 0 : columns[i - 1].right - 1);
      expect(cell.right).toBeLessThanOrEqual(width);
      if (!stacked || r === 0) expect(cell.top).toBe(columns[0].top);
      expect(cell.overflow).toBeLessThanOrEqual(1);
      expect(cell.font).toBeGreaterThanOrEqual(stacked ? 13 : 15);
    });
    if (stacked && r > 0) {
      // 項目名はほかの2列の上。ライラックの列は項目名の高さから値の下まで続く。
      const [label, ours, ai, company] = cells;
      expect(label.left).toBeGreaterThanOrEqual(ours.right - 1);
      expect(label.right).toBeGreaterThanOrEqual(company.right - 1);
      expect(label.bottom).toBeLessThanOrEqual(ai.top + 1);
      expect(ai.top).toBe(company.top);
      expect(Math.abs(ours.top - label.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(ours.bottom - ai.bottom)).toBeLessThanOrEqual(1);
      expect(label.font).toBeGreaterThanOrEqual(13);
    }
  }
  // 表の役割は、並べ替えても属性で保つ。
  await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(6);
  // 解決の節は、スマホ390×844とPC1280×800で、一画面（ヘッダーを除く高さ）に収まる。
  if (width === 390 || width === 1280) {
    const header = await page.locator('#header').boundingBox();
    const solution = await page.locator('#solution').boundingBox();
    expect(solution.height).toBeLessThanOrEqual(height - header.height);
  }
  const card = await page.locator('#draft').boundingBox();
  const chips = await page.locator('.lp-hero__chips').boundingBox();
  const title = await page.locator('#top h1').boundingBox();
  const ribbon = await page.locator('.lp-draft__ribbon').boundingBox();
  expect(ribbon.y).toBeLessThan(card.y);
  expect(ribbon.y + ribbon.height).toBeGreaterThan(card.y);
  expect(ribbon.width / card.width).toBeGreaterThanOrEqual(.85);
  expect(ribbon.width / card.width).toBeLessThanOrEqual(.95);
  if (width <= 980) {
    const button = await page.locator('.header-cta').boundingBox();
    const menu = await page.locator('#hamburger').boundingBox();
    const brand = await page.locator('#header .brand').boundingBox();
    expect(button.x).toBeGreaterThanOrEqual(brand.x + brand.width - 1);
    expect(button.x + button.width).toBeLessThanOrEqual(menu.x + 1);
    expect(title.y - chips.y - chips.height).toBeGreaterThanOrEqual(69);
    expect(title.y + title.height).toBeLessThan(ribbon.y);
  }
  const columns = selector => page.locator(selector).evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(await columns('.lp-pain__list')).toBe(width > 980 ? 3 : 2);
  expect(await columns('.lp-works')).toBe(width < 640 ? 1 : width <= 980 ? 2 : 3);
  expect(await columns('.lp-solutions')).toBe(width > 980 ? 4 : 2);
  if (width === 390) {
    const firstChoice = await page.locator('#draft .lp-draft__choice').first().boundingBox();
    expect(firstChoice.y + firstChoice.height).toBeLessThanOrEqual(height);
  }
  if (width === 375 || width === 390) {
    const badges = page.locator('.lp-hero__chips li');
    await expect(badges).toHaveCount(3);
    const boxes = await Promise.all((await badges.all()).map(badge => badge.boundingBox()));
    for (const [i, box] of boxes.entries()) {
      expect(box.y).toBe(boxes[0].y);
      expect(box.x).toBeGreaterThanOrEqual(i ? boxes[i - 1].x + boxes[i - 1].width - 1 : 0);
    }
    for (const selector of ['#header', '#top h1', '.lp-hero__chips', '.lp-draft__ribbon', '#draft-title']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, selector).not.toBeNull();
      expect(box.y, selector).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, selector).toBeLessThanOrEqual(height);
    }
    expect(await page.locator('.lp-draft__note').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13);
    // 斜めの帯で字の高さも混ざるため、各帯の高さを1行のときと比べる。
    const bands = await page.locator('#top h1 > span').evaluateAll(nodes => nodes.map(el => {
      const height = el.offsetHeight;
      const oneLine = el.cloneNode(true);
      oneLine.style.whiteSpace = 'nowrap';
      el.parentNode.append(oneLine);
      const lineHeight = oneLine.offsetHeight;
      oneLine.remove();
      return { height, lineHeight };
    }));
    expect(bands).toHaveLength(4);
    for (const band of bands) expect(band.height).toBe(band.lineHeight);
  }
  if (width === 1280) {
    const copy = await page.locator('.lp-hero__main').boundingBox();
    expect(chips.x).toBeCloseTo(card.x, 0);
    expect(chips.y + chips.height).toBeLessThan(ribbon.y);
    expect(width - card.x - card.width).toBeCloseTo(width * .03, 0);
    expect(card.y + card.height).toBeLessThanOrEqual(height);
    const hero = await page.locator('#top').boundingBox();
    expect(hero.y + hero.height).toBeLessThanOrEqual(height);
    expect(copy.y).toBeGreaterThan(chips.y + chips.height);
    expect(copy.x + copy.width).toBeLessThanOrEqual(card.x);
  }
  if (width === 320) {
    const price = await lineTexts(page, '#top h1 strong');
    expect(price[0].lines).toEqual(['6,000円']);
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
  expect(Math.abs(box.height - box.width * 1.25)).toBeLessThan(1);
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

// E12m: 相談欄は、見出し → かんたん相談 → 相談メモ → 連絡先3枚の順（両エンジン）。入力は16px以上・高さ48px以上、同意の行とボタンも押せる大きさ。
for (const width of [320, 375, 768]) test(`E12m: ${width}pxの相談欄の並び・入力の大きさ・横はみ出しなし`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, '&mo=off#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  const r = await page.evaluate(() => {
    const rect = s => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, width: b.width }; };
    return {
      over: document.documentElement.scrollWidth - innerWidth,
      intro: rect('.lp-contact__intro'), quick: rect('#contact-quick'), wizard: rect('#contact-wizard'), channels: rect('.lp-channels'),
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
  expect(r.quick.bottom).toBeLessThanOrEqual(r.wizard.top);
  expect(r.wizard.bottom).toBeLessThanOrEqual(r.channels.top);
});

// E15: 明るい面（モバイルのメニュー・固定の相談ボタン）のフォーカス枠は、紙色との比が3:1以上。全体の規則の --gold は約2.1:1で足りない。
// 独立レビュー第2回（2026-10-30）で、LPの上書きがヘッダーと本文だけで、この2つが漏れていると指摘された。
test('E15: メニューと固定の相談ボタンのフォーカス枠は、紙色との比が3:1以上', async ({ page, browserName }) => {
  // WebKit（macOS）は、Tab でリンクを巡回しない（:focus-visible を作れない）。規則はエンジンに依らないので、Chromium で確かめる。
  test.skip(browserName === 'webkit', 'WebKit does not Tab to links by default');
  await open(page);
  const measure = locator => locator.evaluate(el => {
    const channel = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    const lum = ([r, g, b]) => .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b);
    const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const probe = document.createElement('i'); probe.style.color = 'var(--paper)'; document.body.append(probe);
    const paper = rgb(getComputedStyle(probe).color); probe.remove();
    const style = getComputedStyle(el), [hi, lo] = [lum(rgb(style.outlineColor)), lum(paper)].sort((x, y) => y - x);
    return { visible: el.matches(':focus-visible'), width: parseFloat(style.outlineWidth), ratio: (hi + .05) / (lo + .05) };
  });
  // キーボードで動かして :focus-visible にする（FAQの E4 と同じ手順）。
  // 固定の相談ボタンは 0.35 秒の切り替え（visibility を含む）で現れる。クラスが外れた直後は、まだ見えない扱いで focus() が空振りし、
  // 続く Tab がページの先頭から始まって不定期に落ちていた（2026-11-29・修正前後とも20回中5回）。起点に焦点が乗るまで置き直す。
  const viaKeyboard = async (first, second) => {
    await expect(async () => { await first.focus(); await expect(first).toBeFocused({ timeout: 100 }); }).toPass();
    await page.keyboard.press('Tab'); await expect(second).toBeFocused(); await page.keyboard.press('Shift+Tab'); await expect(first).toBeFocused();
  };
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: 'instant' }));
  const fab = page.locator('.floating-cta a');
  await expect(page.locator('.floating-cta')).not.toHaveClass(/is-hidden/);
  await viaKeyboard(fab.first(), fab.nth(1));
  for (const link of [fab.first(), fab.nth(1)]) {
    await link.focus(); const m = await measure(link);
    expect(m.visible, '固定CTA: :focus-visible').toBe(true); expect(m.width).toBeGreaterThanOrEqual(2); expect(m.ratio, '固定CTA').toBeGreaterThanOrEqual(3);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#hamburger').click();
  await expect(page.locator('#menu')).toHaveClass(/is-open/);
  const links = page.locator('#menu a');
  await viaKeyboard(links.first(), links.nth(1));
  const m = await measure(links.first());
  expect(m.visible, 'メニュー: :focus-visible').toBe(true); expect(m.width).toBeGreaterThanOrEqual(2); expect(m.ratio, 'メニュー').toBeGreaterThanOrEqual(3);
});

// 比較表は、スマホで決めた位置だけで改行する（成り行きの折り返しで「ドメイン／代別」のように割れていた。2026-12-02 本人の指摘）。
const compareLines = {
  390: ['ライラック', 'AIで自分で作る', '制作会社',
    '0円', 'ツール代と/自分の時間', '16.5万〜30万円',
    '6,000円〜/税込・/ドメイン代別', '月590円〜', '保守は/月5,500円〜',
    'お店に/合わせて制作', '自分で整える', 'オリジナル',
    '何回でも/デザインも/5ページまで', '自分で直す', '修正のたびに/支払い',
    'サーバー・/不具合対応込み', '自分で管理', '別の契約が/必要なことも',
    '公開後も/任せられる', '時間と手間が/かかる', '直すたびに費用が/かかることも'],
};
compareLines[360] = compareLines[430] = compareLines[390];
compareLines[320] = compareLines[390].map(line => ({
  'AIで自分で作る': 'AIで/自分で作る', '16.5万〜30万円': '16.5万〜/30万円',
  'サーバー・/不具合対応込み': 'サーバー・/不具合/対応込み', '直すたびに費用が/かかることも': '直すたびに/費用が/かかることも',
}[line] || line));

for (const width of [320, 360, 390, 430]) test(`E1b: ${width}pxの比較表は決めた位置だけで改行する`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await open(page, '&mo=off');
  const lines = await page.locator('#compare thead th:not(:first-child), #compare tbody td').evaluateAll(cells => cells.map(cell => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT), rows = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('sup')) continue; // 注の番号は上付きなので行に数えない
      for (let i = 0; i < node.length; i++) {
        const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
        const box = range.getBoundingClientRect(); if (!box.width) continue;
        const mid = box.top + box.height / 2, last = rows[rows.length - 1];
        if (last && Math.abs(last.mid - mid) < 6) last.text += node.data[i]; else rows.push({ mid, text: node.data[i] });
      }
    }
    return rows.map(row => row.text.trim()).filter(Boolean).join('/');
  }));
  expect(lines).toEqual(compareLines[width]);
});

for (const width of [320, 390, 768, 1280]) test(`公開の流れと乗り換えの案内に直接移動できる（${width}px）`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [id, selector, columns, count] of [
    ['flow', '.lp-flow__steps', width < 640 ? 1 : width <= 980 ? 2 : 3, 6],
    ['switch', '.lp-switch__cards', width < 640 ? 1 : 3, 3],
  ]) {
    await page.goto(`/lp#${id}`);
    const section = page.locator('#' + id);
    const title = section.getByRole('heading', { level: 2 });
    await expect(title).toBeInViewport();
    await expect.poll(async () => {
      const header = await page.locator('#header').boundingBox();
      return (await title.boundingBox()).y >= header.y + header.height;
    }).toBe(true);
    const grid = section.locator(selector);
    expect(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(columns);
    const items = grid.getByRole('listitem');
    await expect(items).toHaveCount(count);
    for (const item of await items.all()) {
      await item.scrollIntoViewIfNeeded();
      await expect(item.getByRole('heading')).toBeInViewport();
      const box = await item.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const link of await section.locator('.lp-center a').all()) {
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  }
});

test('対面相談・乗り換えのFAQをキーボードで開閉できる', async ({ page }) => {
  // 読み込み画面が出ている間は、焦点が本文に留まらない。他の試験と同じく、読み込み画面を省いて開く。
  await open(page, '&mo=off#faq');
  for (const name of ['秋田県内なら、会って相談できますか？', '他社で作ったホームページから、乗り換えられますか？']) {
    const item = page.locator('.lp-faq details').filter({ has: page.locator('summary', { hasText: name }) });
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
    ':is(#flow, #switch) :is(h2, h3, p:not(.lp-center))', '.lp-switch__check li', '.lp-contact__hint',
    '.lp-faq details:is(:nth-child(7), :nth-child(9), :nth-child(11)) :is(p, summary)',
  ].join(', '));
  // 対象が0件でも通る試験にしない。流れ・乗り換え・FAQ3問・相談欄の一言で、30件以上ある。
  expect(items.length).toBeGreaterThanOrEqual(30);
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
  // 日数・条件の語が、どの要素にも無いまま「割れていない」と判定されないようにする。
  for (const [term, count] of Object.entries(seen)) expect(count, term).toBeGreaterThan(0);
});
