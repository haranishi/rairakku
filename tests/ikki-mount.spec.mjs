import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, parseRules, TEMPLATE } from '../scripts/build-headers.mjs';

// 個人サイト（/lab/）の取り込みを、本番（Cloudflare Pages）に近い条件で通して見る。
// - 本番が付ける防御ヘッダー（CSP）を HTML 応答に付け、ブラウザに実際に強制させる
// - 外部への通信は遮断する（GA4 に検査のデータを漏らさない。analytics.js は rairakku.com 以外では何も送らない設計だが、それも確かめる）
// - リンク切れ・/lab → /lab/ の転送・manifest を配らないこと
// 仕様: requirements/REQ-ikki-mount-2026-11*.md
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const policy = parseRules(render(root, TEMPLATE)).find(rule => rule.pattern === '/*').set;

function routesUnder(dir = path.join(root, 'lab'), prefix = '/lab/') {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!entry.name.startsWith('_')) found.push(...routesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`)); }
    else if (entry.name === 'index.html') found.push(prefix);
  }
  return found.sort();
}
const pages = routesUnder();

async function guard(page, baseURL) {
  const external = [];
  page.on('request', request => { if (!request.url().startsWith(baseURL)) external.push(request.url()); });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  await page.route(`${baseURL}/**`, async route => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...policy } });
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', event => window.__csp.push(`${event.violatedDirective} <- ${event.blockedURI || 'inline'}`));
  });
  return external;
}

test('取り込まれたページがある（空の取り込みで全部通ってしまうのを防ぐ）', () => {
  expect(pages).toContain('/lab/');
  expect(pages.length).toBeGreaterThanOrEqual(4);
});

test('/lab は 308 で /lab/ へ（Cloudflare Pages と同じ）', async ({ request }) => {
  const response = await request.get('/lab', { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers().location).toBe('/lab/');
});

for (const route of pages) {
  test(`${route}: CSPを強制しても壊れず、外部へ通信せず、canonical・計測・プライバシーが揃う`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const external = await guard(page, baseURL);
    const response = await page.goto(`${route}?skip-loader`);
    expect(response.status()).toBe(200);
    const csp = (await response.allHeaders())['content-security-policy'];
    expect(csp, 'テストの前提: ポリシーが本当に掛かっている').toContain("script-src 'self'");
    await page.waitForLoadState('load');
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__csp), 'CSPに止められた読み込み・実行').toEqual([]);
    expect(external, '外部への通信を試みた（GA4に検査を漏らす危険）').toEqual([]);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://rairakku.com${route}`);
    expect(await page.locator('script[src="/analytics.js"]').count(), '計測は /analytics.js の1つだけ').toBe(1);
    expect(await page.locator('a[href$="/privacy"]').count(), 'プライバシーポリシーへのリンク').toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '375pxで横にはみ出さない').toBe(true);
  });
}

test('取り込んだ全ページのリンク・画像・スクリプトが、手元の配信で200になる', async ({ request }) => {
  const targets = new Set();
  for (const route of pages) {
    const html = readFileSync(path.join(root, route.slice(1), 'index.html'), 'utf8');
    for (const [, value] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const local = value.replace(/^https:\/\/rairakku\.com/, '');
      if (!local.startsWith('/') || local.startsWith('//')) continue; // 外部・mailto・ページ内
      targets.add(local.replace(/[?#].*$/, ''));
    }
    for (const [, value] of html.matchAll(/\ssrcset="([^"]+)"/g)) for (const part of value.split(',')) { const u = part.trim().split(/\s+/)[0]; if (u.startsWith('/')) targets.add(u); }
  }
  // Pages Functions が担当するパス（/100days/ の中継・/api/）は、手元の簡易配信には無い。
  // 確かめられない代わりに、本番で Functions が担当していること（_routes.json）を確かめる。
  const functionsRoutes = JSON.parse(readFileSync(path.join(root, 'cloudflare/_routes.json'), 'utf8')).include;
  const handledByFunctions = target => functionsRoutes.some(pattern => (pattern.endsWith('/*') ? target.startsWith(pattern.slice(0, -1)) : target === pattern || target === `${pattern}/`));
  const broken = [];
  for (const target of targets) {
    if (handledByFunctions(target)) continue;
    const response = await request.get(target, { maxRedirects: 0 });
    if (response.status() !== 200) broken.push(`${response.status()} ${target}`);
  }
  expect([...targets].filter(handledByFunctions), 'Functions担当のリンクは、年表の100日チャレンジだけのはず').toEqual(['/100days/']);
  expect(targets.size, '調べた数が少なすぎる').toBeGreaterThan(10);
  expect(broken).toEqual([]);
});

test('sitemap は /lab/ の全ページを、ライラックの正規URLで載せる', async ({ request }) => {
  const response = await request.get('/lab/sitemap.xml');
  expect(response.status()).toBe(200);
  const locs = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  expect(locs.every(loc => loc.startsWith('https://rairakku.com/lab/'))).toBe(true);
  for (const route of pages) expect(locs, `${route} が sitemap に無い`).toContain(`https://rairakku.com${route}`);
});

test('manifest・存在しないページは配らない', async ({ request }) => {
  expect((await request.get('/lab/MOUNT-MANIFEST.json')).status()).toBe(404);
  expect((await request.get('/lab/_headers')).status()).toBe(404);
  const missing = await request.get('/lab/not-there/');
  expect(missing.status()).toBe(404);
  // 返るのは個人サイトの404（ライラックの404ではない）。Cloudflare Pages は、見つからないパスに「いちばん近い 404.html」を返す。
  expect(await missing.text()).toContain('ページが見つかりません');
});

// プレビュー配信（2026-11-03）で見つけた不備の再発防止：lab/404.html が無いと、見つからない /lab/… にライラックの404が返り、
// その相対パスの CSS・画像が /lab/…/ の下で探されて崩れた。手元の配信も、同じ「いちばん近い404」を返すようにしてある。
test('存在しない /lab/… は、個人サイトの404を返し、読み込みが崩れない', async ({ page, baseURL }) => {
  const external = await guard(page, baseURL);
  const failed = [];
  page.on('response', response => {
    if (response.status() >= 400 && response.request().resourceType() !== 'document') failed.push(`${response.status()} ${response.url()}`);
  });
  const response = await page.goto('/lab/deep/not-there/');
  expect(response.status()).toBe(404);
  await page.waitForLoadState('load');
  await page.waitForTimeout(300);
  expect(failed, '404ページの CSS・スクリプト・画像が読み込めていない').toEqual([]);
  expect(await page.evaluate(() => window.__csp), 'CSPに止められた読み込み・実行').toEqual([]);
  expect(external, '外部への通信を試みた').toEqual([]);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(await page.evaluate(() => document.styleSheets.length), 'スタイルシートが当たっていない').toBeGreaterThan(0);
  await expect(page.locator('a[href="/lab/"]').first()).toBeVisible();
});

// 本人の決定（2026-11-03）：ライラックの「わたしについて」から、個人サイトの年表へ1行のリンクを張る（検索評価の紐付け）。
test('ライラックの「わたしについて」から、個人サイトの年表（/lab/about/）へリンクがあり、リンク先が開く', async ({ page, request }) => {
  await page.goto('/about.html');
  const link = page.locator('a[href="/lab/about/"]');
  await expect(link).toHaveCount(1);
  await expect(link).toContainText('個人サイトの年表');
  expect((await request.get('/lab/about/')).status()).toBe(200);
});
