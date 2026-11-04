import { test, expect } from '@playwright/test';

// スマホ対応（2026-10）。iPhone 17（iOS 27 の Safari 実機相当）と Pixel 7 相当の点検で見つけた問題の、再発防止。
// 点検の記録: requirements/REQ-mobile-2026-10.md
const pages = ['start', 'lp', 'index', 'works', 'services', 'about', 'blog', 'news', 'legal', 'privacy', '404', 'mozaiker', 'sonomama-code', 'privacy-mozaiker', 'privacy-sonomama-code'];
const FONT_HOSTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

test.beforeEach(async ({ page }) => {
  // 外部への通信は遮断する（他の spec と同じ）。必要なテストだけ、応答の仕方を差し込む。
  await page.route(/^https:\/\//, route => route.abort());
});
async function phone(browser, baseURL, width, height, options = {}) {
  const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: true, isMobile: true, locale: 'ja-JP', ...options });
  await context.route(/^https:\/\//, route => route.abort());
  return { context, page: await context.newPage() };
}

// ---- 1. ローディング画面より前に、真っ白な画面を見せない --------------------------------------------------

for (const name of pages) {
  test(`${name}: Googleフォントの応答が来なくても、最初の描画は止まらない`, async ({ page }) => {
    // Googleフォントの定義CSSは約700KBある。描画を止める読み方だと、遅い回線で最初の描画が4.4秒遅れた（実測）。
    // 「描画の時刻の記録（FCP）」はエンジンごとに出方が違うので、画面が実際に更新されるか（アニメーションフレーム）で見る。
    // 変更前の書き方なら、Chromium・WebKitのどちらでも、ここは3秒たっても更新されない。
    await page.route(FONT_HOSTS, () => {}); // 応答しない（永遠に待たせる）
    await page.goto(`/${name}.html?skip-loader`, { waitUntil: 'commit', timeout: 8000 });
    const frame = await page.evaluate(() => Promise.race([
      new Promise(resolve => requestAnimationFrame(() => resolve('frame'))),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 3000)),
    ]));
    expect(frame, '画面が更新されない（描画が止まっている）').toBe('frame');
    // 最初の描画が済んだあとに、届き次第あたる <link> が差し込まれる。
    await expect(page.locator('link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]')).toHaveCount(1);
  });
}

test('ホーム: フォントが届かなくても、ローディング画面が出て、最後まで進んで閉じる', async ({ page }) => {
  await page.route(FONT_HOSTS, () => {});
  await page.goto('/index.html?show-loader', { waitUntil: 'domcontentloaded', timeout: 8000 });
  await expect(page.locator('#loader')).toBeVisible();
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 12_000 }); // 取れないフォントが load を止めても、時間で必ず閉じる
});

// ---- 2. 画面の端（iOS 26 の Safari が、最初の数コマだけ別の色や内容を描く）--------------------------------------

test('ホーム: ローディング中は、画面の端が暗く、ホームの内容は描かれない', async ({ page }) => {
  await page.goto('/index.html?loader-hold');
  const state = await page.evaluate(() => ({
    background: getComputedStyle(document.documentElement).backgroundColor,
    visibility: [...document.body.children].filter(el => el.id !== 'loader' && !/^(SCRIPT|STYLE|LINK|NOSCRIPT)$/.test(el.tagName)).map(el => getComputedStyle(el).visibility),
  }));
  expect(state.background).toBe('rgb(11, 8, 18)');
  expect(state.visibility.length).toBeGreaterThan(3);
  expect([...new Set(state.visibility)]).toEqual(['hidden']);
});

test('ホーム: 幕が上がり始めたら内容が見え、ローディングが消えたら背景も元に戻る', async ({ page }) => {
  await page.goto('/index.html?show-loader');
  await page.waitForFunction(() => document.body.classList.contains('is-loaded'), null, { timeout: 10_000 });
  // 浮きながら消えている最中（ローディングはまだDOMにある）でも、下の内容は見えている。
  expect(await page.evaluate(() => !!document.getElementById('loader') && getComputedStyle(document.querySelector('main')).visibility)).toBe('visible');
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 5000 });
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).not.toBe('rgb(11, 8, 18)');
});

