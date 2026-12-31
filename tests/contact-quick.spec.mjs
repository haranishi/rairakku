import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import addresses from './email-addresses.cjs';

for (const [code, message] of [[429, '1時間ほど待って'], [422, '各項目を確認'], [409, '同じ受付番号'], [403, '安全確認ができませんでした']]) {
  test('クラウドの' + code + 'で入力を残し安全確認をやり直す', async ({ page }) => {
    await cloud(page);
    const json = code === 429 ? { error: 'source_rate_limited', message: '1時間ほど待ってからもう一度お試しください。' } : {};
    await page.route('**/api/contact', route => route.fulfill({ status: code, json }));
    await page.goto('/index.html?skip-loader#contact'); await fill(page);
    await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
    await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
    await page.locator('#quick-submit').click();
    await expect(page.locator('#quick-error')).toContainText(message);
    await expect(page.locator('#quick-name')).toHaveValue('Quick Name');
    await expect(page.locator('#quick-submit')).toBeDisabled();
    await expect.poll(() => page.evaluate(() => window.quickRenders.length)).toBe(2);
    await page.evaluate(() => window.quickChallenge.callback('fixture-challenge-retry'));
    await expect(page.locator('#quick-submit')).toBeEnabled();
  });
}

for (const invalid of ['received', 'mode', 'id']) {
  test('受付の' + invalid + 'が違えば成功にしない', async ({ page }) => {
    await page.route('**/api/contact', route => {
      const id = route.request().postDataJSON().id;
      const receipt = { received: true, mode: 'local', id };
      receipt[invalid] = invalid === 'received' ? false : 'invalid';
      return route.fulfill({ status: 201, json: receipt });
    });
    await open(page); await fill(page);
    await page.locator('#quick-submit').click();
    await expect(page.locator('#quick-error')).toContainText('保存を確認できませんでした');
    await expect(page.locator('#quick-done')).toBeHidden();
    await expect(page.locator('#quick-submit')).toBeEnabled();
  });
}

test('計測は開始1回と完了だけを送り、入力とstepを含めない', async ({ page }) => {
  const events = [];
  await page.route('**/api/events', route => {
    events.push(route.request().postDataJSON());
    return route.fulfill({ json: { recorded: true, mode: 'local' } });
  });
  await page.route('**/api/contact', route => route.fulfill({ status: 201, json: {
    received: true, mode: 'local', id: route.request().postDataJSON().id,
  } }));
  await open(page); await fill(page);
  await page.locator('#quick-company').fill('計測に載せない名前');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  await expect.poll(() => events.filter(event => event.event.startsWith('quick_')).length).toBe(2);
  expect(events.filter(event => event.event.startsWith('quick_'))).toEqual([
    { event: 'quick_start', page: 'index' }, { event: 'quick_success', page: 'index' },
  ]);
});

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});
async function open(page) {
  await page.goto('/index.html?skip-loader#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  // 相談メモの入口は、接続の確認が済む（または2.5秒たつ）と押せるようになる。
  await expect(page.locator('#wizard-start')).toBeEnabled();
}
async function fill(page) {
  await page.locator('#quick-industry').selectOption('1');
  await page.locator('#quick-name').fill('Quick Name');
  await page.locator('#quick-email').fill('quick@example.invalid');
  await page.locator('#quick-consent').check();
}
function storage(baseURL, id) {
  return path.resolve(`.local/test-${new URL(baseURL).port}/inbox/${id}.json`);
}
async function receipt(page) {
  const response = page.waitForResponse(response => response.url().endsWith('/api/contact') && response.request().method() === 'POST');
  await page.locator('#quick-submit').click();
  const result = await response;
  expect(result.status()).toBe(201);
  return (await result.json()).id;
}
async function cloud(page, ready = true, mail = false) {
  await page.route('**/api/runtime', route => route.fulfill({ json: {
    mode: 'cloud', ready, mail, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud',
  } }));
  await page.addInitScript(() => {
    window.quickRenders = [];
    window.turnstile = {
      render(target, options) { window.quickRenders.push(options); window.quickChallenge = options; return 'fixture-widget'; },
      remove() { window.quickChallenge = null; },
    };
  });
}

test('JSが無効でも6項目と同意が見える', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.route(/^https:\/\//, route => route.abort());
    await page.goto('/index.html?skip-loader#contact');
    // JSが無いと、ローディング中の隠しを外すのはCSSの安全装置（数秒後）だけ。既定の5秒ぎりぎりで不安定だったので長く待つ。
    for (const key of ['company', 'industry', 'deliverable', 'name', 'email', 'notes', 'consent']) {
      await expect(page.locator('#quick-' + key)).toBeVisible({ timeout: 15000 });
    }
    // Playwright の toContainText は <noscript> の文字を読まないので、textContent を直接見る。
    expect(await page.locator('#contact-quick noscript').evaluate(node => node.textContent)).toContain('JavaScriptが必要です。メール・電話・Instagramをご利用ください');
    await expect(page.locator('#quick-submit')).toBeDisabled();
  } finally { await context.close(); }
});

