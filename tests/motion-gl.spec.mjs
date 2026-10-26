// R7・T2a: ヒーローの1枚シェーダー（hero-gl.js 単体）。motion.js（T2b）が使う契約を、値と状態で確かめる。
// - Chromium だけ（WebKit は WebGL の有無が環境で違う）。ヘッドレスはソフトウェア描画（SwiftShader）なので、フレーム時間の絶対値は見ない。
// - ページは tests/fixtures/hero-gl.html（何も無い夜）。index.html の変更に左右されない。キャンバスは画面の外に置く
//   （合成された後の読み取りを確かめる2本だけ、画面に出す）。
import { test, expect } from '@playwright/test';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERO_GL = fileURLToPath(new URL('../hero-gl.js', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/hero-gl.html', import.meta.url));
const NIGHT = [11, 8, 18]; // #0b0812
// 描いた絵を読み出すと、ヘッドレスのドライバーが性能の注意「GPU stall due to ReadPixels」をコンソールに出す。
// 原因は検査の読み出し（sample()・readPixels・撮影）で、本番では読まない。この1文だけは数えない（ほかの注意・エラーは0のまま）。
const READBACK = /GPU stall due to ReadPixels/;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// 「夜とは違う」だけでは、消えた（真っ黒な）キャンバスも通ってしまう。どの色も夜より明るいことで、絵が乗っていると見る
const aboveNight = (rgb) => rgb.length === 3 && rgb.every((v, i) => v >= NIGHT[i] + 3);
const ratioToWhite = (L) => 1.05 / (L + 0.05);

test.skip(({ browserName }) => browserName !== 'chromium', 'WebKit は WebGL の有無が環境で違うので対象にしない');

/** 検査ページを開いて hero-gl.js を入れる。コンソールの注意・エラーと、ページの例外を集めて返す。 */
async function open(page) {
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.route('**/hero-gl-check.html', (route) => route.fulfill({ path: FIXTURE, contentType: 'text/html; charset=utf-8' }));
  await page.goto('/hero-gl-check.html');
  await page.addScriptTag({ path: HERO_GL });
  return logs;
}
const quiet = (logs) => logs.filter((l) => !READBACK.test(l));

/** 画面の外に 1440×900（CSS）のキャンバスを置いて始める。onLost・onDegrade の記録は window.__gl に貯まる。 */
function startGL(page, opts = {}) {
  return page.evaluate((opts) => {
    const c = document.createElement('canvas');
    c.id = 'gl';
    c.style.cssText = 'position:fixed;left:-9999px;top:0;width:1440px;height:900px';
    document.body.appendChild(c);
    const rec = (window.__gl = { lost: 0, degrade: [] });
    window.__ctl = LilacHeroGL.start(c, { ...opts, onLost: () => rec.lost++, onDegrade: (level) => rec.degrade.push([level, c.width]) });
    window.__ctl.resize(1440, 900);
    return window.__ctl.mode;
  }, opts);
}

test('描ける: 夜とは違う色が乗り、白には近づかず、時間とポインタで変わる（ポインタは減衰して追う）', async ({ page }) => {
  const logs = await open(page);
  expect(await page.evaluate(() => LilacHeroGL.supported())).toBe(true);
  expect(await startGL(page)).toBe('webgl');
  const r = await page.evaluate(() => {
    const ctl = window.__ctl;
    const settle = (t) => { for (let i = 0; i < 90; i++) ctl.render(t, 1 / 60); }; // 時刻は止めたまま、ポインタだけ追いつかせる
    settle(0);
    const t0 = ctl.sample();
    const later = [15, 30, 45, 60].map((t) => { settle(t); return ctl.sample(); });
    ctl.setPointer(0.05, 0.1);
    settle(30);
    const left = ctl.sample();
    ctl.setPointer(0.95, 0.9);
    ctl.render(30, 1 / 60);
    const firstFrame = ctl.sample();
    settle(30);
    const right = ctl.sample();
    return { t0, later, left, firstFrame, right };
  });
  expect(aboveNight(r.t0), `オーロラが乗っている（どの色も夜より明るい）${r.t0}`).toBe(true);
  expect(dist(r.t0, NIGHT), `はっきり乗っている ${r.t0}`).toBeGreaterThan(8);
  expect(Math.max(...r.t0), `白に近づきすぎない ${r.t0}`).toBeLessThan(96);
  // 動きはゆっくりで、4×3 点の平均は少ししか動かない。15〜60秒後のどれかが、はっきり変わっていればよい
  expect(Math.max(...r.later.map((s) => dist(s, r.t0))), `時間を進めると変わる ${r.t0} → ${r.later.join(' / ')}`).toBeGreaterThan(1);
  expect(dist(r.left, r.right), `ポインタで変わる ${r.left} → ${r.right}`).toBeGreaterThan(0.5);
  expect(dist(r.firstFrame, r.right), '1コマでは追いつかない（減衰して追う）').toBeGreaterThan(0.1);
  expect(quiet(logs)).toEqual([]);
});

// 要件の下限は「中央付近で白い文字と4.5:1」。設計はもっと控えめ（文字の帯 約16:1・中央付近 約8.5:1・全体 約6.8:1）なので、
// 中央付近は7:1で見る（明るさの上限を外すと5.1:1 まで明るくなり、ここで落ちる）。
test('読みやすさ: どの時刻・ポインタでも、文字の帯は白い文字と12:1以上、中央付近は7:1以上、画面全体でも4.5:1以上', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page)).toBe('webgl');
  const r = await page.evaluate(() => {
    const c = document.getElementById('gl'), ctl = window.__ctl, gl = c.getContext('webgl');
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const out = { text: 0, center: 0, all: 0 };
    for (const t of [0, 45, 90, 180, 360, 720]) {
      for (const [x, y] of [[0.5, 0.5], [0.1, 0.15], [0.9, 0.85]]) {
        ctl.setPointer(x, y);
        for (let i = 0; i < 60; i++) ctl.render(t, 1 / 60);
        const w = c.width, h = c.height, px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); // render と同じタスクの中なので、そのまま読める
        for (let j = 0; j < h; j += 2) {
          for (let i = 0; i < w; i += 2) {
            const k = (j * w + i) * 4, u = i / w, v = 1 - j / h; // v は上が0（readPixels は下から）
            const L = 0.2126 * lin(px[k]) + 0.7152 * lin(px[k + 1]) + 0.0722 * lin(px[k + 2]);
            out.all = Math.max(out.all, L);
            if (u > 0.25 && u < 0.75 && v > 0.15 && v < 0.85) out.center = Math.max(out.center, L);
            if (u > 0.3 && u < 0.7 && v > 0.45 && v < 0.88) out.text = Math.max(out.text, L); // 1440×900 で見出し〜相談ボタンの帯
          }
        }
      }
    }
    return out;
  });
  expect(ratioToWhite(r.text), `文字の帯の最も明るい所 L=${r.text.toFixed(4)}`).toBeGreaterThanOrEqual(12);
  expect(ratioToWhite(r.center), `中央付近の最も明るい所 L=${r.center.toFixed(4)}`).toBeGreaterThanOrEqual(7);
  expect(ratioToWhite(r.all), `画面全体の最も明るい所 L=${r.all.toFixed(4)}`).toBeGreaterThanOrEqual(4.5);
  expect(quiet(logs)).toEqual([]);
});

