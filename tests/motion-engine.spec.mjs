// REQ-motion-2026-10 T1（動きの土台: motion.js・motion.css）の受け入れテスト。R1〜R5・R14 と、エンジンの約束。
// 新しい部品（分割・進行度・流れる帯・数字・ポインタ効果・カーソル）は、まだ HTML に使っていないので、
// テストが検査用の要素を差し込み、LilacMotion.refresh() で拾わせて確かめる。
// WebKit（webkit-mobile）では、ポインタを使わない検査（段階・出現・分割・停止ボタン）だけを走らせる。
import { test, expect } from '@playwright/test';
import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineTexts } from './pilotz-shared.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromiumOnly = (browserName, why) => test.skip(browserName !== 'chromium', why);

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.abort());
});

/** ページを開き（ローディングなし）、コンソールのエラー・警告と例外を集める。遮断した外部（フォント）の読み込み失敗は数えない。
 *  ヒーローのシェーダー（T2b・PC幅で導入の後に動く）を、ヘッドレスはGPUの無い合成のために毎コマ読み戻し、ドライバーが
 *  「GPU stall due to ReadPixels」を出す。サイトのコードは読み戻さない（実機では出ない）ので、この1文だけは数えない。 */
async function open(page, query = '', file = 'index.html') {
  const errors = [];
  page.on('console', m => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    if (/^Failed to load resource/.test(m.text()) && /^https:\/\//.test(m.location().url || '')) return;
    if (m.type() === 'warning' && /GPU stall due to ReadPixels/.test(m.text())) return;
    errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  await page.goto(`/${file}?skip-loader${query}`, { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  return errors;
}
const tierOf = page => page.evaluate(() => {
  const html = document.documentElement;
  return { mo: html.dataset.mo, on: html.classList.contains('mo'), lite: html.classList.contains('mo-lite'), api: window.LilacMotion.tier };
});
/** 2コマ待つ（エンジンの write が済む）。 */
const frames = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
/** main の末尾に検査用の要素を足し、エンジンに拾わせる。 */
async function inject(page, html) {
  await page.evaluate(markup => {
    document.getElementById('t-zone')?.remove();
    document.querySelector('main').insertAdjacentHTML('beforeend', `<section id="t-zone" class="container">${markup}</section>`);
    window.LilacMotion.refresh();
  }, html);
}
const scrollTo = (page, y) => page.evaluate(top => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, top); }, y);
const topOf = (page, sel) => page.evaluate(s => document.querySelector(s).getBoundingClientRect().top + scrollY, sel);

// ================================================================ 実寸
// T3: 改定した REQ の無圧縮の上限。転送量は圧縮後で別に測る。
test('実寸: motion.js ≤ 36,864B・motion.css ≤ 30,720B（無圧縮）', ({ browserName }) => {
  chromiumOnly(browserName, 'ファイルの大きさはブラウザに依らない');
  expect(statSync(path.join(root, 'motion.js')).size).toBeLessThanOrEqual(36864);
  expect(statSync(path.join(root, 'motion.css')).size).toBeLessThanOrEqual(30720);
});

// ================================================================ 段階（R1）
test('段階: 既定は full。html に data-mo="full" と .mo が付き、.mo-lite は付かない', async ({ page }) => {
  const errors = await open(page);
  expect(await tierOf(page)).toEqual({ mo: 'full', on: true, lite: false, api: 'full' });
  expect(errors).toEqual([]);
});

test('段階: OS の「視差効果を減らす」は reduced。.mo は付かず、停止ボタンも出ない', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  expect(await tierOf(page)).toEqual({ mo: 'reduced', on: false, lite: false, api: 'reduced' });
  await expect(page.locator('.mo-toggle')).toHaveCount(0);
});

for (const [label, query, setup, want] of [
  ['?mo=lite', '&mo=lite', null, 'lite'],
  ['?lite', '&lite', null, 'lite'],
  ['メモリ1GB', '', () => Object.defineProperty(Navigator.prototype, 'deviceMemory', { configurable: true, get: () => 1 }), 'lite'],
  ['2コア', '', () => Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { configurable: true, get: () => 2 }), 'lite'],
  ['データ節約', '', () => Object.defineProperty(Navigator.prototype, 'connection', { configurable: true, get: () => ({ saveData: true }) }), 'lite'],
  ['?mo=reduced', '&mo=reduced', null, 'reduced'],
  ['?static', '&static', null, 'off'],
  ['?mo=off', '&mo=off', null, 'off'],
  ['IntersectionObserver が無い', '', () => { delete window.IntersectionObserver; }, 'off'],
  ['?mo=full は OS の設定より強い', '&mo=full', 'reduce', 'full'],
]) {
  test(`段階: ${label} → ${want}`, async ({ page, browserName }) => {
    chromiumOnly(browserName, '端末の値の差し替えは Chromium で確かめる');
    if (setup === 'reduce') await page.emulateMedia({ reducedMotion: 'reduce' });
    else if (setup) await page.addInitScript(setup);
    await open(page, query);
    const on = want === 'full' || want === 'lite';
    expect(await tierOf(page)).toEqual({ mo: want, on, lite: want === 'lite', api: want });
    await expect(page.locator('.mo-toggle'), 'off では停止ボタンを出さない').toHaveCount(want === 'off' || setup === 'reduce' ? 0 : 1);
    if (query === '&static') expect(await page.evaluate(() => document.documentElement.classList.contains('cap')), '?static の cap はそのまま').toBe(true);
  });
}

test('段階: OS の設定の切り替えに、再読み込みせず追従する（mo を外し、戻すと付け直す）', async ({ page }) => {
  const errors = await open(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => tierOf(page)).toMatchObject({ mo: 'reduced', on: false });
  await expect(page.locator('.mo-toggle')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => tierOf(page)).toMatchObject({ mo: 'full', on: true });
  await expect(page.locator('.mo-toggle')).toHaveCount(1);
  expect(errors).toEqual([]);
});

