import { test, expect } from '@playwright/test';

// Browser execution is delegated to the parent; no real contact or external requests.
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'local', mail: false } }));
});
async function open(page) {
  await page.goto('/start');
  await expect(page.locator('#quick-submit')).toBeEnabled();
}
async function fill(page) {
  await page.getByLabel('飲食・カフェ', { exact: true }).check();
  await page.locator('#quick-name').fill('確認用の名前');
  await page.locator('#quick-email').fill('start@example.invalid');
  await page.locator('#quick-consent').check();
}

test('悩みを選ぶ・外すと相談欄も更新され、選び直しはProblemに戻る', async ({ page }) => {
  await open(page);
  await expect(page.locator('#start-selected')).toBeHidden();
  const n01 = page.locator('[data-need-id="n01"]'), n03 = page.locator('[data-need-id="n03"]');
  await n01.click(); await n03.click();
  await expect(n01).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#start-selected-chips li')).toHaveText(['新しいお客さんが増えない', 'ホームページが古い・スマホで見づらい']);
  await page.getByRole('link', { name: '選び直す' }).click();
  await expect(page).toHaveURL(/#problem$/);
  await n01.click(); await n03.click();
  await expect(page.locator('#start-selected')).toBeHidden();
});

test('任意欄を開くと＋が回り、閉じると戻る', async ({ page }) => {
  await open(page);
  const plus = page.locator('.start-plus');
  const summary = page.locator('.start-optional summary');
  await expect(plus).toHaveCSS('transform', 'none');
  await summary.click();
  await expect(page.locator('.start-optional')).toHaveAttribute('open');
  await expect(plus).not.toHaveCSS('transform', 'none');
  await summary.click();
  await expect(plus).toHaveCSS('transform', 'none');
});

test('悩みとフォームの選択色は同じライラックで金ではない', async ({ page }) => {
  await open(page);
  const problem = page.locator('[data-need-id="n01"]');
  await problem.click();
  await expect(problem).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('飲食・カフェ', { exact: true }).check();
  const colors = await problem.evaluate(el => {
    const css = getComputedStyle(el);
    // Normalize token and computed colors without adding inline styles under CSP.
    const context = document.createElement('canvas').getContext('2d');
    const color = value => { context.fillStyle = value.trim(); return context.fillStyle; };
    return {
      problem: color(css.borderColor),
      chip: color(getComputedStyle(document.querySelector('#quick-industry input:checked + span')).borderColor),
      lilac: color(css.getPropertyValue('--lilac-d')),
      gold: color(css.getPropertyValue('--gold-ink')),
    };
  });
  expect(colors.problem).toBe(colors.lilac);
  expect(colors.problem).toBe(colors.chip);
  expect(colors.problem).not.toBe(colors.gold);
});

test('業種・名前・メール・同意を検証し、必須項目の修正で復帰する', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/contact', route => { requests++; return route.abort(); });
  await open(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-industry-error')).toContainText('業種を選んでください');
  await expect(page.locator('#quick-name-error')).toContainText('お名前を入力してください');
  await expect(page.locator('#quick-email-error')).not.toBeEmpty();
  await expect(page.locator('#quick-consent-error')).not.toBeEmpty();
  await fill(page);
  await page.getByLabel('美容・サロン', { exact: true }).check();
  await expect(page.getByLabel('飲食・カフェ', { exact: true })).not.toBeChecked();
  await page.locator('#quick-email').fill('invalid');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-email')).toHaveAttribute('aria-invalid', 'true');
  expect(requests).toBe(0);
});

test('悩み・時期・ひとことをquick APIに送り、受付確認後に完了する', async ({ page }) => {
  let body;
  await page.route('**/api/contact', route => {
    body = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { received: true, mode: 'local', id: body.id } });
  });
  await open(page);
  await page.locator('[data-need-id="n04"]').click();
  await fill(page);
  await page.locator('.start-optional summary').click();
  await page.getByLabel('3か月以内', { exact: true }).check();
  await page.locator('#quick-notes').fill('今のお店を紹介したい');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(body.form).toBe('quick'); expect(body.consent).toBe(true);
  expect(body.answers).toEqual({ industry: 0, deliverable: 6 });
  expect(body.contact.notes).toBe('選んだ悩み：SNSだけでは、お店のことが伝わらない\n希望の時期：3か月以内\nひとこと：今のお店を紹介したい');
  await page.locator('#quick-reset').click();
  await expect(page.locator('#start-selected')).toBeHidden();
  await expect(page.locator('.start-optional')).not.toHaveAttribute('open');
});

