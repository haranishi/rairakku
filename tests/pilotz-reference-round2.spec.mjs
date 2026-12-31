// R2: 採点13/20の指摘。外部フォントを遮断し、代替フォントで配置を検査する。
import { test, expect } from '@playwright/test';
import { openHome, lineTexts } from './pilotz-shared.mjs';

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});
const chapters = ['works', 'services', 'why', 'pricing', 'process', 'about', 'contact'];
const labels = ['制作事例WORKS', 'サービスSERVICES', '選ばれる理由WHY LILAC', '料金PRICING', '進め方PROCESS', 'わたしについてABOUT', 'お問い合わせCONTACT'];
const files = ['404', 'about', 'blog', 'index', 'legal', 'news', 'privacy', 'privacy-mozaiker', 'privacy-sonomama-code', 'services', 'works'];

for (const file of files) {
  test(`R2 共通導線: ${file}のメニューは章順の7項目、ナビとフッターから料金へ行ける`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${file}.html?skip-loader`, { waitUntil: 'load' });
    // 404 は、深いURL（/a/b など）でも表示されるので、先頭に / を付けて書く。
    const dir = file === '404' ? '/' : '';
    const base = file === 'index' ? '' : `${dir}index.html`;
    const links = page.locator('.menu-overlay a');
    await expect(links).toHaveText(labels);
    expect(await links.evaluateAll(as => as.map(a => a.getAttribute('href')))).toEqual([`${dir}works.html`, `${dir}services.html`, `${base}#why`, `${base}#pricing`, `${base}#process`, `${dir}about.html`, `${base}#contact`]);
    await expect(page.locator('.nav a', { hasText: 'Why Lilac' })).toHaveAttribute('href', `${base}#why`);
    await expect(page.locator('.nav__pricing')).toHaveAttribute('href', `${base}#pricing`);
    if (file !== '404') await expect(page.locator('.footer-col a', { hasText: /^料金$/ })).toHaveAttribute('href', `${base}#pricing`);
  });
}

test('R2 メニュー番号01〜07が章と一致し、ページ内リンクは章へ着地する', async ({ page }) => {
  await openHome(page, 390, 844);
  const numbers = await page.evaluate(ids => ids.map(id => document.querySelector(`#${id} .eyebrow`).textContent.match(/·\s*(\d{2})/)[1]), chapters);
  expect(numbers).toEqual(['01', '02', '03', '04', '05', '06', '07']);
  const counters = await page.locator('.menu-overlay').evaluate(el => ({
    reset: getComputedStyle(el).counterReset,
    items: [...el.querySelectorAll('a')].map(a => ({ increment: getComputedStyle(a).counterIncrement, content: getComputedStyle(a, '::before').content, display: getComputedStyle(a, '::before').display })),
  }));
  expect(counters.reset).toBe('menu 0');
  expect(counters.items).toHaveLength(7);
  for (const c of counters.items) {
    expect(c.increment).toBe('menu 1');
    expect(c.content).toContain('counter(menu, decimal-leading-zero)');
    expect(c.display).not.toBe('none');
  }
  for (const id of ['why', 'pricing', 'process', 'contact']) {
    await page.locator('#hamburger').click();
    await page.locator(`.menu-overlay a[href="#${id}"]`).click();
    await expect(page.locator('#menu')).not.toHaveClass(/is-open/);
    await expect.poll(() => page.evaluate(id => {
      const b = document.getElementById(id).getBoundingClientRect();
      return Math.abs(b.top - document.getElementById('header').getBoundingClientRect().bottom);
    }, id)).toBeLessThan(80);
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
  }
});