// ================================================================ .mo の門（R2）
test('.mo を外すだけで、隠れていた要素も最終配置になる（動きの無いページと同じ位置）', async ({ page, browserName }) => {
  chromiumOnly(browserName, '配置の比較は Chromium で十分');
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const read = () => page.evaluate(() => [...document.querySelectorAll('.reveal, [data-mo-reveal]')].map(el => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    return { opacity: cs.opacity, transform: cs.transform, translate: cs.translate, top: Math.round(r.top + scrollY), left: Math.round(r.left) };
  }));
  // 読み込みの途中に mo の無いコマが描かれると、隠す方向の遷移が走る（第1弾の .js と同じ）。済むまで待ってから測る。
  await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
  const moving = await read();
  expect(moving.length).toBeGreaterThan(20);
  expect(moving.filter(x => x.opacity === '0').length, '最初の画面の下は、まだ隠れている').toBeGreaterThan(5);
  await page.evaluate(() => document.documentElement.classList.remove('mo'));
  // カード自身のホバー用の遷移（transform .45s など）が、外した瞬間の差分で走る。済むまで待つ。
  await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
  const still = await read();
  for (const x of still) expect(x).toMatchObject({ opacity: '1', transform: 'none', translate: 'none' });
  await open(page, '&mo=reduced');
  const plain = await read();
  expect(still.map(x => [x.top, x.left])).toEqual(plain.map(x => [x.top, x.left]));
});

test('JavaScript が無くても、全ページで出現の要素はすべて見えていて、html に mo は付かない', async ({ browser, baseURL, browserName }) => {
  chromiumOnly(browserName, 'CSS だけの話なので Chromium で十分');
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
  await context.route(/^https:\/\//, route => route.abort());
  const page = await context.newPage();
  for (const file of ['index', 'works', 'services', 'about', 'blog', 'news']) {
    await page.goto(`/${file}.html`);
    await page.evaluate(() => document.getElementById('loader')?.remove());
    const r = await page.evaluate(() => ({
      mo: document.documentElement.dataset.mo || null, cls: document.documentElement.className,
      reveals: document.querySelectorAll('.reveal').length,
      hidden: [...document.querySelectorAll('.reveal, [data-mo-reveal]')].filter(el => getComputedStyle(el).opacity !== '1' || getComputedStyle(el).transform !== 'none' || getComputedStyle(el).visibility !== 'visible').length,
      main: getComputedStyle(document.querySelector('main')).visibility,
    }));
    expect(r.reveals, `${file}: 出現の要素がある`).toBeGreaterThan(0);
    expect(r, file).toMatchObject({ mo: null, hidden: 0, main: 'visible' });
    expect(r.cls, file).not.toMatch(/(^|\s)mo(\s|$)/);
  }
  await context.close();
});

// ================================================================ 停止ボタン（R3）
test('停止ボタン: フッターの小さな文字リンクの末尾。押すと reduced・aria-pressed、再読み込み後も保たれ、もう一度押すと戻る', async ({ page }) => {
  const errors = await open(page);
  const toggle = page.locator('.site-footer .mo-toggle');
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toHaveText('動きを止める');
  await expect(toggle).toHaveAttribute('type', 'button');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await toggle.evaluate(b => b === b.parentElement.lastElementChild && !!b.closest('.footer-bottom'))).toBe(true);
  await toggle.click();
  await expect.poll(() => tierOf(page)).toMatchObject({ mo: 'reduced', on: false, api: 'reduced' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('lilac-motion'))).toBe('stopped');
  await page.reload({ waitUntil: 'load' });
  expect(await tierOf(page)).toMatchObject({ mo: 'reduced', on: false });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => tierOf(page)).toMatchObject({ mo: 'full', on: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => localStorage.getItem('lilac-motion'))).toBeNull();
  expect(errors).toEqual([]);
});

test('停止ボタン: 下層ページ（法務リンクの無い 404 も）のフッターにも出る', async ({ page }) => {
  for (const file of ['works.html', 'privacy.html', '404.html']) {
    await open(page, '', file);
    await expect(page.locator('.site-footer .mo-toggle'), file).toHaveCount(1);
  }
});

test('停止ボタン: 保存できない環境でも、押すとその画面の動きが止まり、エラーを出さない', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } }));
  const errors = await open(page);
  await page.locator('.mo-toggle').click();
  await expect.poll(() => tierOf(page)).toMatchObject({ mo: 'reduced', on: false });
  await expect(page.locator('.mo-toggle')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('停止ボタン: 止めると、付けた部品を片づけ（分割・複製・数字・カーソル）、戻すと付け直す', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'カーソルは細かいポインタだけ');
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await inject(page, `<h2 class="display bx" data-mo-split="chars" id="t-split">咲く<wbr>言葉。</h2>
    <div data-mo-marquee="10" id="t-band"><div class="mo-marquee__track"><span>Plan</span> <span>Build</span></div></div>
    <p data-mo-count id="t-count">¥50,000<small> 〜</small></p><div data-mo-cursor="VIEW" style="height:80px">view</div>`);
  await page.mouse.move(200, 200);
  await page.mouse.move(220, 210);
  const parts = () => page.evaluate(() => ({
    w: document.querySelectorAll('#t-split .mo-w').length, copies: document.querySelectorAll('#t-band > .mo-marquee__track').length,
    count: document.getElementById('t-count').textContent, cursor: document.querySelectorAll('.mo-cursor').length,
  }));
  await expect.poll(parts).toMatchObject({ w: 2, cursor: 1 });
  expect((await parts()).copies).toBeGreaterThan(1);
  await page.locator('.mo-toggle').click();
  await expect.poll(parts).toEqual({ w: 0, copies: 1, count: '¥50,000 〜', cursor: 0 });
  expect(await page.evaluate(() => document.getElementById('t-split').innerHTML)).toBe('咲く<wbr>言葉。');
  await page.locator('.mo-toggle').click();
  await page.mouse.move(240, 220);
  await expect.poll(parts).toMatchObject({ w: 2, cursor: 1 });
  expect((await parts()).copies).toBeGreaterThan(1);
});