test('受付停止時は代替連絡先と再確認を表示する', async ({ page }) => {
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'cloud', ready: false } }));
  await page.goto('/start');
  await expect(page.locator('#quick-offline')).toBeVisible();
  await expect(page.locator('#quick-stopped')).toBeVisible();
  await expect(page.locator('#quick-unreachable')).toBeHidden();
  await expect(page.locator('#quick-submit')).toHaveText('現在、フォームの送信を停止しています');
  await expect(page.locator('#quick-submit')).toBeDisabled();
  for (const href of ['mailto:lilac.webstudio00@gmail.com', 'tel:08084777876', 'https://instagram.com/haranishi.lk']) await expect(page.locator(`.start-contact-links a[href="${href}"]`)).toBeVisible();
});

test('受付につながらないだけなら「停止中」と出さず、押せばやり直せる', async ({ page }) => {
  await page.route('**/api/runtime', route => route.abort());
  await page.goto('/start');
  await expect(page.locator('#quick-unreachable')).toBeVisible();
  await expect(page.locator('#quick-stopped')).toBeHidden();
  await expect(page.locator('#quick-submit')).toHaveText('受付に接続できませんでした');
  await expect(page.locator('#quick-submit')).toBeDisabled();
  await page.locator('#quick-name').fill('待つ間に入力');
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'local', mail: false } }));
  await page.locator('#quick-reconnect').click();
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await expect(page.locator('#quick-offline')).toBeHidden();
  await expect(page.locator('#quick-name')).toHaveValue('待つ間に入力');
});

test('返事が遅いだけなら待ち、届いたら送れる', async ({ page }) => {
  let answer; const answered = new Promise(resolve => { answer = resolve; });
  await page.route('**/api/runtime', async route => { await answered; await route.fulfill({ json: { mode: 'local', mail: false } }); });
  await page.goto('/start');
  await expect(page.locator('#quick-submit')).toHaveText('通信に時間がかかっています…');
  await expect(page.locator('#quick-offline')).toBeHidden();
  answer();
  await expect(page.locator('#quick-submit')).toBeEnabled();
});

for (const width of [320, 360, 390, 768, 1440]) {
  test(`${width}pxで横にはみ出さず、ローディングなしで本文が見える`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('#loader')).toHaveCount(0);
    await page.locator('[data-need-id="n05"]').click();
    await page.locator('.start-optional summary').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const small = await page.locator('button, input:not([hidden]), .start-chip-options label, summary').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length && !n.closest('[hidden]') && n.id !== 'quick-consent' && n.getBoundingClientRect().height < 44).map(n => n.id || n.outerHTML.slice(0, 80)));
    expect(small).toEqual([]);
  });
}

async function cloud(page) {
  await page.route('**/api/runtime', route => route.fulfill({ json: {
    mode: 'cloud', ready: true, mail: true, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud',
  } }));
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'application/javascript', body: `
    window.startRenders = 0;
    window.turnstile = {
      render: function (node, options) { window.startChallenge = options; return ++window.startRenders; },
      remove: function () {}
    };
  ` }));
  await page.goto('/start');
  await expect(page.locator('#quick-submit')).toHaveText('入力を始めると押せます');
  await expect(page.locator('#quick-submit')).toBeDisabled();
  await expect(page.locator('#quick-submit')).toHaveAttribute('aria-describedby', 'quick-hint');
  await fill(page);
  await expect(page.locator('#quick-submit')).toHaveText('安全確認中…');
  await expect.poll(() => page.evaluate(() => !!window.startChallenge)).toBe(true);
}

