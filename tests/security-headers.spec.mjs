import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, parseRules, hashesFor, sourceFor, TEMPLATE } from '../scripts/build-headers.mjs';

// 本番（Cloudflare Pages）が付ける防御ヘッダーを、テスト用サーバーのHTML応答にも付けて、
// ブラウザにポリシーを実際に強制させた状態でサイトを動かす。
// CSPで壊れる所（インラインスクリプトのハッシュ漏れ、新しい外部サービスの許可漏れ）は、
// 公開した瞬間に初めて壊れる。ここで先に見つける。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const policy = parseRules(render(root, TEMPLATE)).find(rule => rule.pattern === '/*').set;
const pages = ['start', 'lp', 'index', 'works', 'services', 'about', 'blog', 'news', 'legal', 'privacy', '404', 'mozaiker', 'sonomama-code', 'privacy-mozaiker', 'privacy-sonomama-code'];
const TURNSTILE = 'https://challenges.cloudflare.com';

test.beforeEach(async ({ page, baseURL }) => {
  // 外部への通信は既定で遮断する（他の spec と同じ）。Turnstile だけ、必要なテストが偽物を差し込む。
  await page.route(/^https:\/\//, route => route.abort());
  await page.route(`${baseURL}/**`, async route => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...policy } });
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', event => window.__csp.push(`${event.violatedDirective} <- ${event.blockedURI || 'inline'}`));
  });
});
const violations = page => page.evaluate(() => window.__csp);

for (const name of pages) {
  test(`${name}: CSPを強制しても、ブロックされる読み込み・実行が無い`, async ({ page }) => {
    const response = await page.goto(`/${name}.html?skip-loader`);
    const csp = (await response.allHeaders())['content-security-policy'];
    expect(csp, 'テストの前提: ポリシーが本当に掛かっている').toContain("script-src 'self'");
    await page.waitForLoadState('load');
    await page.waitForTimeout(400);
    expect(await violations(page)).toEqual([]);
  });
}

for (const name of pages) {
  test(`${name}: ビルドが許可するインラインスクリプトは、ブラウザが実行するものと一致する`, async ({ browser, baseURL }) => {
    // 抽出関数どうしの比べ合いでは、同じ誤りを両方がするかもしれない。ブラウザ自身のHTML解釈を正解にする
    // （JavaScriptを無効にして読み込み、DOMに載ったインラインスクリプトの本文を取り出す）。
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`/${name}.html`);
    const texts = await page.evaluate(() => [...document.scripts]
      .filter(script => !script.src && (!script.type || /^(module|(text|application)\/(x-)?(java|ecma)script)$/i.test(script.type.trim())) && script.text.trim())
      .map(script => script.text));
    await context.close();
    const actual = [...new Set(texts.map(sourceFor))].sort();
    expect(hashesFor([readFileSync(path.join(root, `${name}.html`), 'utf8')])).toEqual(actual);
  });
}

test('Google Fonts（スタイルシートとフォント本体）がCSPで許可されている', async ({ page }) => {
  // 他のテストは外部通信を遮断するので、フォントの許可（style-src / font-src）が空振りになる。ここでは固定の応答で実際に通す。
  const families = ['Playfair Display', 'Marcellus', 'Noto Serif JP', 'Noto Sans JP'];
  const fonts = [];
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: families.map(family =>
    `@font-face{font-family:'${family}';font-style:normal;font-weight:400 700;src:url(https://fonts.gstatic.com/s/stub/${family.replace(/ /g, '')}.woff2) format('woff2');}`).join('\n') }));
  await page.route('https://fonts.gstatic.com/**', route => { fonts.push(route.request().url()); return route.fulfill({ contentType: 'font/woff2', body: Buffer.alloc(64) }); });
  await page.goto('/index.html?skip-loader');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  expect(fonts.length, '前提: フォント本体が実際に要求された').toBeGreaterThan(0);
  expect(await violations(page)).toEqual([]);
});

test('ローディング画面（インラインCSS・動画・app.js）も、CSPのもとで最後まで動く', async ({ page }) => {
  await page.goto('/index.html?show-loader');
  await expect(page.locator('#loader')).toHaveCount(0, { timeout: 10_000 });
  expect(await violations(page)).toEqual([]);
});

test('製品ページのインラインスクリプト（ハッシュで許可）が、実際に動く', async ({ page }) => {
  await page.goto('/mozaiker.html?skip-loader');
  const toggle = page.locator('#demoToggle');
  await expect(toggle).toHaveText('クリックで表示');
  await toggle.click();
  await expect(toggle).toHaveText('再度隠す');
  await page.goto('/sonomama-code.html?skip-loader');
  expect(await page.evaluate(() => [typeof window.qrcode, typeof window.SQR])).toEqual(['function', 'object']);
  expect(await violations(page)).toEqual([]);
});