test('WebGL が無い: mode は none・例外なし・キャンバスに触らない・コンソールは無音', async ({ page }) => {
  const logs = await open(page);
  const r = await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/i.test(type) ? null : original.call(this, type, ...rest); };
    try {
      const c = document.createElement('canvas');
      const ctl = LilacHeroGL.start(c, { onLost() { throw new Error('onLost'); }, onDegrade() { throw new Error('onDegrade'); } });
      ctl.resize(1440, 900); ctl.setPointer(0.2, 0.3); ctl.setQuality(1);
      ctl.render(1, 0.04); ctl.stop(); ctl.resume(); ctl.render(2, 0.04);
      const s = ctl.sample();
      ctl.destroy(); ctl.destroy();
      const odd = [LilacHeroGL.start(undefined), LilacHeroGL.start({}), LilacHeroGL.start(document.createElement('div'))].map((x) => x.mode);
      return { mode: ctl.mode, s, size: [c.width, c.height], odd };
    } catch (e) {
      return { threw: String(e) };
    }
  });
  expect(r).toEqual({ mode: 'none', s: [], size: [300, 150], odd: ['none', 'none', 'none'] });
  expect(logs).toEqual([]);
});

for (const [name, how] of [['compileShader が何もしない', 'compile-noop'], ['compileShader が例外を投げる', 'compile-throw'], ['linkProgram が何もしない', 'link-noop']]) {
  test(`シェーダーの失敗（${name}）: mode は none・例外なし・コンテキストを返す・コンソールは無音`, async ({ page }) => {
    const logs = await open(page);
    const r = await page.evaluate((how) => {
      const proto = WebGLRenderingContext.prototype;
      if (how === 'compile-noop') proto.compileShader = function () {};
      if (how === 'compile-throw') proto.compileShader = function () { throw new Error('broken'); };
      if (how === 'link-noop') proto.linkProgram = function () {};
      try {
        const c = document.createElement('canvas');
        const ctl = LilacHeroGL.start(c, {});
        ctl.resize(800, 500); ctl.render(1, 1 / 60); ctl.setPointer(0.5, 0.5);
        return { mode: ctl.mode, s: ctl.sample(), released: c.getContext('webgl').isContextLost() };
      } catch (e) {
        return { threw: String(e) };
      }
    }, how);
    expect(r).toEqual({ mode: 'none', s: [], released: true });
    expect(logs).toEqual([]);
  });
}