test('Turnstile完了まで送れず、ポリシー版とトークンを添えてクラウド受付する', async ({ page }) => {
  let body;
  await page.route('**/api/contact', async route => { 
    await expect(page.locator('#quick-submit')).toHaveText('送信しています…');
    body = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await cloud(page);
  await expect(page.locator('#quick-submit')).toBeDisabled();
  await page.evaluate(() => window.startChallenge.callback('fixture-token'));
  await expect(page.locator('#quick-submit')).toHaveText('無料で相談する');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done-mail')).toBeVisible();
  expect(body.policyVersion).toBe('2026-09-17-cloud'); expect(body.turnstileToken).toBe('fixture-token');
});

for (const [code, copy] of [[403, '安全確認ができませんでした'], [409, '同じ受付番号'], [422, '各項目を確認'], [429, '1分ほど待って']]) {
  test(`${code}エラーで入力を残し、安全確認をやり直せる`, async ({ page }) => {
    await page.route('**/api/contact', route => route.fulfill({ status: code, json: {} }));
    await cloud(page);
    await page.evaluate(() => window.startChallenge.callback('fixture-token'));
    await page.locator('#quick-submit').click();
    await expect(page.locator('#quick-error')).toContainText(copy);
    await expect(page.locator('#quick-name')).toHaveValue('確認用の名前');
    await expect(page.locator('#quick-submit')).toBeDisabled();
    await expect(page.locator('#quick-submit')).toHaveText('安全確認中…');
    await expect.poll(() => page.evaluate(() => window.startRenders)).toBe(2);
    await page.evaluate(() => window.startChallenge.callback('fixture-retry'));
    await expect(page.locator('#quick-submit')).toBeEnabled();
    await expect(page.locator('#quick-submit')).toHaveText('もう一度、相談を送信する');
  });
}

test('need_selectとquickイベントはpage=startで、個人情報や文章を送らない', async ({ page }) => {
  const events = [];
  await page.route('**/api/events', route => { events.push(route.request().postDataJSON()); return route.fulfill({ json: { recorded: true } }); });
  await page.route('**/api/contact', route => route.fulfill({ json: { received: true, mode: 'local', id: route.request().postDataJSON().id } }));
  await open(page);
  await page.locator('[data-need-id="n01"]').click();
  await fill(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  await expect.poll(() => events.filter(e => e.event === 'quick_success').length).toBe(1);
  expect(events.filter(e => e.event !== 'page_view')).toEqual([
    { event: 'need_select', page: 'start', need_id: 'n01', need_kind: 'latent' },
    { event: 'quick_start', page: 'start' }, { event: 'quick_success', page: 'start' },
  ]);
});

test('同意と常時表示の必須見出し、Problemの注記と相談リンク', async ({ page }) => {
  await open(page);
  for (const [id, name, placeholder] of [['quick-name', 'お名前（必須）', '例）山田 太郎'], ['quick-email', 'メールアドレス（必須）', '例）you@example.com']]) {
    await expect(page.locator(`label[for="${id}"]`)).toBeVisible();
    await expect(page.locator(`label[for="${id}"]`)).toHaveText(name);
    await expect(page.getByLabel(name, { exact: true })).toHaveAttribute('placeholder', placeholder);
  }
  expect(await page.locator('.wizard-consent').evaluate(el => !!(el.compareDocumentPosition(document.getElementById('quick-submit')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(page.locator('#problem .start-title .start-note')).toHaveText('当てはまるものを選ぶと、相談にそのまま引き継がれます。');
  await expect(page.locator('.start-problems')).toHaveAttribute('aria-labelledby', 'start-problem-heading');
  await expect(page.locator('.start-problems > a')).toHaveText('無料で相談する');
  await expect(page.locator('.start-problems > a')).toHaveAttribute('href', '#contact');
});

test('1440pxでFlowの札がカード下端から同じ距離にそろう', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.evaluate(() => document.fonts.ready);
  const gaps = await page.locator('.start-step').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().bottom - card.querySelector('.start-phase').getBoundingClientRect().bottom));
  expect(gaps).toHaveLength(4);
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
});

test('390pxでFlowの点線はカード幅に収まる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const line = await page.locator('.start-step:nth-child(3)').evaluate(el => {
    const css = getComputedStyle(el, '::before');
    return { left: parseFloat(css.left), right: parseFloat(css.right), width: parseFloat(css.width), card: el.getBoundingClientRect().width };
  });
  expect(line.left).toBe(0); expect(line.right).toBe(0);
  expect(line.width).toBeGreaterThan(0); expect(line.width).toBeLessThanOrEqual(line.card);
});

for (const width of [390, 1440]) {
  test(`${width}pxでヘッダーがstickyで残り、アンカー見出しを隠さない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.start-header')).toHaveCSS('position', 'sticky');
    await page.evaluate(() => scrollTo(0, 1500));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(1500);
    expect(await page.locator('.start-header').evaluate(el => el.getBoundingClientRect().top)).toBe(0);
    for (const id of ['problem', 'price', 'contact', 'start-works']) {
      await page.evaluate(id => document.getElementById(id).scrollIntoView(), id);
      const landing = await page.evaluate(id => ({ top: document.querySelector(`#${id} h2`).getBoundingClientRect().top, header: document.querySelector('.start-header').getBoundingClientRect().bottom }), id);
      expect(landing.top).toBeGreaterThanOrEqual(landing.header + 8);
    }
  });
}


