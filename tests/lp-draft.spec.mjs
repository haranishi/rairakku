import { expect, test } from '@playwright/test';
import contactData from '../contact-data.js';

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto('/lp.html?skip-loader&mo=off#draft');
});

test('キーボードで3画面を進み、既存フォームに申し込み内容を引き継ぐ', async ({ page, browserName }) => {
  // WebKit(Safari)の初期設定は Tab でチェックボックスへ移らないので、そのときだけ直接フォーカスして Space を押す。
  const press = async name => {
    if (browserName === 'webkit') await page.getByRole('checkbox', { name }).focus();
    else await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
  };
  const form = page.locator('#draft-form');
  const steps = form.locator('fieldset');
  const next = form.getByRole('button', { name: '次へ' });
  const finish = form.getByRole('button', { name: 'お名前の入力へ（4/4）' });
  const notes = page.locator('#quick-notes');
  await notes.fill('夕方にご連絡ください。');
  await form.getByRole('radio', { name: 'ホームページ', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(steps.nth(1).locator('legend')).toBeFocused();
  await press('問い合わせ');
  await press('予約・来店');
  await next.press('Enter');
  await expect(steps.nth(2).locator('legend')).toBeFocused();

  await finish.press('Enter');
  await expect(page.locator('#draft-industry')).toBeFocused();
  for (const [key, error] of [['industry', '業種を選んでください。'], ['service', '商品・サービスを入力してください。']]) {
    const field = page.locator('#draft-' + key);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription(error);
  }
  await expect(page.locator('#draft-industry option')).toHaveText(['選択してください', ...contactData.questions.industry.options]);
  await page.locator('#draft-industry').selectOption('1');
  await page.locator('#draft-company').fill('みどり整体');
  await page.locator('#draft-service').fill('整体院');
  await page.locator('#draft-links').fill('https://shop.example/');
  await finish.press('Enter');

  await expect(page.locator('#quick-industry')).toHaveValue('1');
  await expect(page.locator('#quick-deliverable')).toHaveValue('1');
  await expect(page.locator('#quick-company')).toHaveValue('みどり整体');
  await expect(page.locator('#quick-links')).toHaveValue('https://shop.example/');
  await expect(notes).toHaveValue('【無料のホームページ案の申し込み】\n作りたいもの：LP（1ページ）\n実現したいこと：問い合わせ、予約・来店\n商品・サービス：整体院\n\n夕方にご連絡ください。');
  await expect(page.locator('#quick-draft-note')).toBeInViewport();
  await expect(page.locator('#quick-name')).toBeFocused();
  await expect(page.locator('#quick-consent')).not.toBeChecked();

  await form.getByRole('button', { name: '戻る' }).click();
  await expect(steps.nth(1).locator('legend')).toBeFocused();
  await form.getByRole('checkbox', { name: '問い合わせ' }).uncheck();
  await form.getByRole('checkbox', { name: '予約・来店' }).uncheck();
  await form.getByRole('button', { name: '戻る' }).click();
  await expect(steps.first().locator('legend')).toBeFocused();
  await form.getByRole('radio', { name: 'おまかせ' }).click();
  await next.click();
  await finish.click();
  await expect(page.locator('#quick-deliverable')).toHaveValue('6');
  await expect(notes).toHaveValue('【無料のホームページ案の申し込み】\n作りたいもの：おまかせ\n実現したいこと：未選択\n商品・サービス：整体院\n\n夕方にご連絡ください。');
});

test('既存の相談文を切り捨てず、合計5,000字まで引き継ぐ', async ({ page }) => {
  const notes = page.locator('#quick-notes');
  const original = 'あ'.repeat(contactData.contactFields.notes.max);
  await notes.fill(original);
  await page.getByRole('radio', { name: 'ホームページ', exact: true }).click();
  await page.locator('#draft-next').click();
  await page.locator('#draft-industry').selectOption('0');
  await page.locator('#draft-service').fill('食堂');
  const finish = page.locator('#draft-form button[type="submit"]');
  await finish.click();
  await expect(page.locator('#draft-length-error')).toBeVisible();
  await expect(page.locator('#draft-length-error')).toContainText('合わせて5,000字まで');
  await expect(notes).toHaveValue(original);
  const block = '【無料のホームページ案の申し込み】\n作りたいもの：ホームページ\n実現したいこと：未選択\n商品・サービス：食堂\n\n';
  const tail = original.slice(block.length);
  await notes.fill(tail);
  await finish.click();
  await expect(page.locator('#quick-deliverable')).toHaveValue('0');
  await expect(notes).toHaveValue(block + tail);
  await expect(page.locator('#quick-notes-count')).toHaveText('5000 / 5000文字');
  await expect(page.locator('#quick-name')).toBeFocused();
});

test.describe('JavaScriptなしの入口', () => {
  test.use({ javaScriptEnabled: false });
  test('無料作成欄から相談欄へ進める', async ({ page }) => {
    await expect(page.locator('#draft-form')).toBeHidden();
    const link = page.locator('#draft').getByRole('link', { name: /相談フォームから\s*申し込む/ });
    await expect(link).toBeVisible();
    // JavaScript が無いときの読み込み画面は、CSS だけで約4秒後に消える(loader-safety)。
    await expect(page.locator('#loader')).toBeHidden({ timeout: 10000 });
    await link.click();
    await expect(page).toHaveURL(/#contact$/);
  });
});

test('相談フォームに先に書いた名前とURLは消さず、省いた https:// は補う', async ({ page }) => {
  await page.locator('#quick-company').fill('先に書いた店');
  await page.locator('#quick-links').fill('https://first.example/');
  await page.getByRole('radio', { name: 'ホームページ', exact: true }).click();
  await page.locator('#draft-next').click();
  await page.locator('#draft-industry').selectOption('0');
  await page.locator('#draft-service').fill('食堂');
  await page.locator('#draft-links').fill('@insta');
  const finish = page.locator('#draft-form button[type="submit"]');
  await finish.click();
  await expect(page.locator('#draft-links-error')).toContainText('https://');
  await expect(page.locator('#quick-links')).toHaveValue('https://first.example/');
  await page.locator('#draft-links').fill('second.example/menu');
  await finish.click();
  await expect(page.locator('#quick-company')).toHaveValue('先に書いた店');
  await expect(page.locator('#quick-links')).toHaveValue('https://first.example/\nhttps://second.example/menu');
});

test('1画面目に戻ると「次へ」で進める', async ({ page }) => {
  await expect(page.locator('#draft-resume')).toBeHidden();
  await page.getByRole('radio', { name: 'おまかせ' }).click();
  await page.locator('#draft-back-2').click();
  await page.locator('#draft-resume').click();
  await expect(page.locator('#draft-form fieldset').nth(1)).toBeVisible();
});

test('受け付けた後にもう一度進んでも、受付の画面は消さずに案内する', async ({ page }) => {
  // 受付済みの画面が出ている状態をつくる(送信はしない)。
  await page.evaluate(() => { document.getElementById('quick-fields').hidden = true; document.getElementById('quick-done').hidden = false; });
  await page.getByRole('radio', { name: 'ホームページ', exact: true }).click();
  await page.locator('#draft-next').click();
  await page.locator('#draft-industry').selectOption('0');
  await page.locator('#draft-service').fill('食堂');
  await page.locator('#draft-form button[type="submit"]').click();
  await expect(page.locator('#quick-done')).toBeVisible();
  await expect(page.locator('#quick-draft-note')).toBeVisible();
  await expect(page.locator('#quick-draft-note')).toContainText('すでに受け付けています');
  await expect(page.locator('#quick-reset')).toBeFocused();
});

test('矢印キーで選んだだけでも「次へ」で進める', async ({ page, browserName }) => {
  await page.getByRole('radio', { name: 'ホームページ', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#draft-resume')).toBeVisible();
  await page.locator('#draft-resume').press('Enter');
  await expect(page.locator('#draft-form fieldset').nth(1)).toBeVisible();
});
