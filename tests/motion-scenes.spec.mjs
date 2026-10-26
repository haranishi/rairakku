// T3: 章の振り付け（R4・R9〜R11）。T4 の夜の舞台は別途追加する。
import { test, expect } from '@playwright/test';
import { lineTexts } from './pilotz-shared.mjs';
import { measureScroll } from './motion-shared.mjs';

const chromiumOnly = (browserName, why) => test.skip(browserName !== 'chromium', why);
const chapters = '#works, #services, #why, #pricing, #about, #contact';
const headings = '#works-title, #services-title, #why-title, #pricing-title, #about-title, #contact-title';
const amounts = ['¥50,000 〜', '¥300,000 〜', '¥500,000 〜'];
const files = ['index', 'works', 'services', 'about', 'blog', 'news', '404', 'legal', 'privacy', 'privacy-mozaiker', 'privacy-sonomama-code'];

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

// motion-engine.spec.mjs と同じ開き方・除外・待ち方。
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
const frames = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const scrollTo = (page, y) => page.evaluate(top => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, top); }, y);
const countTexts = page => page.locator('#pricing [data-mo-count]').allTextContents();

test('章: 属性の契約・2本の帯の位置・動画の構造を保つ', async ({ page }) => {
  await open(page);
  await expect(page.locator(headings)).toHaveCount(6);
  expect(await page.locator(headings).evaluateAll(els => els.every(el => el.matches('h2[data-mo-split="phrases"]')))).toBe(true);
  await expect(page.locator('#works .work-card[data-mo-spot]')).toHaveCount(4);
  await expect(page.locator('#works .work-card__media[data-mo-reveal="petal"][data-mo-view]')).toHaveCount(4);
  await expect(page.locator('#works video.work-demo[muted][loop][playsinline] source')).toHaveCount(2);
  await expect(page.locator('#services .service-row[data-mo-reveal]')).toHaveCount(3);
  expect(await page.locator('#why .why-card[data-mo-reveal="petal"][data-mo-spot]').evaluateAll(els => els.map(el => el.dataset.moDelay))).toEqual(['1', '2', '3', '4', '5', '6']);
  await expect(page.locator('#pricing .price-card[data-mo-tilt]')).toHaveCount(3);
  await expect(page.locator('#about .frame[data-mo-reveal="petal"]')).toHaveCount(1);
  expect(await page.locator('.profile > div').evaluateAll(els => els.map(el => el.dataset.moDelay))).toEqual(['1', '2', '3', '4', '5', '6']);
  expect(await page.locator('.chapter-band').evaluateAll(els => els.map(el => [el.previousElementSibling.id, el.nextElementSibling.id, el.getAttribute('aria-hidden'), Math.round(el.getBoundingClientRect().height)])))
    .toEqual([['services', 'why', 'true', 120], ['pricing', 'process', 'true', 120]]);
  expect(await page.locator('.chapter-band > .mo-marquee__track:first-child').allTextContents()).toEqual(['PlanBuildOperateGrow', '聞く。描く。届ける。咲かせる。']);
  await expect(page.locator('#wizard-start')).toHaveAttribute('data-mo-magnet', '');
});

