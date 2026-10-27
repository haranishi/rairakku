// 代表の名札（.badge）が、似顔絵の顔にかぶらないこと（2026-10-27 本人の指摘: スマホで口とあごが隠れた）。
//
// なぜ失敗したか（この検査を足した理由）:
// 1. 先週の改修 R2-3 が、980px以下の似顔絵を240pxに小さくした。名札は固定寸法（約183×83px）のまま、写真の中の
//    「下から24px」に置いてあったので、写真が小さい幅では上端が写真の64〜65%に来て、口とあごを隠した。
// 2. 気づけなかった理由: 当時の確認は「名札が写真の内側にあるか」だけで、顔との位置関係を測っていなかった。
//    記録にも「やらなかった: バッジ位置の実画面確認」とある。寸法を変えた部品に重ねた物を、実画面で測らなかった。
// 3. about.html にも同じ構造があり、320〜375pxであご先にかかっていた。直すときは、同じ型の場所を全部探す。
// 次に、写真・枠・名札など重ねる物の寸法や位置を変えるときは、同じ変更の中で、この検査のように幅を変えながら
// 隠してはいけない物（顔・文字・ボタン）との位置を実測する検査を足す。経緯: requirements/REQ-pilotz-reference-2026-10_実施記録_修正4.md
//
// 似顔絵（about-portrait-v2.webp・1000×1250）の割合: あご先は上から74%（y=925）、襟の下端は91.2%（y=1140）。
// 写真が変わったら、この2つの割合を測り直す（下の「写真が変わっていない」の検査が気づかせる）。
// 同じ検査を、Chromium（既定）と、webkit.launch() で別に起動した WebKit（iPhone の Safari と同じエンジン）の両方で動かす。
import { test, expect, webkit } from '@playwright/test';

const CHIN = 0.74;
const COLLAR = 0.912;
// 失敗メッセージに添える、原因の型。落ちたときに「なぜ起きるか」がその場で分かるようにする。
const WHY = ' ／ 型: 写真を小さくしたのに、重ねた名札を実画面で測らなかった（R2-3）。寸法を変えた部品の上の物は幅を変えて測る';
const WIDTHS = [320, 360, 375, 390, 414, 480, 600, 761, 768, 900, 980, 981, 1100, 1440];
const PAGES = ['index', 'about'];

/** 幅を変えながら、名札と写真の位置を測る。動き（js・mo）を外し、遷移も止めて、出現の途中の位置ずれ
 *  （about は古い .reveal の遷移が、WebKit では測る時にまだ動いていた）を無くす。 */
async function measure(page, file) {
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto(`/${file}.html?skip-loader`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    document.documentElement.classList.remove('js', 'mo');
    const freeze = document.createElement('style');
    freeze.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
    document.head.append(freeze);
  });
  const rows = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    rows.push({ width, ...(await page.evaluate(() => {
      const box = el => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
      const portrait = document.querySelector('.about-portrait');
      const img = portrait.querySelector('.frame img');
      const frame = box(portrait.querySelector('.frame'));
      const badge = box(portrait.querySelector('.badge'));
      const next = box(portrait.nextElementSibling.firstElementChild);
      return {
        topRatio: (badge.t - frame.t) / frame.h,
        flush: badge.r - frame.r,
        inside: badge.l - frame.l,
        bottomInFrame: frame.b - badge.b,
        gapToNext: next.t - badge.b,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        photo: { src: img.getAttribute('src'), w: img.getAttribute('width'), h: img.getAttribute('height') },
        viewportRight: innerWidth - badge.r,
      };
    })) });
  }
  return rows;
}

function check(rows, label) {
  for (const r of rows) {
    const at = `${label} ${r.width}px`;
    expect(r.photo, `${at}: 写真が変わっていない（変わったらあご先・襟の割合を測り直す）`).toEqual({ src: 'assets/about-portrait-v2.webp', w: '1000', h: '1250' });
    expect(r.topRatio, `${at}: 名札の上端が写真の上から${(r.topRatio * 100).toFixed(1)}%（あご先${CHIN * 100}%より下であること）${WHY}`).toBeGreaterThanOrEqual(CHIN + 0.02);
    expect(r.overflowX, `${at}: 横スクロールが出ない`).toBeLessThanOrEqual(0);
    expect(r.viewportRight, `${at}: 名札が画面の右端に迫らない`).toBeGreaterThanOrEqual(8);
    if (r.width <= 980) {
      // 1列のとき: 写真の下の縁に掛ける。重なるのは下端のセーターの黒い帯だけ（襟にもかからない）。
      expect(r.topRatio, `${at}: 名札は襟にもかからない（上端${(r.topRatio * 100).toFixed(1)}%）${WHY}`).toBeGreaterThanOrEqual(COLLAR);
      expect(Math.abs(r.flush), `${at}: 名札の右端は写真の右端にそろう`).toBeLessThanOrEqual(1);
      expect(r.inside, `${at}: 名札は写真の左端より内側`).toBeGreaterThanOrEqual(0);
      expect(r.bottomInFrame, `${at}: 名札は写真の下へ掛かる`).toBeLessThan(0);
      expect(r.gapToNext, `${at}: 名札と下の文の間が16px以上空く（${r.gapToNext.toFixed(0)}px）`).toBeGreaterThanOrEqual(16);
    } else {
      // 2列のとき（写真が大きい）: 従来どおり、写真の右下に重ね、右へ14px張り出す。
      expect(r.bottomInFrame, `${at}: 名札は写真の内側（下端が写真の下端より上）`).toBeGreaterThan(0);
      expect(r.flush, `${at}: 名札は写真の右へ約14px張り出す`).toBeGreaterThan(10);
      expect(r.flush, `${at}: 名札の張り出しは15px以下`).toBeLessThanOrEqual(15);
    }
  }
}

for (const file of PAGES) {
  test(`名札は似顔絵の顔にかぶらない: ${file}.html（Chromium・幅${WIDTHS[0]}〜${WIDTHS.at(-1)}px）`, async ({ page }) => {
    check(await measure(page, file), `Chromium ${file}`);
  });

  test(`名札は似顔絵の顔にかぶらない: ${file}.html（WebKit・幅${WIDTHS[0]}〜${WIDTHS.at(-1)}px）`, async ({ baseURL }) => {
    const browser = await webkit.launch();
    try {
      const page = await (await browser.newContext({ baseURL, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 900 } })).newPage();
      check(await measure(page, file), `WebKit ${file}`);
    } finally {
      await browser.close();
    }
  });
}