test('必須だけで保存し、完了から新しい相談を始める', async ({ page, baseURL }) => {
  await open(page); await fill(page);
  const id = await receipt(page);
  await expect(page.locator('#quick-done-title')).toBeFocused();
  await expect(page.locator('#quick-done')).toContainText('受付番号：' + id);
  await expect(page.locator('#quick-done')).toContainText('メールは送信していません');
  const stored = JSON.parse(await readFile(storage(baseURL, id), 'utf8'));
  expect(stored.form).toBe('quick');
  // ホームは既定のご用件（0: まずは相談したい）を含めて送信する（REQ-contact-purpose-2026-12）
  expect(stored.answers).toEqual({ purpose: 0, industry: 1, deliverable: 6 });
  expect(stored.contact).toEqual({ name: 'Quick Name', email: 'quick@example.invalid', company: '', url: '', phone: '', notes: '', area: '', referral: '', links: '' });
  expect(stored.consent).toBe(true);
  await page.locator('#quick-reset').click();
  await expect(page.locator('#quick-name')).toHaveValue('');
  await expect(page.locator('#quick-consent')).not.toBeChecked();
  await expect(page.locator('#quick-deliverable')).toHaveValue('6');
  await expect(page.locator('#quick-submit')).toBeEnabled();
});

test('長い相談文を切らず、超過した字数を示して修正後に全文を送る', async ({ page, browserName }) => {
  await cloud(page);
  const sent = [];
  await page.route('**/api/contact', route => {
    const body = route.request().postDataJSON();
    sent.push(body.contact.notes);
    return route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await page.goto('/index.html?skip-loader#contact');
  await fill(page);
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));

  const notes = page.locator('#quick-notes'), count = page.locator('#quick-notes-count');
  const error = page.locator('#quick-notes-error');
  await expect(count).toHaveText('0 / 5000文字');
  await notes.focus();
  const pasted = 'あ'.repeat(3000);
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    await page.evaluate(text => navigator.clipboard.writeText(text), pasted);
    await notes.press('ControlOrMeta+v');
  } else {
    // WebKitのモバイル環境では、同じ長文を1回の入力操作で挿入する。
    await page.keyboard.insertText(pasted);
  }
  await expect(notes).toHaveValue(pasted);
  await expect(count).toHaveText('3000 / 5000文字');
  const full = pasted + 'い'.repeat(2000);
  await page.keyboard.insertText('い'.repeat(2000));
  await expect(count).toHaveText('5000 / 5000文字');
  await expect(count).not.toHaveClass(/is-over-limit/);
  await expect(error).toBeEmpty();

  await page.keyboard.insertText('末');
  await expect(count).toHaveText('5001 / 5000文字');
  await expect(count).toHaveClass(/is-over-limit/);
  await page.locator('#quick-submit').click();
  await expect(error).toHaveText('ご相談内容は5000文字以内で入力してください（あと1字減らしてください）。');
  await expect(notes).toBeFocused();
  await expect(notes).toHaveValue(full + '末');
  expect(sent).toEqual([]);
  await notes.press('Backspace');
  await expect(count).not.toHaveClass(/is-over-limit/);
  await expect(error).toBeEmpty();
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(sent).toEqual([full]);
  await page.locator('#quick-reset').click();
  await expect(count).toHaveText('0 / 5000文字');
});

test('お店のリンクは、複数を正規化して保存し、同じものは1つにまとめる', async ({ page, baseURL }) => {
  await open(page); await fill(page);
  await page.locator('#quick-links').fill(' https://example.invalid/shop?utm=1#top \n\nhttps://www.instagram.com/shop.lk/\nhttps://example.invalid/shop ');
  const id = await receipt(page);
  const stored = JSON.parse(await readFile(storage(baseURL, id), 'utf8'));
  expect(stored.contact.links).toBe('https://example.invalid/shop\nhttps://www.instagram.com/shop.lk/');
  expect(stored.contact.notes).toBe('');
});