test('コンテキストの喪失: onLost が呼ばれて none になり、喪失中も例外なし。戻れば webgl に戻って描ける', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page)).toBe('webgl');
  await page.evaluate(() => {
    window.__ctl.render(1, 1 / 60);
    window.__ext = document.getElementById('gl').getContext('webgl').getExtension('WEBGL_lose_context');
    window.__ext.loseContext();
  });
  await expect.poll(() => page.evaluate(() => window.__gl.lost)).toBe(1);
  const during = await page.evaluate(() => {
    const ctl = window.__ctl;
    let threw = null;
    try { ctl.render(2, 1 / 60); ctl.resize(1200, 800); ctl.setPointer(0.3, 0.3); ctl.setQuality(0.6); } catch (e) { threw = String(e); }
    return { mode: ctl.mode, threw, s: ctl.sample() };
  });
  expect(during).toEqual({ mode: 'none', threw: null, s: [] });
  await page.evaluate(() => window.__ext.restoreContext());
  await expect.poll(() => page.evaluate(() => window.__ctl.mode)).toBe('webgl');
  const after = await page.evaluate(() => {
    const c = document.getElementById('gl'), ctl = window.__ctl;
    for (let i = 0; i < 5; i++) ctl.render(3 + i / 60, 1 / 60);
    return { s: ctl.sample(), lost: window.__gl.lost, size: [c.width, c.height] };
  });
  expect(aboveNight(after.s), `戻った後も描ける ${after.s}`).toBe(true);
  expect(after.lost).toBe(1);
  expect(after.size, '喪失中の resize も効いている（1200×800 × 0.6）').toEqual([720, 480]);
  expect(quiet(logs)).toEqual([]);
});

