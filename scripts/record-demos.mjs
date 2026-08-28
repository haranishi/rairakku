import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from '@playwright/test';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rawDir = path.join(scriptsDir, 'raw');

await mkdir(rawDir, { recursive: true });

const browser = await chromium.launch();

async function record(name, run) {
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

  // シュフトはログイン後画面が実データのため録画しない（採点1周目でログイン画面のみの
  // 動画は静止画より劣ると判定→静止画に戻した）。ローカル環境＋ダミーデータで
  // シフト表を録れるようになったらここに record('shufuto', ...) を復活させる。
} finally {
  await browser.close();
}
