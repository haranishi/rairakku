// rairakku.com/100days/（100日チャレンジの中継）を、実ブラウザ3つ（Chromium PC・Chromium スマホ・WebKit iPhone）で確かめる。
//   node scripts/verify-100days.mjs [--relay URL] [--direct URL] [--skip-webkit]
//   環境変数 HOST_MAP=rairakku.com=104.21.0.1 … この回線のDNSが新ドメインを引けないときの向き先の差し替え（Chromiumだけ）
// 既定はプレビュー。本番に当てるときは --relay https://rairakku.com/100days/ --direct https://hundred-days.pages.dev/
// 仕様 → requirements/REQ-100days-mount-2026-10_タスクとテスト.md §4（E-M2・E-M3・P-M1）。
// 守ること: 計測先（GA4）は、DNSとrouteの両方で止める（ページを閉じる瞬間の送信は route だけではすり抜ける）。UAの末尾に hosting-verify を付ける。
import { chromium, webkit, devices } from '@playwright/test';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const RELAY = arg('--relay', 'https://preview-100days.rairakku.pages.dev/100days/').replace(/\/*$/, '/');
const DIRECT = arg('--direct', 'https://mount-preview.hundred-days.pages.dev/').replace(/\/*$/, '/');
const SKIP_WEBKIT = process.argv.includes('--skip-webkit');
const HOST_MAP = process.env.HOST_MAP;
const GA = /googletagmanager\.com|google-analytics\.com|analytics\.google\.com/;
const envs = [
  ['Chromium PC', chromium, devices['Desktop Chrome']],
  ['Chromium スマホ', chromium, devices['Pixel 7']],
  ['WebKit iPhone', webkit, devices['iPhone 13']],
];
let failures = 0;
const ok = (cond, label, detail = '') => { console.log(`  ${cond ? '合格' : '不合格'}  ${label}${detail ? `  ${detail}` : ''}`); if (!cond) failures++; };

// デモ動画が読み込めるか（中継あり・なしで同じ結果なら、中継で悪くなっていない。行き先が Range に 200 で返すのは今の公開も同じ）
async function demoVideo(page, base) {
  await page.goto(base, { waitUntil: 'load' });
  const button = page.locator('.thumb__play[data-demo]').first();
  await button.scrollIntoViewIfNeeded();
  await button.click({ timeout: 8000 });
  await page.locator('#player').waitFor({ state: 'visible', timeout: 8000 });
  return page.waitForFunction(() => {
    const video = document.querySelector('#player-video');
    return video && (video.readyState >= 2 || video.error) ? { ready: video.readyState, error: video.error ? video.error.code : null } : null;
  }, null, { timeout: 12000 }).then(handle => handle.jsonValue()).catch(() => ({ ready: -1, error: 'timeout' }));
}

for (const [label, engine, device] of envs) {
  console.log(`\n== ${label}`);
  if (engine === webkit && SKIP_WEBKIT) { console.log('  （WebKit は省略）'); continue; }
  const rules = ['MAP *.google-analytics.com ~NOTFOUND', 'MAP *.googletagmanager.com ~NOTFOUND'];
  if (HOST_MAP) rules.unshift(`MAP ${HOST_MAP.split('=')[0]} ${HOST_MAP.split('=')[1]}`);
  const browser = await engine.launch(engine === chromium ? { args: [`--host-resolver-rules=${rules.join(', ')}`] } : {});
  const context = await browser.newContext({ ...device, userAgent: `${device.userAgent} hosting-verify`, locale: 'ja-JP' });
  await context.route(GA, route => route.abort());
  const page = await context.newPage();
  const failed = [];
  const consoleErrors = [];
  const deliberate = url => url.includes('nope-nope');   // 404の確認のために、わざと開くURL
  page.on('response', r => { if (r.status() >= 400 && !GA.test(r.url()) && !deliberate(r.url())) failed.push(`${r.status()} ${r.url().slice(0, 90)}`); });
  page.on('requestfailed', r => {
    const why = (r.failure() || {}).errorText || '';
    if (!GA.test(r.url()) && !deliberate(r.url()) && !/cancel|abort|NSURLErrorDomain error -999/i.test(why)) failed.push(`失敗 ${r.url().slice(0, 90)} (${why})`);
  });
  page.on('console', m => {
    const text = m.text();
    if (m.type() === 'error' && !GA.test(m.location().url || '') && !deliberate(m.location().url || '') && !/^Button failed to load, iconName/.test(text) && !/status of 404/.test(text)) consoleErrors.push(text.slice(0, 120));
  });

  await page.goto(RELAY, { waitUntil: 'load' });
  ok((await page.title()).includes('100 DAYS'), '一覧が開く', `(${await page.title()})`);
  ok((await page.locator('link[rel=canonical]').getAttribute('href')) === 'https://rairakku.com/100days/', 'canonical が rairakku.com/100days/');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '横にはみ出さない');
  const card = page.locator('a.btn--primary[href^="./day-001"]').first();
  await Promise.all([page.waitForURL(/\/100days\/day-001-focus-timer\/$/), card.click()]);
  ok(/\/100days\/day-001-focus-timer\/$/.test(page.url()), 'Dayのカードから、/100days/ の下のDayへ移る');
  // 戻るリンク（href="../"）があるDay（Day074）
  await page.goto(`${RELAY}day-074-link-dokumi/`, { waitUntil: 'load' });
  await Promise.all([page.waitForURL(/\/100days\/$/), page.locator('a[href="../"]').first().click()]);
  ok(/\/100days\/$/.test(page.url()), '「一覧へ戻る」で /100days/ に戻る');
  await page.goto(`${RELAY}day-074-link-dokumi/`, { waitUntil: 'load' });
  const privacy = await Promise.all([page.waitForURL(/\/100days\/privacy$/), page.locator('a[href="../privacy"]').first().click()]).then(() => true).catch(() => false);
  ok(privacy, 'プライバシーへのリンクが /100days/privacy に着く');
  await page.goto(`${RELAY}day-001-focus-timer`, { waitUntil: 'load' });
  ok(/\/100days\/day-001-focus-timer\/$/.test(page.url()), 'スラッシュなしのURLが、/100days/…/ に直る');
  const missing = await page.goto(`${RELAY}nope-nope`, { waitUntil: 'load' });
  ok(missing.status() === 404, '存在しないURLは本物の404', `(${missing.status()})`);
  await page.goto(RELAY, { waitUntil: 'load' });
  const api = await page.evaluate(async () => { const r = await fetch('/api/day-009/vehicles'); return { status: r.status, type: r.headers.get('content-type') }; });
  ok(api.status === 200, 'Dayのサーバー側API（/api/day-009/）が同じオリジンで動く', `(${api.status} ${api.type})`);
  const viaRelay = await demoVideo(page, RELAY);
  const direct = await demoVideo(page, DIRECT);
  console.log(`  参考  デモ動画の読み込み: 中継=${JSON.stringify(viaRelay)}  中継なし=${JSON.stringify(direct)}`);
  ok((viaRelay.error === null && viaRelay.ready >= 2) === (direct.error === null && direct.ready >= 2), 'デモ動画: 中継しても、しなくても同じ結果');
  ok(failed.length === 0, '失敗した取得 0件（計測先を除く）', failed.slice(0, 3).join(' | '));
  ok(consoleErrors.length === 0, 'consoleのエラー 0件', consoleErrors.slice(0, 2).join(' | '));
  await browser.close();
}
console.log(`\n中継の実ブラウザ検査: ${failures ? `${failures}件 不合格` : '全て合格'}`);
process.exit(failures ? 1 : 0);