test('品質の自動低下: 40ms の間隔が30回続くと 0.45 → 0.35 → none の順に下がり、各段で解像度も下がる', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page)).toBe('webgl');
  const r = await page.evaluate(() => {
    const ctl = window.__ctl, rec = window.__gl, at = [];
    for (let i = 1; i <= 30; i++) {
      const before = rec.degrade.length;
      ctl.render(i * 0.04, 0.04);
      if (rec.degrade.length > before) at.push(i);
    }
    return { degrade: rec.degrade, at, mode: ctl.mode, s: ctl.sample(), released: document.getElementById('gl').getContext('webgl').isContextLost() };
  });
  // [段, その時のキャンバスの幅]。DPR 1 の 1440px で 0.6 → 864、0.45 → 648、0.35 → 504
  expect(r.degrade).toEqual([[0.45, 648], [0.35, 504], ['none', 504]]);
  expect(r.mode).toBe('none');
  expect(r.s).toEqual([]);
  expect(r.released, 'none になったら GPU のメモリを返す').toBe(true);
  expect(r.at[0] * 0.04, `反応は約0.5秒以内（${r.at[0]}コマ目）`).toBeLessThanOrEqual(0.5);
  // 1段下げたら窓を空にする: 次の段は、下げた後のフレームが20フレームか0.35秒たまるまで判定しない（40ms なら9コマ）
  expect(r.at[1] - r.at[0]).toBeGreaterThanOrEqual(8);
  expect(r.at[2] - r.at[1]).toBeGreaterThanOrEqual(8);
  expect(quiet(logs)).toEqual([]);
});

test('品質の自動低下: 10ms・22ms（約45fps）なら下げない。26ms（約38fps）は0.5秒以内に1段下げる。1回の引っかかりでは下げない', async ({ page }) => {
  const logs = await open(page);
  const r = await page.evaluate(() => {
    const run = (dts) => {
      const c = document.body.appendChild(document.createElement('canvas'));
      c.style.cssText = 'position:fixed;left:-9999px;top:0;width:1440px;height:900px';
      const got = [];
      let t = 0;
      const ctl = LilacHeroGL.start(c, { onDegrade: (level) => got.push([level, Math.round(t * 1000)]) });
      ctl.resize(1440, 900);
      for (const dt of dts) { t += dt; ctl.render(t, dt); }
      const mode = ctl.mode;
      ctl.destroy();
      return { got, mode };
    };
    const repeat = (dt, n) => Array(n).fill(dt);
    return {
      fast: run(repeat(0.01, 120)),
      ok45: run(repeat(0.022, 120)),
      slow38: run(repeat(0.026, 30)),
      hitch: run([...repeat(1 / 60, 30), 0.3, ...repeat(1 / 60, 60)]),
    };
  });
  expect(r.fast).toEqual({ got: [], mode: 'webgl' });
  expect(r.ok45).toEqual({ got: [], mode: 'webgl' });
  expect(r.slow38.got[0][0]).toBe(0.45);
  expect(r.slow38.got[0][1], '26ms が続いてから下げるまでの時間（ms）').toBeLessThanOrEqual(500);
  expect(r.hitch).toEqual({ got: [], mode: 'webgl' });
  expect(quiet(logs)).toEqual([]);
});

test('止める・再開（画面外・非表示のとき呼び出し側が使う）: stop 中は描かず数えない。resume 直後の大きな間隔では下げない', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page)).toBe('webgl');
  const r = await page.evaluate(() => {
    const ctl = window.__ctl;
    for (let i = 0; i < 10; i++) ctl.render(1, 1 / 60);
    const before = ctl.sample();
    ctl.stop();
    for (let i = 0; i < 40; i++) ctl.render(60, 0.05); // 止まっている間は、遅い間隔でも数えず、絵も進めない
    const whileStopped = ctl.sample();
    ctl.resume();
    ctl.render(66, 6); // 6秒ぶりの1コマ（タブが戻った）。止まっていた間を含むので数えない
    ctl.render(66.1, 0.1); // 戻った直後は1コマ重いこともある（数えるのはこれから）
    for (let i = 1; i <= 60; i++) ctl.render(66.1 + i / 60, 1 / 60);
    return { before, whileStopped, resumed: ctl.sample(), degrade: window.__gl.degrade, mode: ctl.mode };
  });
  expect(r.whileStopped).toEqual(r.before);
  expect(dist(r.resumed, r.before), '再開すると、また描く').toBeGreaterThan(0.5);
  expect(r.degrade).toEqual([]);
  expect(r.mode).toBe('webgl');
  expect(quiet(logs)).toEqual([]);
});