for (const [width, height] of [[390, 844], [320, 568]]) {
  test(`R2 メニュー: ${width}×${height}で全7項目に届き、上端が切れない`, async ({ page }) => {
    await openHome(page, width, height);
    await page.locator('#hamburger').click();
    await expect(page.locator('#menu')).toHaveClass(/is-open/);
    // 開くtransformの完了後に矩形を測る。
    await expect.poll(() => page.locator('#menu').evaluate(el => Math.abs(el.getBoundingClientRect().top))).toBeLessThan(1);
    const g = await page.locator('#menu').evaluate(el => ({ height: el.clientHeight, scroll: el.scrollHeight, first: el.querySelector('a').getBoundingClientRect().top, header: document.getElementById('header').getBoundingClientRect().bottom, overflow: getComputedStyle(el).overflowY }));
    expect(g.overflow).toBe('auto');
    expect(g.first).toBeGreaterThanOrEqual(g.header);
    if (width === 390) expect(g.scroll).toBeLessThanOrEqual(g.height + 1);
    for (const link of await page.locator('#menu a').all()) {
      await link.scrollIntoViewIfNeeded();
      const b = await link.boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(g.header);
      expect(b.y + b.height).toBeLessThanOrEqual(height + 1);
    }
  });
}

for (const width of [761, 768, 1099, 1100, 1440]) {
  test(`R2 ヘッダー: ${width}pxのPricing表示と相談ボタンの間隔`, async ({ page }) => {
    await openHome(page, width, 900);
    const display = await page.locator('.nav__pricing').evaluate(el => getComputedStyle(el).display);
    expect(display).not.toBe('none'); // flex項目はinline指定も計算値ではblockになる。
    await expect(page.locator('.nav a', { hasText: /^Why Lilac$/ })).toBeVisible();
    await expect(page.locator('.nav__pricing')).toBeVisible();
    if (width < 1100) await expect(page.locator('.nav__contact')).toBeHidden();
    else await expect(page.locator('.nav__contact')).toBeVisible();
    const gap = await page.evaluate(() => ({
      nav: parseFloat(getComputedStyle(document.querySelector('.nav')).columnGap),
      cta: document.querySelector('.header-cta').getBoundingClientRect().left - [...document.querySelectorAll('.nav a')].filter(a => a.getClientRects().length).at(-1).getBoundingClientRect().right,
    }));
    expect(gap.cta + .1).toBeGreaterThanOrEqual(gap.nav);
  });
}

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`R2 料金・About・夜明け: ${width}pxの配置`, async ({ page }) => {
    await openHome(page, width, height, { still: true });
    const amounts = await lineTexts(page, '.price-card .amount');
    expect(amounts).toHaveLength(3);
    for (const a of amounts) expect(a.lines, a.text).toHaveLength(1);
    const heights = await page.locator('.price-card .amount').evaluateAll(as => as.map(a => ({ h: a.getBoundingClientRect().height, line: parseFloat(getComputedStyle(a).lineHeight), nowrap: getComputedStyle(a).whiteSpace })));
    for (const a of heights) { expect(a.nowrap).toBe('nowrap'); expect(Math.abs(a.h - a.line)).toBeLessThan(1); }
    await expect(page.locator('.pricing-details + .pricing-cta a.btn--primary')).toHaveAttribute('href', '#contact');
    const g = await page.evaluate(() => {
      const rect = sel => { const b = document.querySelector(sel).getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width }; };
      const container = document.querySelector('#about > .container');
      const cs = getComputedStyle(container);
      const segs = [...document.querySelectorAll('.pricing-note__seg')].map(el => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, display: getComputedStyle(el).display }));
      return { segs, separators: [...document.querySelectorAll('.pricing-note i')].map(el => getComputedStyle(el).display), portrait: rect('#about .about-portrait'), body: rect('#about .about-body'), band: rect('.profile-band'), container: rect('#about > .container'), pl: parseFloat(cs.paddingLeft), pr: parseFloat(cs.paddingRight), color: getComputedStyle(document.querySelector('.about-body .eyebrow')).color, reference: getComputedStyle(document.querySelector('#services .eyebrow')).color, dawn: document.querySelector('.dawn').getBoundingClientRect().height, position: getComputedStyle(document.querySelector('#about .about-portrait')).position, align: getComputedStyle(document.querySelector('#about .about-grid')).alignItems };
    });
    expect(g.dawn).toBeGreaterThanOrEqual(250);
    expect(g.color).toBe(g.reference);
    const badge = await page.locator('#about .about-portrait').evaluate(el => {
      const p = el.getBoundingClientRect(), b = el.querySelector('.badge').getBoundingClientRect();
      return { left: b.left - p.left, right: b.right - p.right, top: b.top - p.top, bottom: b.bottom - p.bottom };
    });
    // 名札: 1列（980px以下）は写真の下の縁に掛かり（流れの中に置くので、下端は肖像の箱の下端と同じ・右端は写真にそろう）、
    // 2列（981px以上）は写真の右下に重ねて右へ14px張り出す。顔にかぶらないことの全幅の検査は about-badge.spec.mjs。
    expect(badge.left).toBeGreaterThanOrEqual(0);
    expect(badge.top).toBeGreaterThan(0);
    if (width <= 980) {
      expect(Math.abs(badge.right)).toBeLessThanOrEqual(1);
      expect(Math.abs(badge.bottom)).toBeLessThanOrEqual(1);
    } else {
      expect(badge.right).toBeLessThanOrEqual(15);
      expect(badge.bottom).toBeLessThan(0);
    }
    expect(g.position).not.toBe('sticky');
    expect(g.align).toBe('center');
    await expect(page.locator('.about-grid + .profile-band > dl.profile')).toHaveCount(1);
    await expect(page.locator('.about-body .profile')).toHaveCount(0);
    const rows = await page.locator('.profile > div').evaluateAll(els => els.map(el => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top }; }));
    expect(rows).toHaveLength(6);
    if (width >= 700) {
      expect(rows[3].l).toBeGreaterThan(rows[0].l + 100);
      expect(Math.abs(rows[3].t - rows[0].t)).toBeLessThan(1);
      expect(rows[1].t).toBeGreaterThan(rows[0].t);
      expect(rows[2].t).toBeGreaterThan(rows[1].t);
    } else for (const row of rows) expect(Math.abs(row.l - rows[0].l)).toBeLessThan(1);
    if (width === 1440) {
      expect(Math.abs(g.band.l - (g.container.l + g.pl))).toBeLessThan(2);
      expect(Math.abs(g.band.r - (g.container.r - g.pr))).toBeLessThan(2);
    }
    if (width === 768) expect(Math.abs(g.portrait.l - g.body.l)).toBeLessThan(1);
    if (width === 390) {
      expect(g.portrait.w).toBeLessThanOrEqual(240);
      expect(g.segs).toHaveLength(3);
      for (const seg of g.segs) expect(seg.display).toBe('block');
      expect(g.segs[1].top).toBeGreaterThanOrEqual(g.segs[0].bottom);
      expect(g.segs[2].top).toBeGreaterThanOrEqual(g.segs[1].bottom);
      expect(g.separators).toEqual(['none', 'none']);
    }
  });

  test(`R2 孤立行: ${width}pxで本文・見出し・フッターの最終行が4文字未満にならない`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', '文節とprettyはChromiumで検査');
    await openHome(page, width, height, { still: true });
    const items = await lineTexts(page, 'main p:not(.wizard-note), main li, main dd, main h2, main h3, footer p, footer a');
    expect(items.length).toBeGreaterThan(50);
    // 「聞く。」など全文が短い1行のラベルは孤立行ではない。折り返した要素は全件検査する。
    const wrapped = items.filter(item => item.lines.length > 1);
    expect(wrapped.length).toBeGreaterThan(10);
    for (const { text, lines } of wrapped) expect([...lines.at(-1)].length, `${text}: ${lines.join(' / ')}`).toBeGreaterThanOrEqual(4);
  });
}
