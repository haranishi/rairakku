import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

test.beforeEach(async ({ page }) => {
  // Local verification must never click a live contact channel or call analytics.
  await page.route(/^https:\/\//, route => route.abort());
});

for (const width of [375, 768, 1280]) test(`名刺の画像と連絡先が${width}px幅に収まる`, async ({ page }) => {
  await page.setViewportSize({ width, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/about.html?skip-loader&mo=off');
  const images = page.locator('figure img[src^="assets/card-"]');
  await expect(images).toHaveCount(2);
  for (const img of await images.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect(img).toHaveJSProperty('naturalWidth', 1300);
    const box = await img.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(box.width).toBeGreaterThanOrEqual(Math.min(width * .8, 450));
    expect(Math.abs(box.height - box.width * 785 / 1300)).toBeLessThan(1);
  }
  const contacts = page.locator('figure .card-contacts');
  await expect(contacts).toBeVisible();
  expect(await contacts.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await contacts.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
});

// 2026-10-29 かんたん相談の追加で、ページにフォームが2つになった。相談メモの欄は #contact-form の中に絞って探す。
async function open(page) {
  await page.goto('/index.html?skip-loader#contact');
  await expect(page.locator('#wizard-start')).toBeEnabled();
}
async function select(page, key, value = 0) {
  await page.locator(`input[name="${key}"][value="${value}"]`).check();
  await page.locator('#wizard-next').click();
}
async function summary(page, intent = 0) {
  await open(page);
  await answer(page, intent);
}
async function answer(page, intent = 0) {
  await page.locator('#wizard-start').click();
  await select(page, 'intent', intent);
  await select(page, 'industry');
  await select(page, 'role');
  if (intent === 0) await select(page, 'deliverable', 1);
  else { await select(page, 'current', 4); await select(page, 'pain', 0); }
  await select(page, 'goal');
  await expect(page.locator('#wizard-title')).toHaveText('まずは、こんなテーマで。');
  await page.locator('#wizard-next').click();
  await select(page, 'timing', 3);
  await select(page, 'budget', 4);
  await expect(page.locator('#wizard-title')).toHaveText('相談メモができました。');
}
async function fillContact(page) {
  await page.locator('#wizard-next').click();
  await page.locator('#contact-form').getByLabel('お名前（必須）', { exact: true }).fill('ローカル確認');
  await page.locator('#contact-form').getByLabel('メールアドレス（必須）', { exact: true }).fill('local-test@example.invalid');
  await page.locator('#contact-form').getByLabel('ご相談の地域（必須）', { exact: true }).selectOption('県外・オンラインを希望');
  await page.locator('#contact-form [name="consent"]').check();
}
function payload() {
  return { id: randomUUID(), website: '', consent: true, answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 }, contact: { name: 'Local test', email: 'local-test@example.invalid', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '' } };
}
function testStorage(baseURL) { return path.resolve(`.local/test-${new URL(baseURL).port}`); }

async function cloudRuntime(page, ready = true, mail = false) {
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'cloud', ready, mail, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud' } }));
  // Deliberately simulated widget: no Cloudflare/Turso traffic or real keys.
  await page.addInitScript(() => {
    window.turnstile = {
      render(target, options) { window.testChallenge = options; return 'fixture-widget'; },
      remove() { window.testChallenge = null; },
    };
  });
}

test('本番モード: 安全確認後に送信し、クラウドの受付番号を表示する', async ({ page }) => {
  await cloudRuntime(page);
  const sent = [];
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON(); sent.push(body);
    await route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await summary(page); await fillContact(page);
  await expect(page.locator('#contact-form')).toContainText('Turso');
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.evaluate(() => window.testChallenge.callback('fixture-challenge'));
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-title')).toHaveText('ご相談を受け付けました。');
  await expect(page.locator('#contact-form')).toContainText('受付番号：' + sent[0].id);
  await expect(page.locator('#contact-form')).not.toContainText('このPC内');
  expect(sent[0].policyVersion).toBe('2026-09-17-cloud');
  expect(sent[0].turnstileToken).toBe('fixture-challenge');
  expect(await page.evaluate(() => Object.keys(localStorage).some(key => /contact|wizard|email/.test(key)))).toBe(false);
});

test('本番モード: 確認メールが届かない場合も再送が不要と分かる', async ({ page }) => {
  await cloudRuntime(page, true, true);
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await summary(page); await fillContact(page);
  await expect(page.locator('#contact-form')).toContainText('確認メールをお送りします');
  await page.evaluate(() => window.testChallenge.callback('fixture-challenge'));
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-title')).toHaveText('ご相談を受け付けました。');
  await expect(page.locator('#contact-form')).toContainText('再送は不要です');
  await expect(page.locator('#contact-form')).not.toContainText('お送りしました');
  await expect(page.locator('#contact-form')).toContainText('迷惑メールフォルダ');
  await expect(page.locator('#contact-form')).not.toContainText('自動返信メールは送信していません');
});

test('本番モード: メールを送らない設定なら、送ると書かない', async ({ page }) => {
  await cloudRuntime(page, true, false);
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { received: true, mode: 'cloud', id: body.id } });
  });
  await summary(page); await fillContact(page);
  await expect(page.locator('#contact-form')).not.toContainText('確認メールをお送りします');
  await page.evaluate(() => window.testChallenge.callback('fixture-challenge'));
  await page.locator('#wizard-next').click();
  await expect(page.locator('#contact-form')).toContainText('自動返信メールは送信していません');
  await expect(page.locator('#contact-form')).not.toContainText('確認のメールをお送りしました');
});