async function openContactStep(page) {
  await page.goto('/index.html?skip-loader#contact');
  await expect(page.locator('#wizard-start')).toBeEnabled();
  await page.locator('#wizard-start').click();
  const choose = async (key, value = 0) => { await page.locator(`input[name="${key}"][value="${value}"]`).check(); await page.locator('#wizard-next').click(); };
  await choose('intent', 0); await choose('industry'); await choose('role'); await choose('deliverable', 1); await choose('goal');
  await page.locator('#wizard-next').click();
  await choose('timing', 3); await choose('budget', 4);
  await page.locator('#wizard-next').click();
}

test('Turnstile（外部スクリプト＋iframe）がCSPのもとで読み込まれ、安全確認まで進める', async ({ page }) => {
  await page.route('**/api/runtime', route => route.fulfill({ json: { mode: 'cloud', ready: true, mail: true, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud' } }));
  // 本物のTurnstileには通信しない。ただし読み込み元(script)と枠(iframe)のURLは本物と同じにして、CSPの許可を通す。
  await page.route(`${TURNSTILE}/turnstile/v0/api.js*`, route => route.fulfill({ contentType: 'text/javascript', body: `
    window.turnstile = {
      render(target, options) {
        const frame = document.createElement('iframe');
        frame.id = 'stub-turnstile-frame'; frame.title = 'stub';
        frame.src = '${TURNSTILE}/cdn-cgi/challenge-platform/stub';
        frame.addEventListener('load', () => options.callback('stub-token'));
        target.append(frame);
        return 'stub-widget';
      },
      remove() {},
    };` }));
  await page.route(`${TURNSTILE}/cdn-cgi/challenge-platform/stub`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>stub</title><p>stub</p>' }));
  await openContactStep(page);
  await expect(page.locator('#contact-challenge-status')).toHaveText('安全確認が完了しました。');
  await expect(page.locator('#stub-turnstile-frame')).toBeAttached();
  expect(await violations(page)).toEqual([]);
});

test('許可していないものは実際にブロックされる（上のテストが空振りしていない証拠）', async ({ page, baseURL }) => {
  // 自サイト('self')のスクリプトは読み込める。その中で eval / Function を使うのは、それでも禁止。
  await page.route(`${baseURL}/__probe.js`, route => route.fulfill({ contentType: 'text/javascript', body:
    "try{eval('window.__ran.ev=true')}catch(e){window.__ran.evalBlocked=true};" +
    "try{new Function('window.__ran.fn=true')()}catch(e){window.__ran.fnBlocked=true}" }));
  await page.goto('/index.html?skip-loader');
  await page.evaluate(() => {
    window.__ran = {};
    const probe = document.createElement('script'); probe.src = '/__probe.js'; document.head.append(probe);
    const inline = document.createElement('script'); inline.textContent = 'window.__ran.inline = true'; document.head.append(inline);
    const external = document.createElement('script'); external.src = 'https://evil.example/x.js'; document.head.append(external);
    const frame = document.createElement('iframe'); frame.src = 'https://evil.example/'; document.body.append(frame);
  });
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.__ran)).toEqual({ evalBlocked: true, fnBlocked: true });
  const directives = (await violations(page)).map(entry => entry.split(' <- ')[0]);
  expect(directives).toEqual(expect.arrayContaining(['script-src-elem', 'frame-src']));
});

test('他のサイトの枠（iframe）には入れない', async ({ page, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'ブロックされた枠のURLの見え方がエンジンごとに違うため、Chromiumで確かめる');
  const attacker = baseURL.replace('127.0.0.1', 'localhost'); // 別オリジン（同じ端末内なので Private Network Access の影響も出ない）
  const target = `${baseURL}/index.html?skip-loader`;
  await page.route(`${attacker}/attacker`, route => route.fulfill({ contentType: 'text/html', body: `<iframe src="${target}" width="600" height="400"></iframe>` }));
  const framed = async () => {
    await page.goto(`${attacker}/attacker`);
    await page.waitForTimeout(1200);
    return page.frames().some(frame => frame.url().startsWith(`${baseURL}/index.html`));
  };
  // 対照実験: 防御ヘッダーを付けなければ、同じ手順で枠に入る。これが無いと「枠が読めなかっただけ」と区別できない。
  // route.continue() は使わない。localhost → 127.0.0.1 の実通信は Chrome の Local Network Access に止められる
  // （ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS）。Node 側で取得して応答として渡せば、保護あり側と同じ経路になる。
  await page.route(`${baseURL}/index.html*`, async route => route.fulfill({ response: await route.fetch() }));
  expect(await framed(), '対照: 防御なしなら埋め込める').toBe(true);
  await page.unroute(`${baseURL}/index.html*`);
  expect(await framed(), '防御ヘッダーがあれば埋め込めない').toBe(false);
});