test('後始末: destroy の後は何を呼んでも例外なし。コンテキストは失われ、リスナーは外れ、sample は空、onLost は呼ばれない', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page)).toBe('webgl');
  // キャンバスに付いている喪失・復帰のリスナー（DevTools の窓口で数える。hero-gl.js 自身の状態の確認では、外し忘れが見えない）
  const cdp = await page.context().newCDPSession(page);
  const glListeners = async () => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("gl")' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    return listeners.map((l) => l.type).filter((type) => type.startsWith('webglcontext')).sort();
  };
  expect(await glListeners()).toEqual(['webglcontextlost', 'webglcontextrestored']);
  const r = await page.evaluate(() => {
    const c = document.getElementById('gl'), ctl = window.__ctl, gl = c.getContext('webgl');
    window.__lostEvents = 0;
    document.addEventListener('webglcontextlost', () => window.__lostEvents++, true); // キャンバスではなく文書で聞く（上の数に混ぜない）
    ctl.render(1, 1 / 60);
    ctl.destroy();
    let threw = null;
    try {
      ctl.render(2, 1 / 60); ctl.resize(100, 100); ctl.setPointer(0.1, 0.1); ctl.setQuality(1);
      ctl.stop(); ctl.resume(); ctl.render(3, 1 / 60); ctl.destroy();
    } catch (e) { threw = String(e); }
    return { threw, lost: gl.isContextLost(), s: ctl.sample(), mode: ctl.mode, width: c.width };
  });
  expect(r).toEqual({ threw: null, lost: true, s: [], mode: 'none', width: 864 });
  expect(await glListeners(), 'リスナーを外している').toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__lostEvents), '喪失のイベント自体は届く').toBe(1);
  expect(await page.evaluate(() => window.__gl.lost), 'destroy では onLost を呼ばない').toBe(0);
  expect(quiet(logs)).toEqual([]);
});

test('実寸: hero-gl.js は 12KB（12,288B）以内', () => {
  expect(statSync(HERO_GL).size).toBeLessThanOrEqual(12_288);
});

test.describe('DPR 2 の画面', () => {
  test.use({ deviceScaleFactor: 2 });

  test('解像度: resize(1440, 900) は DPR 2 でも 1440×1.5×品質 を超えない。setQuality は 0.35〜1 に収め、dprCap が上限になる', async ({ page }) => {
    const logs = await open(page);
    expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
    expect(await startGL(page)).toBe('webgl');
    const sizes = await page.evaluate(() => {
      const c = document.getElementById('gl'), ctl = window.__ctl, out = [[0.6, c.width, c.height]];
      for (const q of [1, 0.45, 0.1, 5]) { ctl.setQuality(q); out.push([q, c.width, c.height]); }
      return out;
    });
    for (const [q, w, h] of sizes) {
      const eff = Math.min(1, Math.max(0.35, q));
      expect(w, `品質 ${q} の幅`).toBeLessThanOrEqual(1440 * 1.5 * eff + 1e-6);
      expect(h, `品質 ${q} の高さ`).toBeLessThanOrEqual(900 * 1.5 * eff + 1e-6);
    }
    expect(sizes.map(([, w, h]) => [w, h])).toEqual([[1296, 810], [2160, 1350], [972, 607], [756, 472], [2160, 1350]]);
    const capped = await page.evaluate(() => {
      const c = document.body.appendChild(document.createElement('canvas'));
      const ctl = LilacHeroGL.start(c, { dprCap: 1 });
      ctl.resize(1440, 900);
      const size = [c.width, c.height];
      ctl.destroy();
      return size;
    });
    expect(capped).toEqual([864, 540]);
    expect(quiet(logs)).toEqual([]);
  });
});

