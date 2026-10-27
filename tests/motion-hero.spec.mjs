// REQ-motion-2026-10 T2b: ヒーローの導入（R6）とオーロラ（R7）、夜明けの帯の合言葉の受け入れテスト。
// - 導入の合図は html.mo-hero-go（幕が上がる body.is-loaded／ローディングが無ければ最初のフレーム）。2.6秒後に mo-hero-done。
// - シェーダーは full・細かいポインタ・幅900px以上だけ。読み込みは load の後の空き時間、描くのは導入が終わってから。
// - WebKit（webkit-mobile・タッチ）では、ポインタと WebGL を使わない検査だけを走らせる（シェーダーは読まれない側）。
// ヘッドレスはGPUの無い合成のため、シェーダーの絵を毎コマ読み戻し、ドライバーが「GPU stall due to ReadPixels」を出す
// （サイトのコードは読み戻さない）。コンソールの検査では、この1文だけを数えない。
import { test, expect, devices } from '@playwright/test';
import { lineTexts } from './pilotz-shared.mjs';

const chromiumOnly = (browserName, why) => test.skip(browserName !== 'chromium', why);
const READBACK = /GPU stall due to ReadPixels/;
const TITLE = '届くWebを、作品で語る。Bloom your connection.';
const SLOW_4G = { offline: false, latency: 150, downloadThroughput: Math.round(1.6 * 1024 * 1024 / 8), uploadThroughput: Math.round(750 * 1024 / 8) };

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