test('本番モード: 通信失敗後は再認証し、同じ受付番号で安全に再送する', async ({ page }) => {
  await cloudRuntime(page);
  const sent = [];
  await page.route('**/api/contact', async route => {
    const body = route.request().postDataJSON(); sent.push(body);
    await route.fulfill(sent.length === 1 ? { status: 503, json: { error: 'contact_unavailable' } } : { json: { received: true, mode: 'cloud', id: body.id } });
  });
  await summary(page); await fillContact(page);
  await page.evaluate(() => window.testChallenge.callback('fixture-first'));
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-error')).toContainText('入力内容は残っています');
  await expect(page.locator('#contact-email')).toHaveValue('local-test@example.invalid');
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.evaluate(() => window.testChallenge.callback('fixture-second'));
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-title')).toHaveText('ご相談を受け付けました。');
  expect(sent[0].id).toBe(sent[1].id);
  expect(sent[0].turnstileToken).not.toBe(sent[1].turnstileToken);
});

test('受付の再接続後、Turnstileの読み込み失敗中や期限切れには保存できると案内しない', async ({ page }) => {
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'cloud', ready: false } }));
  await summary(page); await fillContact(page);
  await page.route('**/api/runtime', route => route.fulfill({ json: {
    mode: 'cloud', ready: true, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud',
  } }));
  // 外部スクリプトは beforeEach で遮断済み。失敗の後、手動で安全確認をやり直す。
  await page.locator('#wizard-reconnect').click();
  await expect(page.locator('#contact-challenge-status')).toContainText('読み込めませんでした');
  const notice = page.locator('#wizard-connection-note');
  const status = page.locator('#wizard-status');
  await expect(page.locator('#wizard-next')).toBeDisabled();
  for (const node of [notice, status]) await expect(node).not.toContainText('保存できます');
  await page.evaluate(() => {
    window.turnstile = {
      render(target, options) { window.testChallenge = options; return 'fixture-widget'; },
      remove() { window.testChallenge = null; },
    };
  });
  await page.locator('#wizard-challenge-retry').click();
  await page.evaluate(() => window.testChallenge.callback('fixture-token'));
  await expect(page.locator('#wizard-next')).toBeEnabled();
  for (const node of [notice, status]) await expect(node).toContainText('保存できます');
  await page.evaluate(() => window.testChallenge['expired-callback']());
  await expect(page.locator('#wizard-next')).toBeDisabled();
  for (const node of [notice, status]) await expect(node).not.toContainText('保存できます');
});