test('約束: window に出すのは LilacHeroGL だけ。どの呼び出しも requestAnimationFrame・setTimeout・setInterval を使わない', async ({ page }) => {
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.route('**/hero-gl-check.html', (route) => route.fulfill({ path: FIXTURE, contentType: 'text/html; charset=utf-8' }));
  await page.goto('/hero-gl-check.html');
  const before = await page.evaluate(() => Object.keys(window));
  await page.addScriptTag({ path: HERO_GL });
  expect(await page.evaluate((keys) => Object.keys(window).filter((k) => !keys.includes(k)), before)).toEqual(['LilacHeroGL']);
  const calls = await page.evaluate(() => {
    const count = { requestAnimationFrame: 0, setTimeout: 0, setInterval: 0 };
    const originals = Object.keys(count).map((name) => [name, window[name]]);
    for (const [name, fn] of originals) window[name] = function () { count[name]++; return fn.apply(this, arguments); };
    try {
      const c = document.body.appendChild(document.createElement('canvas'));
      c.style.cssText = 'position:fixed;left:-9999px;width:1440px;height:900px';
      const ctl = LilacHeroGL.start(c);
      ctl.resize(1440, 900);
      ctl.setPointer(0.3, 0.7);
      for (let i = 0; i < 30; i++) ctl.render(i / 60, 1 / 60);
      ctl.setQuality(0.45); ctl.stop(); ctl.render(1, 1 / 60); ctl.resume(); ctl.render(2, 1 / 60);
      ctl.sample();
      ctl.destroy();
    } finally {
      for (const [name, fn] of originals) window[name] = fn;
    }
    return count;
  });
  expect(calls).toEqual({ requestAnimationFrame: 0, setTimeout: 0, setInterval: 0 });
});

test('CommonJS でも読める: supported() は false、start は例外なしで none を返す', () => {
  const api = createRequire(import.meta.url)('../hero-gl.js');
  expect(Object.keys(api).sort()).toEqual(['start', 'supported']);
  expect(api.supported()).toBe(false);
  expect(api.start({ getContext: () => null }).mode).toBe('none');
  expect(api.start(null).mode).toBe('none');
});

/** 画面に出して合成させた（2コマ待った）後で、キャンバスの上半分（幕がある所）の平均色と大きさを読む。
 *  画面の外のキャンバスは合成されず、preserveDrawingBuffer が無くても中身が残るので、ここだけは画面に出す（検査ページは空なので邪魔にならない）。 */
function readLater(page) {
  return page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
    const c = document.getElementById('gl'), copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const g = copy.getContext('2d');
    g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, c.width, Math.round(c.height / 2)).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; }
    done({ size: [c.width, c.height], rgb: sum.map((v) => v / (d.length / 4)) });
  }, 30)))));
}
const showCanvas = (page) => page.evaluate(() => { document.getElementById('gl').style.cssText = 'position:fixed;left:0;top:0;width:720px;height:450px'; });

test('検査用の preserveDrawingBuffer: true なら、合成された後の別のタスクでも絵が残る（撮影に写る）', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page, { preserveDrawingBuffer: true })).toBe('webgl');
  await showCanvas(page);
  await page.evaluate(() => window.__ctl.render(5, 1 / 60));
  const { rgb } = await readLater(page);
  expect(aboveNight(rgb), `別のタスクで読んだ上半分の平均 ${rgb.map(Math.round)}`).toBe(true);
  expect(quiet(logs)).toEqual([]);
});

test('止めている間に大きさが変わっても、最後の絵を1回描き直す（止めた絵が黒くならない）', async ({ page }) => {
  const logs = await open(page);
  expect(await startGL(page, { preserveDrawingBuffer: true })).toBe('webgl');
  await showCanvas(page);
  await page.evaluate(() => window.__ctl.render(5, 1 / 60));
  const before = await readLater(page);
  await page.evaluate(() => {
    window.__ctl.stop();
    window.__ctl.resize(1200, 750); // 大きさを書き換えると、キャンバスの中身は消える
  });
  const after = await readLater(page);
  expect(after.size).toEqual([720, 450]);
  expect(aboveNight(after.rgb), `止めたまま大きさを変えた後の上半分の平均 ${after.rgb.map(Math.round)}`).toBe(true);
  expect(dist(after.rgb, before.rgb), '同じ景色のまま（解像度だけ違う）').toBeLessThan(3);
  expect(quiet(logs)).toEqual([]);
});
