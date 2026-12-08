import { expect, test } from '@playwright/test';

// 広告の完了計測を、実ブラウザで確かめる。本番の analytics.js はローカルのホストでは動かないので、
// window.LilacAnalytics を「呼ばれたことを記録するだけ」の偽物に置き換え、
// フォームの成否と、ホームページ案／かんたん相談の振り分けを見る。外部への通信はすべて止める。
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.route('**/api/contact', route => route.fulfill({ status: 201, json: { received: true, mode: 'local', id: route.request().postDataJSON().id } }));
  await page.addInitScript(() => {
    window.adsRecorded = { events: [], conversions: [] };
    window.LilacAnalytics = {
      event: (name, params) => window.adsRecorded.events.push([name, params]),
      conversion: kind => window.adsRecorded.conversions.push(kind),
    };
  });
});

const recorded = page => page.evaluate(() => JSON.parse(JSON.stringify(window.adsRecorded)));
const successes = events => events.filter(([name]) => name === 'quick_success');

async function sendQuickForm(page) {
  await page.locator('#quick-industry').selectOption('1');
  await page.locator('#quick-name').fill('Quick Name');
  await page.locator('#quick-email').fill('quick@example.invalid');
  await page.locator('#quick-consent').check();
  await page.locator('#quick-submit').click();
}

test('ホームページ案の申し込みが受け付けられると、広告へは draft だけを1回送る', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#draft');
  await page.getByRole('radio', { name: 'ホームページ', exact: true }).click();
  await page.locator('#draft-next').click();
  await page.locator('#draft-industry').selectOption('0');
  await page.locator('#draft-service').fill('個人情報にあたる店名');
  await page.locator('#draft-form button[type="submit"]').click();
  await expect(page.locator('#quick-notes')).toHaveValue(/^【無料のホームページ案の申し込み】/);
  await sendQuickForm(page);
  await expect(page.locator('#quick-done')).toBeVisible();
  const { events, conversions } = await recorded(page);
  expect(conversions).toEqual(['draft']);
  expect(successes(events)).toEqual([['quick_success', { site_page: 'lp', lead_kind: 'draft' }]]);
  expect(JSON.stringify(events)).not.toMatch(/Quick Name|quick@example|個人情報/);   // 入力内容は計測に載せない
});

test('かんたん相談が受け付けられると、広告へは consult を1回送る', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#contact');
  await sendQuickForm(page);
  await expect(page.locator('#quick-done')).toBeVisible();
  const { events, conversions } = await recorded(page);
  expect(conversions).toEqual(['consult']);
  expect(successes(events)).toEqual([['quick_success', { site_page: 'lp', lead_kind: 'consult' }]]);
});

test('ホームページ案の見出しを消して送ると、案ではなく相談として数える', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#draft');
  await page.getByRole('radio', { name: 'ホームページ', exact: true }).click();
  await page.locator('#draft-next').click();
  await page.locator('#draft-industry').selectOption('0');
  await page.locator('#draft-service').fill('食堂');
  await page.locator('#draft-form button[type="submit"]').click();
  await page.locator('#quick-notes').fill('見出しを消して、自分の言葉だけにした。');
  await sendQuickForm(page);
  await expect(page.locator('#quick-done')).toBeVisible();
  expect((await recorded(page)).conversions).toEqual(['consult']);
});

for (const status of [422, 500]) {
  test(`受付に失敗した（${status}）ときは、完了も広告の計測も送らない`, async ({ page }) => {
    await page.route('**/api/contact', route => route.fulfill({ status, json: {} }));
    await page.goto('/lp.html?skip-loader&mo=off#contact');
    await sendQuickForm(page);
    await expect(page.locator('#quick-error')).toBeVisible();
    await expect(page.locator('#quick-done')).toBeHidden();
    const { events, conversions } = await recorded(page);
    expect(conversions).toEqual([]);
    expect(successes(events)).toEqual([]);
  });
}

test('ホームの営業送信は vendor_pitch_success のみを送り、広告の完了計測は呼ばない', async ({ page }) => {
  await page.goto('/index.html?skip-loader&mo=off#contact');
  await page.locator('input[name="purpose"][value="3"]').check();
  await page.locator('#quick-company').fill('テスト営業株式会社');
  await page.locator('#quick-name').fill('営業 太郎');
  await page.locator('#quick-email').fill('sales@example.invalid');
  await page.locator('#quick-notes').fill('ご提案の内容');
  await page.locator('#quick-consent').check();
  await page.locator('#quick-submit').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  const { events, conversions } = await recorded(page);
  expect(conversions).toEqual([]);
  expect(successes(events)).toEqual([]);
  expect(events.filter(([name]) => name === 'vendor_pitch_success')).toEqual([['vendor_pitch_success', { site_page: 'index' }]]);
});

test('quick_start は入力欄を触った最初の1回だけ。営業の入力とラジオを押しただけでは数えない', async ({ page }) => {
  await page.goto('/index.html?skip-loader&mo=off#contact');
  const starts = async () => (await recorded(page)).events.filter(([name]) => name === 'quick_start');
  await page.locator('input[name="purpose"][value="3"]').check();
  await page.locator('#quick-company').fill('テスト営業株式会社');
  await page.locator('#quick-name').fill('営業 太郎');
  expect(await starts()).toEqual([]);
  // 見積もりへ切り替えただけでは数えない。次に入力欄を触った時点で、1回だけ数える
  await page.locator('input[name="purpose"][value="1"]').check();
  expect(await starts()).toEqual([]);
  await page.locator('#quick-email').fill('quick@example.invalid');
  expect(await starts()).toEqual([['quick_start', { site_page: 'index' }]]);
  await page.locator('#quick-name').fill('山田 太郎');
  expect(await starts()).toHaveLength(1);
});

for (const [value, kind] of [['1', 'estimate'], ['2', 'online']]) {
  test(`ホームの${kind}は lead_kind に用件名を載せ、広告は consult を送る`, async ({ page }) => {
    await page.goto('/index.html?skip-loader&mo=off#contact');
    await page.locator(`input[name="purpose"][value="${value}"]`).check();
    if (value === '2') await page.locator('#quick-slots').fill('12/15午後');
    await sendQuickForm(page);
    await expect(page.locator('#quick-done')).toBeVisible();
    const { events, conversions } = await recorded(page);
    expect(conversions).toEqual(['consult']);
    expect(successes(events)).toEqual([['quick_success', { site_page: 'index', lead_kind: kind }]]);
  });
}

test('LP・LP-Bの送信本文は従来どおり purpose を含まない', async ({ page }) => {
  for (const path of ['/lp.html?skip-loader&mo=off#contact', '/lp-b.html?skip-loader&mo=off#contact']) {
    const sent = [];
    await page.unroute('**/api/contact');
    await page.route('**/api/contact', route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      return route.fulfill({ status: 201, json: { received: true, mode: 'local', id: body.id } });
    });
    await page.goto(path);
    await sendQuickForm(page);
    await expect(page.locator('#quick-done')).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0].answers).toEqual({ industry: 1, deliverable: 6 });
    expect('purpose' in sent[0].answers).toBe(false);
    expect('slots' in sent[0].contact).toBe(false);
  }
});