test('本番モード: 未設定・認証切れ・不正な受付応答は成功にしない', async ({ page }) => {
  await cloudRuntime(page, false);
  await summary(page); await fillContact(page);
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'cloud', ready: true, mail: false, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud' } }));
  await page.locator('#wizard-reconnect').click();
  await expect(page.locator('#contact-email')).toHaveValue('local-test@example.invalid');
  await page.waitForFunction(() => typeof window.testChallenge?.callback === 'function');
  await page.evaluate(() => window.testChallenge.callback('fixture-token'));
  await expect(page.locator('#wizard-next')).toBeEnabled();
  await page.evaluate(() => window.testChallenge['expired-callback']());
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.evaluate(() => { window.previousChallengeCallback = window.testChallenge.callback; });
  await page.locator('#wizard-challenge-retry').click();
  await page.evaluate(() => window.previousChallengeCallback('fixture-stale'));
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.evaluate(() => window.testChallenge.callback('fixture-fresh'));
  await page.route('**/api/contact', route => route.fulfill({ json: { received: true, mode: 'local', id: route.request().postDataJSON().id } }));
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-error')).toContainText('受付を確認できません');
  await expect(page.locator('#wizard-title')).not.toHaveText('ご相談を受け付けました。');
});

for (const intent of [0, 1, 2]) {
  test(`相談ルート ${intent + 1}: 質問→確認→ローカル受信`, async ({ page, baseURL }) => {
    await summary(page, intent);
    await expect(page.locator('.wizard-summary')).toContainText(intent === 0 ? '作りたいもの' : '現在の状況');
    await fillContact(page);
    const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/contact'));
    await page.locator('#wizard-next').click();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    const receipt = await response.json();
    await expect(page.locator('#wizard-title')).toContainText('ローカルで受け付けました');
    await expect(page.locator('#contact-form')).toContainText('メールは送信していません');
    const stored = JSON.parse(await readFile(path.join(testStorage(baseURL), 'inbox', receipt.id + '.json'), 'utf8'));
    expect(stored.answers.intent).toBe(intent);
    expect(stored.contact.email).toBe('local-test@example.invalid');
    expect(stored.mode).toBe('local');
  });
}

test('未選択の進行禁止・排他選択・戻る・閉じる・編集', async ({ page }) => {
  await open(page); await page.locator('#wizard-start').click();
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await select(page, 'intent', 1); await select(page, 'industry', 2); await select(page, 'role'); await select(page, 'current', 0);
  await page.locator('[name="pain"][value="0"]').check();
  await page.locator('[name="pain"][value="1"]').check();
  await page.locator('[name="pain"][value="6"]').check();
  await expect(page.locator('[name="pain"]:checked')).toHaveCount(1);
  await page.locator('[name="pain"][value="2"]').check();
  await expect(page.locator('[name="pain"][value="6"]')).not.toBeChecked();
  await page.locator('#wizard-back').click();
  await expect(page.locator('[name="current"][value="0"]')).toBeChecked();
  await page.locator('#wizard-exit').click(); await page.locator('#wizard-start').click();
  await expect(page.locator('[name="current"][value="0"]')).toBeChecked();
  await page.locator('#wizard-next').click();
  await expect(page.locator('[name="pain"][value="2"]')).toBeChecked();
  await page.locator('#wizard-next').click(); await select(page, 'goal', 2);
  await page.locator('#wizard-next').click(); await select(page, 'timing'); await select(page, 'budget');
  await page.locator('#wizard-edit-industry').click(); await select(page, 'industry', 4);
  await expect(page.locator('#wizard-title')).toHaveText('相談メモができました。');
  await expect(page.locator('.wizard-summary')).toContainText('小売・EC');
  await page.locator('#wizard-edit-intent').click(); await select(page, 'intent', 0);
  await page.locator('#wizard-next').click(); await page.locator('#wizard-next').click();
  await expect(page.locator('#contact-form [name="deliverable"]')).toHaveCount(7);
  await expect(page.locator('#wizard-next')).toBeDisabled();
});