test('停止ボタン: 止めると、続く動き（実績の動画の再生・ヒーローの光の呼吸・滑らかなスクロール）も止まり、戻すと再開する', async ({ page, browserName }) => {
  chromiumOnly(browserName, '動画の自動再生は Chromium で確かめる（WebKit の動画は tests/works-video と同じく対象外）');
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, '', 'works.html');
  const video = page.locator('.work-card__media video.work-demo').first();
  await video.scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate(el => !el.paused && el.currentTime > 0)).toBe(true);
  await page.locator('.mo-toggle').click();
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
  await video.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  expect(await video.evaluate(el => el.paused), '止めている間は、見えていても再生しない').toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto');
  await page.locator('.mo-toggle').click();
  await video.scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate(el => !el.paused)).toBe(true);
  await open(page);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.hero__glow'), '::before').animationName)).toBe('hero-breathe');
  await page.locator('.mo-toggle').click();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.hero__glow'), '::before').animationName)).toBe('none');
});

test('API: stop() で mo を外して片づけ、start() で付け直す。onTier は変わるたびに（新しい段階, 前の段階）で呼ばれる', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'API の性質はエンジンに依らない');
  await open(page);
  await inject(page, '<h2 class="display bx" data-mo-split="chars" id="t-split">咲く<wbr>言葉。</h2>');
  const r = await page.evaluate(() => {
    const M = window.LilacMotion, calls = [];
    const off = M.onTier((tier, prev) => calls.push(`${prev}→${tier}`));
    M.stop();
    const stopped = { mo: document.documentElement.dataset.mo, on: document.documentElement.classList.contains('mo'), w: document.querySelectorAll('#t-split .mo-w').length };
    M.start();
    const started = { mo: document.documentElement.dataset.mo, on: document.documentElement.classList.contains('mo'), w: document.querySelectorAll('#t-split .mo-w').length };
    off(); M.stop(); M.start();
    return { stopped, started, calls, api: Object.keys(M).sort() };
  });
  expect(r.stopped).toEqual({ mo: 'reduced', on: false, w: 0 });
  expect(r.started).toEqual({ mo: 'full', on: true, w: 2 });
  expect(r.calls, '外した後は呼ばれない').toEqual(['full→reduced', 'reduced→full']);
  expect(r.api).toEqual(expect.arrayContaining(['tier', 'onTier', 'frame', 'state', 'stats', 'refresh', 'stop', 'start', 'split', 'unsplit']));
});

test('11ページとも、読み込み・スクロールでコンソールのエラー・警告が0', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebKit は他の検査で見る');
  for (const file of ['index', 'works', 'services', 'about', 'blog', 'news', 'legal', 'privacy', '404', 'privacy-mozaiker', 'privacy-sonomama-code']) {
    const errors = await open(page, '', `${file}.html`);
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => [window.LilacMotion.tier, document.querySelectorAll('.mo-toggle').length]), file).toEqual(['full', 1]);
    expect(errors, file).toEqual([]);
  }
});