/** コンソールのエラー・警告と例外を集める（遮断した外部の読み込み失敗と、読み戻しの1文は除く）。 */
function watch(page) {
  const logs = [];
  page.on('console', m => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (/^Failed to load resource/.test(m.text()) && /^https:\/\//.test(m.location().url || '')) return;
    if (m.type() === 'warning' && READBACK.test(m.text())) return;
    logs.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', e => logs.push(`pageerror: ${e.message}`));
  return logs;
}
/** hero-gl.js への要求を数える。 */
function glRequests(page) {
  const urls = [];
  page.on('request', r => { if (/hero-gl\.js/.test(r.url())) urls.push(r.url()); });
  return urls;
}
/** 導入の合図（mo-hero-go）が付いた時刻を window.__go に残す（<html> がまだ無いので文書全体を見る）。 */
const recordGo = page => page.addInitScript(() => {
  window.__go = 0;
  new MutationObserver(() => {
    const h = document.documentElement;
    if (h && !window.__go && h.classList.contains('mo-hero-go')) window.__go = performance.now();
  }).observe(document, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
});
const waitSinceGo = (page, ms) => page.waitForFunction(t => window.__go > 0 && performance.now() - window.__go >= t, ms, { timeout: 15_000 });

async function open(page, { width = 1440, height = 900, query = '' } = {}) {
  await page.setViewportSize({ width, height });
  await page.goto(`/index.html?skip-loader${query}`, { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}
const glState = page => page.evaluate(() => ({ gl: document.querySelector('.hero').dataset.gl, canvas: document.querySelectorAll('canvas.hero__gl').length }));
const waitGL = page => page.waitForFunction(() => document.querySelector('.hero').dataset.gl === 'on', null, { timeout: 15_000 });
/** シェーダーに渡すコマの間隔を dt 秒に固定する。自動低下（重いと下げて最後は止める）の判定そのものは motion-gl.spec が見る。
 *  ここで固定しないと、並列の検査で混んだ機械の遅いコマ（ヘッドレスは毎コマ読み戻す）で、本当に下げて止めてしまう（1並列では起きない）。 */
const steadyGL = (page, dt = 1 / 60) => page.addInitScript(fixed => {
  let api;
  Object.defineProperty(window, 'LilacHeroGL', {
    configurable: true,
    get: () => api,
    set: v => {
      api = { supported: v.supported, start(canvas, opts) {
        const ctl = v.start(canvas, opts), render = ctl.render;
        ctl.render = (t, dt) => render(t, dt > 0 ? fixed : dt);
        return ctl;
      } };
    },
  });
}, dt);
/** data-gl の移り変わり（時刻つき）を window.__glh に残す。失敗の説明に使う。 */
const recordGL = page => page.addInitScript(() => {
  window.__glh = [];
  new MutationObserver(list => {
    for (const m of list) if (m.attributeName === 'data-gl' && m.target.classList && m.target.classList.contains('hero')) window.__glh.push(`${m.target.dataset.gl}@${Math.round(performance.now())}`);
  }).observe(document, { attributes: true, attributeFilter: ['data-gl'], subtree: true });
});
const glHistory = page => page.evaluate(() => (window.__glh || []).join(' → '));
const scrollTo = (page, y) => page.evaluate(top => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, top); }, y);

/** 導入の後の状態: ヒーローの中の有限のアニメーションが残っていないか・各部品が最終の見た目か・見出しの文字列。 */
const finalState = page => page.evaluate(() => {
  const hero = document.querySelector('.hero'), cs = el => getComputedStyle(el), h1 = document.getElementById('hero-title');
  const running = document.getAnimations().filter(a => {
    const t = a.effect && a.effect.target;
    return t && hero.contains(t) && isFinite(a.effect.getComputedTiming().endTime) && a.playState !== 'finished';
  }).map(a => `${a.animationName || a.transitionProperty} @ ${a.effect.target.className || a.effect.target.tagName}`);
  const look = el => { const c = cs(el); return [c.opacity, c.translate, c.scale, c.filter].join(' '); };
  return {
    running,
    chars: [...new Set([...h1.querySelectorAll('.mo-u')].map(u => `${look(u)} ${cs(u).transform}`))],
    n: h1.querySelectorAll('.mo-u').length,
    parts: ['.hero .eyebrow', '.hero__sub', '.hero__cta > :nth-child(1)', '.hero__cta > :nth-child(2)', '.hero__inner', '.hero__emblem'].map(s => `${s} ${look(document.querySelector(s))}`),
    ring: [cs(document.querySelector('.hero__ring')).opacity, parseFloat(cs(document.querySelector('.hero__ring circle')).strokeDashoffset)],
    text: h1.textContent, label: h1.getAttribute('aria-label'),
    hidden: [...h1.querySelectorAll('.mo-w')].every(w => w.getAttribute('aria-hidden') === 'true'),
  };
});
const SHOWN = ['.hero .eyebrow', '.hero__sub', '.hero__cta > :nth-child(1)', '.hero__cta > :nth-child(2)', '.hero__inner', '.hero__emblem'].map(s => `${s} 1 none none none`);

// ================================================================ 導入（R6）
test('導入: 幕が上がってから2.4秒で、ヒーローの有限のアニメーションはすべて終わり、見出しの全文字が見え、文字列と読み上げは元のまま', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'ローディングを見せる流れは Chromium で確かめる（WebKit は下のローディングなしの検査）');
  const logs = watch(page);
  await recordGo(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/index.html?show-loader', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('is-loaded'), null, { timeout: 10_000 });
  const lag = await page.evaluate(() => Math.round(performance.now() - window.__go));
  expect(lag, '合図は幕が上がる瞬間（is-loaded）に付く').toBeLessThan(120);
  await waitSinceGo(page, 2400);
  const s = await finalState(page);
  expect(s.running, '2.4秒後に動いている有限のアニメーション').toEqual([]);
  expect(s.n).toBeGreaterThan(20);
  expect(s.chars).toEqual(['1 none none none none']);
  expect(s.parts).toEqual(SHOWN);
  expect(s.ring).toEqual(['0.9', 0]);
  expect({ text: s.text, label: s.label, hidden: s.hidden }).toEqual({ text: TITLE, label: TITLE, hidden: true });
  expect(logs).toEqual([]);
});

test('導入: ローディングが無いときは最初のフレームから始まり、2.4秒で出きる（順番は エンブレム→見出し→英文→ボタン）', async ({ page }) => {
  const logs = watch(page);
  // 合図の瞬間に、各部品の動きの名前と「始まる時刻」（遅れ）を読む
  await page.addInitScript(() => {
    new MutationObserver((list, mo) => {
      const h = document.documentElement;
      if (!h || !h.classList.contains('mo-hero-go')) return;
      mo.disconnect();
      const at = sel => { const c = getComputedStyle(document.querySelector(sel)); return [c.animationName, Math.round(parseFloat(c.animationDelay) * 1000)]; };
      window.__order = { emblem: at('.hero__emblem'), ring: at('.hero__ring circle'), first: at('#hero-title .mo-u'), en: at('#hero-title .en .mo-u'), cta: at('.hero__cta > *'), now: performance.now() };
    }).observe(document, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
  });
  await recordGo(page);
  await open(page, { width: 390, height: 844 });
  const o = await page.evaluate(() => window.__order);
  expect([o.emblem[0], o.ring[0], o.first[0], o.en[0], o.cta[0]]).toEqual(['mo-emblem', 'mo-draw', 'mo-rise', 'mo-en', 'mo-up']);
  expect(o.emblem[1]).toBe(0);
  expect(o.ring[1]).toBe(0);
  expect(o.first[1]).toBeGreaterThan(o.emblem[1]);
  expect(o.en[1]).toBeGreaterThan(o.first[1]);
  expect(o.cta[1]).toBeGreaterThan(o.en[1]);
  expect(o.cta[1], 'ボタンが出きるのは2.4秒以内').toBeLessThanOrEqual(1080);
  await waitSinceGo(page, 2400);
  const s = await finalState(page);
  expect(s.running).toEqual([]);
  expect(s.chars).toEqual(['1 none none none none']);
  expect(s.parts).toEqual(SHOWN);
  expect({ text: s.text, label: s.label, hidden: s.hidden }).toEqual({ text: TITLE, label: TITLE, hidden: true });
  expect(logs).toEqual([]);
});

test('導入: エンブレム（LCP）は、合図の前も後も、どのフレームでも見えている（不透明度 .99 以上・クリップなし）', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'ローディングの前後を毎フレーム記録する流れは Chromium で確かめる');
  await page.addInitScript(() => {
    window.__em = [];
    const tick = () => {
      const em = document.querySelector('.hero__emblem'), h = document.documentElement;
      if (em && h) { const c = getComputedStyle(em); window.__em.push([+c.opacity, c.clipPath, h.classList.contains('mo-hero-go') ? 1 : 0]); }
      if (window.__em.length < 360) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto('/index.html?show-loader', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__em.length >= 360 || (window.__em.length > 0 && window.__em[window.__em.length - 1][2] && window.__em.filter(f => f[2]).length > 30), null, { timeout: 15_000 });
  const frames = await page.evaluate(() => window.__em);
  expect(frames.some(f => !f[2]), '合図の前のフレームがある').toBe(true);
  expect(frames.some(f => f[2]), '合図の後のフレームがある').toBe(true);
  const bad = frames.filter(f => f[0] < 0.99 || f[1] !== 'none');
  expect(bad, 'エンブレムが隠れたフレーム').toEqual([]);
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`分割: 見出しの折り返し（lineTexts）は分割の前と同じで、途中もマスクしない（${width}px）`, async ({ page, browserName }) => {
    if (browserName !== 'chromium' && ![320, 390].includes(width)) test.skip(true, 'WebKit はスマホ幅だけ');
    await open(page, { width, height: 900, query: '&mo=reduced' });
    const plain = await lineTexts(page, '#hero-title');
    await open(page, { width, height: 900 });
    await page.waitForTimeout(150); // 分割し直し（約80ms）が済むまで（導入はまだ途中）
    // 導入中も、見出しと分割した部品のすべてに切り抜きがない。
    const masked = await page.evaluate(() => [...document.querySelectorAll('#hero-title .mo-w')]
      .map(w => [w.textContent, getComputedStyle(w).clipPath !== 'none', w.getClientRects().length]));
    expect(masked.length).toBeGreaterThan(0);
    expect(masked.filter(([, clip]) => clip), '切り抜かれた箱').toEqual([]);
    expect(await page.locator('#hero-title, #hero-title *').evaluateAll(els => els.every(el => getComputedStyle(el).clipPath === 'none'))).toBe(true);
    // 導入の動き（文字の位置ずらし）を外してから、折れる位置を測る
    await page.evaluate(() => document.documentElement.classList.add('mo-hero-done'));
    expect(await page.evaluate(() => document.querySelectorAll('#hero-title .mo-u').length)).toBeGreaterThan(20);
    expect(await lineTexts(page, '#hero-title'), '折り返しの位置').toEqual(plain);
  });
}

test('分割: 導入の途中で分割し直しても（フォントの到着など）、新しい文字は同じ所から続ける（最初からやり直さない）', async ({ page }) => {
  await recordGo(page);
  await open(page, { width: 1024, height: 800 });
  await waitSinceGo(page, 700);
  const r = await page.evaluate(() => {
    const h1 = document.getElementById('hero-title');
    window.LilacMotion.unsplit(h1);
    window.LilacMotion.split(h1, 'chars');
    const first = h1.querySelector('.mo-u'), cs = getComputedStyle(first);
    return { t: parseFloat(h1.style.getPropertyValue('--mo-t')), opacity: +cs.opacity, label: h1.getAttribute('aria-label') };
  });
  expect(r.t, '合図からの経過（ms）を書く').toBeGreaterThanOrEqual(650);
  // 1文字目（200〜1200ms）は、700msにはやわらかい減速でほぼ現れる。やり直すと0に戻る。
  expect(r.opacity).toBeGreaterThan(0.85);
  expect(r.label).toBe(TITLE);
});

test('導入: キーボードで先に届いた相談ボタンは、待たずに見える', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'キーボードの移動は Chromium で確かめる');
  await recordGo(page);
  await open(page);
  // 導入を最初のコマで止める（ボタンは、まだ隠れている状態）
  const hidden = await page.evaluate(() => {
    const hero = document.querySelector('.hero');
    for (const a of document.getAnimations()) if (hero.contains(a.effect.target)) { a.pause(); a.currentTime = 0; }
    return getComputedStyle(document.querySelector('.hero__cta > *')).opacity;
  });
  expect(hidden).toBe('0');
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(() => document.activeElement === document.querySelector('.hero__cta > *'))) break;
  }
  expect(await page.evaluate(() => [document.activeElement === document.querySelector('.hero__cta > *'), getComputedStyle(document.activeElement).opacity])).toEqual([true, '1']);
});