test('お店のリンクの誤りは、その欄に出てフォーカスが移り、直すと消える', async ({ page }) => {
  await open(page); await fill(page);
  await page.locator('#quick-links').fill('instagram.com/shop.lk');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-links')).toBeFocused();
  await expect(page.locator('#quick-links')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#quick-links')).toHaveAttribute('aria-describedby', 'quick-links-error');
  await expect(page.locator('#quick-links-error')).toHaveText('お店のリンクは、https:// から始まる形で、1行に1つずつ入力してください。');
  await expect(page.locator('#quick-error')).toHaveText('入力内容を確認してください（お店のリンク）。');
  await page.locator('#quick-links').fill('https://www.instagram.com/shop.lk/\nhttps://example.invalid/');
  await expect(page.locator('#quick-links')).not.toHaveAttribute('aria-invalid', /.+/);
  await expect(page.locator('#quick-error')).toBeEmpty();
  await page.locator('#quick-links').fill(Array.from({ length: 6 }, (_, i) => 'https://e' + i + '.example.invalid/').join('\n'));
  await expect(page.locator('#quick-links-error')).toHaveText('お店のリンクは5つまでです。');
});

test('お店のリンクを、クラウドの送信本文に入れる（入力したままの文字列）。サーバーが正規化し直す', async ({ page }) => {
  await cloud(page);
  const sent = [];
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON(); sent.push(body);
    await route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await page.goto('/index.html?skip-loader#contact'); await fill(page);
  await page.locator('#quick-links').fill('https://example.invalid/shop?utm=1\nhttps://www.instagram.com/shop.lk/');
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(sent[0].contact.links).toBe('https://example.invalid/shop\nhttps://www.instagram.com/shop.lk/');
});

test('誤りを項目に出し、先頭にフォーカスする', async ({ page }) => {
  await open(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-industry')).toBeFocused();
  for (const key of ['industry', 'name', 'email', 'consent']) {
    await expect(page.locator('#quick-' + key)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#quick-' + key)).toHaveAttribute('aria-describedby', 'quick-' + key + '-error');
    await expect(page.locator('#quick-' + key + '-error')).not.toBeEmpty();
  }
  await expect(page.locator('#quick-industry-error')).toHaveText('業種を選んでください。');
  await page.locator('#quick-industry').selectOption('1');
  await expect(page.locator('#quick-industry')).not.toHaveAttribute('aria-invalid');
  await page.locator('#quick-email').fill('invalid');
  await expect(page.locator('#quick-email-error')).not.toBeEmpty();
  await fill(page);
  await expect(page.locator('#quick-error')).toBeEmpty();
});

test('503でも入力と受付番号を保ち再送できる', async ({ page }) => {
  const sent = [];
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON(); sent.push(body);
    await route.fulfill(sent.length === 1 ? { status: 503, json: {} } : { status: 201, json: { received: true, mode: 'local', id: body.id } });
  });
  await open(page); await fill(page);
  await page.locator('#quick-notes').fill('再送の確認');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-error')).toBeFocused();
  await expect(page.locator('#quick-name')).toHaveValue('Quick Name');
  await expect(page.locator('#quick-notes')).toHaveValue('再送の確認');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual(sent[1]);
});

test('保存後に応答を失い、同意を入れ直して再認証しても、同じ内容なら同じ受付番号で送る', async ({ page }) => {
  await cloud(page);
  const sent = [];
  await page.route('**/api/contact', route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (sent.length === 1) return route.abort('connectionreset');
    return route.fulfill({ status: 200, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await page.goto('/index.html?skip-loader#contact'); await fill(page);
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await page.evaluate(() => window.quickChallenge.callback('first-token'));
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-error')).toContainText('受付を確認できません');
  await page.locator('#quick-consent').uncheck();
  await page.locator('#quick-consent').check();
  await expect.poll(() => page.evaluate(() => window.quickRenders.length)).toBe(2);
  await page.evaluate(() => window.quickChallenge.callback('new-token'));
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(sent[1]).toEqual({ ...sent[0], turnstileToken: 'new-token' });
});

test('失敗のあとに入力を変えると、受付番号が作り直される', async ({ page }) => {
  const sent = [];
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON(); sent.push(body);
    await route.fulfill(sent.length === 1 ? { status: 503, json: {} } : { status: 201, json: { received: true, mode: 'local', id: body.id } });
  });
  await open(page); await fill(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-error')).toBeFocused();
  await page.locator('#quick-notes').fill('失敗のあとに書き足した内容');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(sent).toHaveLength(2);
  // 同じ受付番号で中身だけ変えて送ると、サーバーが409で断る（相談メモと同じ決まり）。作り直されていること。
  expect(sent[1].id).not.toBe(sent[0].id);
  expect(sent[1].contact.notes).toBe('失敗のあとに書き足した内容');
});

test('連打しても送信と保存は1件だけ', async ({ page, baseURL }) => {
  let calls = 0, id;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/contact', async route => {
    calls++; id = route.request().postDataJSON().id;
    await gate;
    await route.continue();
  });
  await open(page); await fill(page);
  await page.locator('#contact-quick').evaluate(form => { form.requestSubmit(); form.requestSubmit(); form.requestSubmit(); });
  await expect(page.locator('#quick-submit')).toBeDisabled();
  await expect.poll(() => calls).toBe(1);
  release();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(calls).toBe(1);
  expect(JSON.parse(await readFile(storage(baseURL, id), 'utf8')).id).toBe(id);
  expect((await readdir(path.dirname(storage(baseURL, id)))).filter(file => file === id + '.json')).toHaveLength(1);
});

for (const mail of [false, true]) {
  test('クラウドの安全確認と本文、完了文（メール' + mail + '）', async ({ page }) => {
    await cloud(page, true, mail);
    const sent = [];
    await page.route('**/api/contact', async route => {
      const body = route.request().postDataJSON(); sent.push(body);
      await route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
    });
    await page.goto('/index.html?skip-loader');
    await expect(page.locator('#quick-submit')).toHaveText('無料で相談する');
    expect(await page.evaluate(() => window.quickRenders.length)).toBe(0);
    await fill(page);
    await expect(page.locator('#quick-submit')).toBeDisabled();
    await page.locator('#contact-quick').evaluate(form => form.requestSubmit());
    expect(sent).toHaveLength(0);
    await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
    expect(await page.evaluate(() => ({
      action: window.quickChallenge.action, size: window.quickChallenge.size, responseField: window.quickChallenge['response-field'],
    }))).toEqual({ action: 'contact', size: 'compact', responseField: false });
    await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
    await page.locator('#quick-submit').click();
    await expect(page.locator('#quick-done')).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ form: 'quick', turnstileToken: 'fixture-challenge', policyVersion: '2026-09-17-cloud', answers: { industry: 1, deliverable: 6 } });
    // 3つの文言を静的に置き、見えるのは1つだけ。隠れた文言も textContent には入るので、見えるものを数えて確かめる。
    const shown = page.locator('#quick-done-message p:not([hidden])');
    await expect(shown).toHaveCount(1);
    await expect(shown).toContainText(mail ? '再送は不要です' : '自動返信メールは送信していません');
    await expect(shown).toContainText('2営業日以内にご返信します');
  });
}

