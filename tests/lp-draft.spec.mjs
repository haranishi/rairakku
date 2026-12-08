import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

test('案を作るCTAから申し込み欄へ移動し、先頭行と案内が入る（同意は未チェック・quick_startは未発火）', async ({ page }) => {
  const events = [];
  await page.route('**/api/events', route => {
    events.push(route.request().postDataJSON());
    return route.fulfill({ json: { recorded: true, mode: 'local' } });
  });
  await page.goto('/lp.html?skip-loader&mo=off');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  await page.locator('#top').getByRole('link', { name: /ホームページ案を無料で作る/ }).click();
  await expect(page).toHaveURL(/#draft$/);
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await expect(page.locator('#quick-notes')).toHaveValue('【無料のホームページ案の申し込み】\n');
  await expect(page.locator('#quick-notes-count')).toHaveText('18 / 5000文字');
  // タッチ端末は画面キーボードを開かないよう見出しへ、マウス・キーボードの端末はお名前の欄へ移す
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  await expect(page.locator(touch ? '#contact-title' : '#quick-name')).toBeFocused();
  await expect(page.locator('#quick-consent')).not.toBeChecked();
  expect(events.filter(e => e.event === 'quick_start')).toEqual([]);
});

test('#draft で直接開くと、先頭行と案内が最初から入る', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#draft');
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await expect(page.locator('#quick-notes')).toHaveValue('【無料のホームページ案の申し込み】\n');
  await expect(page.locator('#quick-notes-count')).toHaveText('18 / 5000文字');
});

test('相談CTAを押すと自動の見出し行だけを外し、自分の文章は残す', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#draft');
  const notes = page.locator('#quick-notes');
  await expect(notes).toHaveValue('【無料のホームページ案の申し込み】\n');
  await notes.fill('【無料のホームページ案の申し込み】\n夕方にご連絡ください。');
  await page.locator('#top').getByRole('link', { name: '相談だけする', exact: true }).click();
  await expect(page).toHaveURL(/#contact$/);
  await expect(page.locator('#quick-draft-note')).toBeHidden();
  await expect(notes).toHaveValue('夕方にご連絡ください。');
});

test('ご相談内容に先に書いた文章があるときは、案を作るCTAで先頭に見出し行を足し、文章は残す', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#contact');
  const notes = page.locator('#quick-notes');
  await notes.fill('まずは見積もりだけ知りたいです。');
  await page.locator('.lpa-band').first().locator('a.lpa-band__btn').click();
  await expect(page).toHaveURL(/#draft$/);
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  // 案内文（案の申し込みになります）と実際の送信内容（見出し行つき＝lead=draft）がずれないようにする
  await expect(notes).toHaveValue('【無料のホームページ案の申し込み】\nまずは見積もりだけ知りたいです。');
  // もう一度押しても見出し行は重ならない。相談CTAで自動の行だけが外れ、文章は残る
  await page.locator('.lpa-band').first().locator('a.lpa-band__btn').click();
  await expect(notes).toHaveValue('【無料のホームページ案の申し込み】\nまずは見積もりだけ知りたいです。');
  await page.locator('#top').getByRole('link', { name: '相談だけする', exact: true }).click();
  await expect(notes).toHaveValue('まずは見積もりだけ知りたいです。');
});

test('Cmd/Ctrl を押したクリックは、ブラウザ本来の動きに任せる（見出し行も足さない）', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#contact');
  const result = await page.evaluate(() => new Promise(resolve => {
    const link = document.querySelector('#top a[href="#draft"]');
    // window は document より後に動く。ここで defaultPrevented が立っていれば、lp-draft.js が止めている
    window.addEventListener('click', event => { resolve({ prevented: event.defaultPrevented }); event.preventDefault(); }, { once: true });
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
  }));
  expect(result.prevented).toBe(false);
  await expect(page.locator('#quick-notes')).toHaveValue('');
});