test('lite: 見出しは分割せず、文字の面をまとめて透明度だけで出す。シェーダーは読まない', async ({ page, browserName }) => {
  chromiumOnly(browserName, '?mo= の強制は Chromium で十分');
  const logs = watch(page);
  const requests = glRequests(page);
  await recordGo(page);
  await open(page, { query: '&mo=lite' });
  const r = await page.evaluate(() => ({
    units: document.querySelectorAll('#hero-title .mo-u').length,
    inner: document.querySelector('.hero__inner').getAnimations().map(a => a.animationName),
    drift: document.getAnimations().filter(a => /mo-drift/.test(a.animationName)).length,
  }));
  expect(r.units).toBe(0);
  expect(r.drift, 'lite のオーロラは止まった1枚').toBe(0);
  await waitSinceGo(page, 2400);
  const s = await finalState(page);
  expect(s.running).toEqual([]);
  expect(s.parts).toEqual(SHOWN);
  await page.waitForTimeout(800);
  expect(await glState(page)).toEqual({ gl: 'css', canvas: 0 });
  expect(requests).toEqual([]);
  expect(logs).toEqual([]);
});

test('reduced: mo も mo-pre も付かず、ヒーローは最初から最終状態。動くものは0、シェーダーは読まない', async ({ page }) => {
  const requests = glRequests(page);
  await page.addInitScript(() => {
    window.__pre = false;
    new MutationObserver(() => { const h = document.documentElement; if (h && h.classList.contains('mo-pre')) window.__pre = true; })
      .observe(document, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const logs = watch(page);
  await open(page, { width: 390, height: 844 });
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => {
    const hero = document.querySelector('.hero'), h = document.documentElement, cs = el => getComputedStyle(el);
    return {
      mo: h.classList.contains('mo'), pre: window.__pre || h.classList.contains('mo-pre'), gl: hero.dataset.gl, units: hero.querySelectorAll('.mo-u').length,
      anims: document.getAnimations().filter(a => hero.contains(a.effect.target)).map(a => a.animationName || a.transitionProperty),
      look: ['.hero .eyebrow', '#hero-title', '.hero__sub', '.hero__cta > *', '.hero__emblem'].map(s => [cs(hero.querySelector(s)).opacity, cs(hero.querySelector(s)).scale].join(' ')),
      ring: parseFloat(cs(hero.querySelector('.hero__ring circle')).strokeDashoffset),
    };
  });
  expect(r).toEqual({ mo: false, pre: false, gl: 'off', units: 0, anims: [], look: Array(5).fill('1 none'), ring: 0 });
  expect(requests).toEqual([]);
  expect(logs).toEqual([]);
});

test('停止ボタンで止めた人には、<head> の印（mo-pre）を付けない（文字を一瞬も隠さない）', async ({ page, browserName }) => {
  chromiumOnly(browserName, '保存の差し込みは Chromium で十分');
  await page.addInitScript(() => {
    try { localStorage.setItem('lilac-motion', 'stopped'); } catch { /* なし */ }
    window.__pre = false;
    new MutationObserver(() => { const h = document.documentElement; if (h && h.classList.contains('mo-pre')) window.__pre = true; })
      .observe(document, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
  });
  await open(page);
  expect(await page.evaluate(() => [window.__pre, document.documentElement.dataset.mo, document.querySelector('.hero').dataset.gl])).toEqual([false, 'reduced', 'off']);
});

// ================================================================ ちらつきの防止（mo-pre）
test('ちらつき防止: 遅い端末（CPU 6倍・Slow 4G）でも、最初の描画（FCP）の時点で html に mo か mo-pre が付いている', async ({ browser, baseURL, browserName }) => {
  chromiumOnly(browserName, '回線とCPUの制限は Chromium（CDP）で行う');
  test.setTimeout(60_000);
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL, locale: 'ja-JP' });
  await context.route(/^https:\/\//, route => route.abort());
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await page.addInitScript(() => {
    const p = (window.__p = { pre: null, mo: null, fcp: null });
    new MutationObserver(() => {
      const h = document.documentElement;
      if (!h) return;
      if (p.pre === null && h.classList.contains('mo-pre')) p.pre = performance.now();
      if (p.mo === null && h.classList.contains('mo')) p.mo = performance.now();
    }).observe(document, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
    new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') p.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
  });
  await page.goto('/index.html?skip-loader', { waitUntil: 'load', timeout: 50_000 });
  await page.waitForFunction(() => window.__p.fcp !== null, null, { timeout: 10_000 });
  const p = await page.evaluate(() => window.__p);
  expect(p.pre, '<head> の印が付いた').not.toBeNull();
  expect(Math.min(p.pre ?? Infinity, p.mo ?? Infinity), `印（${p.pre}ms）が最初の描画（${p.fcp}ms）より前`).toBeLessThanOrEqual(p.fcp);
  expect(await page.evaluate(() => [document.documentElement.classList.contains('mo-pre'), document.documentElement.classList.contains('mo')]), 'エンジンが動いたら印は外れる').toEqual([false, true]);
  await context.close();
});

test('ちらつき防止の安全装置: エンジン（motion.js）が届かなくても、4.8秒でヒーローの文字は必ず見える', async ({ page, browserName }) => {
  chromiumOnly(browserName, '時間の掛かる検査なので Chromium だけ');
  test.setTimeout(30_000);
  await page.route('**/motion.js*', route => route.abort());
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/index.html?skip-loader', { waitUntil: 'load' });
  const look = () => page.evaluate(() => ['.hero .eyebrow', '#hero-title', '.hero__sub', '.hero__cta > *', '.hero__emblem'].map(s => getComputedStyle(document.querySelector(s)).opacity));
  expect(await page.evaluate(() => document.documentElement.classList.contains('mo-pre'))).toBe(true);
  expect((await look()).slice(0, 4), 'エンジンの前は、導入で出す文字を隠している').toEqual(['0', '0', '0', '0']);
  expect((await look())[4], 'エンブレム（LCP）は隠さない').toBe('1');
  await page.waitForTimeout(5600);
  expect(await look()).toEqual(['1', '1', '1', '1', '1']);
  // エンブレムも元の大きさ・明るさへ（none と、補間の終わりの 1／brightness(1) は同じ見た目）
  const emblem = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.hero__emblem')); return [c.scale, c.filter]; });
  expect(emblem[0]).toMatch(/^(none|1)$/);
  expect(emblem[1]).toMatch(/^(none|brightness\(1\))$/);
});

// ================================================================ オーロラとシェーダー（R7）
test('シェーダー: 1440×900・細かいポインタでは、導入の後にキャンバスを .hero の最初の子に足して data-gl="on"（CSS のオーロラは消える）', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebGL は Chromium で確かめる');
  const logs = watch(page);
  const requests = glRequests(page);
  await recordGo(page);
  await recordGL(page);
  await steadyGL(page);
  await open(page);
  expect((await glState(page)).gl, '導入の間は CSS のオーロラ').toBe('css');
  await waitGL(page);
  const go = await page.evaluate(() => performance.now() - window.__go);
  expect(go, '描き始めるのは導入が終わってから').toBeGreaterThanOrEqual(2600);
  const r = await page.evaluate(() => {
    const hero = document.querySelector('.hero'), c = hero.querySelector('canvas.hero__gl');
    return { first: hero.firstElementChild === c, hidden: c.getAttribute('aria-hidden'), pe: getComputedStyle(c).pointerEvents, z: getComputedStyle(c).zIndex, w: c.width > 0 };
  });
  expect(r).toEqual({ first: true, hidden: 'true', pe: 'none', z: '0', w: true });
  await expect.poll(() => page.evaluate(() => ({ aurora: getComputedStyle(document.querySelector('.hero__aurora')).visibility, gl: (window.__glh || []).join(' → ') })), { timeout: 4000 })
    .toEqual({ aurora: 'hidden', gl: expect.stringMatching(/^css@\d+ → on@\d+$/) });
  expect(requests).toEqual([expect.stringMatching(/\/hero-gl\.js\?v=1$/)]);
  expect(logs).toEqual([]);
});

test('シェーダー: タッチの端末（390px）・幅900px未満・WebGL が無い環境では読まない／CSS のオーロラに戻る', async ({ browser, baseURL, page, browserName }) => {
  chromiumOnly(browserName, 'WebGL は Chromium で確かめる');
  // タッチ（粗いポインタ）
  const touch = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await touch.route(/^https:\/\//, route => route.abort());
  const tp = await touch.newPage();
  const touchRequests = glRequests(tp);
  await tp.goto('/index.html?skip-loader', { waitUntil: 'load' });
  await tp.waitForTimeout(2500);
  expect(await glState(tp)).toEqual({ gl: 'css', canvas: 0 });
  expect(touchRequests).toEqual([]);
  await touch.close();
  // 幅 880px（細かいポインタでも）
  const narrowRequests = glRequests(page);
  await open(page, { width: 880, height: 900 });
  await page.waitForTimeout(2500);
  expect(await glState(page)).toEqual({ gl: 'css', canvas: 0 });
  expect(narrowRequests).toEqual([]);
  // WebGL が無い（getContext が null）: 読み込んでも作れず、キャンバスを外して CSS
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/i.test(type) ? null : original.call(this, type, ...rest); };
  });
  const logs = watch(page);
  await open(page);
  await page.waitForFunction(() => !!window.LilacHeroGL, null, { timeout: 10_000 });
  await page.waitForTimeout(2500);
  expect(await glState(page)).toEqual({ gl: 'css', canvas: 0 });
  expect(logs).toEqual([]);
});