test('入力検証・失敗時の再送・二重送信抑止', async ({ page }) => {
  await summary(page); await page.locator('#wizard-next').click();
  await page.locator('#wizard-next').click();
  await expect(page.locator('#contact-name')).toBeFocused();
  await page.locator('#contact-name').fill('ローカル確認');
  await page.locator('#contact-email').fill('not-an-email');
  await page.locator('#wizard-next').click();
  await expect(page.locator('#contact-email')).toBeFocused();
  await page.locator('#contact-email').fill('local-test@example.invalid');
  await page.locator('#contact-area').selectOption('県外・オンラインを希望');
  await page.locator('#wizard-next').click();
  await expect(page.locator('#contact-form [name="consent"]')).not.toBeChecked();
  await page.locator('#contact-form [name="consent"]').check();
  let attempts = [];
  await page.route('**/api/contact', async route => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    else { await new Promise(resolve => setTimeout(resolve, 300)); await route.continue(); }
  });
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-error')).toContainText('入力内容は残っています');
  await expect(page.locator('#contact-email')).toHaveValue('local-test@example.invalid');
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await expect(page.locator('#wizard-title')).toContainText('ローカルで受け付けました');
  expect(attempts).toHaveLength(2);
  expect(attempts[0].id).toBe(attempts[1].id);
});

test('スマホメニュー: 背景の操作禁止・Tab循環・Escape・幅変更', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await open(page);
  await expect(page.locator('#menu')).toHaveAttribute('inert', '');
  await page.locator('#hamburger').click();
  await expect(page.locator('#menu a').first()).toBeFocused();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('#menu, #hamburger'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('#hamburger')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#hamburger')).toBeFocused();
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  await page.locator('#hamburger').click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('#menu')).toHaveAttribute('inert', '');
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
});

test('ローダー: フォーカスの遮断と復元・下層は短く閉じる', async ({ page }) => {
  await page.goto('/index.html?loader-hold');
  await expect(page.locator('#loader-skip')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#loader-skip')).toBeFocused();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(page.locator('#loader')).toHaveCount(0);
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  await expect(page.locator('main')).toBeFocused();
  await expect(page.locator('#menu')).toHaveAttribute('inert', '');
  await page.goto('/works.html?show-loader', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 2500 });
});

for (const width of [320, 390, 768, 1440]) {
  test(`相談メモ: ${width}pxで横はみ出しなし・入力16px以上`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await summary(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await fillContact(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const sizes = await page.locator('.wizard-field input, .wizard-field select, .wizard-field textarea').evaluateAll(nodes => nodes.map(node => parseFloat(getComputedStyle(node).fontSize)));
    expect(sizes.every(size => size >= 16)).toBe(true);
  });
}

test('未公開記事noindex・仮文言の除去・料金条件', async ({ page }) => {
  for (const file of ['blog', 'news']) {
    await page.goto('/' + file + '.html?skip-loader');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  }
  for (const file of ['privacy', 'legal']) {
    await page.goto('/' + file + '.html?skip-loader');
    await expect(page.locator('main')).not.toContainText('プレースホルダー');
  }
  await page.goto('/services.html?skip-loader');
  await expect(page.locator('.pricing-details')).toContainText('回数の制限がありません');
  await expect(page.locator('.pricing-details')).toContainText('サイトのデータのお渡しはありません。');
});

test('計測は同一PCのみ・自由記入とURLクエリは記録しない', async ({ page, request, baseURL }) => {
  const seen = [];
  page.on('request', req => { if (req.url().endsWith('/api/events')) seen.push(req.postDataJSON()); });
  await page.goto('/index.html?skip-loader&arbitrary=do-not-log#contact');
  await expect(page.locator('#wizard-start')).toBeEnabled();
  await page.locator('#wizard-start').click();
  await select(page, 'intent');
  await page.locator('#wizard-exit').click();
  expect(seen.map(row => row.event)).toEqual(expect.arrayContaining(['page_view', 'wizard_start', 'wizard_step', 'wizard_exit']));
  expect(seen.every(row => Object.keys(row).every(key => ['event', 'page', 'step', 'placement'].includes(key)))).toBe(true);
  expect(JSON.stringify(seen)).not.toContain('do-not-log');
  const rejected = await request.post('/api/events', { headers: { Origin: baseURL }, data: { event: 'wizard_start', page: 'index', email: 'local-test@example.invalid' } });
  expect(rejected.status()).toBe(422);
});

test('Do Not Trackではイベントを送信しない', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
  const events = [];
  page.on('request', req => { if (req.url().endsWith('/api/events')) events.push(req); });
  await open(page); await page.locator('#wizard-start').click(); await select(page, 'intent');
  expect(events).toHaveLength(0);
});