test('ホーム: JavaScriptが動かなくても、4.6秒後には内容が見える（画面が隠れたままにならない）', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/index.html');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('main')).visibility), 'ローディングの間は隠れている').toBe('hidden');
  await page.waitForTimeout(4650);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('main')).visibility), '4.6秒で内容が見える').toBe('visible');
  await page.waitForTimeout(1150); // 安全装置のアニメーションが終わるまで（visibility は終わりで hidden になる）
  const after = await page.evaluate(() => ({ main: getComputedStyle(document.querySelector('main')).visibility, loader: getComputedStyle(document.getElementById('loader')).visibility }));
  expect(after).toEqual({ main: 'visible', loader: 'hidden' });
  await context.close();
});

// ---- 3. 固定ボタン（電話／無料で相談する）が、最初の画面で内容に重ならない -----------------------------------------

for (const [width, height] of [[390, 844], [360, 800], [412, 915], [320, 568]]) {
  test(`固定ボタン: ${width}×${height}の最初の画面では出ない（ヒーローのボタンが見えているか、まだ画面の下にある）`, async ({ browser, baseURL }) => {
    const { context, page } = await phone(browser, baseURL, width, height);
    await page.goto('/index.html?skip-loader');
    await expect(page.locator('.hero__cta .btn--primary')).toBeAttached();
    await expect(page.locator('.floating-cta')).toHaveClass(/is-hidden/);
    await context.close();
  });
}

test('固定ボタン: ヒーローのボタンを通り過ぎると現れ、お問い合わせ欄が見えている間は隠れる（320×568・390×844）', async ({ browser, baseURL }) => {
  for (const [width, height] of [[390, 844], [320, 568]]) {
    const { context, page } = await phone(browser, baseURL, width, height);
    await page.goto('/index.html?skip-loader');
    const fab = page.locator('.floating-cta');
    await expect(fab, `${width}: 最初の画面では出ない`).toHaveClass(/is-hidden/);
    await page.evaluate(() => document.getElementById('why').scrollIntoView());
    await expect(fab, `${width}: ヒーローを過ぎたら、相談への道が常に手元にある`).not.toHaveClass(/is-hidden/);
    await page.evaluate(() => document.getElementById('contact').scrollIntoView());
    await expect(fab, `${width}: お問い合わせ欄が見えている間は、重ならない`).toHaveClass(/is-hidden/);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(fab, `${width}: 先頭へ戻ると、また隠れる`).toHaveClass(/is-hidden/);
    await context.close();
  }
});

test('固定ボタン: スクロールが一気に飛んでも（アンカー移動や、再読み込み後の位置の復元と同じ）、位置から正しく出し入れされる（320×568）', async ({ browser, baseURL }) => {
  // IntersectionObserver は「見える／見えない」が切り替わったときしか知らせない。最初からヒーローのボタンが画面の下にある短い画面では、
  // 一気に飛び越すと状態が古いまま残り、通り過ぎても固定ボタンが出なかった（320×568で実測）。
  const { context, page } = await phone(browser, baseURL, 320, 568);
  await page.goto('/index.html?skip-loader');
  const fab = page.locator('.floating-cta');
  const jump = id => page.evaluate(id => window.scrollTo({ top: id === 'END' ? document.documentElement.scrollHeight : id === 'TOP' ? 0 : document.getElementById(id).getBoundingClientRect().top + scrollY - 20, behavior: 'instant' }), id);
  await expect(fab, '最初の画面では出ない').toHaveClass(/is-hidden/);
  await jump('why');     await expect(fab, '一気に飛んで、ヒーローのボタンを通り過ぎた').not.toHaveClass(/is-hidden/);
  await jump('contact'); await expect(fab, '飛んだ先がお問い合わせ欄').toHaveClass(/is-hidden/);
  await jump('END');     await expect(fab, '飛んだ先がフッター').not.toHaveClass(/is-hidden/);
  await jump('TOP');     await expect(fab, '先頭へ一気に戻った').toHaveClass(/is-hidden/);
  await jump('why');     await expect(fab, '途中の位置へ、もう一度飛んだ').not.toHaveClass(/is-hidden/);
  await context.close();
});