test('シェーダー: コンテキストを失ったら、キャンバスを外して CSS のオーロラに戻り、そのページの間は戻さない', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebGL は Chromium で確かめる');
  const logs = watch(page);
  await steadyGL(page);
  await open(page);
  await waitGL(page);
  await page.evaluate(() => document.querySelector('canvas.hero__gl').getContext('webgl').getExtension('WEBGL_lose_context').loseContext());
  await expect.poll(() => glState(page)).toEqual({ gl: 'css', canvas: 0 });
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.hero__aurora')).visibility)).toBe('visible');
  await page.waitForTimeout(1500);
  expect(await glState(page), '喪失の後は CSS のまま').toEqual({ gl: 'css', canvas: 0 });
  expect(logs).toEqual([]);
});

test('シェーダー: 重い（1コマ50ms が続く）と自動で下げて止め、キャンバスを外して CSS に戻る（そのページの間は戻さない）', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebGL は Chromium で確かめる');
  const logs = watch(page);
  await recordGL(page);
  await steadyGL(page, 0.05);
  await open(page);
  await expect.poll(() => page.evaluate(() => (window.__glh || []).join(' → ')), { timeout: 15_000 }).toMatch(/^css@\d+ → on@\d+ → css@\d+$/);
  expect(await glState(page)).toEqual({ gl: 'css', canvas: 0 });
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.hero__aurora')).visibility)).toBe('visible');
  await page.waitForTimeout(1500);
  expect(await glState(page), '止めた後は CSS のまま').toEqual({ gl: 'css', canvas: 0 });
  expect(logs).toEqual([]);
});

