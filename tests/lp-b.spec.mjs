import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

async function open(page, file = 'lp-b.html') {
  await page.goto('/' + file + '?skip-loader');
  await expect(page.locator('#loader')).toHaveCount(0);
  await expect(page.locator('#draft-form')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`${width}×${height}の最初の画面に丸札・見出し・申込み欄が収まる`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const headerBottom = await page.locator('#header').evaluate(el => el.getBoundingClientRect().bottom);
    const hero = page.locator('.lp-hero__chips li, #top h1, #draft, .lp-draft__ribbon');
    await expect(hero).toHaveCount(6);
    for (const element of await hero.all()) {
      await expect(element).toBeVisible();
      const box = await element.boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(headerBottom);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}

for (const width of [320, 360, 390, 430, 768, 1280, 1920]) {
  test(`${width}pxで料金条件とFAQを開いても横にはみ出さない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await overflow()).toBe(0);
    await page.locator('#service details, #faq details').evaluateAll(nodes => nodes.forEach(el => { el.open = true; }));
    expect(await overflow()).toBe(0);
  });
}

// 本文の最小は13px。注記を含め、見えている文字を全部数える（追加CSSの13px下限が、どこかで漏れていないかの確認）。
for (const width of [390, 1280]) {
  test(`${width}pxで、見えている文字はすべて13px以上`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await page.locator('#service details, #faq details').evaluateAll(nodes => nodes.forEach(el => { el.open = true; }));
    const small = await page.evaluate(() => {
      const found = [];
      let checked = 0;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const label = node.nodeValue.trim();
        const el = node.parentElement;
        if (!label || el.closest('script, style, noscript, svg, option, [hidden], .sr-only')) continue;
        const style = getComputedStyle(el), box = el.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || !box.width || !box.height) continue;
        checked++;
        if (parseFloat(style.fontSize) < 13) found.push(`${style.fontSize} .${el.className || el.tagName} 「${label.slice(0, 16)}」`);
      }
      return { found, checked };
    });
    expect(small.checked).toBeGreaterThan(150);
    expect(small.found).toEqual([]);
  });
}

// 比較表は、スマホで見出しごと1画面に収める。詰める前は390pxで609px。端末の見える高さは、ブラウザの枠を除くと660px前後。
for (const [width, height, limit] of [[320, 640, 520], [360, 740, 480], [390, 844, 480], [430, 932, 480]]) {
  test(`${width}pxで、比較表は見出しから表の下端まで${limit}px以下（1画面に収まる）`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const span = await page.evaluate(() => {
      const head = document.querySelector('#compare-title').closest('header').getBoundingClientRect();
      return document.querySelector('.lp-compare').getBoundingClientRect().bottom - head.top;
    });
    expect(span).toBeGreaterThan(300);
    expect(span).toBeLessThanOrEqual(limit);
  });
}

test('390pxの全長が現行LP以下に収まる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  await page.goto('/lp.html?skip-loader');
  await expect(page.locator('#loader')).toHaveCount(0);
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  const currentHeight = await height();
  await open(page);
  await expect(page.locator('#wizard-start')).toBeEnabled();
  expect(await height()).toBeLessThanOrEqual(currentHeight);
});

test('キーボードで案を申し込み、相談フォームの名前欄まで進める', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let submissions = 0;
  await page.route('**/api/contact', route => { submissions++; return route.abort(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const tabTo = async selector => {
    for (let i = 0; i < 12; i++) {
      if (await page.locator(selector).evaluate(el => el === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    await expect(page.locator(selector)).toBeFocused();
  };
  await tabTo('#draft-form input[name="site"][value="0"]');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await tabTo('#draft-form input[value="予約・来店"]');
  await page.keyboard.press('Space');
  await tabTo('#draft-next');
  await page.keyboard.press('Enter');
  await tabTo('#draft-industry');
  // 選択欄の矢印キーは、macOSでは値を変えずに一覧を開く。キーボードで届くことだけ確かめ、値は selectOption で選ぶ（lp-draft.spec.mjs と同じ）。
  await page.locator('#draft-industry').selectOption('0');
  await tabTo('#draft-service');
  await page.keyboard.insertText('秋田のお店');
  await tabTo('#draft-form button[type="submit"]');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quick-name')).toBeFocused();
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await expect(page.locator('#quick-deliverable')).toHaveValue('1');
  await expect(page.locator('#quick-industry')).toHaveValue('0');
  await expect(page.locator('#quick-notes')).toHaveValue('【無料のホームページ案の申し込み】\n作りたいもの：LP（1ページ）\n実現したいこと：予約・来店\n商品・サービス：秋田のお店');
  expect(submissions).toBe(0);
  expect(errors).toEqual([]);
});

test('固定ボタンは申込み欄を過ぎると現れ、相談欄と先頭では隠れる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const fab = page.locator('.floating-cta');
  const scroll = y => page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), y);
  const bottom = await page.locator('.lp-draft-steps').evaluate(el => el.getBoundingClientRect().bottom + scrollY);
  await expect(fab).toHaveClass(/is-hidden/);
  await scroll(bottom - 100);
  await expect(fab).toHaveClass(/is-hidden/);
  await scroll(bottom + 40);
  await expect(fab).not.toHaveClass(/is-hidden/);
  await expect(fab).toBeVisible();
  await page.locator('#contact').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(fab).toHaveClass(/is-hidden/);
  await scroll(0);
  await expect(fab).toHaveClass(/is-hidden/);
});