for (const [width, limit] of [[390, 17779], [768, 15139], [1440, 13195]]) {
  test(`章: 全体スクロール後は全部出きる・全長と横幅の予算（${width}px）`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = await open(page);
    if (browserName === 'chromium') {
      await measureScroll(page); // T0 と同じ操作。性能の閾値は motion-perf の担当。
    } else {
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < total; y += 450) { await scrollTo(page, y); await page.waitForTimeout(40); }
      await frames(page);
    }
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('[data-mo-reveal], .reveal, [data-mo-split]')]
      .filter(el => !el.classList.contains('mo-in') || getComputedStyle(el).opacity !== '1').map(el => el.id || el.className)), { timeout: 4000 }).toEqual([]);
    await expect.poll(() => page.locator(`${headings.split(', ').join(' .mo-u, ')} .mo-u`).evaluateAll(els => els.every(el => getComputedStyle(el).opacity === '1')), { timeout: 4000 }).toBe(true);
    await expect.poll(() => countTexts(page), { timeout: 4000 }).toEqual(amounts);
    const shape = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth, vw: innerWidth }));
    expect(shape.h).toBeLessThanOrEqual(limit);
    expect(shape.w).toBeLessThanOrEqual(shape.vw);
    expect(errors).toEqual([]);
  });

  test(`章: 分割していない見出しと lineTexts・名前・高さが同じ（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    // エンジン既存テストと同じく、分割前の実物を正解にして分割し直す。
    await page.evaluate(sel => document.querySelectorAll(sel).forEach(el => window.LilacMotion.unsplit(el)), headings);
    const plain = await lineTexts(page, headings);
    const texts = await page.locator(headings).allTextContents();
    const heights = () => page.evaluate(sel => [...document.querySelectorAll(sel)].map(el => el.offsetHeight), chapters);
    const before = await heights();
    await page.evaluate(sel => document.querySelectorAll(sel).forEach(el => window.LilacMotion.split(el, 'phrases')), headings);
    expect(await lineTexts(page, headings)).toEqual(plain);
    expect(await page.locator(headings).allTextContents()).toEqual(texts);
    expect(await page.locator(headings).evaluateAll(els => els.map(el => el.getAttribute('aria-label')))).toEqual(texts);
    // 分割した箱は inline-block で、基線がピクセルに丸められるため、1行ごとに最大±1px（章全体で数px）ずれうる。行の数が変わるずれ（60px以上）を見張る。
    expect(Math.max(...(await heights()).map((h, i) => Math.abs(h - before[i]))), '章の高さの差（px）').toBeLessThanOrEqual(3);
    await page.evaluate(() => document.documentElement.classList.remove('mo'));
    await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
    expect(await lineTexts(page, headings)).toEqual(plain);
    // 分割した箱は inline-block で、基線がピクセルに丸められるため、1行ごとに最大±1px（章全体で数px）ずれうる。行の数が変わるずれ（60px以上）を見張る。
    expect(Math.max(...(await heights()).map((h, i) => Math.abs(h - before[i]))), '章の高さの差（px）').toBeLessThanOrEqual(3);
  });
}

test('章: .mo を外すだけで、reduced と同じ各章の高さに戻る', async ({ page }) => {
  await open(page);
  await page.evaluate(() => document.documentElement.classList.remove('mo'));
  await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
  const read = () => page.evaluate(sel => [...document.querySelectorAll(sel)].map(el => [el.id, el.offsetHeight]), chapters);
  const still = await read();
  await open(page, '&mo=reduced');
  expect(await read()).toEqual(still);
});

test('章: reduced では金額は最初から最終値・帯は複製も動きも無い', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  expect(await countTexts(page)).toEqual(amounts);
  await expect(page.locator('.chapter-band')).toHaveCount(2);
  await expect(page.locator('.chapter-band .mo-marquee__track')).toHaveCount(2);
  expect(await page.evaluate(() => document.getAnimations().filter(a => a.animationName === 'mo-marquee' && a.playState !== 'paused').length)).toBe(0);
  expect(await page.evaluate(sel => [...document.querySelectorAll(sel)].every(el => getComputedStyle(el).opacity === '1'), chapters)).toBe(true);
});

test('章: 実際の帯の速度はスクロールに反応し、上へ戻ると逆向き', async ({ page, browserName }) => {
  chromiumOnly(browserName, '再生速度は Chromium で測る');
  test.slow(); // 全体を並列で走らせると、描画が間引かれて rAF が遅れる（単独では4秒）
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const n = await page.locator('.chapter-band').count();
  for (let i = 0; i < n; i++) {
    await scrollTo(page, 0);
    await page.locator('.chapter-band').nth(i).evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForTimeout(300);
    const sample = dir => page.evaluate(([index, step]) => new Promise(done => {
      const rates = []; let n = 0;
      setTimeout(() => done(rates), 15000); // rAF が止まっても、評価を待ち続けない（足りない分は検査で落ちる）
      (function loop() {
        window.scrollBy(0, step);
        rates.push(document.querySelectorAll('.chapter-band')[index].querySelector('.mo-marquee__track').getAnimations()[0].playbackRate);
        if (++n < 30) requestAnimationFrame(loop); else done(rates);
      })();
    }), [i, dir * 40]);
    expect(Math.max(...await sample(1))).toBeGreaterThan(1);
    await expect.poll(() => page.locator('.chapter-band').nth(i).evaluate(el => el.querySelector('.mo-marquee__track').getAnimations()[0].playbackRate), { timeout: 4000 }).toBe(1);
    expect(Math.min(...await sample(-1))).toBeLessThan(0);
  }
});

test('章: 実物のスポット・傾き・磁石が反応し、傾きは6度以内', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'マウスは Desktop Chrome で確かめる');
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page);
  for (const selector of ['#why .why-card', '#pricing .price-card', '#pricing .pricing-cta a', '#wizard-start']) {
    const el = page.locator(selector).first();
    await el.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect.poll(() => el.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    // 出現の移動と傾きが落ち着いてから、固定した場所へポインタを置く。
    await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
    const b = await el.boundingBox();
    await page.mouse.move(10, 10);
    await page.mouse.move(b.x + b.width * .75, b.y + b.height * .4, { steps: 4 });
    const key = selector.includes('why') ? '--mx' : selector.includes('price-card') ? '--rx' : '--tx';
    await expect.poll(() => el.evaluate((node, name) => node.style.getPropertyValue(name), key)).not.toBe('');
    if (key === '--tx') await expect.poll(() => el.evaluate(node => Math.abs(parseFloat(node.style.getPropertyValue('--tx'))))).toBeGreaterThan(0);
    if (key === '--rx') {
      await expect.poll(() => el.evaluate(node => Math.abs(parseFloat(node.style.getPropertyValue('--ry'))))).toBeGreaterThan(0);
      const tilt = await el.evaluate(node => ['--rx', '--ry'].map(k => parseFloat(node.style.getPropertyValue(k))));
      tilt.forEach(v => expect(Math.abs(v)).toBeLessThanOrEqual(6));
    }
  }
  expect(errors).toEqual([]);
});

test('章: タッチではスポット・傾き・磁石の変数もカーソルも付かない', async ({ browser, baseURL, browserName }) => {
  chromiumOnly(browserName, 'タッチの文脈は Chromium で作る');
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.route(/^https:\/\//, route => route.abort());
  const page = await context.newPage();
  await open(page);
  for (const selector of ['#why .why-card', '#pricing .price-card', '#wizard-start']) {
    const el = page.locator(selector).first();
    await el.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect.poll(() => el.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
    const b = await el.boundingBox();
    await page.touchscreen.tap(b.x + b.width * .75, b.y + b.height * .4);
    await frames(page);
  }
  expect(await page.locator('[data-mo-spot], [data-mo-tilt], [data-mo-magnet]').evaluateAll(els => els.every(el => ['--mx', '--rx', '--tx'].every(k => el.style.getPropertyValue(k) === '')))).toBe(true);
  await expect(page.locator('.mo-cursor')).toHaveCount(0);
  await context.close();
});

// 全ページの共通フッター。法務リンクの44pxは既存のスマホの対象幅で確かめる。
for (const file of files) {
  test(`章: ${file} の夜のフッター・コントラスト・法務リンク・停止ボタン`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = await open(page, '', `${file}.html`);
    await page.locator('.site-footer').evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
    await expect(page.locator('.site-footer .mo-toggle')).toBeVisible();
    await expect(page.locator('.footer-bloom')).toHaveAttribute('aria-hidden', 'true');
    const result = await page.evaluate(() => {
      const footer = document.querySelector('.site-footer'), bg = [11, 8, 18];
      const lum = rgb => rgb.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0);
      const contrast = el => {
        const rgb = getComputedStyle(el).color.match(/[\d.]+/g).map(Number), alpha = rgb[3] ?? 1;
        const fg = rgb.slice(0, 3).map((v, i) => v * alpha + bg[i] * (1 - alpha));
        return (lum(fg) + .05) / (lum(bg) + .05);
      };
      return { bg: getComputedStyle(footer).backgroundColor,
        ratios: [...footer.querySelectorAll('.wordmark, p, h4, a, .footer-bottom > span, .mo-toggle')].map(el => [el.textContent.trim(), contrast(el)]),
        hits: [...footer.querySelectorAll('.footer-bottom .links a')].map(el => el.getBoundingClientRect().height),
        overflow: document.documentElement.scrollWidth - innerWidth };
    });
    expect(result.bg).toBe('rgb(11, 8, 18)');
    for (const [text, ratio] of result.ratios) expect(ratio, text).toBeGreaterThanOrEqual(4.5);
    expect(result.hits.length).toBe(file === '404' ? 0 : 2);
    result.hits.forEach(h => expect(h).toBeGreaterThanOrEqual(44));
    expect(result.overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}