test('シェーダー: 画面の外へ出るとコマが増えなくなり（0.5秒で2以内）、戻ると再開する。動いている間もエンジンの1コマは平均1.5ms以内', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebGL は Chromium で確かめる');
  const logs = watch(page);
  await steadyGL(page);
  await open(page);
  await waitGL(page);
  const count = async () => { const a = await page.evaluate(() => window.LilacMotion.stats().frames); await page.waitForTimeout(500); return (await page.evaluate(() => window.LilacMotion.stats().frames)) - a; };
  expect(await count(), 'ヒーローが見えている間は毎コマ描く').toBeGreaterThan(5);
  const stats = await page.evaluate(() => window.LilacMotion.stats());
  expect(stats.avg, `1コマの平均 ${stats.avg}ms（p95 ${stats.p95}ms）`).toBeLessThanOrEqual(1.5);
  await scrollTo(page, await page.evaluate(() => document.getElementById('works').offsetTop));
  await expect(page.locator('.hero')).toHaveClass(/mo-away/);
  await page.waitForTimeout(1200); // スクロールの勢い（減衰）が静まるまで
  expect(await count(), '画面の外では休む').toBeLessThanOrEqual(2);
  await scrollTo(page, 0);
  await expect(page.locator('.hero')).not.toHaveClass(/mo-away/);
  await page.waitForTimeout(300);
  expect(await count(), '戻ると再開する').toBeGreaterThan(5);
  // タブが隠れたら止め、戻ったら再開する
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(300);
  expect(await count(), 'タブが隠れている間は描かない').toBeLessThanOrEqual(2);
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  expect(await count()).toBeGreaterThan(5);
  expect(logs).toEqual([]);
});