// 「停止中」と書くのは、受付が止めていると答えたときだけ。確かめられないだけのときは、そう決めつけない。
for (const [failure, shown, hidden, label] of [
  ['404', 'unreachable', 'stopped', '受付に接続できませんでした'],
  ['not-ready', 'stopped', 'unreachable', '現在、フォームの送信を停止しています'],
]) {
  test('送れないときの案内と再接続（' + failure + '）', async ({ page }) => {
    if (failure === '404') await page.route('**/api/runtime', route => route.fulfill({ status: 404, body: '' }));
    else await cloud(page, false);
    await page.goto('/index.html?skip-loader#contact');
    await expect(page.locator('#quick-offline')).toBeVisible();
    await expect(page.locator('#quick-' + shown)).toBeVisible();
    await expect(page.locator('#quick-' + shown)).toContainText('メール・電話・Instagram');
    await expect(page.locator('#quick-' + hidden)).toBeHidden();
    await expect(page.locator('#quick-submit')).toHaveText(label);
    await expect(page.locator('#quick-submit')).toBeDisabled();
    await expect(page.locator('.contact-channels a')).toHaveCount(3);
    await page.locator('#quick-name').fill('再接続の確認');
    await page.unroute('**/api/runtime');
    await page.locator('#quick-reconnect').click();
    await expect(page.locator('#quick-submit')).toBeEnabled();
    await expect(page.locator('#quick-offline')).toBeHidden();
    await expect(page.locator('#quick-name')).toHaveValue('再接続の確認');
  });
}

test('返事が遅いだけなら「停止中」と出さず、届いたら送れる', async ({ page }) => {
  let answer; const answered = new Promise(resolve => { answer = resolve; });
  await page.route('**/api/runtime', async route => { await answered; await route.fulfill({ json: { mode: 'local', mail: false } }); });
  await page.goto('/index.html?skip-loader#contact');
  // 以前は、ここ（2.5秒）で打ち切って「停止中」と出していた。
  await expect(page.locator('#quick-submit')).toHaveText('通信に時間がかかっています…');
  await expect(page.locator('#quick-offline')).toBeHidden();
  await expect(page.locator('#wizard-start')).toBeEnabled();
  await expect(page.locator('#wizard-availability')).toContainText('受付の状態を確認しています');
  await page.locator('#quick-name').fill('待つ間に入力');
  answer();
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await expect(page.locator('#quick-offline')).toBeHidden();
  await expect(page.locator('#quick-name')).toHaveValue('待つ間に入力');
  await expect(page.locator('#wizard-availability')).toContainText('ローカル確認用');
});

