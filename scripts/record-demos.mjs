import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from '@playwright/test';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rawDir = path.join(scriptsDir, 'raw');

await mkdir(rawDir, { recursive: true });

const browser = await chromium.launch();

async function record(name, run, extraContextOptions = {}) {
  const context = await browser.newContext({
    // ja-JP: 見込み客は日本語話者。デフォルト(en-US)だとザリダスが英語UIで録れてしまう
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    // 1024x640(16:10): カード表示(約500px)で文字が読める大きさに寄せる（採点2周目🟡）。
    // 1440で撮るとナビや言語チップがカード上で5px相当までつぶれる。
    // 896まで下げるとザリダスがモバイルレイアウトに切り替わる（下部ナビ）ので不可。
    // recordVideoは拡大方向にスケールされない＝必ずviewportと同サイズを指定する
    // （大きくすると実寸が左上に置かれ余白がグレーの帯になる事故）。
    viewport: { width: 1024, height: 640 },
    recordVideo: { dir: rawDir, size: { width: 1024, height: 640 } },
    ...extraContextOptions,
  });
  const page = await context.newPage();
  const video = page.video();

  try {
    await run(page);
  } finally {
    await context.close();
  }

  await video.saveAs(path.join(rawDir, `${name}.webm`));
}

async function slowDrag(page, from, to) {
  const steps = 24;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      from.x + (to.x - from.x) * i / steps,
      from.y + (to.y - from.y) * i / steps
    );
    await page.waitForTimeout(80);
  }
  await page.mouse.up();
}

try {
  await record('zaridasu', async (page) => {
    await page.addInitScript(() => {
      const now = Date.now();
      localStorage.setItem('signup_banner_dismissed_at', now);
      localStorage.setItem('zaridasu_intro_read_at', now);
      localStorage.setItem('zaridasu_intro_optout_v1', '1');
      localStorage.setItem('zaridasu_signup_banner_optout_v1', '1');
      localStorage.setItem('zaridasu_install_banner_optout_v1', '1');
    });

    await page.goto('https://zaridasu.com/', { waitUntil: 'load' });
    const map = page.locator('.leaflet-container');
    await map.waitFor({ state: 'visible' });
    await page.waitForTimeout(2000);

    const box = await map.boundingBox();
    if (!box) throw new Error('Leaflet map has no visible bounding box');
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    // 由利本荘のピン群（画面左下寄り）が中央へ来る向きにパンする。
    // ピンが1つも映らない瞬間を作らない（採点2周目⚪）。
    await slowDrag(page, center, { x: center.x + 105, y: center.y - 120 });
    await page.waitForTimeout(800);

    await page.locator('.leaflet-control-zoom-in').click();
    await page.waitForTimeout(1800);

    const marker = page.locator('.leaflet-marker-icon').first();
    if (await marker.isVisible().catch(() => false)) await marker.click();
    await page.waitForTimeout(2200);

    // 多言語の実演: メニューから English に切り替えて地図UIが英語になるところまで見せる
    await page.getByRole('button', { name: 'メニューを開く' }).click();
    await page.waitForTimeout(1100);
    await page.getByText('English', { exact: true }).first().click();
    await page.waitForTimeout(1400);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(2200);
  });

  // シュフト: 本番はログイン後が実データのため録画不可。ローカル環境＋ダミーデータで撮る。
  // 前提（REQ-works-demo-videos-2026-08.md「シュフト録画のローカル環境」参照）:
  //   1. tensor-curie で `supabase start` → `supabase db reset` → seedスクリプトでダミーデータ投入
  //   2. NEXT_PUBLIC_SUPABASE_URL/ANON_KEY をローカルに向けて `npm run dev -- -p 3947`
  //   3. アクセスは必ず localhost（127.0.0.1だとNext devがクロスオリジン扱いでJSを配らない）
  // bypassCSP: 監査ブランチのCSPが connect-src で *.supabase.co 限定のため、
  // ローカルSupabase(127.0.0.1:54341)への接続を録画用ブラウザだけ許可する。
  const SHUFUTO = 'http://localhost:3947';
  const authState = path.join(rawDir, 'shufuto-auth.json');
  {
    // 録画に含めない事前ログイン（デモ店長アカウント）→ storageState に保存
    const pre = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', bypassCSP: true });
    const p = await pre.newPage();
    await p.goto(`${SHUFUTO}/auth/login`, { waitUntil: 'load' });
    await p.locator('input[type="email"]').fill('demo-manager@example.com');
    await p.locator('input[type="password"]').fill('demo-pass-1234');
    await p.getByRole('button', { name: /^ログイン$/ }).click();
    await p.waitForFunction(() => location.pathname === '/dashboard', null, { timeout: 20000 });
    await pre.storageState({ path: authState });
    await pre.close();
  }

  await record('shufuto', async (page) => {
    // Next.js devインジケータ（左下のNバッジ）を映さない
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.textContent = 'nextjs-portal{display:none!important}';
      document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
    });

    await page.goto(`${SHUFUTO}/dashboard`, { waitUntil: 'load' });
    await page.waitForTimeout(1200);

    // 週間シフト表（全体表示）＝本命。エンコード時に先頭をトリムしてここから始める
    await page.getByText('全体表示', { exact: true }).first().click();
    await page.locator('text=スタッフ名').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(2400);

    // 下のスタッフ行と週計までゆっくり見せる
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(1600);
    await page.mouse.wheel(0, -260);
    await page.waitForTimeout(1000);

    // 翌週へ切り替え（未確定シフトの黄バッジ＝提出→確定の流れが伝わる）
    await page.getByRole('button', { name: /翌週/ }).click();
    await page.waitForTimeout(2200);

    // 管理タブ: 人件費・勤務時間のKPIカード → スタッフ別ランキングで締める
    // （推移グラフはアプリのfetch窓が当月±1のため点が少なく、終盤の絵にならない）
    await page.getByText('管理', { exact: true }).first().click();
    await page.waitForTimeout(2400);
    await page.locator('text=今月のスタッフ別勤務時間ランキング').scrollIntoViewIfNeeded();
    await page.waitForTimeout(2200);
  }, { storageState: authState, bypassCSP: true });
} finally {
  await browser.close();
}