test('CSS のオーロラ: 3枚が漂い（24〜40秒・往復）、ヒーローが画面の外の間は止まる。シェーダーの無いスマホでも同じ', async ({ browser, baseURL, browserName }) => {
  chromiumOnly(browserName, 'タッチの文脈は Chromium で作る');
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.route(/^https:\/\//, route => route.abort());
  const page = await context.newPage();
  await page.goto('/index.html?skip-loader', { waitUntil: 'load' });
  const drift = () => page.evaluate(() => [...document.querySelectorAll('.hero__aurora i')].map(i => {
    const a = i.getAnimations()[0];
    return a ? [a.animationName, a.playState, a.effect.getComputedTiming().duration / 1000, a.effect.getComputedTiming().direction] : null;
  }));
  const before = await drift();
  expect(before.map(d => d && d[1])).toEqual(['running', 'running', 'running']);
  for (const d of before) { expect(d[2]).toBeGreaterThanOrEqual(24); expect(d[2]).toBeLessThanOrEqual(40); expect(d[3]).toBe('alternate'); }
  await scrollTo(page, await page.evaluate(() => document.getElementById('works').offsetTop));
  await expect.poll(async () => (await drift()).map(d => d[1])).toEqual(['paused', 'paused', 'paused']);
  await scrollTo(page, 0);
  await expect.poll(async () => (await drift()).map(d => d[1])).toEqual(['running', 'running', 'running']);
  await context.close();
});

// ---- 読みやすさ（R7: 白い文字と4.5:1）と、ヒーローの下端の段差
const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ({ r, g, b }) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const parse = css => { const [r, g, b, a = 1] = css.match(/rgba?\(([^)]+)\)/)[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) });
const contrast = (x, y) => { const [hi, lo] = [luminance(x), luminance(y)].sort((m, n) => n - m); return (hi + 0.05) / (lo + 0.05); };

/** 画面の一部を撮って、画素を読む（'brightest' ＝ いちばん明るい画素 ／ 'column' ＝ 上から順の全画素）。 */
async function pixels(page, clip, mode) {
  const png = await page.screenshot({ clip });
  return page.evaluate(async ([b64, wanted]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const all = [];
    let best = null, top = -1;
    for (let i = 0; i < data.length; i += 4) {
      const p = { r: data[i], g: data[i + 1], b: data[i + 2] };
      if (wanted === 'column') { all.push(p); continue; }
      const l = 0.2126 * lin(p.r) + 0.7152 * lin(p.g) + 0.0722 * lin(p.b);
      if (l > top) { top = l; best = p; }
    }
    return wanted === 'column' ? all : best;
  }, [png.toString('base64'), mode]);
}
const TARGETS = ['.hero .eyebrow', '#hero-title', '#hero-title .accent', '#hero-title .en', '.hero__sub', '.hero__cta .btn--ghost'];
/** 文字の色と矩形を読み、文字だけを消して（背景だけにして）画面を1枚撮り、各矩形のいちばん明るい画素との比を返す。 */
async function worstContrast(page) {
  // 直前に消した文字の色が戻る途中（ボタンの遷移 .35秒）では、色を透明と読んでしまう。遷移が済んでから読む
  await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition) || !document.querySelector('.hero').contains(a.effect.target)));
  const targets = await page.evaluate(sels => sels.map(sel => {
    const el = document.querySelector(sel), range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter(b => b.width > 2 && b.height > 2 && b.bottom > 0 && b.top < innerHeight)
      .map(b => ({ x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.ceil(b.height) }));
    return { sel, color: getComputedStyle(el.querySelector('.mo-u') || el).color, rects };
  }), TARGETS);
  // ボタンの色・背景には遷移（.35秒）があるので、消すときは遷移も切る（途中の色を「背景」と読まない）
  const style = await page.addStyleTag({ content: '.hero, .hero * { color: transparent !important; text-shadow: none !important; transition: none !important; } .hero__cta .btn { background: transparent !important; box-shadow: none !important; }' });
  const png = await page.screenshot();
  await style.evaluate(el => el.remove());
  const brightest = await page.evaluate(async ([b64, targets]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const k = img.naturalWidth / innerWidth, canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return targets.map(t => {
      let best = null, top = -1;
      for (const r of t.rects) {
        const w = Math.max(1, Math.min(canvas.width - Math.floor(r.x * k), Math.ceil(r.width * k))), h = Math.max(1, Math.min(canvas.height - Math.floor(r.y * k), Math.ceil(r.height * k)));
        const d = ctx.getImageData(Math.floor(r.x * k), Math.floor(r.y * k), w, h).data;
        for (let i = 0; i < d.length; i += 4) {
          const l = 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
          if (l > top) { top = l; best = { r: d[i], g: d[i + 1], b: d[i + 2] }; }
        }
      }
      return best;
    });
  }, [png.toString('base64'), targets]);
  return targets.map((t, i) => {
    expect(t.rects.length, `${t.sel} の文字の矩形`).toBeGreaterThan(0);
    const bg = brightest[i];
    return [t.sel, Math.round(contrast(over(parse(t.color), bg), bg) * 100) / 100];
  });
}

