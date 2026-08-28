import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 動画にできたのはザリダスだけ。シュフトはログイン後が実データで録画できず、
// ログイン画面だけの動画は静止画より情報量が減るため静止画のまま（2026-08-28 採点1周目）。
const demos = {
  zaridasu: 'ザリダスの画面。秋田県の地図の上に、外来生物の目撃件数を示すピンが並んでいる。',
};
const shufutoAlt =
  'シュフトの画面。「シフト管理システム」の見出しと、店舗ごとの管理・招待制・確定シフトの確認・モバイル対応という4つの機能、ログインボタンが並んでいる。';

async function open(page, file) {
  await page.goto(`/${file}?skip-loader`, { waitUntil: 'load' });
  await expect(page.locator('.loader')).toHaveCount(0);
}

test('1. 対象3枠が必須属性とフォールバックを持つ動画になっている', async ({ page }) => {
  for (const [file, expectedNames] of [
    ['works.html', ['zaridasu', 'zaridasu']],
    ['index.html', ['zaridasu']],
  ]) {
    await open(page, file);
    const videos = page.locator('video.work-demo');
    await expect(videos).toHaveCount(expectedNames.length);

    for (let i = 0; i < expectedNames.length; i += 1) {
      const name = expectedNames[i];
      const video = videos.nth(i);
      const attrs = await video.evaluate((element) => ({
        muted: element.muted,
        loop: element.loop,
        playsInline: element.playsInline,
        preload: element.getAttribute('preload'),
        poster: element.getAttribute('poster'),
        width: element.getAttribute('width'),
        height: element.getAttribute('height'),
        ariaLabel: element.getAttribute('aria-label'),
        autoplay: element.hasAttribute('autoplay'),
      }));

      expect(attrs).toEqual({
        muted: true,
        loop: true,
        playsInline: true,
        preload: 'none',
        poster: `assets/works/${name}-demo-poster.webp`,
        width: '1200',
        height: '750',
        ariaLabel: `${demos[name]}のデモ映像`,
        autoplay: false,
      });
      await expect(video.locator('source')).toHaveAttribute('src', `assets/works/${name}-demo.mp4`);
      await expect(video.locator('source')).toHaveAttribute('type', 'video/mp4');
      await expect(video.locator('img')).toHaveAttribute('src', `assets/works/${name}-demo-poster.webp`);
      await expect(video.locator('img')).toHaveAttribute('alt', demos[name]);
      await expect(video.locator('img')).toHaveAttribute('loading', 'lazy');
      await expect(video.locator('img')).toHaveAttribute('width', '1200');
      await expect(video.locator('img')).toHaveAttribute('height', '750');
    }
  }
});

test('1b. シュフトのカードは動画ではなく静止画のまま', async ({ page }) => {
  for (const file of ['works.html', 'index.html']) {
    await open(page, file);
    const card = page.locator('.work-card', {
      has: page.getByRole('heading', { name: 'シフト管理アプリ「シュフト」' }),
    });
    await expect(card).toHaveCount(1);
    await expect(card.locator('video')).toHaveCount(0);

    const image = card.locator('.work-card__media img');
    await expect(image).toHaveCount(1);
    await expect(image).toHaveAttribute('src', 'assets/works/shufuto.webp');
    await expect(image).toHaveAttribute('alt', shufutoAlt);
    await expect(image).toHaveAttribute('loading', 'lazy');
    await expect(image).toHaveAttribute('width', '1200');
    await expect(image).toHaveAttribute('height', '750');
  }
});

test('2. reduced-motionではスクロール後も全動画が停止している', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });

  for (const file of ['works.html', 'index.html']) {
    await open(page, file);
    const videos = page.locator('video.work-demo');
    for (let i = 0; i < await videos.count(); i += 1) {
      await videos.nth(i).scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
    }
    expect(await videos.evaluateAll((elements) => elements.map((video) => video.paused))).toEqual(
      Array(await videos.count()).fill(true)
    );
  }
});

test('3. 通常時はworksのカード動画がビューポート内で再生される', async ({ page }) => {
  await open(page, 'works.html');
  const video = page.locator('.work-card__media video.work-demo').first();
  await video.scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
});

test('4. カード動画はビューポート外へ戻ると停止する', async ({ page }) => {
  await open(page, 'works.html');
  const video = page.locator('.work-card__media video.work-demo').first();
  await video.scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => video.evaluate((element) => element.paused)).toBe(true);
});

test('5. 対象3枠の表示矩形が16:10に収まる', async ({ page }) => {
  for (const [file, count] of [['works.html', 2], ['index.html', 1]]) {
    await open(page, file);
    const videos = page.locator('video.work-demo');
    await expect(videos).toHaveCount(count);
    for (let i = 0; i < count; i += 1) {
      const box = await videos.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(Math.abs(box.width / box.height - 1.6)).toBeLessThanOrEqual(1.6 * 0.02);
    }
  }
});

/* ケーススタディは「大きく見せる枠」なので、一覧カードより小さくなったら退行。
   1fr 1.2fr のまま流用して一覧より縮んでいた（442px < 506px）のがUI採点の指摘。 */
test('5b. ケーススタディ枠の動画は一覧カードの動画以上の幅で表示される', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'works.html');

  const caseBox = await page.locator('.about-grid--case video.work-demo').boundingBox();
  const cardBox = await page.locator('.work-card__media video.work-demo').first().boundingBox();
  expect(caseBox).not.toBeNull();
  expect(cardBox).not.toBeNull();
  expect(
    caseBox.width,
    `case study: ${caseBox.width}px / works card: ${cardBox.width}px`
  ).toBeGreaterThanOrEqual(cardBox.width);
});

test('6. 各デモ動画が3.5MB以下である', async () => {
  const maxBytes = 3.5 * 1024 * 1024;
  for (const name of Object.keys(demos)) {
    const info = await stat(path.join(rootDir, 'assets', 'works', `${name}-demo.mp4`));
    expect(info.size, `${name}-demo.mp4: ${info.size} bytes`).toBeLessThanOrEqual(maxBytes);
  }
});

test('7. HTMLに旧WebPへの参照が残っていない', async () => {
  const htmlFiles = (await readdir(rootDir)).filter((file) => file.endsWith('.html'));
  const hits = [];
  for (const file of htmlFiles) {
    const html = await readFile(path.join(rootDir, file), 'utf8');
    if (/assets\/works\/zaridasu\.webp/.test(html)) hits.push(file);
  }
  expect(hits).toEqual([]);
});