// ---- 3b. 「無料で相談する」から #contact へ、ぴったり着地する -----------------------------------------------------

test('ホーム: 紹介の肖像の枠は、遅延読み込みの画像が届く前から場所を確保している（届いても文書の高さが変わらない）', async ({ browser, baseURL }) => {
  // 左右 auto の余白で幅が中身まかせになり、画像が届くまで幅0・高さ0に潰れ、届いた瞬間にページが約435px伸びていた。
  for (const [width, height] of [[390, 844], [768, 1024]]) {
    const { context, page } = await phone(browser, baseURL, width, height);
    await page.goto('/index.html?skip-loader');
    const frame = await page.evaluate(() => document.querySelector('.about-portrait .frame').getBoundingClientRect().height);
    // 修正ラウンド2で肖像を幅240pxに小さくした（高さ300px）。見張るのは「潰れていない」こと（潰れると高さ0）。
    expect(frame, `${width}px: 肖像の枠が潰れている（高さ${frame}px）`).toBeGreaterThan(200);
    const settledHeight = async () => { // 文書の高さが、3回続けて同じになるまで待つ（読み込み直後は、まだ数pxずつ動く）
      let last = -1, same = 0;
      for (let i = 0; i < 40 && same < 3; i++) { await page.waitForTimeout(100); const h = await page.evaluate(() => document.documentElement.scrollHeight); same = h === last ? same + 1 : 0; last = h; }
      return last;
    };
    const before = await settledHeight();
    await page.evaluate(() => document.querySelector('.about-portrait').scrollIntoView({ behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelector('.about-portrait img').complete);
    const after = await settledHeight();
    expect(Math.abs(after - before), `${width}px: 画像が届いたら、文書の高さが ${before} → ${after}px に変わった`).toBeLessThanOrEqual(2);
    await context.close();
  }
});

test('ホーム: ヒーローの「無料で相談する」から移ると、お問い合わせ欄の見出しの位置に着地する（390×844）', async ({ browser, baseURL }) => {
  // 滑らかなスクロールの途中で、上のほうの遅延読み込みの画像が届いて高さが変わると、約435px手前で止まっていた。
  const { context, page } = await phone(browser, baseURL, 390, 844);
  await page.goto('/index.html?skip-loader');
  await page.locator('.hero__cta .btn--primary').click();
  let last = -1, same = 0;
  for (let i = 0; i < 60 && same < 5; i++) { // スクロールが止まるまで待つ
    await page.waitForTimeout(150);
    const y = await page.evaluate(() => Math.round(window.scrollY));
    same = y === last ? same + 1 : 0; last = y;
  }
  const top = await page.evaluate(() => document.getElementById('contact').getBoundingClientRect().top);
  expect(top, `お問い合わせ欄の上端が${Math.round(top)}pxに着地した（見出しの上、約96pxに止まるはず）`).toBeGreaterThanOrEqual(0);
  expect(top, `お問い合わせ欄の上端が${Math.round(top)}pxに着地した（手前で止まっている）`).toBeLessThanOrEqual(140);
  await context.close();
});

// ---- 4. 指で押せる大きさ（押せる領域が44px以上）-------------------------------------------------------------

const HIT = {
  index: ['.footer-bottom .links a', '.footer-col a', 'a.textlink'],
  works: ['.footer-bottom .links a', '.footer-col a', 'a.textlink'],
  about: ['.footer-bottom .links a', '.footer-col a'],
  privacy: ['.footer-bottom .links a', '.footer-col a'],
  'sonomama-code': ['.bar .st.store', '.cta2', '.sbtn'],
  mozaiker: ['.brand'],
};
for (const [name, selectors] of Object.entries(HIT)) {
  test(`${name}: スマホで指が届く大きさ（押せる領域が44px以上）`, async ({ browser, baseURL }) => {
    const { context, page } = await phone(browser, baseURL, 390, 844);
    await page.goto(`/${name}.html?skip-loader`);
    for (const selector of selectors) {
      const results = await page.evaluate(selector => [...document.querySelectorAll(selector)].filter(el => el.getBoundingClientRect().width > 0).map(el => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' }); // サイトは滑らかなスクロール（scroll-behavior: smooth）。終わる前に座標を測らない
        const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, dx = Math.min(21, r.width / 2 - 1);
        // 見えている四角の外側も含め、上下22px・左右22px（幅が狭ければその半分）の点を押したとき、このリンク自身に当たるか。
        const misses = [[cx, cy - 21], [cx, cy + 21], [cx - dx, cy], [cx + dx, cy]].filter(([x, y]) => { const hit = document.elementFromPoint(x, y); return !(hit && (el === hit || el.contains(hit))); }).length;
        return { text: (el.textContent || '').trim().slice(0, 20), misses };
      }), selector);
      expect(results.length, `${name}: ${selector} が見つかる`).toBeGreaterThan(0);
      for (const r of results) expect(r.misses, `${name}: ${selector}「${r.text}」の押せる領域が44px未満`).toBe(0);
    }
    await context.close();
  });
}

// ---- 5. 読める大きさの文字 ------------------------------------------------------------------------------

const FLOORS = {
  index: [['.brand small', 10.4], ['.tag', 11.5], ['.footer-brand .tagline', 11.5], ['.process-step h3 .en', 11.5], ['.contact-channels small', 11.5], ['.about-portrait .badge span', 11.5], ['.wizard-badge', 11.5]],
  about: [['.brand small', 10.4], ['.about-portrait .badge span', 11.5], ['.footer-brand .tagline', 11.5]],
  works: [['.tag', 11.5]],
  mozaiker: [['.store-status', 11], ['.visual-cap', 11], ['.release-chip', 11]],
};
for (const [name, floors] of Object.entries(FLOORS)) {
  test(`${name}: スマホで文字が小さすぎない（装飾の副題は10.4px、情報を持つラベルは11.5px以上）`, async ({ browser, baseURL }) => {
    const { context, page } = await phone(browser, baseURL, 390, 844);
    await page.goto(`/${name}.html?skip-loader`);
    for (const [selector, floor] of floors) {
      const sizes = await page.evaluate(selector => [...document.querySelectorAll(selector)].map(el => parseFloat(getComputedStyle(el).fontSize)), selector);
      expect(sizes.length, `${name}: ${selector} が見つかる`).toBeGreaterThan(0);
      for (const size of sizes) expect(size, `${name}: ${selector} が ${size}px`).toBeGreaterThanOrEqual(floor - 0.01);
    }
    await context.close();
  });
}

// ---- 6. PC・タブレットの寸法は、スマホ用の変更で動かない --------------------------------------------------------

test('PC・タブレット幅（761px以上）の文字と押せる領域の寸法は、変更前のまま', async ({ browser, baseURL }) => {
  const expected = { '.brand small': '8.96px', '.tag': '10.88px', '.footer-brand .tagline': '10.88px', '.process-step h3 .en': '10.88px', '.contact-channels small': '11.84px' /* 修正ラウンド2で、読める大きさに上げた（採点の指摘）。9.92px→.74rem */, '.about-portrait .badge span': '10.24px', '.wizard-badge': '10.4px' };
  const heights = { '.footer-col a': 37, '.footer-bottom .links a': 24, 'a.textlink': 30 };
  for (const width of [1440, 1024, 761]) {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 900 } });
    await context.route(/^https:\/\//, route => route.abort());
    const page = await context.newPage();
    await page.goto('/index.html?skip-loader');
    const actual = await page.evaluate(selectors => Object.fromEntries(selectors.map(s => { const el = document.querySelector(s); return [s, el && { size: getComputedStyle(el).fontSize, height: Math.round(el.getBoundingClientRect().height) }]; })), [...Object.keys(expected), ...Object.keys(heights)]);
    for (const [selector, size] of Object.entries(expected)) expect(actual[selector]?.size, `${width}px ${selector}`).toBe(size);
    for (const [selector, height] of Object.entries(heights)) expect(actual[selector]?.height, `${width}px ${selector} の高さ`).toBe(height);
    await context.close();
  }
});

