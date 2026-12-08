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
  // 初期状態はQ1のみ開いている（R6・設計12）。
  await expect(page.locator('.lp-faq__item[open]')).toHaveCount(1);
  await expect(page.locator('.lp-faq__item').first()).toHaveAttribute('open', '');
  await expect(page.locator('.lp-faq__item').nth(1)).not.toHaveAttribute('open', '');
  await first.focus();
  await page.keyboard.press('Tab'); await expect(second).toBeFocused();
  await page.keyboard.press('Shift+Tab'); await expect(first).toBeFocused();
  const focus = await first.evaluate(el => {
    const s = getComputedStyle(el); return { visible: el.matches(':focus-visible'), style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  expect(focus.visible).toBe(true); expect(focus.style).not.toBe('none'); expect(focus.width).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Enter'); await expect(page.locator('.lp-faq__item').first()).not.toHaveAttribute('open', '');
  await page.keyboard.press('Space'); await expect(page.locator('.lp-faq__item').first()).toHaveAttribute('open', '');
  // 入れ子の「ほかの質問も見る」もキーボードで開閉できる。
  const more = page.locator('.lpa-faq__more');
  const moreBtn = more.locator('> summary');
  await expect(more).not.toHaveAttribute('open', '');
  await moreBtn.focus();
  await page.keyboard.press('Enter'); await expect(more).toHaveAttribute('open', '');
  await page.keyboard.press('Space'); await expect(more).not.toHaveAttribute('open', '');
}
async function floating(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  await floatingCtaScenario(page);   // E5（lp-mobile.spec.mjs）と同じ手順。ヒーローの途中・主CTAが出た直後・相談欄を、CPU遅延でも確かめる
}

// E2: All consultation and draft CTAs stay on the LP; fixed headers must not cover anchor headings.
test('E2: 相談CTAとナビの着地', async ({ page }) => {
  await open(page, '&mo=off');
  await page.getByRole('link', { name: '無料で案を作る', exact: true }).click();
  await expect(page).toHaveURL(/#draft$/);
  await expect(page.locator('#contact-title')).toBeInViewport();
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await page.locator('#header').getByRole('link', { name: '相談だけする', exact: true }).click();
  await expect(page).toHaveURL(/#contact$/);
  await expect(page.locator('#contact-title')).toBeInViewport();
  await expect(page.locator('#quick-draft-note')).toBeHidden();
  const draftCtas = page.locator('a[data-lead="draft"]');
  const consultCtas = page.locator('a[data-lead="consult"]');
  expect(await draftCtas.count()).toBeGreaterThanOrEqual(4);
  expect(await consultCtas.count()).toBeGreaterThanOrEqual(4);
  for (const a of await draftCtas.all()) await expect(a).toHaveAttribute('href', '#draft');
  for (const a of await consultCtas.all()) await expect(a).toHaveAttribute('href', '#contact');
  for (const id of ['projects', 'compare', 'pricing', 'flow', 'faq']) {
    await page.locator(`.nav a[href="#${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect.poll(() => page.evaluate(id => {
      const y = document.querySelector(`#${id} h2`).getBoundingClientRect().top;
      return y >= document.querySelector('#header').getBoundingClientRect().bottom && y < innerHeight;
    }, id)).toBe(true);
  }
});

// E2b: 3本の紫帯とFVの入口から、無料案（#draft）と相談欄（#contact）へ着地する。
test('E2b: 3本の帯とFVの入口から無料案と相談欄へ着地する', async ({ page }) => {
  await open(page, '&mo=off');
  const bands = page.locator('.lpa-band');
  await expect(bands).toHaveCount(3);
  for (const [index, expectedHash, isDraft] of [[0, /#draft$/, true], [1, /#contact$/, false], [2, /#draft$/, true]]) {
    await bands.nth(index).locator('a.lpa-band__btn').click();
    await expect(page).toHaveURL(expectedHash);
    await expect(page.locator('#contact-title')).toBeInViewport();
    if (isDraft) {
      await expect(page.locator('#quick-draft-note')).toBeVisible();
      await expect(page.locator('#quick-notes')).toHaveValue(/^【無料のホームページ案の申し込み】/);
    } else {
      await expect(page.locator('#quick-draft-note')).toBeHidden();
    }
  }
  await page.locator('#top').getByRole('link', { name: '相談だけする', exact: true }).click();
  await expect(page).toHaveURL(/#contact$/);
  await expect(page.locator('#quick-draft-note')).toBeHidden();
});

// E3: Shared scripts must mount the quick form; an unconfigured receiver must keep static channels usable.
test('E3: かんたん相談が起動し、停止中も連絡先がある', async ({ page }) => {
  await open(page, '#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await expect(page.locator('#contact-quick')).toContainText('このPC');
  await page.route('**/api/runtime', route => route.fulfill({ json: { ready: false } }));
  await page.reload();
  await expect(page.locator('#quick-offline')).toBeVisible();
  await expect(page.locator('#quick-offline')).toContainText('停止中');
  await expect(page.locator('#quick-submit')).toBeDisabled();
  const channels = page.locator('.lp-channels a'); await expect(channels).toHaveCount(3);
  for (const a of await channels.all()) await expect(a).toBeVisible();
  await expect(channels.nth(0)).toHaveAttribute('href', /^mailto:.*\?subject=/);
  await expect(channels.nth(1)).toHaveAttribute('href', 'tel:08084777876');
  await expect(channels.nth(2)).toHaveAttribute('href', 'https://instagram.com/haranishi.lk');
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
  await expect(page.locator('#quick-submit')).toBeEnabled();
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

// ---- かんたん相談（R4・R5。必須3項目+ご相談内容が最初から見え、任意3項目は details に畳む） ----
async function openContact(page) {
  await open(page, '#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
}
async function fillQuick(page) {
  await page.locator('#quick-industry').selectOption('1');
  await page.locator('#quick-name').fill('Quick Name');
  await page.locator('#quick-email').fill('quick@example.invalid');
  await page.locator('#quick-consent').check();
}

// E11: 必須項目とご相談内容は最初から見え、任意欄を開くとご希望・会社名・リンクがある。「ご希望」はホームページ制作に絞った選択肢だけ。
test('E11: かんたん相談の項目が見え、ご希望はホームページ制作に関わる選択肢だけ', async ({ page }) => {
  await openContact(page);
  for (const id of ['name', 'email', 'industry', 'notes', 'consent']) await expect(page.locator(`#quick-${id}`), id).toBeVisible();
  await page.locator('.lpa-form-extra summary').click();
  for (const id of ['company', 'deliverable', 'links']) await expect(page.locator(`#quick-${id}`), id).toBeVisible();
  const options = await page.locator('#quick-deliverable option').evaluateAll(nodes => nodes.map(n => [n.value, n.textContent]));
  expect(options).toEqual([['6', '相談して決めたい（未定でOK）'], ['0', 'ホームページ（複数ページ）'], ['1', '1ページのLP'], ['2', '予約・問い合わせの仕組み'], ['5', '今あるサイトのリニューアル']]);
  await expect(page.locator('#quick-deliverable')).toHaveValue('6');
  await expect(page.locator('.lpa-form-note')).toHaveText('1分で送れます。返信は2営業日以内が目安です。');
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
  await page.locator('.lpa-form-extra summary').click();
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

// E13: 案の作成と相談を切り替えても入力は保たれ、見出し行だけが付いたり外れたりする。
test('E13: 無料案と相談を切り替えても入力は残る', async ({ page }) => {
  await openContact(page); await fillQuick(page);
  await page.locator('.lpa-band').first().locator('a.lpa-band__btn').click();
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await expect(page.locator('#quick-notes')).toHaveValue('【無料のホームページ案の申し込み】\n');
  await page.locator('#quick-notes').fill('【無料のホームページ案の申し込み】\n夕方にご連絡ください。');
  await page.locator('.lpa-band').nth(1).locator('a.lpa-band__btn').click();
  await expect(page.locator('#quick-draft-note')).toBeHidden();
  await expect(page.locator('#quick-notes')).toHaveValue('夕方にご連絡ください。');
  await expect(page.locator('#quick-name')).toHaveValue('Quick Name');
  await expect(page.locator('#quick-industry')).toHaveValue('1');
  await expect(page.locator('#quick-consent')).toBeChecked();
});

// E14: PCでは、左=見出し・連絡先3つ、右=フォーム。
test('E14: PCの相談欄は、左に見出しと連絡先、右にフォーム', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await openContact(page);
  const r = await page.evaluate(() => {
    const rect = s => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
    return { intro: rect('.lp-contact__intro'), channels: rect('.lp-channels'), quick: rect('#contact-quick'), over: document.documentElement.scrollWidth - innerWidth };
  });
  expect(r.over).toBeLessThanOrEqual(0);
  expect(r.intro.right).toBeLessThanOrEqual(r.quick.left); expect(r.channels.right).toBeLessThanOrEqual(r.quick.left);
  expect(r.intro.bottom).toBeLessThanOrEqual(r.channels.top);
});

// E16: 入力欄の例文（placeholder）は、文節で折る。
test('E16: かんたん相談の入力欄は、例文を文節で折る指定が効いている', async ({ page }) => {
  await openContact(page);
  await page.locator('.lpa-form-extra summary').click();
  for (const id of ['links', 'notes']) {
    const style = await page.locator(`#quick-${id}`).evaluate(el => { const s = getComputedStyle(el); return [s.wordBreak, s.lineBreak]; });
    expect(style, id).toEqual(['auto-phrase', 'strict']);
  }
});