test('安全確認の失敗・期限切れをボタンで伝え、やり直し後に送信できる', async ({ page }) => {
  await cloud(page);
  for (const callback of ['error-callback', 'expired-callback']) {
    await page.evaluate(() => window.startChallenge.callback('valid-token'));
    await expect(page.locator('#quick-submit')).toHaveText('無料で相談する');
    await page.evaluate(name => window.startChallenge[name](), callback);
    await expect(page.locator('#quick-challenge-retry')).toBeVisible();
    await expect(page.locator('#quick-submit')).toHaveText('安全確認をやり直してください');
    await expect(page.locator('#quick-submit')).toBeDisabled();
    await page.locator('#quick-challenge-retry').click();
    await expect(page.locator('#quick-submit')).toHaveText('安全確認中…');
    await expect(page.locator('#quick-challenge-retry')).toBeHidden();
  }
  await page.evaluate(() => window.startChallenge.callback('valid-token'));
  await expect(page.locator('#quick-submit')).toHaveText('無料で相談する');
  await expect(page.locator('#quick-submit')).toBeEnabled();
});

test('安全確認スクリプトを読み込めないときもやり直しを案内する', async ({ page }) => {
  await page.route('**/api/runtime', route => route.fulfill({ json: {
    mode: 'cloud', ready: true, mail: true, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud',
  } }));
  await page.goto('/start');
  await expect(page.locator('#quick-submit')).toHaveText('入力を始めると押せます');
  await page.locator('#quick-name').focus();
  await expect(page.locator('#quick-challenge-retry')).toBeVisible();
  await expect(page.locator('#quick-submit')).toHaveText('安全確認をやり直してください');
  await expect(page.locator('#quick-submit')).toBeDisabled();
});

