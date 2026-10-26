// 動きの性能を測る部品（テストではない）。motion-perf.spec.mjs と、T0 の基準測定が使う。
// 測るもの: 読み込み（LCP・FCP・読み込み中の CLS・転送の実寸）と、全体をスクロールする間の
// CLS・50ms超のタスク・レイアウト回数・エンジンの1コマ（LilacMotion.stats がある場合）。
// ヘッドレスには GPU が無いので、ここで測れるのは主スレッドの負荷とレイアウトまで（実機の滑らかさは測れない）。
import { brotliCompressSync } from 'node:zlib';
import { chromium, devices } from '@playwright/test';

/** Chrome DevTools の「Slow 4G」と同じ値。REQ-mobile-2026-10 の基準と揃える。 */
export const SLOW_4G = { offline: false, latency: 150, downloadThroughput: Math.round(1.6 * 1024 * 1024 / 8), uploadThroughput: Math.round(750 * 1024 / 8) };

async function cdpMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const get = (name) => (metrics.find((m) => m.name === name) || {}).value || 0;
  return { layout: get('LayoutCount'), style: get('RecalcStyleCount'), layoutS: get('LayoutDuration'), styleS: get('RecalcStyleDuration'), scriptS: get('ScriptDuration'), taskS: get('TaskDuration') };
}

/** 読み込みを測る。profile: 'desktop'（1440×900）| 'mobile'（Pixel 7・Slow 4G・CPU 4倍遅い）。
 *  外部（Google Fonts など）は遮断する（フォントの到着に左右されないように）。 */
export async function measureLoad(baseURL, path, { profile = 'desktop', query = '?skip-loader', extra = {} } = {}) {
  const browser = await chromium.launch();
  const mobile = profile === 'mobile';
  const ctx = await browser.newContext({ ...(mobile ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }), locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...extra });
  await ctx.route(/^https:\/\//, (route) => route.abort());
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (mobile) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  // bytes = 無圧縮の実寸、zbytes = 本番（Cloudflare Pages）が配る形に近い値（文字のファイルは brotli、画像などはそのまま）。
  // 予算は zbytes で数える（無圧縮で数えると、ファイルごとの上限と食い違う）。
  let bytes = 0;
  let zbytes = 0;
  const files = [];
  page.on('response', async (res) => {
    if (!res.url().startsWith(baseURL)) return;
    try {
      const body = await res.body();
      const text = /text\/|javascript|json|svg|xml/.test(res.headers()['content-type'] || '');
      bytes += body.length;
      zbytes += text ? brotliCompressSync(body).length : body.length;
      files.push([res.url().replace(baseURL, ''), body.length]);
    } catch { /* 取得の途中で閉じた */ }
  });
  await page.addInitScript(() => {
    window.__load = { lcp: 0, cls: 0, fcp: 0 };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__load.lcp = Math.round(e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__load.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__load.fcp = Math.round(e.startTime); }).observe({ type: 'paint', buffered: true });
  });
  await page.goto(`${baseURL}${path}${query}`, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForTimeout(mobile ? 3000 : 1500);
  const load = await page.evaluate(() => window.__load);
  await browser.close();
  return { ...load, cls: Math.round(load.cls * 1000) / 1000, bytes, zbytes, files: files.sort((a, b) => b[1] - a[1]) };
}

/** ページ全体を、画面の1/4ずつ上から下へスクロールして、負荷を測る。page は読み込み済みであること。 */
export async function measureScroll(page, { stepMs = 60, settleMs = 500 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    window.__scroll = { cls: 0, long: [] };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__scroll.cls += e.value; }).observe({ type: 'layout-shift' });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__scroll.long.push(Math.round(e.duration)); }).observe({ type: 'longtask' });
  });
  await page.waitForTimeout(300);
  const before = await cdpMetrics(cdp);
  const { total, step } = await page.evaluate(() => ({ total: document.documentElement.scrollHeight - innerHeight, step: Math.round(innerHeight / 4) }));
  let steps = 0;
  for (let y = 0; y <= total; y += step) {
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await page.waitForTimeout(stepMs);
    steps += 1;
  }
  await page.waitForTimeout(settleMs);
  const after = await cdpMetrics(cdp);
  const seen = await page.evaluate(() => ({ ...window.__scroll, tick: window.LilacMotion && window.LilacMotion.stats ? window.LilacMotion.stats() : null }));
  return {
    steps,
    cls: Math.round(seen.cls * 1000) / 1000,
    longTasks: seen.long.filter((d) => d >= 50),
    layoutCount: after.layout - before.layout,
    styleCount: after.style - before.style,
    layoutMs: Math.round((after.layoutS - before.layoutS) * 1000),
    styleMs: Math.round((after.styleS - before.styleS) * 1000),
    scriptMs: Math.round((after.scriptS - before.scriptS) * 1000),
    tick: seen.tick,
  };
}
