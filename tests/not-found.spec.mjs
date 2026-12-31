// 存在しないURLに来た人に返す 404 ページ。どの深さのURLでも、見た目が崩れず、トップへ戻れること。
// 手元の配信は、Cloudflare Pages と同じく、見つからないURLに 404.html を 404 で返す。
import { test, expect } from '@playwright/test';

for (const missing of ['/not-there', '/a/b', '/works/old/page/', '/a/b/c.html']) {
  test(`${missing} でも404ページが崩れず、トップへ戻れる`, async ({ page, baseURL }) => {
    await page.route(/^https:\/\//, route => route.abort());
    const failed = [], errors = [];
    page.on('response', response => { if (response.status() >= 400 && response.request().resourceType() !== 'document') failed.push(`${response.status()} ${response.url()}`); });
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(`${missing}?skip-loader`, { waitUntil: 'load' });
    expect(response.status()).toBe(404);
    await expect(page.locator('h1')).toHaveText('ページが見つかりませんでした');
    expect(failed, 'CSS・スクリプト・画像が読み込めていない').toEqual([]);
    expect(errors).toEqual([]);
    await expect(page.locator('.site-header')).toHaveCSS('position', 'fixed');
    await expect(page.locator('html')).toHaveAttribute('data-mo', /./);
    expect(await page.locator('.error-page img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);

    // 相対の書き方（works.html・assets/…）を1つも残さない。ページ内の #… と外部は別。
    const references = await page.locator('[href],[src],[data-src],[srcset],[poster]').evaluateAll(nodes => nodes.flatMap(node => ['href', 'src', 'data-src', 'srcset', 'poster'].map(name => node.getAttribute(name)).filter(value => value !== null)));
    expect(references.length).toBeGreaterThan(20);
    expect(references.filter(value => !/^(\/(?!\/)|#|https:\/\/|mailto:|tel:)/.test(value))).toEqual([]);

    await page.getByRole('link', { name: 'トップへ戻る' }).click();
    await expect(page).toHaveURL(`${baseURL}/index.html`);
    await expect(page.locator('#contact-quick')).toBeAttached();
  });
}