test('ローカルAPI: 保存・再試行・入力拒否・秘密ファイルの配信禁止', async ({ request, baseURL }) => {
  const body = payload(), headers = { Origin: baseURL };
  body.contact.url = 'https://example.com/public?do-not-store=yes#fragment';
  const first = await request.post('/api/contact', { headers, data: body });
  expect(first.status()).toBe(201);
  const second = await request.post('/api/contact', { headers, data: body });
  expect(second.status()).toBe(200);
  const changed = await request.post('/api/contact', { headers, data: { ...body, contact: { ...body.contact, name: 'Changed test' } } });
  expect(changed.status()).toBe(409);
  const stored = JSON.parse(await readFile(path.join(testStorage(baseURL), 'inbox', body.id + '.json'), 'utf8'));
  expect(stored.contact.url).toBe('https://example.com/public');
  expect((await readdir(path.join(testStorage(baseURL), 'inbox'))).filter(file => file === body.id + '.json')).toHaveLength(1);
  const concurrent = payload();
  const duplicates = await Promise.all([request.post('/api/contact', { headers, data: concurrent }), request.post('/api/contact', { headers, data: concurrent })]);
  expect(duplicates.map(response => response.status()).sort()).toEqual([200, 201]);
  for (const invalid of [ { consent: false }, { website: 'bot' }, { answers: {} }, { contact: { ...body.contact, email: 'invalid' } }, { contact: { ...body.contact, notes: 'a'.repeat(5001) } } ]) {
    expect((await request.post('/api/contact', { headers, data: { ...body, id: randomUUID(), ...invalid } })).status()).toBe(422);
  }
  expect((await request.post('/api/contact', { data: body })).status()).toBe(403);
  expect((await request.post('/api/contact', { headers: { Origin: 'https://example.invalid' }, data: body })).status()).toBe(403);
  expect((await request.post('/api/contact', { headers, data: { oversized: 'x'.repeat(33000) } })).status()).toBe(413);
  for (const file of ['.local/events.ndjson', '.env', '.git/config', 'requirements/REQ-contact-onboarding.md', 'scripts/local-server.mjs']) {
    expect((await request.get('/' + file)).status()).toBe(404);
  }
});

test('ローカル受信先がない場合、送信を成功扱いにしない', async ({ page }) => {
  await page.route('**/api/runtime', route => route.fulfill({ status: 404, body: '' }));
  await summary(page); await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await expect(page.locator('#wizard-next')).toContainText('ローカルサーバー');
});

test('動きを減らす設定では動画を読み込まず、ローダーを短縮', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const videos = [];
  page.on('request', req => { if (req.url().includes('bloom-2x-720.mp4')) videos.push(req.url()); });
  await page.goto('/index.html?show-loader', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 2000 });
  expect(videos).toHaveLength(0);
  await expect(page.locator('main')).not.toHaveAttribute('inert');
});