test('1回目の確認が失敗しても、何も押さずにつながる', async ({ page }) => {
  let asked = 0;
  // ホームには、確認をするフォームが2つある。それぞれの1回目を失敗させる。
  await page.route('**/api/runtime', route => ++asked <= 2 ? route.abort() : route.fulfill({ json: { mode: 'local', mail: false } }));
  await page.goto('/index.html?skip-loader#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await expect(page.locator('#quick-offline')).toBeHidden();
  await expect(page.locator('#wizard-availability')).toContainText('ローカル確認用');
  expect(asked).toBe(4);
});

test('相談メモを閉じると入力が戻る', async ({ page }) => {
  await open(page); await fill(page);
  await page.locator('#wizard-start').click();
  await expect(page.locator('#contact-wizard')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#contact-quick')).toBeHidden();
  await page.locator('#wizard-exit').click();
  await expect(page.locator('#contact-quick')).toBeVisible();
  await expect(page.locator('#quick-name')).toHaveValue('Quick Name');
  await expect(page.locator('#quick-industry')).toHaveValue('1');
  await expect(page.locator('#quick-consent')).toBeChecked();
});

for (const width of [320, 390, 768, 980, 1440]) {
  test(width + 'pxの幅・入力・並び', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    const result = await page.evaluate(() => {
      const rect = selector => {
        const r = document.querySelector(selector).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width };
      };
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        aside: rect('.contact-aside'), quick: rect('#contact-quick'), wizard: rect('#contact-wizard'), channels: rect('.contact-channels'),
        // チェックボックスとご用件のラジオボタンは18pxの小さな箱でよい。押せる範囲は label 全体で測る。隠れた欄（online用のslots）も除く。
        inputs: [...document.querySelectorAll('#contact-quick input:not([hidden]):not([type="checkbox"]):not([type="radio"]),#contact-quick select,#contact-quick textarea')]
          .filter(node => !node.closest('[hidden]'))
          .map(node => ({
            id: node.id, font: parseFloat(getComputedStyle(node).fontSize), height: node.getBoundingClientRect().height,
          })),
        consentRow: document.querySelector('#contact-quick .wizard-consent').getBoundingClientRect().height,
        buttonHeight: document.querySelector('#quick-submit').getBoundingClientRect().height,
      };
    });
    expect(result.overflow).toBe(false);
    expect(result.inputs).toHaveLength(7);
    for (const input of result.inputs) { expect(input.font, input.id).toBeGreaterThanOrEqual(16); expect(input.height, input.id).toBeGreaterThanOrEqual(48); }
    expect(result.consentRow).toBeGreaterThanOrEqual(48);
    expect(result.buttonHeight).toBeGreaterThanOrEqual(52);
    if (width <= 980) {
      expect(result.aside.bottom).toBeLessThanOrEqual(result.quick.top);
      expect(result.quick.bottom).toBeLessThanOrEqual(result.wizard.top);
      expect(result.wizard.bottom).toBeLessThanOrEqual(result.channels.top);
      // 幅の上限は styles.css の [data-scene] .contact-aside と同じ640px。左端は全部そろえる（R3の検査と同じ線）。
      for (const key of ['aside', 'quick', 'wizard', 'channels']) {
        expect(result[key].width).toBeLessThanOrEqual(640);
        expect(Math.abs(result[key].left - result.aside.left)).toBeLessThanOrEqual(1);
      }
    } else {
      expect(result.aside.right).toBeLessThan(result.quick.left);
      expect(result.channels.right).toBeLessThan(result.quick.left);
      expect(result.aside.top).toBeCloseTo(result.quick.top, 0);
    }
  });
}

test('入力をlocalStorageとsessionStorageに残さない', async ({ page }) => {
  await open(page); await fill(page);
  await page.locator('#quick-company').fill('Storage Marker Company');
  await page.locator('#quick-notes').fill('Storage Marker Notes');
  const saved = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  for (const value of ['Quick Name', 'quick@example.invalid', 'Storage Marker Company', 'Storage Marker Notes']) expect(saved).not.toContain(value);
  await page.reload();
  await expect(page.locator('#quick-name')).toHaveValue('');
  await expect(page.locator('#quick-company')).toHaveValue('');
});