for (const width of [320, 360, 375, 390, 414, 600, 768, 1024, 1280, 1440]) {
  test(`${width}pxで本文とフッターの最終行が3文字以下に孤立しない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // 実フォント（Noto Sans JP）で測る。通信できない環境では、代替フォントで折り返しが変わるため、検査しない。
    await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.continue());
    await open(page);
    const webFont = await page.waitForFunction(() => [...document.fonts].some(f => f.family.replace(/["']/g, '') === 'Noto Sans JP' && f.status === 'loaded'), null, { timeout: 5000 }).then(() => true, () => false);
    test.skip(!webFont, 'Web fonts could not be loaded (offline): line breaks differ with fallback fonts.');
    await page.evaluate(() => document.fonts.ready);
    const orphans = await page.evaluate(() => {
      const found = [];
      const elements = document.querySelectorAll('main p, main h1, main h2, main h3, main li, main summary, main legend, main label, footer p, footer a');
      for (const el of elements) {
        if (!el.getClientRects().length || el.closest('[hidden], .sr-only')) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const lines = new Map();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (let i = 0; i < node.nodeValue.length; i++) {
            if (/\s/.test(node.nodeValue[i])) continue;
            const range = document.createRange();
            range.setStart(node, i); range.setEnd(node, i + 1);
            const rect = [...range.getClientRects()].find(r => r.width > 0);
            if (!rect) continue;
            const key = Math.round(rect.top / 4);
            lines.set(key, (lines.get(key) || 0) + 1);
          }
        }
        const keys = [...lines.keys()].sort((a, b) => a - b);
        const last = lines.get(keys.at(-1));
        if (keys.length >= 2 && last <= 3) found.push({ text: el.textContent.trim(), last, className: el.className });
      }
      return found;
    });
    expect(orphans).toEqual([]);
  });
}

// brief6 A, E, F: check both desktop and mobile without bypassing keyboard focus.
for (const width of [390, 1440]) {
  test(`${width}pxで最初のTabの「本文へ」がヘッダーの上に見える`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: '本文へ', exact: true });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    expect(await skip.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === el;
    })).toBe(true);
  });

  test(`${width}pxで料金注記の文字サイズがそろい、直後に相談リンクがある`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    for (const caption of await page.locator('.start-caption').all()) await expect(caption).toHaveCSS('font-size', width === 390 ? '14px' : '15px');
    const paragraphs = page.locator('.start-cost-note p');
    await expect(paragraphs).toHaveCount(2);
    for (const paragraph of await paragraphs.all()) await expect(paragraph).toHaveCSS('font-size', width === 390 ? '14px' : '15px');
    const cta = page.locator('#price .start-cost-note + a.start-price-cta');
    await expect(cta).toHaveText('無料で相談する');
    await expect(cta).toHaveAttribute('href', '#contact');
    await expect(cta).toBeVisible();
  });
}

for (const width of [390, 412]) {
  test(`${width}pxで料金ラベルは3枚とも金額の下に並ぶ`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await page.evaluate(() => document.fonts.ready);
    const prices = await page.locator('.start-price-grid article').evaluateAll(cards => cards.map(card => ({
      amountBottom: card.querySelector('.start-amount').getBoundingClientRect().bottom,
      labelTop: card.querySelector('p:last-child').getBoundingClientRect().top,
    })));
    expect(prices).toHaveLength(3);
    for (const price of prices) expect(price.labelTop).toBeGreaterThanOrEqual(price.amountBottom);
  });
}

test('390pxでFlowの無料と契約後の間が40px以上ある', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.evaluate(() => document.fonts.ready);
  const gap = await page.locator('.start-flow-grid').evaluate(grid => {
    const cards = grid.querySelectorAll('.start-step');
    return cards[2].getBoundingClientRect().top - cards[1].getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(40);
});

test('428pxで料金の金額とラベルは間を空けて横に並ぶ', async ({ page }) => {
  await page.setViewportSize({ width: 428, height: 844 });
  await open(page);
  await page.evaluate(() => document.fonts.ready);
  const prices = await page.locator('.start-price-grid article').evaluateAll(cards => cards.map(card => {
    const textBounds = selector => {
      const range = document.createRange();
      range.selectNodeContents(card.querySelector(selector));
      return range.getBoundingClientRect();
    };
    const amount = textBounds('.start-amount');
    const label = textBounds('p:last-child');
    return { gap: label.left - amount.right, overlap: Math.min(amount.bottom, label.bottom) - Math.max(amount.top, label.top) };
  }));
  expect(prices).toHaveLength(3);
  for (const price of prices) {
    expect(price.gap).toBeGreaterThanOrEqual(16);
    expect(price.overlap).toBeGreaterThan(0);
  }
});

for (const change of ['変更なし', '名前', '悩み', '時期']) {
  test(`失敗後の再送（${change}）で送信本文の受付番号を検査する`, async ({ page }) => {
    const bodies = [];
    await page.route('**/api/contact', route => {
      const body = route.request().postDataJSON();
      bodies.push(body);
      return route.fulfill(bodies.length === 1
        ? { status: 503, json: {} }
        : { status: 201, json: { received: true, mode: 'cloud', id: body.id } });
    });
    await cloud(page);
    await page.locator('[data-need-id="n01"]').click();
    await page.evaluate(() => window.startChallenge.callback('first-token'));
    await page.locator('#quick-submit').click();
    await expect(page.locator('#quick-error')).not.toBeEmpty();
    await expect.poll(() => page.evaluate(() => window.startRenders)).toBe(2);
    if (change === '名前') await page.locator('#quick-name').fill('変更後の名前');
    if (change === '悩み') {
      await page.locator('[data-need-id="n01"]').click();
      await page.locator('[data-need-id="n03"]').click();
    }
    if (change === '時期') {
      await page.locator('.start-optional summary').click();
      await page.getByLabel('3か月以内', { exact: true }).check();
    }
    await page.evaluate(() => window.startChallenge.callback('retry-token'));
    await expect(page.locator('#quick-submit')).toBeEnabled();
    await page.locator('#quick-submit').click();
    await expect(page.locator('#quick-done')).toBeVisible();
    expect(bodies).toHaveLength(2);
    for (const body of bodies) expect(body.id).toEqual(expect.any(String));
    expect(bodies[0].id).not.toBe('');
    if (change === '変更なし') {
      expect(bodies[1].id).toBe(bodies[0].id);
      expect(bodies[1].contact).toEqual(bodies[0].contact);
    } else {
      expect(bodies[1].id).not.toBe(bodies[0].id);
      expect(bodies[1].contact).not.toEqual(bodies[0].contact);
    }
  });
}

test('成功後に新しい相談を入力すると同じ入力内容でも送信本文の受付番号が変わる', async ({ page }) => {
  const bodies = [];
  await page.route('**/api/contact', route => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    return route.fulfill({ status: 201, json: { received: true, mode: 'local', id: body.id } });
  });
  await open(page);
  await fill(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  await page.getByRole('button', { name: '新しい相談を入力する', exact: true }).click();
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await fill(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(bodies).toHaveLength(2);
  for (const body of bodies) expect(body.id).toEqual(expect.any(String));
  expect(bodies[0].id).not.toBe('');
  expect(bodies[1].id).not.toBe(bodies[0].id);
  expect(bodies[1].contact).toEqual(bodies[0].contact);
});