test('計測: ヘッダー・本文・固定ボタン・連絡先のクリックが、場所つきの contact_click として1回ずつ送られる', async ({ page }) => {
  // lp-draft.js がリンクの既定の動き（preventDefault）を止めても、計測（site-events.js）は数え続ける
  const events = [];
  await page.route('**/api/events', route => {
    events.push(route.request().postDataJSON());
    return route.fulfill({ json: { recorded: true, mode: 'local' } });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/lp.html?skip-loader&mo=off');
  // メール・電話・Instagram はページを離れてしまう。document の後に動く window で、移動だけを止める
  await page.evaluate(() => window.addEventListener('click', event => {
    if (event.target.closest('a[href^="mailto:"], a[href^="tel:"], a[href^="https://instagram.com/"]')) event.preventDefault();
  }));
  const places = () => events.filter(e => e.event === 'contact_click').map(e => e.placement);
  await page.locator('#header .lpa-hbtn--ghost').click();
  await page.locator('#top').getByRole('link', { name: '相談だけする', exact: true }).click();
  for (const prefix of ['mailto:', 'tel:', 'https://instagram.com/']) await page.locator(`.lp-channels a[href^="${prefix}"]`).click();
  await expect.poll(places).toEqual(['header', 'body', 'email', 'phone', 'instagram']);
  // 案の申し込みのCTA（#draft）は固定ボタンの外では contact_click に数えない（成果は quick_success の lead=draft で数える）
  await page.locator('#top').getByRole('link', { name: /ホームページ案を無料で作る/ }).click();
  await expect(page).toHaveURL(/#draft$/);
  // スマホ幅の固定ボタン: 電話は phone、主ボタンは floating
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 2400));
  await expect(page.locator('.floating-cta')).not.toHaveClass(/is-hidden/);
  // 主ボタンは相談欄へ移ると隠れるので、電話を先に押す
  await page.locator('.floating-cta a[href^="tel:"]').click();
  await page.locator('.floating-cta a[href="#contact"]').click();
  await expect.poll(places).toEqual(['header', 'body', 'email', 'phone', 'instagram', 'phone', 'floating']);
});

test('受け付けた後にもう一度案を作るCTAを押しても、受付画面は消さずに案内する', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#contact');
  await page.evaluate(() => {
    document.getElementById('quick-fields').hidden = true;
    document.getElementById('quick-done').hidden = false;
  });
  await page.locator('.lpa-band').first().locator('a.lpa-band__btn').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await expect(page.locator('#quick-draft-note')).toContainText('すでに受け付けています');
  await expect(page.locator('#quick-reset')).toBeFocused();
});

test('畳んだ任意欄に不正なURLがある状態で送信すると、自動で開いてエラーを示す', async ({ page }) => {
  await page.goto('/lp.html?skip-loader&mo=off#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  const extra = page.locator('.lpa-form-extra');
  await extra.locator('> summary').click();
  await page.locator('#quick-links').fill('javascript:alert(1)');
  await extra.locator('> summary').click();
  await expect(extra).not.toHaveAttribute('open', '');
  await page.locator('#quick-name').fill('山田 花子');
  await page.locator('#quick-email').fill('hanako@example.invalid');
  await page.locator('#quick-industry').selectOption('0');
  await page.locator('#quick-consent').check();
  await page.locator('#quick-submit').click();
  await expect(extra).toHaveAttribute('open', '');
  await expect(page.locator('#quick-links')).toHaveAttribute('aria-invalid', 'true');
});

test.describe('JavaScriptなしの入口', () => {
  test.use({ javaScriptEnabled: false });
  test('無料案CTAから申し込み欄へ移動でき、連絡先3つが見える', async ({ page }) => {
    await page.goto('/lp.html');
    await page.locator('#top').getByRole('link', { name: /ホームページ案を無料で作る/ }).click();
    await expect(page).toHaveURL(/#draft$/);
    await expect(page.locator('#contact noscript')).toBeVisible();
    const channels = page.locator('.lp-channels a');
    await expect(channels).toHaveCount(3);
    for (const a of await channels.all()) await expect(a).toBeVisible();
  });
});