test('読みやすさ: シェーダーの上でも、ヒーローの文字は背景のいちばん明るい所に対して4.5:1以上（ポインタ2か所）', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebGL は Chromium で確かめる');
  await steadyGL(page);
  await open(page);
  await waitGL(page);
  await page.waitForTimeout(1600); // 浮かび上がり（1.4秒）を待つ
  for (const [x, y] of [[300, 200], [1100, 620]]) {
    await page.mouse.move(x, y, { steps: 3 });
    await page.waitForTimeout(900);
    for (const [sel, ratio] of await worstContrast(page)) expect(ratio, `${sel}（ポインタ ${x},${y}）`).toBeGreaterThanOrEqual(4.5);
  }
});

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`読みやすさ: CSS のオーロラの漂いのどの時点でも、文字は4.5:1以上（${width}px）`, async ({ page, browserName }) => {
    chromiumOnly(browserName, '撮影と画素の読み取りは Chromium で確かめる');
    // 1440px でも CSS のオーロラで見るため、WebGL を無くす
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/i.test(type) ? null : original.call(this, type, ...rest); };
    });
    await recordGo(page);
    await open(page, { width, height });
    await waitSinceGo(page, 2700);
    for (const k of [0, 0.5, 1]) {
      await page.evaluate(k => { for (const a of document.getAnimations()) if (/mo-drift/.test(a.animationName)) { a.pause(); a.currentTime = a.effect.getComputedTiming().duration * k; } }, k);
      for (const [sel, ratio] of await worstContrast(page)) expect(ratio, `${sel}（漂い ${k * 100}%）`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`金の輪: 導入の後、エンブレムの周りに一周つながって描かれている（8方向で背景より明るい・${width}px）`, async ({ page }) => {
    // 破線を画面の長さで数える描き方（non-scaling-stroke）では、pathLength=1 の一周が半分しか描かれなかった。
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/i.test(type) ? null : original.call(this, type, ...rest); };
    });
    await open(page, { width, height });
    await page.waitForFunction(() => document.documentElement.classList.contains('mo-hero-done'));
    await page.addStyleTag({ content: '.hero__aurora, .hero__glow, .hero__inner, .site-header { visibility: hidden !important; } * { transition: none !important; }' });
    const box = await page.evaluate(() => {
      const b = document.querySelector('.hero__ring').getBoundingClientRect(), e = document.querySelector('.hero__emblem').getBoundingClientRect();
      return { x: b.left, y: b.top, w: b.width, h: b.height, dx: (b.left + b.width / 2) - (e.left + e.width / 2), dy: (b.top + b.height / 2) - (e.top + e.height / 2), ratio: b.width / e.width };
    });
    // 輪はエンブレムと同じ中心の正方形（以前は全体の svg { max-width: 100% } で幅だけが縮み、左へ10.8pxずれていた）
    expect(Math.abs(box.w - box.h), '輪の箱は正方形').toBeLessThan(1);
    expect(Math.abs(box.dx) + Math.abs(box.dy), '輪とエンブレムの中心のずれ').toBeLessThan(1);
    expect(box.ratio).toBeCloseTo(1.12, 2);
    const pad = 16, png = await page.screenshot({ clip: { x: box.x - pad, y: box.y - pad, width: box.w + pad * 2, height: box.w + pad * 2 } });
    const seen = await page.evaluate(async ([b64, pad, w]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const k = img.naturalWidth / (w + pad * 2), c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      const lum = (px, py) => { const d = x.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data; return 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2]; };
      const cx = pad + w / 2, r = w * 49.5 / 100;
      return [0, 45, 90, 135, 180, 225, 270, 315].map(deg => {
        const a = deg * Math.PI / 180, at = d => [cx + Math.cos(a) * (r + d), cx + Math.sin(a) * (r + d)];
        let line = 0;
        for (let d = -3; d <= 3; d += 0.5) line = Math.max(line, lum(...at(d)));
        return [deg, Math.round(line - lum(...at(9)))];
      });
    }, [png.toString('base64'), pad, box.w]);
    for (const [deg, lift] of seen) expect(lift, `${deg}°の位置の輪（外側の背景との明るさの差）`).toBeGreaterThan(8);
  });
}

for (const [label, width, height, gl] of [['シェーダー', 1440, 900, true], ['CSS のオーロラ', 390, 844, false]]) {
  test(`継ぎ目: ヒーロー（${label}）の下端から導入帯へ、色の段差なくつながる（${width}px）`, async ({ page, browserName }) => {
    chromiumOnly(browserName, '撮影と画素の読み取りは Chromium で確かめる');
    if (gl) await steadyGL(page);
    await open(page, { width, height });
    if (gl) { await waitGL(page); await page.waitForTimeout(1600); }
    // 背景だけを見る（シェーダー・オーロラは残す）。固定の部品と、文字・エンブレムを隠す
    await page.addStyleTag({ content: '.site-header, .floating-cta, .rail, .hero__mark, .hero__inner, .hero__scroll, .intro > * { visibility: hidden !important; }' });
    const bottom = await page.evaluate(() => Math.round(document.querySelector('.hero').getBoundingClientRect().bottom + scrollY));
    await scrollTo(page, bottom - Math.round(height / 2));
    await page.waitForTimeout(300);
    const top = await page.evaluate(b => b - Math.round(scrollY), bottom);
    for (const x of [0.1, 0.5, 0.9].map(k => Math.round(width * k))) {
      const rows = await pixels(page, { x, y: top - 80, width: 1, height: 160 }, 'column');
      let worst = { step: 0, at: 0 };
      for (let i = 1; i < rows.length; i++) {
        const step = Math.max(Math.abs(rows[i].r - rows[i - 1].r), Math.abs(rows[i].g - rows[i - 1].g), Math.abs(rows[i].b - rows[i - 1].b));
        if (step > worst.step) worst = { step, at: i - 80 };
      }
      expect(worst.step, `x=${x}: ヒーローの下端から ${worst.at}px の所で ${worst.step} 段の段差`).toBeLessThanOrEqual(8);
      expect(luminance(rows[0]), `x=${x}: ヒーローの下端は夜の色`).toBeLessThan(0.02);
    }
  });
}

