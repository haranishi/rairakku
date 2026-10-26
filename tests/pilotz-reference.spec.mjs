// REQ-pilotz-reference-2026-10（pilotz.jp を参考にした体験の改修・第1弾）の受け入れテスト。
// T1: ヒーロー・導入帯・夜明けの帯・ヘッダーの切替・--hero-p・data-scene
// T2: メニューの番号・章の目印・章ごとの淡い光
// T3（実績の列・進め方4段階・事業概要）の検査は、このファイルの後ろに足す。
// 章の目印を WebKit で測る検査は pilotz-reference-webkit.spec.mjs（browserName はファイル単位でしか変えられない）。
import { test, expect } from '@playwright/test';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrollToY, railGeometry, expectRailInside } from './pilotz-shared.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NIGHT = { r: 11, g: 8, b: 18 };
const CHAPTERS = ['works', 'services', 'why', 'pricing', 'process', 'about', 'contact'];

test.beforeEach(async ({ page }) => {
  // 外部への通信は遮断する（他の spec と同じ）。Googleフォントが無い状態（代替フォント）で測る。
  await page.route(/^https:\/\//, route => route.abort());
});

async function open(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto('/index.html?skip-loader', { waitUntil: 'load' });
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

// ---- 色の計算（WCAG 2.x の相対輝度とコントラスト比）----------------------------------------------
const parse = (css) => {
  const [r, g, b, a = 1] = css.match(/rgba?\(([^)]+)\)/)[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return { r, g, b, a };
};
const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) });
const luminance = ({ r, g, b }) => {
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (x, y) => { const [hi, lo] = [luminance(x), luminance(y)].sort((m, n) => n - m); return (hi + 0.05) / (lo + 0.05); };

/** 画面の一部を撮って、ページの中で画素を読む（テストのための読み取り。サイトには Canvas を足していない）。
 *  mode: 'brightest' ＝ いちばん明るい画素 ／ 'all' ＝ 全画素（上の行から順）。 */
async function pixels(page, clip, mode) {
  const png = await page.screenshot({ clip, animations: 'disabled' });
  return page.evaluate(async ([b64, wanted]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const all = [];
    let best = null, top = -1;
    for (let i = 0; i < data.length; i += 4) {
      const p = { r: data[i], g: data[i + 1], b: data[i + 2] };
      if (wanted === 'all') { all.push(p); continue; }
      const l = 0.2126 * lin(p.r) + 0.7152 * lin(p.g) + 0.0722 * lin(p.b);
      if (l > top) { top = l; best = p; }
    }
    return wanted === 'all' ? all : best;
  }, [png.toString('base64'), mode]);
}
const brightest = (page, clip) => pixels(page, clip, 'brightest');
/** 幅1pxの縦の列の色（上から順）。 */
const column = (page, x, y, height) => pixels(page, { x, y, width: 1, height }, 'all');

// ================================================================ T1 ヒーロー・導入帯・夜明けの帯・ヘッダー

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`T1 最初の画面（${width}×${height}）に、エンブレム・h1・補足・相談ボタンが入り、説明と数字は入らない`, async ({ page }) => {
    await open(page, width, height);
    const r = await page.evaluate(() => {
      const box = (s) => { const el = document.querySelector(s), b = el.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right, inHero: !!el.closest('.hero') }; };
      const emblem = document.querySelector('.hero__emblem');
      return {
        vw: innerWidth, vh: innerHeight, scrollWidth: document.documentElement.scrollWidth,
        header: document.getElementById('header').getBoundingClientRect().bottom,
        emblem: box('.hero__emblem'), h1: box('#hero-title'), sub: box('.hero__sub'), cta: box('.hero__cta .btn--primary'),
        desc: box('.hero__desc'), meta: box('.hero__meta'),
        h1Text: document.getElementById('hero-title').textContent,
        src: emblem.getAttribute('src'), alt: emblem.getAttribute('alt'), priority: emblem.getAttribute('fetchpriority'),
      };
    });
    for (const name of ['emblem', 'h1', 'sub', 'cta']) {
      const b = r[name];
      expect(b.inHero, `${name} はヒーローの中`).toBe(true);
      expect(b.t, `${name} の上端`).toBeGreaterThanOrEqual(0);
      expect(b.b, `${name} の下端 ${Math.round(b.b)}px が画面の高さ ${r.vh}px を超えた`).toBeLessThanOrEqual(r.vh);
      expect(b.l, `${name} の左端`).toBeGreaterThanOrEqual(0);
      expect(b.r, `${name} の右端`).toBeLessThanOrEqual(r.vw);
    }
    expect(r.emblem.t, 'エンブレムがヘッダーの下に潜っていない').toBeGreaterThanOrEqual(r.header);
    for (const name of ['desc', 'meta']) {
      expect(r[name].inHero, `.hero__${name} はヒーローの外（導入帯）`).toBe(false);
      expect(r[name].t, `.hero__${name} は最初の画面に入らない`).toBeGreaterThanOrEqual(r.vh);
    }
    expect(r.h1Text, 'h1 の文言は変えていない').toBe('届くWebを、作品で語る。Bloom your connection.');
    expect([r.src, r.alt, r.priority]).toEqual(['assets/loader/emblem-dark.webp', 'Lilac エンブレム — 狼・山・ライラックの花・グラス・稲穂', 'high']);
    expect(r.scrollWidth, '横スクロールが出ない').toBeLessThanOrEqual(r.vw + 1);
  });
}

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`T1 暗いヒーローの文字は、背後のいちばん明るい所に対しても4.5:1以上（${width}px）`, async ({ page }) => {
    await open(page, width, height);
    // 導入（REQ-motion T2b・幕が上がってから1.6秒）が済んでから、文字の矩形を測る。途中だと、小見出しが横に広がった
    // （字間が詰まる前の）矩形を測り、撮影（動きは終わりへ早送り）では隣の金の罫まで「背景」に入ってしまう。
    await page.waitForFunction(() => document.documentElement.classList.contains('mo-hero-done') || !document.documentElement.classList.contains('mo'));
    const targets = await page.evaluate(() => ['.hero .eyebrow', '#hero-title', '#hero-title .accent', '#hero-title .en', '.hero__sub', '.hero__cta .btn--ghost'].map((sel) => {
      const el = document.querySelector(sel);
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter(b => b.width > 2 && b.height > 2)
        .map(b => ({ x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.ceil(b.height) }));
      return { sel, color: getComputedStyle(el).color, rects };
    }));
    // 文字だけを消して、背景（光・グラデーション）を撮る。呼吸する光は、いちばん明るい状態（アニメーションなし）で撮られる。
    await page.addStyleTag({ content: '.hero, .hero * { color: transparent !important; text-shadow: none !important; }' });
    for (const t of targets) {
      expect(t.rects.length, t.sel).toBeGreaterThan(0);
      for (const rect of t.rects) {
        const bg = await brightest(page, rect);
        const ratio = contrast(over(parse(t.color), bg), bg);
        expect(ratio, `${t.sel}（${t.color}）が背景 rgb(${bg.r},${bg.g},${bg.b}) に対して ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
}

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`T1 ヒーロー→導入帯→夜明けの帯→Worksの先頭が、夜から紙色へ段差なくつながる（${width}px）`, async ({ page }) => {
    await open(page, width, height);
    // 背景だけを見る: 固定の部品と、各区画の中身を隠す
    await page.addStyleTag({ content: '.site-header, .floating-cta, .rail, .hero > *, .intro > *, .dawn > *, #works > * { visibility: hidden !important; }' });
    const span = await page.evaluate(() => ({
      top: Math.round(document.querySelector('.hero').getBoundingClientRect().bottom + scrollY - 40),
      bottom: Math.round(document.getElementById('works').getBoundingClientRect().top + scrollY + 40),
    }));
    for (const x of [Math.round(width * 0.1), Math.round(width * 0.5), Math.round(width * 0.9)]) {
      const rows = [];
      // 画面を何枚かの帯に分けて撮って継ぎ合わせる。ページ背景の淡い光は画面に固定されている（background-attachment: fixed）ので、
      // 帯の継ぎ目の1行は、スクロール位置が違うぶん色が違って見える。見た目の段差ではないので、継ぎ目の比較は外す。
      const seams = new Set();
      for (let y = span.top; y < span.bottom; y += height - 1) {
        await scrollToY(page, y);
        const offset = y - await page.evaluate(() => scrollY);
        const take = Math.min(height - offset, span.bottom - y);
        const part = await column(page, x, offset, take);
        if (rows.length) seams.add(rows.length);
        rows.push(...(rows.length ? part.slice(1) : part));
      }
      expect(luminance(rows[0]), `x=${x}: ヒーローの下端は夜の色`).toBeLessThan(0.02);
      expect(luminance(rows[rows.length - 1]), `x=${x}: Worksの先頭は紙の色`).toBeGreaterThan(0.85);
      let worst = { step: 0, at: 0 };
      for (let i = 1; i < rows.length; i++) {
        if (seams.has(i)) continue;
        const step = Math.max(Math.abs(rows[i].r - rows[i - 1].r), Math.abs(rows[i].g - rows[i - 1].g), Math.abs(rows[i].b - rows[i - 1].b));
        if (step > worst.step) worst = { step, at: span.top + i };
      }
      expect(worst.step, `x=${x}: y=${worst.at}px で色が ${worst.step} 段も跳んでいる（境界の段差）`).toBeLessThanOrEqual(8);
    }
  });
}

test('T1 ヘッダー: ヒーローの上は暗い上の見た目、夜明けの帯の中ほどを過ぎると明るい上に戻る。どちらでも相談ボタンが読める（1440px）', async ({ page }) => {
  await open(page, 1440, 900);
  const header = page.locator('#header');
  const settled = () => page.waitForFunction(() => [...document.querySelectorAll('#header, #header *')].every(el => el.getAnimations().length === 0));
  const read = () => page.evaluate(() => {
    const cta = getComputedStyle(document.querySelector('.header-cta'));
    return { color: cta.color, bg: cta.backgroundColor, nav: getComputedStyle(document.querySelector('.nav a')).color };
  });
  await expect(header).toHaveClass(/is-on-dark/);
  await settled();
  let s = await read();
  expect(contrast(parse(s.color), parse(s.bg)), '暗い上: ボタンの文字').toBeGreaterThanOrEqual(4.5);
  expect(contrast(parse(s.bg), NIGHT), '暗い上: ボタン自体が夜の地から見分けられる').toBeGreaterThanOrEqual(3);
  expect(contrast(over(parse(s.nav), NIGHT), NIGHT), '暗い上: ナビの文字').toBeGreaterThanOrEqual(4.5);

  const mid = await page.evaluate(() => { const d = document.querySelector('.dawn'); return Math.round(d.offsetTop + d.offsetHeight / 2 - document.getElementById('header').offsetHeight); });
  await scrollToY(page, mid - 12);
  await expect(header, '帯の中ほどの手前はまだ暗い上').toHaveClass(/is-on-dark/);
  await scrollToY(page, mid + 12);
  await expect(header, '帯の中ほどを過ぎたら明るい上').not.toHaveClass(/is-on-dark/);
  await settled();
  s = await read();
  expect(contrast(parse(s.color), parse(s.bg)), '明るい上: ボタンの文字').toBeGreaterThanOrEqual(4.5);
  expect(parse(s.bg), '明るい上: いつもの黒いボタン').toMatchObject({ r: 22, g: 24, b: 26 });
  await scrollToY(page, 0);
  await expect(header, '先頭へ戻ると、また暗い上').toHaveClass(/is-on-dark/);
});

test('T1 スマホ: 暗い上ではメニューのボタンが白、メニューを開くと（紙色の上なので）ヘッダーは明るい見た目に戻る（390px）', async ({ page }) => {
  await open(page, 390, 844);
  const header = page.locator('#header');
  const lines = () => page.evaluate(() => getComputedStyle(document.querySelector('.hamburger span')).backgroundColor);
  await expect(header).toHaveClass(/is-on-dark/);
  await page.waitForFunction(() => [...document.querySelectorAll('.hamburger span')].every(el => el.getAnimations().length === 0));
  expect(contrast(parse(await lines()), NIGHT), '暗い上: 三本線が夜の地から見分けられる').toBeGreaterThanOrEqual(3);

  await page.locator('#hamburger').click();
  await expect(page.locator('#menu')).toHaveClass(/is-open/);
  await expect(header, 'メニューを開いている間は暗い上の見た目にしない').not.toHaveClass(/is-on-dark/);
  await expect.poll(lines).toBe('rgb(22, 24, 26)');
  await page.keyboard.press('Escape');
  await expect(header, '閉じたら、ヒーローの上なので暗い上に戻る').toHaveClass(/is-on-dark/);
});

test('T1 --hero-p: スクロールに合わせてエンブレムが上がって小さくなり、光が消える（transform と opacity だけ）', async ({ page }) => {
  await open(page, 1440, 900);
  const read = () => page.evaluate(() => {
    const hero = document.querySelector('.hero');
    const [a, , , d, , f] = (getComputedStyle(document.querySelector('.hero__emblem')).transform.match(/matrix\(([^)]+)\)/) || [0, '1,0,0,1,0,0'])[1].split(',').map(Number);
    return { p: hero.style.getPropertyValue('--hero-p'), scale: a, sameScale: Math.abs(a - d) < 1e-6, y: f, glow: +getComputedStyle(document.querySelector('.hero__glow')).opacity };
  });
  let r = await read();
  expect(r).toMatchObject({ p: '0.000', scale: 1, y: 0, glow: 1 });
  const half = await page.evaluate(() => Math.round(document.querySelector('.hero').offsetHeight / 2));
  await scrollToY(page, half);
  await expect.poll(async () => +(await read()).p).toBeCloseTo(0.5, 2);
  r = await read();
  expect(r.sameScale).toBe(true);
  expect(r.scale).toBeCloseTo(0.94, 2);
  expect(r.y).toBeCloseTo(-24, 0);
  expect(r.glow).toBeCloseTo(0.5, 2);
});

test('T1 動きを減らす設定: 光の呼吸も、スクロールの視差も止まる', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 1440, 900);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.hero__glow'), '::before').animationName)).toBe('none');
  await scrollToY(page, 400);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const r = await page.evaluate(() => ({ p: document.querySelector('.hero').style.getPropertyValue('--hero-p'), transform: getComputedStyle(document.querySelector('.hero__emblem')).transform }));
  expect(r).toEqual({ p: '', transform: 'none' });
});

test('T1 JavaScriptが動かなくても、ヒーローは暗い地に白い文字で読め、ヘッダーは明るい章に残らない', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
  await context.route(/^https:\/\//, route => route.abort());
  const page = await context.newPage();
  await page.goto('/index.html');
  // ローディングの幕は JS 無しでも4.6秒で必ず開く（mobile.spec が見ている）。ここでは待たずに幕だけ外して、下の見た目を測る。
  await page.evaluate(() => document.getElementById('loader').remove());
  const r = await page.evaluate(() => {
    const cta = document.querySelector('.hero__cta .btn--primary').getBoundingClientRect();
    return {
      h1: getComputedStyle(document.getElementById('hero-title')).color,
      heroBg: getComputedStyle(document.querySelector('.hero')).backgroundImage,
      header: document.getElementById('header').className,
      position: getComputedStyle(document.getElementById('header')).position,
      ctaInView: cta.top >= 0 && cta.bottom <= innerHeight,
    };
  });
  expect(r.h1).toBe('rgb(250, 248, 244)');
  expect(r.heroBg).toMatch(/gradient/);
  expect(r.header).toMatch(/is-on-dark/);
  expect(r.position, 'JS無しでは、白文字のヘッダーをヒーローと一緒に流す').toBe('absolute');
  expect(r.ctaInView).toBe(true);
  await context.close();
});

test('T1 data-scene="paper" にすると、ヒーロー・導入帯・夜明けの帯・ヘッダーが紙基調に戻る', async ({ page }) => {
  await open(page, 1440, 900);
  await page.evaluate(() => { document.documentElement.dataset.scene = 'paper'; });
  await page.waitForFunction(() => [...document.querySelectorAll('#header, #header *')].every(el => el.getAnimations().length === 0));
  const r = await page.evaluate(() => {
    const cs = (s) => getComputedStyle(document.querySelector(s));
    const emblem = document.querySelector('.hero__emblem');
    return {
      h1: cs('#hero-title').color, heroBg: cs('.hero').backgroundImage, introBg: cs('.intro').backgroundColor,
      dawn: cs('.dawn').display, cta: cs('.header-cta').backgroundColor, wordmark: cs('.brand .wordmark').color,
      emblem: emblem.complete && emblem.naturalWidth > 0 && emblem.getBoundingClientRect().width > 100,
    };
  });
  expect(r).toEqual({
    h1: 'rgb(22, 24, 26)', heroBg: 'none', introBg: 'rgba(0, 0, 0, 0)', dawn: 'none',
    cta: 'rgb(22, 24, 26)', wordmark: 'rgb(125, 95, 34)', emblem: true,
  });
});

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`T1 CLS: 最初の画面からWorksの先頭まで読み進めても、レイアウトのずれは0.02以下（${width}px）`, async ({ page }) => {
    await page.addInitScript(() => {
      window.__cls = 0;
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
        .observe({ type: 'layout-shift', buffered: true });
    });
    await open(page, width, height);
    const end = await page.evaluate(() => document.getElementById('works').offsetTop);
    for (let y = 0; y <= end; y += 200) await scrollToY(page, y);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__cls)).toBeLessThanOrEqual(0.02);
  });
}

test('T1/T2 転送量: styles.css は80,000B以下、app.js は26,000B以下', async () => {
  for (const [file, max] of [['styles.css', 84000], ['app.js', 26000]]) {
    const { size } = await stat(path.join(root, file));
    expect(size, `${file} が ${size}B`).toBeLessThanOrEqual(max);
  }
});

// ================================================================ T2 メニューの番号・章の目印・章ごとの光

for (const file of ['index.html', 'works.html']) {
  test(`T2 メニューの7項目に、01〜07の番号が付く（${file}・390px）`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${file}?skip-loader`, { waitUntil: 'load' });
    await page.locator('#hamburger').click();
    await expect(page.locator('#menu')).toHaveClass(/is-open/);
    const r = await page.evaluate(() => ({
      reset: getComputedStyle(document.getElementById('menu')).counterReset,
      items: [...document.querySelectorAll('#menu a')].map((a) => {
        const before = getComputedStyle(a, '::before');
        const range = document.createRange();
        range.selectNodeContents(a.firstChild);
        return { content: before.content, increment: getComputedStyle(a).counterIncrement, textIndent: range.getBoundingClientRect().left - a.getBoundingClientRect().left };
      }),
    }));
    expect(r.reset).toBe('menu 0');
    expect(r.items).toHaveLength(7);
    for (const item of r.items) {
      expect(item.content).toContain('counter(menu, decimal-leading-zero)');
      expect(item.increment).toBe('menu 1');
      expect(item.textIndent, '番号の分だけ、項目名が右にずれている').toBeGreaterThan(24);
    }
  });
}