// ================================================================ 出現（R4）
test('出現: 視界に入ると .mo-in（と後方互換の .is-in）が付き、data-mo-reveal の4種も同じエンジンで動く', async ({ page }) => {
  const errors = await open(page);
  await inject(page, `<div style="height:150vh"></div>
    <div data-mo-reveal id="t-rise" style="height:60px">rise</div><div data-mo-reveal="fade" id="t-fade" style="height:60px">fade</div>
    <div data-mo-reveal="clip" data-mo-delay="2" id="t-clip" style="height:60px">clip</div><div data-mo-reveal="petal" data-mo-delay="6" id="t-petal" style="height:60px">petal</div>`);
  const state = () => page.evaluate(() => ['rise', 'fade', 'clip', 'petal'].map(id => {
    const el = document.getElementById(`t-${id}`), cs = getComputedStyle(el);
    return { id, on: el.classList.contains('mo-in') && el.classList.contains('is-in'), opacity: cs.opacity, translate: cs.translate, clip: cs.clipPath, delay: cs.transitionDelay.split(',')[0] };
  }));
  const before = await state();
  expect(before.map(x => x.on), '画面の外ではまだ').toEqual([false, false, false, false]);
  expect(before[0]).toMatchObject({ opacity: '0', translate: '0px 28px' });
  expect(before[1]).toMatchObject({ opacity: '0', translate: 'none' });
  expect(before[2]).toMatchObject({ opacity: '0', translate: '0px 28px', clip: 'none' });
  expect(before[3]).toMatchObject({ opacity: '0', translate: '0px 28px', clip: 'none' });
  expect(before.map(x => x.delay)).toEqual(['0s', '0s', '0.2s', '0.6s']);
  const timing = await page.locator('#t-rise').evaluate(el => getComputedStyle(el).transitionDuration.split(',').map(parseFloat));
  expect(Math.min(...timing)).toBeGreaterThanOrEqual(0.9);
  expect(parseFloat(before[0].translate.split(' ')[1])).toBeGreaterThanOrEqual(12);
  expect(parseFloat(before[0].translate.split(' ')[1])).toBeLessThanOrEqual(40);
  await page.evaluate(() => document.getElementById('t-rise').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect.poll(async () => (await state()).every(x => x.on)).toBe(true);
  await expect.poll(async () => (await state()).map(x => [x.opacity, x.translate])).toEqual([['1', 'none'], ['1', 'none'], ['1', 'none'], ['1', 'none']]);
  // 既存の .reveal も同じ扱い（共通の浮き上がり: 28px 下から）
  const intro = page.locator('.hero__desc.reveal');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.querySelector('.hero__desc').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(intro).toHaveClass(/mo-in/);
  await expect(intro).toHaveClass(/is-in/);
  expect(errors).toEqual([]);
});

test('出現: lite は透明度だけ（位置もクリップも動かさない）', async ({ page, browserName }) => {
  chromiumOnly(browserName, '?mo= の強制は Chromium で十分');
  await open(page, '&mo=lite');
  await inject(page, '<div style="height:150vh"></div><div data-mo-reveal="clip" id="t-a" style="height:40px">a</div><div class="reveal" id="t-b" style="height:40px">b</div>');
  const r = await page.evaluate(() => ['t-a', 't-b'].map(id => { const cs = getComputedStyle(document.getElementById(id)); return [cs.opacity, cs.translate, cs.transform, cs.clipPath]; }));
  expect(r).toEqual([['0', 'none', 'none', 'none'], ['0', 'none', 'none', 'none']]);
});

test('出現: 隠れた要素にキーボードのフォーカスが来たら、待たずに見える状態にする', async ({ page }) => {
  await open(page);
  await inject(page, '<div style="height:200vh"></div><div class="reveal" id="t-focus"><a href="#contact" id="t-link">相談の入口</a></div><div data-mo-reveal id="t-focus2"><button type="button" id="t-btn">押す</button></div>');
  const r = await page.evaluate(() => {
    const out = [];
    for (const [box, target] of [['t-focus', 't-link'], ['t-focus2', 't-btn']]) {
      const el = document.getElementById(box), hidden = getComputedStyle(el).opacity;
      document.getElementById(target).focus();
      out.push({ hidden, shown: getComputedStyle(el).opacity, on: el.classList.contains('mo-in') });
    }
    return out;
  });
  expect(r).toEqual([{ hidden: '0', shown: '1', on: true }, { hidden: '0', shown: '1', on: true }]);
});

// ================================================================ 文字の分割（R5）
const SPLIT_HTML = '秋田で、<em>選ばれる<wbr>理由</em>。<wbr>テンプレでは<wbr>ない。<br><span class="nb">解析・改善</span>まで、<wbr>一緒に。 Bloom your <em>connection</em>.';
for (const width of [320, 560]) {
  test(`分割: 子要素と <wbr> を壊さず、aria-label・aria-hidden・textContent・折り返し（lineTexts）を保つ（幅 ${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width: Math.max(390, width + 60), height: 844 });
    await open(page);
    await page.evaluate(([html, w]) => {
      document.querySelector('main').insertAdjacentHTML('beforeend', `<section class="container" id="t-zone"><h2 class="display bx" id="t-split" style="max-width:${w}px">${html}</h2></section>`);
      const el = document.getElementById('t-split');
      window.__before = { html: el.innerHTML, text: el.textContent, em: el.querySelector('em'), nb: el.querySelector('.nb'), wbr: el.querySelector('wbr') };
    }, [SPLIT_HTML, width]);
    const before = await lineTexts(page, '#t-split');
    await page.evaluate(() => { document.getElementById('t-split').setAttribute('data-mo-split', 'chars'); window.LilacMotion.refresh(); });
    const r = await page.evaluate(() => {
      const el = document.getElementById('t-split'), units = [...el.querySelectorAll('.mo-u')];
      return {
        text: el.textContent === window.__before.text, label: el.getAttribute('aria-label'),
        hidden: [...el.querySelectorAll('.mo-w')].every(w => w.getAttribute('aria-hidden') === 'true'),
        nested: el.querySelectorAll('.mo-w .mo-w').length,
        same: el.querySelector('em') === window.__before.em && el.querySelector('.nb') === window.__before.nb && el.querySelector('wbr') === window.__before.wbr,
        index: units.map(u => u.style.getPropertyValue('--i')).join(','), count: units.length,
        nowrap: getComputedStyle(el.querySelector('.mo-w')).whiteSpace, box: getComputedStyle(units[0]).display,
      };
    });
    expect(r.text, 'textContent は同じ').toBe(true);
    expect(r.label).toBe(await page.evaluate(() => window.__before.text.replace(/\s+/g, ' ').trim()));
    expect(r).toMatchObject({ hidden: true, nested: 0, same: true, nowrap: 'nowrap', box: 'inline-block' });
    expect(r.index, '--i は要素全体の通し番号').toBe([...Array(r.count).keys()].join(','));
    expect(await lineTexts(page, '#t-split'), '折り返しの位置は分割の前と同じ').toEqual(before);
    // 折れ目は、分割前に実際に折れた所（br.mo-br）に固定し、ほかでは折らない（nowrap）。mo を外せば br も消える。
    const frozen = await page.evaluate(() => {
      const el = document.getElementById('t-split');
      return { lines: el.classList.contains('mo-lines'), ws: getComputedStyle(el).whiteSpace, brs: el.querySelectorAll('br.mo-br').length };
    });
    expect(frozen.lines).toBe(true);
    expect(frozen.ws).toBe('nowrap');
    expect(frozen.brs, '自然な折れ目の数だけ br.mo-br がある（<br> の行は数えない）').toBe(before[0].lines.length - 2);
    await page.evaluate(() => document.documentElement.classList.remove('mo'));
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('#t-split br.mo-br')).display)).toBe('none');
    expect(await lineTexts(page, '#t-split'), 'mo を外しても同じ').toEqual(before);
    await page.evaluate(() => document.documentElement.classList.add('mo'));
    // 2回目は何もしない。取り消すと元の HTML に戻る。
    await page.evaluate(() => window.LilacMotion.split(document.getElementById('t-split'), 'chars'));
    expect(await page.evaluate(() => document.querySelectorAll('#t-split .mo-u').length)).toBe(r.count);
    await page.evaluate(() => window.LilacMotion.unsplit(document.getElementById('t-split')));
    expect(await page.evaluate(() => { const el = document.getElementById('t-split'); return [el.innerHTML === window.__before.html, el.hasAttribute('aria-label')]; })).toEqual([true, false]);
  });
}

test('分割: 幅が変わると測り直し、新しい幅でも分割していない文と同じ所で折れる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.evaluate(html => {
    // 同じ文を2つ並べ、片方だけ分割する（もう片方が「分割していない場合の正解」）。幅は画面に合わせて変わる。
    document.querySelector('main').insertAdjacentHTML('beforeend', `<section class="container" id="t-zone"><h2 class="display bx" id="t-plain">${html}</h2><h2 class="display bx" id="t-split">${html}</h2></section>`);
    window.LilacMotion.split(document.getElementById('t-split'), 'chars');
  }, SPLIT_HTML);
  const same = async () => {
    const [plain, split] = await Promise.all([lineTexts(page, '#t-plain'), lineTexts(page, '#t-split')]);
    return JSON.stringify(plain[0].lines) === JSON.stringify(split[0].lines) ? 'same' : `${plain[0].lines.join('/')} ≠ ${split[0].lines.join('/')}`;
  };
  expect(await same()).toBe('same');
  for (const width of [700, 340, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(same, { message: `幅 ${width}px` }).toBe('same');
  }
});

test('分割: phrases は単位ごとに1つ。lite では分割しない', async ({ page, browserName }) => {
  chromiumOnly(browserName, '?mo= の強制は Chromium で十分');
  await open(page);
  await inject(page, '<h2 class="display bx" data-mo-split="phrases" id="t-p">咲く<wbr>言葉は、<wbr>届く。 Bloom</h2>');
  expect(await page.evaluate(() => [...document.querySelectorAll('#t-p .mo-u')].map(u => u.textContent))).toEqual(['咲く', '言葉は、', '届く。', 'Bloom']);
  await open(page, '&mo=lite');
  await inject(page, '<h2 class="display bx" data-mo-split="chars" id="t-p">咲く<wbr>言葉。</h2>');
  expect(await page.evaluate(() => document.querySelectorAll('#t-p .mo-w').length)).toBe(0);
});

test('分割: 文字は、その要素が視界に入ってから順に立ち上がる', async ({ page }) => {
  await open(page);
  await inject(page, '<div style="height:150vh"></div><h2 class="display bx" data-mo-split="chars" id="t-c">咲く<wbr>言葉。</h2>');
  const read = () => page.evaluate(() => [...document.querySelectorAll('#t-c .mo-u')].map(u => getComputedStyle(u).opacity));
  expect(new Set(await read())).toEqual(new Set(['0']));
  await page.evaluate(() => document.getElementById('t-c').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect.poll(async () => [...new Set(await read())]).toEqual(['1']);
});

// ================================================================ 進行度（--p・--v）
test('進行度: --p は固定の範囲で 0→1 に単調、--v は画面を通過する間に 0→1 に単調。範囲の外は 0 か 1', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'スクロールの値の検査は Chromium で十分');
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await inject(page, '<div data-mo-scrub id="t-scrub" style="height:300vh"></div><div style="height:50vh"></div><div data-mo-view id="t-view" style="height:240px"></div><div style="height:120vh"></div>');
  const read = () => page.evaluate(() => [document.getElementById('t-scrub').style.getPropertyValue('--p'), document.getElementById('t-view').style.getPropertyValue('--v')].map(v => v === '' ? null : +v));
  const scrub = { top: await topOf(page, '#t-scrub'), h: await page.evaluate(() => document.getElementById('t-scrub').offsetHeight) };
  const view = { top: await topOf(page, '#t-view'), h: 240 };
  const vh = 800, ps = [], vs = [];
  for (let y = scrub.top - vh; y <= view.top + view.h + 100; y += 100) {
    await scrollTo(page, y);
    await frames(page);
    const [p, v] = await read();
    ps.push([y, p]); vs.push([y, v]);
  }
  const mono = list => list.every(([, v], i) => i === 0 || v >= list[i - 1][1]);
  expect(mono(ps), `--p: ${ps.map(([, v]) => v).join(' ')}`).toBe(true);
  expect(mono(vs), `--v: ${vs.map(([, v]) => v).join(' ')}`).toBe(true);
  expect(ps[0][1]).toBe(0); expect(ps[ps.length - 1][1]).toBe(1);
  expect(vs[0][1]).toBe(0); expect(vs[vs.length - 1][1]).toBe(1);
  const mid = ps.find(([y]) => y >= scrub.top + (scrub.h - vh) / 2);
  expect(mid[1]).toBeCloseTo((mid[0] - scrub.top) / (scrub.h - vh), 2);
  const vmid = vs.find(([y]) => y >= view.top - vh + (view.h + vh) / 2);
  expect(vmid[1]).toBeCloseTo((vmid[0] + vh - view.top) / (view.h + vh), 2);
  // 止まっている間は書かない（変化が 0.001 未満）
  const writes = await page.evaluate(() => new Promise(done => {
    let n = 0; const mo = new MutationObserver(list => { n += list.length; });
    mo.observe(document.getElementById('t-scrub'), { attributes: true, attributeFilter: ['style'] });
    setTimeout(() => { mo.disconnect(); done(n); }, 400);
  }));
  expect(writes).toBe(0);
});

test('進行度: reduced・off では書かない（規則も効かない）', async ({ page, browserName }) => {
  chromiumOnly(browserName, '?mo= の強制は Chromium で十分');
  await open(page, '&mo=reduced');
  await inject(page, '<div data-mo-scrub id="t-scrub" style="height:200vh"></div><div data-mo-view id="t-view" style="height:100px"></div>');
  await scrollTo(page, await topOf(page, '#t-scrub') + 300);
  await frames(page);
  expect(await page.evaluate(() => [document.getElementById('t-scrub').getAttribute('style'), document.getElementById('t-view').getAttribute('style')])).toEqual(['height:200vh', 'height:100px']);
});

// ================================================================ 流れる帯
test('流れる帯: 中身を複製して流し（複製は aria-hidden・inert）、スクロールの速さで再生速度だけが変わる。上へ戻ると逆向き', async ({ page, browserName }) => {
  chromiumOnly(browserName, '再生速度の検査は Chromium で十分');
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await open(page);
  await inject(page, `<div data-mo-marquee="12" id="t-band"><div class="mo-marquee__track" id="t-track"><span>Plan</span> <span>Build</span> <span>Operate</span> <span>Grow</span></div></div><div style="height:200vh"></div>`);
  const shape = await page.evaluate(() => {
    const tracks = [...document.querySelectorAll('#t-band > .mo-marquee__track')];
    return { n: tracks.length, ids: document.querySelectorAll('#t-track').length, copies: tracks.slice(1).every(t => t.getAttribute('aria-hidden') === 'true' && t.inert), first: tracks[0].hasAttribute('aria-hidden'),
      anim: tracks.map(t => t.getAnimations().map(a => a.animationName).join()), dur: getComputedStyle(tracks[0]).animationDuration };
  });
  expect(shape.n, '帯の幅を埋めるだけ複製する').toBeGreaterThan(1);
  expect(shape).toMatchObject({ ids: 1, copies: true, first: false, dur: '12s' });
  expect(new Set(shape.anim)).toEqual(new Set(['mo-marquee']));
  await scrollTo(page, await topOf(page, '#t-band') - 300);
  await page.waitForTimeout(300);
  const sample = dir => page.evaluate(step => new Promise(done => {
    const rates = []; let n = 0;
    (function loop() {
      window.scrollBy(0, step);
      rates.push(document.getElementById('t-track').getAnimations()[0].playbackRate);
      if (++n < 30) requestAnimationFrame(loop); else done(rates);
    })();
  }), dir * 40);
  const down = await sample(1);
  expect(Math.max(...down), `下へ: ${down.join(' ')}`).toBeGreaterThan(1);
  await expect.poll(() => page.evaluate(() => document.getElementById('t-track').getAnimations()[0].playbackRate), { timeout: 4000 }).toBe(1);
  const up = await sample(-1);
  expect(Math.min(...up), `上へ: ${up.join(' ')}`).toBeLessThan(0);
  await expect.poll(() => page.evaluate(() => document.getElementById('t-track').getAnimations()[0].playbackRate), { timeout: 4000 }).toBe(1);
  expect(errors).toEqual([]);
});

test('流れる帯: reduced では複製もせず、止まっている', async ({ page, browserName }) => {
  chromiumOnly(browserName, '?mo= の強制は Chromium で十分');
  await open(page, '&mo=reduced');
  await inject(page, '<div data-mo-marquee="12" id="t-band"><div class="mo-marquee__track"><span>Plan</span></div></div>');
  expect(await page.evaluate(() => [document.querySelectorAll('#t-band .mo-marquee__track').length, document.getAnimations().filter(a => a.animationName === 'mo-marquee').length])).toEqual([1, 0]);
});

// ================================================================ 数字
test('数字: 視界に入ると 0 から数え上げ、最後は元の文字列と完全に同じ（子要素も残る）。lite・reduced は最初から最終値', async ({ page, browserName }) => {
  chromiumOnly(browserName, '?mo= の強制は Chromium で十分');
  await open(page);
  await inject(page, '<div style="height:150vh"></div><p class="amount" data-mo-count id="t-count">¥50,000<small> 〜</small></p>');
  const read = () => page.evaluate(() => { const el = document.getElementById('t-count'); return { text: el.textContent, small: !!el.querySelector('small') }; });
  expect(await read()).toEqual({ text: '¥0 〜', small: true });
  await page.evaluate(() => document.getElementById('t-count').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect.poll(async () => (await read()).text, { timeout: 4000 }).toBe('¥50,000 〜');
  expect((await read()).small).toBe(true);
  for (const query of ['&mo=lite', '&mo=reduced']) {
    await open(page, query);
    await inject(page, '<div style="height:150vh"></div><p data-mo-count id="t-count">¥50,000<small> 〜</small></p>');
    expect(await read(), query).toEqual({ text: '¥50,000 〜', small: true });
  }
});

// ================================================================ ポインタ効果（R10）
const POINTER_HTML = `<div style="position:absolute;left:40px;top:150px;width:300px;height:200px;background:#fff" data-mo-spot data-mo-tilt id="t-card">card</div>
  <a href="#contact" class="btn btn--primary" style="position:absolute;left:520px;top:160px;width:140px;height:48px" data-mo-magnet id="t-mag">相談</a>
  <div style="position:absolute;left:40px;top:420px;width:200px;height:100px" data-mo-cursor="VIEW" id="t-view">view</div>`;
async function pointerZone(page) {
  await page.evaluate(html => {
    // ヒーローの中身（z-index:1）より手前に置く。左上をページの原点にそろえる。
    document.body.insertAdjacentHTML('beforeend', `<div id="t-pointer" style="position:absolute;left:0;top:0;z-index:500">${html}</div>`);
    window.LilacMotion.refresh();
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
  }, POINTER_HTML);
}
const vars = (page, id, names) => page.evaluate(([i, ns]) => ns.map(n => document.getElementById(i).style.getPropertyValue(n)), [id, names]);

test('ポインタ: 細かいポインタでは --mx・--my（位置）・--rx・--ry（傾き ±6°以内）・--tx・--ty（磁石 ±12px 以内）が書かれ、離れると戻る', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'マウスは Chromium（Desktop Chrome）で確かめる');
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await open(page);
  await pointerZone(page);
  await page.mouse.move(10, 10);
  await page.mouse.move(40 + 240, 150 + 50, { steps: 4 });
  await expect.poll(() => vars(page, 't-card', ['--mx', '--my'])).toEqual(['240.0px', '50.0px']);
  await expect.poll(async () => (await vars(page, 't-card', ['--rx', '--ry'])).map(parseFloat)).toEqual([3, 3.6]);
  await page.mouse.move(520 + 140 + 30, 160 + 24, { steps: 4 }); // 磁石の右へ30px（半径80pxの中）
  await expect.poll(async () => parseFloat((await vars(page, 't-mag', ['--tx']))[0])).toBeGreaterThan(4);
  const [tx, ty] = (await vars(page, 't-mag', ['--tx', '--ty'])).map(parseFloat);
  expect(Math.abs(tx)).toBeLessThanOrEqual(12); expect(Math.abs(ty)).toBeLessThanOrEqual(12);
  await expect.poll(async () => (await vars(page, 't-card', ['--rx', '--ry'])).map(parseFloat), { message: '離れたら傾きは 0 へ' }).toEqual([0, 0]);
  await page.mouse.move(1000, 700, { steps: 4 });
  await expect.poll(async () => (await vars(page, 't-mag', ['--tx', '--ty'])).map(parseFloat), { message: '遠ざかると磁石も 0 へ' }).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

test('ポインタ: カーソルはポインタを追い、リンクの上で大きく、data-mo-cursor の上でラベルを出す。読み上げ・クリックの邪魔をしない', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'マウスは Chromium（Desktop Chrome）で確かめる');
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await pointerZone(page);
  await expect(page.locator('.mo-cursor')).toHaveCount(1);
  expect(await page.evaluate(() => document.querySelector('.mo-cursor').classList.contains('is-on')), '最初に動くまで隠す').toBe(false);
  await page.mouse.move(140, 470, { steps: 4 });
  const cursor = page.locator('.mo-cursor');
  await expect(cursor).toHaveClass(/is-on/);
  await expect(cursor).toHaveClass(/is-label/);
  await expect(cursor).toHaveText('VIEW');
  await expect(cursor).toHaveAttribute('aria-hidden', 'true');
  expect(await cursor.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
  await expect.poll(() => cursor.evaluate(el => [el.style.getPropertyValue('--x'), el.style.getPropertyValue('--y')].map(parseFloat)), { message: '減衰してポインタに追いつく' }).toEqual([140, 470]);
  await page.mouse.move(590, 184, { steps: 4 });
  await expect(cursor).toHaveClass(/is-link/);
  await expect(cursor).not.toHaveClass(/is-label/);
  await page.locator('#t-mag').click();
  await expect(page).toHaveURL(/#contact$/);
});

test('ポインタ: タッチの端末では何も付けない（変数もカーソルも無い）', async ({ browser, baseURL, browserName }) => {
  chromiumOnly(browserName, 'タッチの文脈は Chromium で作る');
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.route(/^https:\/\//, route => route.abort());
  const page = await context.newPage();
  await open(page);
  expect(await tierOf(page)).toMatchObject({ mo: 'full' });
  await pointerZone(page);
  await page.touchscreen.tap(140, 200);
  await page.touchscreen.tap(100, 450);
  await frames(page);
  expect(await vars(page, 't-card', ['--mx', '--rx'])).toEqual(['', '']);
  expect(await vars(page, 't-mag', ['--tx'])).toEqual(['']);
  await expect(page.locator('.mo-cursor')).toHaveCount(0);
  await context.close();
});

// ================================================================ フレームループ・scroll の監視・状態
test('scroll の監視はページ全体で1本（エンジンだけ）', async ({ page, browserName }) => {
  chromiumOnly(browserName, '数え方はエンジンに依らない');
  await page.addInitScript(() => {
    window.__scroll = [];
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, options) {
      if (type === 'scroll') window.__scroll.push(this === window ? 'window' : String(this.nodeName || this));
      return add.call(this, type, fn, options);
    };
  });
  for (const file of ['index.html', 'works.html']) {
    await open(page, '', file);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__scroll), file).toEqual(['window']);
  }
});

test('フレームループ: 1コマで read を全部済ませてから write。true を返す間は続き、何も動かなければ休む', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'ループの性質はエンジンに依らない');
  await open(page, '&mo=lite'); // 段階が full だと、見えているヒーローのシェーダーが毎コマ描き続けるため（休む性質の検査には外す）
  const order = await page.evaluate(() => new Promise(done => {
    const log = [], M = window.LilacMotion;
    const offW = M.frame.write(() => { log.push('w'); });
    const offR = M.frame.read(() => { log.push('r'); });
    requestAnimationFrame(() => requestAnimationFrame(() => { offW(); offR(); done(log.slice(0, 2)); }));
  }));
  expect(order).toEqual(['r', 'w']);
  const run = await page.evaluate(() => new Promise(done => {
    let n = 0; const M = window.LilacMotion, start = M.stats().frames;
    const off = M.frame.write(() => ++n < 12);
    setTimeout(() => { off(); done({ n, grew: M.stats().frames - start }); }, 600);
  }));
  expect(run.n, 'true を返す間は、ほかに動くものが無くても次のコマが呼ばれる').toBeGreaterThanOrEqual(12);
  await page.waitForTimeout(300);
  const a = await page.evaluate(() => window.LilacMotion.stats().frames);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.LilacMotion.stats().frames) - a, '何も動かなければ休む').toBeLessThanOrEqual(2);
});

test('状態と計測: スクロール中は state.vy・dir が動き、止まると 0 に戻る。stats() は平均 1.5ms 以内', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'Chromium で測る');
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await scrollTo(page, 0); // 滑らかなスクロールを切る（scrollBy が1コマで進むように）
  const during = await page.evaluate(() => new Promise(done => {
    const seen = []; let n = 0;
    (function loop() {
      window.scrollBy(0, 30);
      const s = window.LilacMotion.state;
      seen.push({ vy: s.vy, dir: s.dir });
      if (++n < 40) requestAnimationFrame(loop); else done(seen);
    })();
  }));
  expect(during.some(s => s.vy > 300 && s.dir === 1), JSON.stringify(during.slice(-3))).toBe(true);
  await expect.poll(() => page.evaluate(() => [window.LilacMotion.state.vy, window.LilacMotion.state.dir])).toEqual([0, 0]);
  const s = await page.evaluate(() => ({ ...window.LilacMotion.state }));
  expect(s).toMatchObject({ vh: 900, vw: 1440 });
  expect(s.y).toBeGreaterThan(0);
  const stats = await page.evaluate(() => window.LilacMotion.stats());
  expect(Object.keys(stats)).toEqual(['frames', 'avg', 'p95', 'max']);
  expect(stats.frames).toBeGreaterThan(30);
  expect(stats.avg).toBeLessThanOrEqual(1.5);
});

test('ホーム全体をスクロールしてもコンソールのエラー・警告は0（ヘッダー・固定ボタン・章の目印も動く）', async ({ page, browserName }) => {
  chromiumOnly(browserName, 'WebKit は他の検査で見る');
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page);
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < total; y += 450) { await scrollTo(page, y); await page.waitForTimeout(40); }
  await frames(page);
  expect(await page.evaluate(() => [document.getElementById('header').classList.contains('is-scrolled'), document.querySelector('.rail').classList.contains('is-visible')])).toEqual([true, true]);
  expect(errors).toEqual([]);
});


// Independent review regressions (T5).
test('出現: mo-in直後のTabでも、祖先を含め即座に最終状態へ進む', async ({ page, browserName }) => {
  test.slow();
  await open(page, '&mo=full');
  await inject(page, '<div style="height:150vh"></div><button id="t-before">前</button><div data-mo-reveal="rise" data-mo-delay="6" id="t-focus"><div data-mo-reveal="rise" id="t-focus2"><a href="#contact" id="t-link">相談</a></div></div>');
  await page.evaluate(() => {
    const el = document.getElementById('t-focus');
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    document.getElementById('t-before').focus({ preventScroll: true });
    getComputedStyle(el).opacity;
    // Trigger the same reveal state as IO, then paint its initial transition state.
    el.classList.add('mo-in');
    document.getElementById('t-focus2').classList.add('mo-in');
    getComputedStyle(el).opacity;

  });
  // Safari（WebKit）の既定は、Tab でリンクに移らない。フォーカスの扱い自体は、focus() でも同じ経路を通る。
  if (browserName === 'webkit') await page.locator('#t-link').focus();
  else await page.keyboard.press('Tab');
  await expect(page.locator('#t-link')).toBeFocused();
  expect(await page.evaluate(() => ['t-focus', 't-focus2'].map(id => {
    const el = document.getElementById(id), s = getComputedStyle(el);
    return [el.classList.contains('mo-now'), s.opacity, s.translate, s.transitionDuration];
  }))).toEqual([[true, '1', 'none', '0s'], [true, '1', 'none', '0s']]);
});

for (const query of ['&mo=off', '&static']) test(`停止: ${query} は動画とヒーローの光を止め、ボタンを出さない`, async ({ page, browserName }) => {
  await open(page, query);
  await expect(page.locator('#mo-toggle')).toHaveCount(0);
  expect(await page.locator('.hero__glow').evaluate(el => getComputedStyle(el, '::before').animationName)).toBe('none');
  if (browserName === 'chromium') {
    const video = page.locator('video.work-demo').first();
    await video.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    expect(await video.evaluate(el => el.paused)).toBe(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await video.evaluate(el => el.paused)).toBe(true);
  }
});

test('動画: OS reduceで開き、解除後は表示中の動画を再生し、再設定で止める', async ({ page, browserName }) => {
  chromiumOnly(browserName, '既存の動画検査と同じ自動再生条件');
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const video = page.locator('video.work-demo').first();
  await video.scrollIntoViewIfNeeded();
  expect(await video.evaluate(el => el.paused)).toBe(true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => video.evaluate(el => !el.paused && el.currentTime > 0)).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
});

test('段階: connectionの変更でfull↔liteを再判定し、動画も停止・再開する', async ({ page, browserName }) => {
  chromiumOnly(browserName, '動画の自動再生とconnectionの差し替えはChromium');
  test.slow();
  await page.addInitScript(() => {
    window.__connection = Object.assign(new EventTarget(), { saveData: false });
    Object.defineProperty(navigator, 'connection', { configurable: true, get: () => window.__connection });
  });
  await open(page);
  const video = page.locator('video.work-demo').first();
  await video.scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate(el => !el.paused)).toBe(true);
  await page.evaluate(() => { window.__connection.saveData = true; window.__connection.dispatchEvent(new Event('change')); });
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'lite');
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
  await page.evaluate(() => { window.__connection.saveData = false; window.__connection.dispatchEvent(new Event('change')); });
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'full');
  await expect.poll(() => video.evaluate(el => !el.paused)).toBe(true);
});

test('段階: connectionが無くてもOSの変更に追従し例外を出さない', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => undefined }));
  const errors = await open(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'reduced');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('html')).toHaveAttribute('data-mo', 'full');
  expect(errors).toEqual([]);
});