test('直接POSTはハニーポットを拒否し、固定した期待値で保存する', async ({ request, baseURL }) => {
  const body = {
    id: randomUUID(), form: 'quick', website: '', consent: true,
    answers: { industry: 1, deliverable: 6, goal: 0, extra: '捨てる' },
    contact: { name: ' Quick Name ', email: ' quick@example.invalid ', company: ' Quick Shop ', notes: ' Quick Notes https://example.invalid/notes ' },
  };
  const headers = { Origin: baseURL };
  const rejected = await request.post('/api/contact', { headers, data: { ...body, website: 'bot' } });
  expect(rejected.status()).toBe(422);
  const response = await request.post('/api/contact', { headers, data: body });
  expect(response.status()).toBe(201);
  const stored = JSON.parse(await readFile(storage(baseURL, body.id), 'utf8'));
  expect(stored).toMatchObject({ id: body.id, form: 'quick', mode: 'local', consent: true, policyVersion: '2026-09-17-local' });
  expect(Object.fromEntries(['answers', 'contact', 'memo', 'theme', 'recommendation'].map(key => [key, stored[key]]))).toEqual({
    answers: { industry: 1, deliverable: 6 },
    contact: { name: 'Quick Name', email: 'quick@example.invalid', company: 'Quick Shop', url: '', phone: '', notes: 'Quick Notes https://example.invalid/notes', area: '', referral: '', links: '' },
    memo: { 業種: '美容・サロン・治療院', 作りたいもの: 'その他・相談して決めたい' },
    theme: 'かんたん相談：その他・相談して決めたい',
    recommendation: { kind: 'consult', name: 'まずは、やりたいことを一緒に整理', description: '30分の無料相談で、今の状況と優先したいことを整理します。作るものが決まっていなくても大丈夫です。', plan: '無料相談', price: '相談・お見積もり無料', minPrice: null, period: '内容と素材の状況でご案内', notes: [] },
  });
});

test('安全確認: 待つあいだは理由の一文をボタンに結び、済むと消える。やり直しは失敗と期限切れのときだけ', async ({ page }) => {
  await cloud(page);
  await page.goto('/index.html?skip-loader#contact');
  await expect(page.locator('#quick-hint')).toBeVisible();
  await expect(page.locator('#quick-hint')).toContainText('入力を始めると');
  await expect(page.locator('#quick-hint')).toContainText('終わると、下のボタンが押せるようになります');
  await expect(page.locator('#quick-submit')).toHaveAttribute('aria-describedby', 'quick-hint');
  await page.locator('#quick-name').focus();
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await expect(page.locator('#quick-challenge-retry')).toBeHidden();
  await page.evaluate(() => window.quickChallenge['error-callback']());
  await expect(page.locator('#quick-challenge-retry')).toBeVisible();
  await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
  await expect(page.locator('#quick-hint')).toBeHidden();
  await expect(page.locator('#quick-submit')).not.toHaveAttribute('aria-describedby', /.+/);
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await expect(page.locator('#quick-challenge-retry')).toBeHidden();
  // 成功の表示はウィジェット自身が出す。文は読み上げ用に残し、画面には出さない（二重表示をやめた）。
  await expect(page.locator('#quick-challenge-status')).toHaveClass(/sr-only/);
  await expect(page.locator('#quick-challenge-status')).toHaveText('安全確認が完了しました。');
  await page.evaluate(() => window.quickChallenge['expired-callback']());
  await expect(page.locator('#quick-challenge-retry')).toBeVisible();
  await expect(page.locator('#quick-hint')).toBeVisible();
  await expect(page.locator('#quick-submit')).toBeDisabled();
});

test('誤りの要約は、直す欄の名前を並べる', async ({ page }) => {
  await open(page);
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-error')).toHaveText('入力内容を確認してください（業種・お名前・メールアドレス・同意）。');
});

test('保存先の一文は、ローカルでは「このPC内」だけ、クラウドではTursoの説明だけを見せる', async ({ page }) => {
  await open(page);
  await expect(page.locator('#quick-policy-local')).toBeVisible();
  await expect(page.locator('#quick-policy-cloud')).toBeHidden();
  await cloud(page);
  await page.reload();
  await expect(page.locator('#quick-policy-cloud')).toBeVisible();
  await expect(page.locator('#quick-policy-local')).toBeHidden();
});

test('見た目の取り決め: 枠は3:1以上・ボタンの文字は中央・副の入口は塗りなし・文字の左端がそろう（1440px）', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const r = await page.evaluate(() => {
    const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const borders = ['quick-company', 'quick-industry', 'quick-deliverable', 'quick-name', 'quick-email', 'quick-notes'].map(id => {
      const style = getComputedStyle(document.getElementById(id));
      return ratio(rgb(style.borderTopColor), rgb(style.backgroundColor));
    });
    const submit = document.getElementById('quick-submit');
    const range = document.createRange(); range.selectNodeContents(submit);
    const text = range.getBoundingClientRect(), box = submit.getBoundingClientRect();
    return {
      borders, textCenter: (text.left + text.right) / 2, boxCenter: (box.left + box.right) / 2,
      wizardBackground: getComputedStyle(document.getElementById('wizard-start')).backgroundColor,
      quickLeft: document.getElementById('quick-title').getBoundingClientRect().left,
      wizardLeft: document.querySelector('#contact-wizard .wizard-title').getBoundingClientRect().left,
    };
  });
  // WCAG 1.4.11（部品の境界は地と3:1以上）。2026-10-29の採点で、旧い枠は1.68:1だった。
  for (const ratio of r.borders) expect(ratio).toBeGreaterThanOrEqual(3);
  expect(Math.abs(r.textCenter - r.boxCenter)).toBeLessThanOrEqual(2);
  expect(r.wizardBackground).toBe('rgba(0, 0, 0, 0)');
  expect(Math.abs(r.quickLeft - r.wizardLeft)).toBeLessThanOrEqual(1);
});