// ---- 7. 語の途中で折れない -------------------------------------------------------------------------------------------

test('フッターの法務リンクは、320px幅でも語の途中で折れない（並びきらなければリンクごと次の行へ）', async ({ browser, baseURL }) => {
  // 320pxでは2つのリンクが並びきらず、「プライバシーポリシ/ー」「特定商取引法に基づく表/記」のように語の途中で折れていた。
  const { context, page } = await phone(browser, baseURL, 320, 568);
  await page.goto('/index.html?skip-loader');
  const links = await page.evaluate(() => [...document.querySelectorAll('.footer-bottom .links a')].map(a => {
    const range = document.createRange(); range.selectNodeContents(a);
    return { text: a.textContent.trim(), rows: new Set([...range.getClientRects()].map(r => Math.round(r.top))).size };
  }));
  expect(links.length).toBeGreaterThan(1);
  for (const link of links) expect(link.rows, `「${link.text}」が複数行に折れている`).toBe(1);
  await context.close();
});

test('見出しの折り返し: 「プライバシーポリシー」は、320・360pxでも「ー」だけの行や、「ー」で始まる行を作らない', async ({ browser, baseURL }) => {
  // Chromiumは360pxで「プライバシーポリシ/ー」、WebKitの balance は320pxで「プライバシ/ーポリシー」と折っていた。
  for (const [width, height] of [[320, 568], [360, 800]]) {
    const { context, page } = await phone(browser, baseURL, width, height);
    await page.goto('/privacy.html?skip-loader');
    const rows = await page.evaluate(() => {
      const h1 = document.querySelector('.page-hero h1'), tops = new Map();
      const walker = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (node.parentElement.closest('.en')) continue; // 英字の添え書き（Privacy）は別
        for (let i = 0; i < node.textContent.length; i++) {
          const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
          const box = range.getClientRects()[0]; if (!box) continue;
          const top = Math.round(box.top / 4) * 4; tops.set(top, (tops.get(top) || '') + node.textContent[i]);
        }
      }
      return [...tops.values()];
    });
    expect(rows.length, `${width}px`).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.replace(/[。、]/g, '').length, `${width}px: 1文字だけの行がある: ${rows.join(' / ')}`).toBeGreaterThan(1);
      expect(row, `${width}px: 「ー」で始まる行がある: ${rows.join(' / ')}`).not.toMatch(/^ー/);
    }
    await context.close();
  }
});

