import { test, expect } from '@playwright/test';
import { floatingCtaScenario } from './lp-shared.mjs';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route(/^https:\/\//, route => route.abort());
});
async function open(page, query = '') {
  await page.goto(`/lp.html?skip-loader${query}`);
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}
async function faqKeyboard(page) {
  const summaries = page.locator('.lp-faq__item summary');
  const first = summaries.nth(0), second = summaries.nth(1);
  await expect(page.locator('.lp-faq__item[open]')).toHaveCount(0);
  await first.focus();
  await page.keyboard.press('Tab'); await expect(second).toBeFocused();
  await page.keyboard.press('Shift+Tab'); await expect(first).toBeFocused();
  const focus = await first.evaluate(el => {
    const s = getComputedStyle(el); return { visible: el.matches(':focus-visible'), style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  expect(focus.visible).toBe(true); expect(focus.style).not.toBe('none'); expect(focus.width).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Enter'); await expect(page.locator('.lp-faq__item').first()).toHaveAttribute('open', '');
  await page.keyboard.press('Space'); await expect(page.locator('.lp-faq__item').first()).not.toHaveAttribute('open', '');
}
async function floating(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  await floatingCtaScenario(page);   // E5（lp-mobile.spec.mjs）と同じ手順。ヒーローの途中・主CTAが出た直後・相談欄を、CPU遅延でも確かめる
}

// E2: All consultation CTAs stay on the LP; fixed headers can otherwise cover anchor headings.
test('E2: 相談CTAとナビの着地', async ({ page }) => {
  await open(page, '&mo=off');
  await page.getByRole('link', { name: '無料で案を作る', exact: true }).click();
  await expect(page).toHaveURL(/#draft$/);
  await expect(page.locator('#draft-title')).toBeInViewport();
  const ctas = page.locator('a.btn, a.lp-circle-link').filter({ hasText: /相談/ });
  expect(await ctas.count()).toBeGreaterThanOrEqual(3);
  for (const a of await ctas.all()) await expect(a).toHaveAttribute('href', '#contact');
  for (const section of ['#solution', '#compare']) {
    await page.locator(section).getByRole('link', { name: /ホームページ案を\s*無料で\s*作る/ }).click();
    await expect(page).toHaveURL(/#draft$/);
    await expect(page.locator('#draft-title')).toBeInViewport();
    await page.locator(section).getByRole('link', { name: '相談だけする' }).click();
    await expect(page).toHaveURL(/#contact$/);
  }
  for (const id of ['projects', 'pricing', 'compare', 'faq']) {
    await page.locator(`.nav a[href="#${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect.poll(() => page.evaluate(id => {
      const y = document.querySelector(`#${id} h2`).getBoundingClientRect().top;
      return y >= document.querySelector('#header').getBoundingClientRect().bottom && y < innerHeight;
    }, id)).toBe(true);
  }
});

// E2b: 公開までの流れ（#flow）と乗り換えの案内（#switch）の入口からも、無料案と相談欄に着地する。
// 折り返しの目印（<wbr>）が読み上げ名に空白として入るため、リンク名は空白を許して照合する。
for (const [section, consult] of [['#flow', /相談\s*だけ\s*する/], ['#switch', /乗り換えの\s*相談を\s*する/]]) {
  test(`E2b: ${section}の入口から無料案と相談欄へ着地する`, async ({ page }) => {
    await open(page, '&mo=off');
    await page.locator(section).getByRole('link', { name: /ホームページ案を\s*無料で\s*作る/ }).click();
    await expect(page).toHaveURL(/#draft$/);
    await expect(page.locator('#draft-title')).toBeInViewport();
    await page.locator(section).getByRole('link', { name: consult }).click();
    await expect(page).toHaveURL(/#contact$/);
    await expect(page.locator('#contact-title')).toBeInViewport();
  });
}

// E3: Shared scripts must mount and start the memo; an unconfigured receiver must keep static channels usable.
test('E3: 相談メモを開始できる・停止中も連絡先がある', async ({ page }) => {
  await open(page, '#contact');
  await expect(page.locator('#wizard-start')).toBeEnabled();
  await expect(page.locator('#contact-form')).toContainText('ローカル確認用');
  await page.locator('#wizard-start').click();
  await expect(page.locator('input[name="intent"]')).toHaveCount(3);
  await page.route('**/api/runtime', route => route.fulfill({ json: { ready: false } }));
  // 同じURL（ハッシュだけ）への goto は再読み込みにならず、開始済みの相談メモが残る。再読み込みで、止まっている状態を作り直す。
  await page.reload();
  await expect(page.locator('#contact-form')).toContainText('停止中');
  const channels = page.locator('.lp-channels a'); await expect(channels).toHaveCount(3);
  for (const a of await channels.all()) await expect(a).toBeVisible();
  await expect(channels.nth(0)).toHaveAttribute('href', /^mailto:.*\?subject=/);
  await expect(channels.nth(1)).toHaveAttribute('href', 'tel:08084777876');
  await expect(channels.nth(2)).toHaveAttribute('href', 'https://instagram.com/haranishi.lk');
  await expect(page.locator('#wizard-start')).toBeEnabled();
  await page.locator('#wizard-start').click();
  await expect(page.locator('input[name="intent"]')).toHaveCount(3);
});

// E4: Native details must retain keyboard operation and a visible focus indicator after styling.
test('E4: FAQのTab・Enter・Spaceとフォーカス', async ({ page }) => {
  await open(page); await faqKeyboard(page);
});

// E7: Blocked external fonts are expected; local resource failures and script exceptions must still fail.
test('E7: 外部通信遮断でページエラー・想定外consoleエラーなし', async ({ page }) => {
  const errors = [];
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (/^Failed to load resource/.test(m.text()) && /^https:\/\//.test(m.location().url || '')) return;
    errors.push(m.text());
  });
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await expect(page.locator('#wizard-start')).toBeEnabled();
  // 固定の待ちは使わない（遅い環境で後から出るエラーを取りこぼす）。段階スクロールで遅延画像と出現を全部動かし、その間のエラーを集める。
  // networkidle も使わない: site-events.js の計測（POST /api/events・keepalive）がホームでも完了せず、待ちが終わらない。
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 700) {
    await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), y);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  await page.evaluate(() => Promise.all([...document.images].map(img => img.decode().catch(() => {}))));
  expect(errors).toEqual([]);
});

// E9: A placeholder or wrong share-image size can look fine in HTML yet fail actual link previews.
test('E9: OGP画像は配信される1200×630のPNG', async ({ page, request }) => {
  await open(page);
  const url = await page.locator('meta[property="og:image"]').getAttribute('content');
  const response = await request.get(new URL(url).pathname);
  expect(response.ok()).toBe(true); expect(response.headers()['content-type']).toContain('image/png');
  const bytes = await response.body();
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.readUInt32BE(16)).toBe(1200); expect(bytes.readUInt32BE(20)).toBe(630);
});

// E10: Timing bugs in focus and scroll updates can remain hidden on a fast CPU.
test('E10: CPU4倍遅延でもFAQと固定CTAが動く', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP CPU throttling is Chromium only');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await open(page); await faqKeyboard(page); await floating(page);
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await cdp.detach();
  }
});