// ================================================================ 夜明けの帯の合言葉
test('合言葉: 帯が入ってくる間に、字間を開きながら少し大きくなり、上の方では今の見た目にそろう。読み上げとコピーは元の文字', async ({ page }) => {
  const logs = watch(page);
  await open(page, { width: 1440, height: 900 });
  const read = () => page.evaluate(() => {
    const s = document.querySelector('.dawn__word strong'), gs = [...s.querySelectorAll('.mo-g i')];
    return { v: +s.style.getPropertyValue('--v'), scale: getComputedStyle(s).scale, tx: gs.map(i => parseFloat(getComputedStyle(i).translate) || 0) };
  });
  const start = await read();
  expect(start.v, '帯はまだ画面の下').toBe(0);
  expect(parseFloat(start.scale)).toBeLessThan(0.9);
  expect(start.tx[0], '左の文字は右へ寄っている（字間が詰まった所から）').toBeGreaterThan(0);
  expect(start.tx[start.tx.length - 1], '右の文字は左へ寄っている').toBeLessThan(0);
  // 帯の合言葉が画面の上から約3分の1に来るまで進める
  const y = await page.evaluate(() => { const s = document.querySelector('.dawn__word strong'); return Math.round(s.getBoundingClientRect().top + scrollY - innerHeight * 0.3); });
  await scrollTo(page, y);
  await expect.poll(async () => (await read()).scale).toBe('1');
  expect((await read()).tx.every(t => Math.abs(t) < 0.01)).toBe(true);
  const r = await page.evaluate(() => {
    const s = document.querySelector('.dawn__word strong'), text = s.querySelector('.mo-gt'), range = document.createRange();
    range.selectNodeContents(text);
    const t = range.getBoundingClientRect(), gs = [...s.querySelectorAll('.mo-g i')].map(i => i.getBoundingClientRect());
    const g = { left: Math.min(...gs.map(b => b.left)), right: Math.max(...gs.map(b => b.right)) };
    return {
      word: document.querySelector('.dawn__word').textContent, text: text.textContent, textHidden: text.closest('[aria-hidden]') !== null,
      glyphs: s.querySelector('.mo-g').getAttribute('aria-hidden'), shown: s.querySelector('.mo-g').textContent, label: s.hasAttribute('aria-label'),
      dl: Math.abs(g.left - t.left), dr: Math.abs(g.right - t.right),
    };
  });
  expect(r).toMatchObject({ word: '合言葉届ける。', text: '届ける。', textHidden: false, glyphs: 'true', shown: '', label: false });
  expect(r.dl, '描いた文字は、元の文字と同じ所に並ぶ（左端）').toBeLessThanOrEqual(1.5);
  expect(r.dr, '右端').toBeLessThanOrEqual(1.5);
  expect(logs).toEqual([]);
});

test('合言葉: reduced では重ねず、動かさない（元の文字のまま）', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, { width: 390, height: 844 });
  expect(await page.evaluate(() => {
    const s = document.querySelector('.dawn__word strong');
    return [s.innerHTML, getComputedStyle(s).scale, s.style.getPropertyValue('--v')];
  })).toEqual(['届ける。', 'none', '']);
});


test('シェーダーとポインタ: 幅900pxとfine条件の変更で解除・再初期化する', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebGLとポインタはChromiumで検査');
  test.slow();
  await steadyGL(page);
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.__fine = Object.assign(new EventTarget(), { matches: true });
    window.matchMedia = q => q === '(hover: hover) and (pointer: fine)' ? window.__fine : match(q);
  });
  const logs = watch(page);
  await open(page, { width: 800, height: 900 });
  // ホームには data-mo-cursor の要素が無い（カーソルはその印があるページだけで作られる）ので、検査用に足す。
  await page.evaluate(() => { const a = document.createElement('a'); a.href = '#'; a.textContent = 'x'; a.setAttribute('data-mo-cursor', 'VIEW'); a.style.cssText = 'position:absolute;left:-99px;top:0'; document.body.appendChild(a); window.LilacMotion.refresh(); });
  await page.waitForTimeout(2000);
  expect(await glState(page)).toEqual({ gl: 'css', canvas: 0 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitGL(page);
  await expect(page.locator('.mo-cursor')).toHaveCount(1);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(() => glState(page)).toEqual({ gl: 'css', canvas: 0 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitGL(page);
  await page.evaluate(() => { window.__fine.matches = false; window.__fine.dispatchEvent(new Event('change')); });
  await expect.poll(() => glState(page)).toEqual({ gl: 'css', canvas: 0 });
  await expect(page.locator('.mo-cursor')).toHaveCount(0);
  expect(await page.locator('[data-mo-tilt]').evaluateAll(els => els.every(el => !el.__moHover && !el.style.getPropertyValue('--rx')))).toBe(true);
  await page.evaluate(() => { window.__fine.matches = true; window.__fine.dispatchEvent(new Event('change')); });
  await waitGL(page);
  await expect(page.locator('.mo-cursor')).toHaveCount(1);
  expect(logs).toEqual([]);
});