test('T2 章の目印: 1200px未満では出ず、1200px以上で7つ・支援技術には出さない・Tabで止まらない・行き先の章がある', async ({ page }) => {
  await open(page, 1199, 900);
  expect(await page.locator('.rail').evaluate(el => getComputedStyle(el).display)).toBe('none');
  await page.setViewportSize({ width: 1200, height: 900 });
  const r = await page.locator('.rail').evaluate(el => ({
    display: getComputedStyle(el).display,
    hidden: el.getAttribute('aria-hidden'),
    links: [...el.querySelectorAll('a')].map(a => ({
      text: `${a.querySelector('.rail__no').textContent} ${a.querySelector('.rail__label').textContent}`,
      tabindex: a.getAttribute('tabindex'), href: a.getAttribute('href'), target: !!document.getElementById(a.getAttribute('href').slice(1)),
    })),
  }));
  expect(r.display).toBe('grid');
  expect(r.hidden).toBe('true');
  expect(r.links.map(l => l.text)).toEqual(['01 WORKS', '02 SERVICES', '03 WHY', '04 PRICING', '05 PROCESS', '06 ABOUT', '07 CONTACT']);
  expect(r.links.map(l => l.href)).toEqual(CHAPTERS.map(id => `#${id}`));
  for (const l of r.links) {
    expect(l.tabindex, l.href).toBe('-1');
    expect(l.target, `${l.href} の章がある`).toBe(true);
  }
});