// ---- かんたん相談（2026-10-30。ホームに入った短いフォームを、LPの相談欄にも置いた） ----
async function openContact(page) {
  await open(page, '#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  // 相談メモの入口は、接続の確認が済んでから描き直される。その前に押すと空振りする（負荷が高いときだけ起きる）。
  await expect(page.locator('#wizard-start')).toBeEnabled();
}
async function fillQuick(page) {
  await page.locator('#quick-industry').selectOption('1');
  await page.locator('#quick-name').fill('Quick Name');
  await page.locator('#quick-email').fill('quick@example.invalid');
  await page.locator('#quick-consent').check();
}

// E11: 項目は最初から見える。LPはホームページ制作に絞った訴求なので、「ご希望」にWebアプリ・自動化の選択肢を出さない（D2）。
test('E11: かんたん相談の項目が見え、ご希望はホームページ制作に関わる選択肢だけ', async ({ page }) => {
  await openContact(page);
  for (const id of ['company', 'industry', 'deliverable', 'name', 'email', 'links', 'notes', 'consent']) await expect(page.locator(`#quick-${id}`), id).toBeVisible();
  const options = await page.locator('#quick-deliverable option').evaluateAll(nodes => nodes.map(n => [n.value, n.textContent]));
  expect(options).toEqual([['6', '相談して決めたい（未定でOK）'], ['0', 'ホームページ（複数ページ）'], ['1', '1ページのLP'], ['2', '予約・問い合わせの仕組み'], ['5', '今あるサイトのリニューアル']]);
  await expect(page.locator('#quick-deliverable')).toHaveValue('6');
  await expect(page.locator('.quick-assure li')).toHaveText(['相談・お見積もり無料', '2営業日以内に返信', 'しつこい営業なし']);
});

// E12: 送信の中身（入口・答え・同意）と、計測（page=lp・開始1回と完了だけ・入力を含めない）。受付は差し替えて、ローカルの保存先を汚さない。
test('E12: かんたん相談を送ると受付が表示され、計測は page=lp で2件だけ', async ({ page }) => {
  const events = []; let sent = null;
  await page.route('**/api/events', route => { events.push(route.request().postDataJSON()); return route.fulfill({ json: { recorded: true, mode: 'local' } }); });
  await page.route('**/api/contact', route => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { received: true, mode: 'local', id: sent.id } });
  });
  await openContact(page); await fillQuick(page);
  await page.locator('#quick-company').fill('計測に載せない名前');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  await expect(page.locator('#quick-receipt')).toContainText('受付番号');
  expect(sent.form).toBe('quick'); expect(sent.consent).toBe(true); expect(sent.website).toBe('');
  expect(sent.answers).toEqual({ industry: 1, deliverable: 6 });
  expect(sent.contact).toMatchObject({ name: 'Quick Name', email: 'quick@example.invalid' });
  await expect.poll(() => events.filter(e => e.event.startsWith('quick_')).length).toBe(2);
  expect(events.filter(e => e.event.startsWith('quick_'))).toEqual([{ event: 'quick_start', page: 'lp' }, { event: 'quick_success', page: 'lp' }]);
});