test('チェックリストの先頭のリンク・太字は、320px幅でも縦に潰れず、マークと本文の幅も保たれる', async ({ browser, baseURL }) => {
  // 項目が横並び（flex）だったため、先頭の「モザイカー」が幅39pxに潰れ、1文字ずつ縦に積まれていた。
  const { context, page } = await phone(browser, baseURL, 320, 568);
  for (const name of ['privacy', 'privacy-mozaiker']) {
    await page.goto(`/${name}.html?skip-loader`);
    const items = await page.evaluate(() => [...document.querySelectorAll('.prose ul.check li > a, .prose ul.check li > strong')].map(el => {
      const li = el.parentElement, range = document.createRange(); range.selectNodeContents(el);
      const rows = new Set([...range.getClientRects()].map(r => Math.round(r.top))).size;
      return { text: el.textContent.trim(), rows, width: Math.round(el.getBoundingClientRect().width), liWidth: Math.round(li.getBoundingClientRect().width) };
    }));
    expect(items.length, `${name}: 対象の項目が見つかる`).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.rows, `${name}:「${item.text}」が${item.rows}行に折れている（幅${item.width}px）`).toBe(1);
      expect(item.width, `${name}:「${item.text}」の幅が狭すぎる`).toBeGreaterThan(item.text.length * 10);
    }
  }
  await context.close();
});