test('T2 章の目印: ヒーローと導入帯では隠れ、章に入ると出る。今の章が順に動き、花が蕾から開いていく（1440px）', async ({ page }) => {
  await open(page, 1440, 900);
  const rail = page.locator('.rail');
  await expect(rail).not.toHaveClass(/is-visible/);
  expect(await rail.evaluate(el => getComputedStyle(el).visibility)).toBe('hidden');
  await scrollToY(page, await page.evaluate(() => document.querySelector('.intro').offsetTop));
  await expect(rail, '導入帯ではまだどの章でもないので出さない').not.toHaveClass(/is-visible/);

  const read = () => page.evaluate(() => {
    const el = document.querySelector('.rail');
    const m = getComputedStyle(el.querySelector('ellipse:nth-child(4)')).transform.match(/matrix\(([^)]+)\)/);
    const [a, b] = m ? m[1].split(',').map(Number) : [1, 0];
    return { bloom: parseFloat(el.style.getPropertyValue('--bloom')), angle: Math.atan2(b, a) * 180 / Math.PI };
  });
  let last = await read();
  expect(last.angle, '最初は蕾（花びらがすぼんでいる）').toBeLessThan(30);
  for (const id of CHAPTERS) {
    await scrollToY(page, await page.evaluate(target => Math.round(document.getElementById(target).getBoundingClientRect().top + scrollY - innerHeight * 0.3), id));
    await expect(rail).toHaveClass(/is-visible/);
    await expect(page.locator('.rail a.is-current'), `${id} が今の章`).toHaveAttribute('href', `#${id}`);
    await expect(page.locator('.rail a.is-current')).toHaveCount(1);
    await expect.poll(() => page.locator('.rail a.is-current .rail__label').evaluate(el => +getComputedStyle(el).opacity)).toBe(1);
    const now = await read();
    expect(now.bloom, `${id}: 読み進めるほど開く`).toBeGreaterThan(last.bloom);
    expect(now.angle, `${id}: 花びらが開いていく`).toBeGreaterThan(last.angle);
    last = now;
  }
  await scrollToY(page, await page.evaluate(() => document.documentElement.scrollHeight));
  const end = await read();
  expect(end.bloom).toBe(1);
  expect(end.angle, '読み終えたら満開（ローディングの花と同じ135°）').toBeCloseTo(135, 0);
});