// E13: 相談メモを始めるとフォームは隠れ、閉じると入力が戻る。この切り替えは、相談欄の囲み（.contact-main）がある前提のCSSで決まる。
test('E13: 相談メモを始めるとフォームが隠れ、閉じると入力が戻る', async ({ page }) => {
  await openContact(page); await fillQuick(page);
  await page.locator('#wizard-start').click();
  await expect(page.locator('#contact-wizard')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#contact-quick')).toBeHidden();
  await page.locator('#wizard-exit').click();
  await expect(page.locator('#contact-quick')).toBeVisible();
  await expect(page.locator('#quick-name')).toHaveValue('Quick Name');
  await expect(page.locator('#quick-industry')).toHaveValue('1');
  await expect(page.locator('#quick-consent')).toBeChecked();
});

// E14: PCでは、左=見出し・連絡先、右=フォーム→相談メモ。連絡先3枚が左の列に縦に並ぶ。
test('E14: PCの相談欄は、左に見出しと連絡先、右にフォームと相談メモ', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await openContact(page);
  const r = await page.evaluate(() => {
    const rect = s => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
    return { intro: rect('.lp-contact__intro'), channels: rect('.lp-channels'), quick: rect('#contact-quick'), wizard: rect('#contact-wizard'), over: document.documentElement.scrollWidth - innerWidth };
  });
  expect(r.over).toBeLessThanOrEqual(0);
  expect(r.intro.right).toBeLessThanOrEqual(r.quick.left); expect(r.channels.right).toBeLessThanOrEqual(r.quick.left);
  expect(r.intro.bottom).toBeLessThanOrEqual(r.channels.top);
  expect(r.quick.bottom).toBeLessThanOrEqual(r.wizard.top);
});

// E16: 入力欄の例文（placeholder）は、文節で折る。語の途中で割れていた（採点 第3周: SPで「Googleマ／ップ」と、2行目が小さい「ッ」で始まった）。
// placeholder の折り位置は DOM から測れないので、効いていてほしい指定（word-break: auto-phrase・line-break: strict）が効いているかを確かめる。
test('E16: かんたん相談の入力欄は、例文を文節で折る指定が効いている', async ({ page }) => {
  await openContact(page);
  for (const id of ['links', 'notes']) {
    const style = await page.locator(`#quick-${id}`).evaluate(el => { const s = getComputedStyle(el); return [s.wordBreak, s.lineBreak]; });
    expect(style, id).toEqual(['auto-phrase', 'strict']);
  }
});