test('外部解析スクリプト・フォーム入力のブラウザ永続保存なし', async ({ page }) => {
  await summary(page); await fillContact(page);
  await page.locator('#contact-notes').fill('保存されない入力テスト');
  const state = await page.evaluate(() => ({ scripts: [...document.scripts].map(s => s.src), local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(state.scripts.some(src => /vercel-insights|googletagmanager|google-analytics/.test(src))).toBe(false);
  expect(JSON.stringify({ local: state.local, session: state.session })).not.toContain('保存されない入力テスト');
  expect(JSON.stringify({ local: state.local, session: state.session })).not.toContain('local-test@example.invalid');
});

test('入力エラーは項目と関連付けて表示し、修正すると解除', async ({ page }) => {
  await summary(page); await fillContact(page);
  await page.locator('#contact-name').fill('　');
  await page.locator('#contact-email').fill('missing-domain');
  await page.locator('#contact-url').fill('not-a-url');
  await page.locator('#contact-form [name="consent"]').uncheck();
  await page.locator('#wizard-next').click();
  await expect(page.locator('#contact-name')).toBeFocused();
  for (const key of ['name', 'email', 'url', 'consent']) {
    await expect(page.locator(`#contact-form [name="${key}"]`)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator(`#contact-form [name="${key}"]`)).toHaveAttribute('aria-describedby', new RegExp('contact-' + key + '-error'));
    await expect(page.locator('#contact-' + key + '-error')).not.toBeEmpty();
  }
  await page.locator('#contact-name').fill('確認用');
  await page.locator('#contact-email').fill('local-test@example.invalid');
  await page.locator('#contact-url').fill('https://example.invalid');
  await page.locator('#contact-form [name="consent"]').check();
  await expect(page.locator('#contact-form [aria-invalid="true"]')).toHaveCount(0);
  await expect(page.locator('#wizard-error')).toBeEmpty();
  const notes = page.locator('#contact-notes'), count = page.locator('#contact-notes-count');
  await notes.fill('確認メモ');
  await expect(count).toHaveText('4 / 5000文字');
  const full = 'あ'.repeat(5000);
  await notes.fill(full + 'い');
  await expect(notes).toHaveValue(full + 'い');
  await expect(count).toHaveText('5001 / 5000文字');
  await expect(count).toHaveClass(/is-over-limit/);
  await page.locator('#wizard-next').click();
  await expect(notes).toBeFocused();
  await expect(page.locator('#contact-notes-error')).toHaveText('補足したいことは5000文字以内で入力してください（あと1字減らしてください）。');
  await notes.fill(full);
  await expect(count).not.toHaveClass(/is-over-limit/);
  await expect(page.locator('#contact-notes-error')).toBeEmpty();
});

test('自動入力でイベントがなくても、画面の値を正規化して保存', async ({ page }) => {
  await summary(page); await fillContact(page);
  await page.locator('#contact-name').evaluate(input => { input.value = ' Auto filled '; });
  await page.locator('#contact-email').evaluate(input => { input.value = 'auto-fill@example.invalid'; });
  await page.locator('#contact-url').evaluate(input => { input.value = ' https://example.invalid/site?discard=yes '; });
  const sent = page.waitForRequest(req => req.url().endsWith('/api/contact'));
  await page.locator('#wizard-next').click();
  const body = (await sent).postDataJSON();
  expect(body.contact.name).toBe('Auto filled');
  expect(body.contact.email).toBe('auto-fill@example.invalid');
  expect(body.contact.url).toBe('https://example.invalid/site');
  await expect(page.locator('#wizard-title')).toContainText('ローカルで受け付けました');
  await expect(page.locator('#wizard-status')).toContainText('メールは送信していません');
});

test('サーバーの接続確認は入力・同意を保持し、自動で送信しない', async ({ page }) => {
  await page.route('**/api/runtime', route => route.fulfill({ status: 404, body: '' }));
  await summary(page); await fillContact(page);
  await page.locator('#contact-notes').fill('再接続の確認');
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.locator('#wizard-reconnect').click();
  await expect(page.locator('#wizard-connection-note')).toContainText('接続できませんでした');
  await page.unroute('**/api/runtime');
  const sent = [];
  page.on('request', req => { if (req.url().endsWith('/api/contact')) sent.push(req); });
  await page.locator('#wizard-reconnect').click();
  await expect(page.locator('#wizard-next')).toBeEnabled();
  await expect(page.locator('#wizard-next')).toBeFocused();
  await expect(page.locator('#contact-notes')).toHaveValue('再接続の確認');
  await expect(page.locator('#contact-form [name="consent"]')).toBeChecked();
  await expect(page.locator('#wizard-connection-note')).toContainText('接続できました');
  expect(sent).toHaveLength(0);
});

test('受付の確認を待つ間に書いた文字・カーソルを残したまま、送れるようになる', async ({ page }) => {
  await cloudRuntime(page);
  let release; const answered = new Promise(resolve => { release = resolve; });
  await page.route('**/api/runtime', async route => { await answered; await route.fallback(); });
  await summary(page); await fillContact(page);
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await expect(page.locator('#wizard-next')).toHaveText('受付の状態を確認しています…');
  await expect(page.locator('#wizard-reconnect')).toHaveCount(0);
  const notes = page.locator('#contact-notes');
  await notes.fill('書きかけの相談');
  await notes.evaluate(node => { node.sameNode = true; node.setSelectionRange(2, 2); });
  release();
  await expect(page.locator('#wizard-next')).toHaveText('この内容で相談を送信する');
  await expect(notes).toBeFocused();
  expect(await notes.evaluate(node => [node.sameNode, node.value, node.selectionStart])).toEqual([true, '書きかけの相談', 2]);
  await expect(page.locator('#contact-name')).toHaveValue('ローカル確認');
  await expect(page.locator('#contact-form [name="consent"]')).toBeChecked();
  await expect(page.locator('#wizard-next')).toBeDisabled();
  await page.waitForFunction(() => typeof window.testChallenge?.callback === 'function');
  await page.evaluate(() => window.testChallenge.callback('fixture-token'));
  await expect(page.locator('#wizard-next')).toBeEnabled();
});

// 手元（127.0.0.1）では開発者向けの文が出るので、公開の名前で開いたときの文を見る。中身は手元のサーバーから返し、外へは出ない。
for (const [name, runtime, idle, contact, send] of [
  ['止めているとき', { mode: 'cloud', ready: false, mail: false }, '現在、フォームの送信は停止中です。', '現在、送信は停止中です。', '現在、フォームの送信を停止しています'],
  ['つながらないとき', null, '受付に接続できませんでした。', '受付に接続できていません。', '受付に接続できませんでした'],
]) test(`公開の名前で開いた相談メモ: ${name}の案内`, async ({ page, baseURL }) => {
  await page.route('https://preview.example.invalid/**', async route => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname !== '/api/runtime') return route.fulfill({ response: await route.fetch({ url: baseURL + pathname + search }) });
    return runtime ? route.fulfill({ json: runtime }) : route.abort();
  });
  await page.goto('https://preview.example.invalid/index.html?skip-loader#contact');
  await expect(page.locator('#wizard-availability')).toContainText(idle);
  await expect(page.locator('#wizard-availability')).toContainText('メール・電話・Instagram');
  await answer(page); await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-contact-note')).toContainText(contact);
  await expect(page.locator('#wizard-next')).toHaveText(send);
  await expect(page.locator('#wizard-next')).toBeDisabled();
  if (!runtime) await expect(page.locator('#contact-wizard')).not.toContainText('停止');
  await page.locator('#wizard-reconnect').click();
  await expect(page.locator('#wizard-connection-note')).toContainText(runtime ? '停止中です' : '接続できませんでした');
  await expect(page.locator('#wizard-reconnect')).toBeEnabled();
  await expect(page.locator('#wizard-reconnect')).toHaveText('送信先の接続を確認する');
});

test('テーマ変更は他の回答を残し、相談の目的に合った提案へ', async ({ page }) => {
  await open(page); await page.locator('#wizard-start').click();
  await expect(page.locator('#wizard-description')).toHaveText('答えに合わせて、質問を減らします。');
  await select(page, 'intent', 1); await select(page, 'industry'); await select(page, 'role');
  await select(page, 'current', 1); await select(page, 'pain', 1); await select(page, 'goal', 1);
  await page.locator('#wizard-change-theme').click();
  await expect(page.locator('[name="goal"][value="1"]')).toBeChecked();
  await select(page, 'goal', 4);
  await expect(page.locator('.wizard-theme')).toContainText('数字');
  await page.locator('#wizard-next').click(); await select(page, 'timing', 3); await select(page, 'budget', 4);
  await expect(page.locator('.wizard-recommendation')).toContainText('GA4');
  await expect(page.locator('.wizard-recommendation')).toContainText('お見積もり ／ 内容と素材の状況でご案内');
  await expect(page.locator('.wizard-summary')).toContainText('ある。でも古い・スマホで見づらい');
  await expect(page.locator('.wizard-summary')).toContainText('予約・問い合わせの対応に追われる');
});

test('送信制限の案内と入力保持・保存中の読み上げ状態', async ({ page }) => {
  await summary(page); await fillContact(page);
  await page.route('**/api/contact', async route => {
    await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"please_wait"}' });
  });
  await page.locator('#wizard-next').click();
  await expect(page.locator('#wizard-status')).toContainText('保存しています');
  await expect(page.locator('#contact-form')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#wizard-error')).toContainText('1分ほど待って');
  await expect(page.locator('#contact-email')).toHaveValue('local-test@example.invalid');
  await expect(page.locator('#wizard-next')).toBeEnabled();
});