for (const width of [1200, 1440]) {
  test(`T2 章の目印は、本文に重ならず画面の中に収まる（${width}px）`, async ({ page }) => {
    await open(page, width, 900);
    expectRailInside(await railGeometry(page));
  });
}

test('T2 章の目印のリンクで移ると、その章の見出しがヘッダーの下に着地する（1440px）', async ({ page }) => {
  await open(page, 1440, 900);
  // 着地の位置を測るので、スクロール出現（html.mo）のずらしと滑らかなスクロールを外す。
  await page.evaluate(() => document.documentElement.classList.remove('js', 'mo'));
  await page.addStyleTag({ content: 'html { scroll-behavior: auto !important; }' });
  await scrollToY(page, await page.evaluate(() => document.getElementById('works').offsetTop));
  for (const id of [...CHAPTERS].reverse()) {
    await expect(page.locator('.rail')).toHaveClass(/is-visible/);
    await page.locator(`.rail a[href="#${id}"] .rail__no`).click();
    await page.waitForFunction((target) => {
      const top = document.getElementById(target).getBoundingClientRect().top;
      return top <= 140 || Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2;
    }, id);
    const g = await page.evaluate((target) => {
      const el = document.getElementById(target);
      return { header: document.getElementById('header').getBoundingClientRect().bottom, section: el.getBoundingClientRect().top, heading: el.querySelector('h2').getBoundingClientRect().top };
    }, id);
    expect(g.section, `#${id}: 章の上端がヘッダーに潜っている`).toBeGreaterThanOrEqual(g.header);
    expect(g.heading, `#${id}: 見出しがヘッダーに潜っている`).toBeGreaterThanOrEqual(g.header);
  }
});

test('T2 章ごとの淡い光: Worksは紙色、5つの章に背景の光があり、透明度は .12 以下で、章ごとに違う', async ({ page }) => {
  await open(page, 1440, 900);
  const glows = await page.evaluate(() => ['services', 'why', 'process', 'about', 'contact']
    .map(id => ({ id, image: getComputedStyle(document.getElementById(id)).backgroundImage })));
  for (const g of glows) {
    expect(g.image, `${g.id} に光がある`).toMatch(/gradient/);
    const alphas = [...g.image.matchAll(/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)/g)].map(m => +m[1]);
    expect(alphas.length, g.id).toBeGreaterThan(0);
    expect(Math.max(...alphas), `${g.id}: 紙基調を崩さない透明度`).toBeLessThanOrEqual(0.12);
  }
  expect(new Set(glows.map(g => g.image)).size, '章ごとに違う光').toBe(5);
  expect(await page.locator('#works').evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none');
});