test('PC幅: 左の列は長いフォームの横で追従し、画面の高さが足りないときは追従しない', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const side = page.locator('.contact-side');
  await page.evaluate(() => {
    const y = document.querySelector('#contact-quick').getBoundingClientRect().top + window.scrollY + 400;
    window.scrollTo({ top: y, behavior: 'instant' }); // サイトは html に smooth を指定しているので、途中で測らない
  });
  await page.waitForTimeout(300);
  const top = await side.evaluate(el => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(100);
  expect(top).toBeLessThanOrEqual(108);
  await page.setViewportSize({ width: 1440, height: 700 });
  expect(await side.evaluate(el => getComputedStyle(el).position)).toBe('static');
});

test('ご用件4種（相談・見積もり・オンライン・営業）の切り替え・送信・完了文・非表示欄の除外', async ({ page }) => {
  await cloud(page, true, true);
  const sent = [];
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    await route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await page.goto('/index.html?skip-loader#contact');

  // 共通の入力を入れてから用件を切り替えても値が残り、隠れた欄の値は送られない
  await page.locator('#quick-company').fill('テスト株式会社');
  await page.locator('#quick-industry').selectOption('1');
  await page.locator('#quick-name').fill('山田 太郎');
  await page.locator('#quick-email').fill('yamada@example.invalid');
  await page.locator('#quick-notes').fill('共通の本文');
  await page.locator('#quick-consent').check();

  // 1. 見積もり依頼（purpose=1）
  await page.locator('input[name="purpose"][value="1"]').check();
  await expect(page.locator('#quick-submit')).toHaveText('無料で見積もりを依頼する');
  await expect(page.locator('#quick-notes')).toHaveAttribute('placeholder', '作りたいもの・ページ数・希望の時期・ご予算の目安など。未定でも大丈夫です。');
  await expect(page.locator('#quick-slots')).toBeHidden();
  await expect(page.locator('.quick-assure')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done-title')).toHaveText('見積もりのご依頼を受け付けました。');
  expect(sent[0].answers).toEqual({ purpose: 1, industry: 1, deliverable: 6 });
  expect('slots' in sent[0].contact).toBe(false);

  // 2. オンライン相談（purpose=2）: slots 必須・入力維持・完了文に日程調整の一文
  await page.locator('#quick-reset').click();
  await page.locator('input[name="purpose"][value="2"]').check();
  await expect(page.locator('#quick-submit')).toHaveText('オンライン相談を申し込む');
  await expect(page.locator('#quick-slots')).toBeVisible();
  await page.locator('#quick-industry').selectOption('2');
  await page.locator('#quick-name').fill('オンライン 太郎');
  await page.locator('#quick-email').fill('online@example.invalid');
  await page.locator('#quick-consent').check();
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-slots-error')).toHaveText('ご希望の日時を入力してください。');
  await expect(page.locator('#quick-slots')).toBeFocused();
  await page.locator('#quick-slots').fill('12/15（火）午後、12/16（水）19時以降');

  // 一度営業へ切り替えて戻っても入力が残ることを確認
  await page.locator('input[name="purpose"][value="3"]').check();
  await expect(page.locator('#quick-name')).toHaveValue('オンライン 太郎');
  await expect(page.locator('#quick-industry')).toBeHidden();
  await expect(page.locator('#quick-deliverable')).toBeHidden();
  await expect(page.locator('#quick-slots')).toBeHidden();
  await expect(page.locator('.quick-assure')).toBeHidden();
  await expect(page.locator('.quick-sales-note')).toBeVisible();
  await expect(page.locator('.wizard-consent')).toContainText('ご提案の確認とお返事の判断のために情報を利用することと');
  await expect(page.locator('#quick-submit')).toHaveText('営業のご連絡を送る');

  // オンラインに戻して送信
  await page.locator('input[name="purpose"][value="2"]').check();
  await expect(page.locator('#quick-slots')).toHaveValue('12/15（火）午後、12/16（水）19時以降');
  await expect(page.locator('#quick-industry')).toHaveValue('2');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done-title')).toHaveText('オンライン相談のお申し込みを受け付けました。');
  await expect(page.locator('#quick-done-online')).toBeVisible();
  await expect(page.locator('#quick-done-online')).toContainText('この時点では日程は確定していません');
  expect(sent[1].answers).toEqual({ purpose: 2, industry: 2, deliverable: 6 });
  expect(sent[1].contact.slots).toBe('12/15（火）午後、12/16（水）19時以降');

  // 3. 営業（purpose=3）: 業種/ご希望/slots は隠れて送信されない、会社名・ご提案の内容必須、2営業日の表示なし
  await page.locator('#quick-reset').click();
  await page.locator('input[name="purpose"][value="2"]').check();
  await page.locator('#quick-slots').fill('隠れるはずの日時');
  await page.locator('#quick-industry').selectOption('3');
  await page.locator('input[name="purpose"][value="3"]').check();
  await page.locator('#quick-name').fill('営業 太郎');
  await page.locator('#quick-email').fill('sales@example.invalid');
  await page.locator('#quick-consent').check();
  await expect.poll(() => page.evaluate(() => !!window.quickChallenge)).toBe(true);
  await page.evaluate(() => window.quickChallenge.callback('fixture-challenge'));
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-company-error')).toHaveText('会社名を入力してください。');
  await expect(page.locator('#quick-notes-error')).toHaveText('ご提案の内容を入力してください。');
  await page.locator('#quick-company').fill('サンプル営業株式会社');
  await page.locator('#quick-notes').fill('サービスのご提案です。');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done-title')).toHaveText('ご連絡を受け付けました。');
  await expect(page.locator('#quick-done-sales')).toBeVisible();
  await expect(page.locator('#quick-done-sales')).toContainText('自動返信メールは送りません');
  await expect(page.locator('#quick-done-mail')).toBeHidden();
  expect(sent[2].answers).toEqual({ purpose: 3 });
  expect('slots' in sent[2].contact).toBe(false);
});

test('メールアドレスの検査は、このブラウザの標準の検査と同じ結果になる', async ({ page }) => {
  await open(page);
  const judge = list => page.evaluate(emails => emails.map(email => {
    const input = Object.assign(document.createElement('input'), { type: 'email', value: email });
    const errors = window.LilacContactData.validateContactFields({ name: 'A', email }, true, 'quick').errors;
    return { email, browser: input.checkValidity(), site: !errors.email };
  }), list);
  for (const [list, browser, site] of [[addresses.accepted, true, true], [addresses.rejected, false, false], [addresses.stricter, true, false]]) {
    // 標準の検査は、日本語ドメインを英数字に直してから見るブラウザがある。ここでは英数字の書き方だけを比べる。
    expect(await judge(list)).toEqual(list.map(email => ({ email, browser, site })));
  }
});

test('日本語ドメインは送信前に英数字に変換し、受付にも同じアドレスが残る', async ({ page, baseURL }) => {
  await open(page); await fill(page);
  await page.locator('#quick-email').fill('Info@例え.jp');
  let body;
  page.on('request', request => { if (request.url().endsWith('/api/contact')) body = request.postDataJSON(); });
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-email-error')).toBeEmpty();
  await expect(page.locator('#quick-done')).toBeVisible();
  expect(body.contact.email).toBe('Info@xn--r8jz45g.jp');
  expect(JSON.parse(await readFile(storage(baseURL, body.id), 'utf8')).contact.email).toBe(body.contact.email);
});

test('書き間違えたメールアドレスは、送る前に欄の下で知らせる', async ({ page }) => {
  const sent = [];
  await page.route('**/api/contact', route => { sent.push(1); return route.abort(); });
  await open(page); await fill(page);
  await page.locator('#quick-email').fill('name@example..invalid');
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-email-error')).toContainText('半角');
  await expect(page.locator('#quick-email')).toBeFocused();
  await page.locator('#quick-email').fill('name@example.invalid');
  await expect(page.locator('#quick-email-error')).toBeEmpty();
  expect(sent).toEqual([]);
});

for (const width of [320, 390, 1440]) {
  test(`ご用件UIは${width}pxで崩れず横スクロールなし（オンライン・営業切替込み）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    for (const value of ['0', '2', '3']) {
      await page.locator(`input[name="purpose"][value="${value}"]`).check();
      const layout = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        options: [...document.querySelectorAll('.quick-purpose .wizard-option')].map(el => el.getBoundingClientRect()),
      }));
      expect(layout.overflow, `width=${width} purpose=${value}`).toBe(false);
      expect(layout.options).toHaveLength(4);
      // 押せる範囲は、サイトの基準（同意の行と同じ48px）以上。カードは縦の長さを抑えるため56pxから48pxに詰めた。
      for (const rect of layout.options) expect(rect.height).toBeGreaterThanOrEqual(48);
    }
  });
}
