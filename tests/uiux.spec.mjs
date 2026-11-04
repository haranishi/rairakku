// REQ-uiux-harness-2026-08 §6 — the six checks that gate the UI/UX re-score.
// Each test() below maps 1:1 to a numbered item in that section.
import { test, expect } from '@playwright/test';

/** Pages reachable from the header nav / footer. legal & privacy are excluded from
 *  the copy check by the requirement (their wording is the owner's call). */
const NAV_PAGES = ['index.html', 'works.html', 'services.html', 'about.html'];
/** Everything that ships, including the pages we unpublished but kept on disk. */
const ALL_PAGES = [...NAV_PAGES, 'start.html', 'lp.html', 'legal.html', 'privacy.html',
  // 拡張機能ごとの個別ポリシー。Chrome Web Store の提出欄に直接URLを渡すので、
  // ナビからは辿れないが落ちていないことを保証する必要がある。
  'privacy-sonomama-code.html', 'privacy-mozaiker.html',
  // 拡張機能の紹介ページも、公開URLとして落ちていないことを保証する。
  'mozaiker.html',
  'news.html', 'blog.html', '404.html'];

/** Load a page with the preloader bypassed and the scroll-reveal defeated, so we
 *  measure the settled layout instead of mid-animation state. */
async function open(page, file) {
  await page.goto(`/${file}?skip-loader`, { waitUntil: 'load' });
  // motion.js sets html.mo only when reveals are wired (html.js before REQ-motion-2026-10); without it
  // every .reveal keeps its base style (visible) and every section is measurable.
  await page.evaluate(() => document.documentElement.classList.remove('js', 'mo'));
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.loader')).toHaveCount(0);
}

/** Anchor landing is about the resting position, not the animation. Killing
 *  scroll-behavior removes the smooth-scroll race without touching
 *  scroll-padding-top, which is the thing actually under test. */
async function openForAnchors(page, file) {
  await open(page, file);
  await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
}

/** Resolve once the document has stopped scrolling for three consecutive frames. */
async function scrollSettled(page) {
  await page.evaluate(() => new Promise((done) => {
    let last = -1, same = 0;
    const tick = () => {
      const y = window.scrollY;
      same = y === last ? same + 1 : 0;
      last = y;
      if (same >= 3) return done();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
}

/** Click the anchor the way a visitor at this viewport actually would. Below 760px
 *  the desktop nav is display:none and the links live behind the hamburger. */
async function clickAnchor(page, hash) {
  // Pick the first link that is genuinely clickable right now. The .menu-overlay
  // copies are excluded on purpose: they are never display:none (the overlay is
  // only translated off-screen) and mid-transition they briefly look reachable.
  const index = await page.evaluate((h) => {
    const all = [...document.querySelectorAll(`a[href="${h}"]`)];
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      if (a.closest('.menu-overlay')) continue;
      const cs = getComputedStyle(a);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
      const r = a.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
      if (r.right <= 0 || r.left >= window.innerWidth) continue;
      return i;
    }
    return -1;
  }, hash);

  if (index >= 0) {
    await page.locator(`a[href="${hash}"]`).nth(index).click();
    return true;
  }

  // デスクトップ幅（ハンバーガーが出ない）で、押せる入口がスマホのメニューにしか無い章（進め方など）は、ここでは押せない。
  // その着地は、メニュー経由で押す390pxの検査で確かめる。
  if (!(await page.locator('#hamburger').isVisible())) return false;

  // Phone layout: the links live behind the hamburger. That is the real mobile
  // path, so exercise it — and wait for the overlay to finish sliding away, or the
  // next iteration will try to click a link that is still in motion.
  await page.locator('#hamburger').click();
  await page.locator('.menu-overlay.is-open').waitFor({ state: 'visible' });
  await page.locator(`.menu-overlay a[href="${hash}"]`).click();
  await page.waitForFunction(() => {
    const m = document.getElementById('menu');
    return !m.classList.contains('is-open') && m.getBoundingClientRect().bottom <= 0;
  });
  return true;
}

/** Header bottom vs. the landed target and its heading, in viewport coordinates. */
async function readLanding(page, id) {
  return page.evaluate((targetId) => {
    const target = document.getElementById(targetId);
    const heading = target.querySelector('h1, h2, h3') || target;
    return {
      headerBottom: document.getElementById('header').getBoundingClientRect().bottom,
      targetTop: target.getBoundingClientRect().top,
      headingTop: heading.getBoundingClientRect().top,
      headingText: (heading.textContent || '').trim().slice(0, 30),
    };
  }, id);
}

/** Guard against a false pass: if the page never actually scrolled, the target
 *  would sit far below the header and satisfy the assertion for the wrong reason.
 *  Require that the target really reached the top of the viewport (or that the
 *  document simply cannot scroll any further). */
async function assertLanded(page, id) {
  await page.waitForFunction((targetId) => {
    const el = document.getElementById(targetId);
    if (!el) return false;
    const top = el.getBoundingClientRect().top;
    const de = document.documentElement;
    const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= de.scrollHeight - 2;
    return top <= 140 || atEnd;
  }, id, { timeout: 5000 });
}

// ---------------------------------------------------------------- §6.1
test.describe('1. 3幅で横スクロールが出ない', () => {
  for (const [label, width, height] of [['mobile', 390, 844], ['tablet', 768, 1024], ['desktop', 1440, 900]]) {
    for (const file of ALL_PAGES) {
      test(`${label} ${width}px — ${file}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await open(page, file);
        const overflow = await page.evaluate(() => {
          const de = document.documentElement;
          // Widest element that pokes past the viewport, for a useful failure message.
          let worst = null;
          for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            const over = Math.round(r.right - window.innerWidth);
            if (over > 1 && (!worst || over > worst.over)) {
              worst = { over, tag: el.tagName.toLowerCase(), cls: el.className.toString().slice(0, 60) };
            }
          }
          return { scrollWidth: de.scrollWidth, inner: window.innerWidth, worst };
        });
        expect(overflow.scrollWidth, `scrollWidth ${overflow.scrollWidth} > innerWidth ${overflow.inner}`)
          .toBeLessThanOrEqual(overflow.inner + 1);
      });
    }
  }
});

// ---------------------------------------------------------------- §6.2
test.describe('2. href="#" が0件・リンクに見えて押せない要素がない', () => {
  for (const file of ALL_PAGES) {
    test(file, async ({ page }) => {
      await open(page, file);
      const dead = await page.evaluate(() =>
        [...document.querySelectorAll('a')]
          .filter((a) => {
            const raw = a.getAttribute('href');
            // No href at all, "#", or an empty/whitespace href = nothing happens on click.
            if (raw === null) return true;
            const h = raw.trim();
            return h === '' || h === '#';
          })
          .map((a) => (a.outerHTML || '').slice(0, 120))
      );
      expect(dead, `押しても何も起きない <a> が残っている:\n${dead.join('\n')}`).toEqual([]);

      // Buttons that neither submit, nor navigate, nor have JS behind them would be
      // the same trap. The only buttons on the site are the preloader skip (gone by
      // now) and the hamburger, which app.js wires up.
      const inertButtons = await page.evaluate(() =>
        [...document.querySelectorAll('button')]
          .filter((b) => b.type !== 'submit' && !b.id && !b.getAttribute('onclick'))
          .map((b) => (b.outerHTML || '').slice(0, 120))
      );
      expect(inertButtons, `挙動のない <button> が残っている:\n${inertButtons.join('\n')}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------- §6.3
test.describe('3. 全アンカーで着地時に見出しがヘッダー下端より下にある', () => {
  // 1280 = small laptop, 390 = phone. The phone case matters most: the header is
  // shorter but so is every section's top padding.
  const ANCHOR_VIEWPORTS = [[1280, 800], [390, 844]];
  for (const file of NAV_PAGES) for (const [vw, vh] of ANCHOR_VIEWPORTS) {
    test(`同一ページ内リンク ${vw}px — ${file}`, async ({ page }) => {
      await page.setViewportSize({ width: vw, height: vh });
      await openForAnchors(page, file);
      // 右端の章の目印（.rail）は除く。1200px以上で、章に入ってから出る飾りのナビで、最初の画面では押せない。
      // 目印のリンクの着地は tests/pilotz-reference.spec.mjs が、出ている状態で1つずつ押して確かめる。
      const hashes = await page.evaluate(() =>
        [...new Set(
          [...document.querySelectorAll('a[href^="#"]')]
            .filter((a) => !a.closest('.rail'))
            .map((a) => a.getAttribute('href'))
            .filter((h) => h && h.length > 1 && !h.startsWith('#i-'))
        )]
      );
      // Every nav page must actually offer in-page anchors on index; sub pages may not.
      if (file === 'index.html') expect(hashes.length).toBeGreaterThan(0);

      const skipped = [];
      for (const hash of hashes) {
        const id = hash.slice(1);
        // Click the real link, the way a visitor gets there.
        await page.evaluate(() => window.scrollTo(0, 0));
        const clicked = await clickAnchor(page, hash);
        if (!clicked) { skipped.push(hash); continue; }
        await assertLanded(page, id);
        await scrollSettled(page);
        const geom = await readLanding(page, id);
        expect(
          geom.headingTop,
          `${file}${hash}: 見出し「${geom.headingText}」の上端 ${Math.round(geom.headingTop)}px が ` +
          `ヘッダー下端 ${Math.round(geom.headerBottom)}px に潜っている`
        ).toBeGreaterThanOrEqual(geom.headerBottom);
        // The section's own top edge must clear the header too. This is what
        // scroll-padding-top buys: without it the target lands at y=0 and its top
        // padding is hidden behind the header, even when the heading itself shows.
        expect(
          geom.targetTop,
          `${file}${hash}: セクション上端 ${Math.round(geom.targetTop)}px がヘッダー下端 ` +
          `${Math.round(geom.headerBottom)}px に潜っている（scroll-padding-top が効いていない）`
        ).toBeGreaterThanOrEqual(geom.headerBottom);
      }
      // 飛ばすのはデスクトップ幅のスマホ専用の入口だけ（全部を飛ばして素通りしない）。
      if (file === 'index.html') {
        const pressed = hashes.length - skipped.length;
        expect(pressed, `押せた入口 ${pressed}件（飛ばした: ${skipped.join(' ')}）`).toBeGreaterThanOrEqual(vw >= 761 ? 3 : hashes.length);
      }
    });
  }

  // Cross-page anchors (works.html -> index.html#contact など) land via a fragment
  // on load, which is a different code path from clicking.
  const CROSS = [
    ['index.html', 'why'], ['index.html', 'contact'], ['index.html', 'works'],
    ['index.html', 'services'], ['index.html', 'pricing'], ['index.html', 'process'],
    ['index.html', 'about'],
    ['services.html', 'web'], ['services.html', 'app'], ['services.html', 'auto'],
  ];
  for (const [file, id] of CROSS) for (const [vw, vh] of ANCHOR_VIEWPORTS) {
    test(`直接フラグメント遷移 ${vw}px — ${file}#${id}`, async ({ page }) => {
      await page.setViewportSize({ width: vw, height: vh });
      // Load first, then apply the fragment. Doing both at once races the browser's
      // own load-time fragment scroll against the still-settling layout.
      await openForAnchors(page, file);
      await page.evaluate((targetId) => { location.hash = `#${targetId}`; }, id);
      await assertLanded(page, id);
      await scrollSettled(page);
      const geom = await readLanding(page, id);
      expect(
        geom.headingTop,
        `${file}#${id}: 見出し「${geom.headingText}」がヘッダー下端 ${Math.round(geom.headerBottom)}px に潜っている`
      ).toBeGreaterThanOrEqual(geom.headerBottom);
      expect(
        geom.targetTop,
        `${file}#${id}: セクション上端 ${Math.round(geom.targetTop)}px がヘッダー下端 ` +
        `${Math.round(geom.headerBottom)}px に潜っている（scroll-padding-top が効いていない）`
      ).toBeGreaterThanOrEqual(geom.headerBottom);
    });
  }
});

// ---------------------------------------------------------------- §6.4
test.describe('4. ナビ到達ページに未完成の告知が0件', () => {
  const BANNED = /サンプル|プレースホルダー|プレースホルダ|モック|ダミー/;
  for (const file of NAV_PAGES) {
    test(file, async ({ page }) => {
      await open(page, file);
      const hits = await page.evaluate(() => {
        const out = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = (n.nodeValue || '').trim();
          if (t) out.push(t);
        }
        return out;
      });
      const bad = hits.filter((t) => BANNED.test(t));
      expect(bad, `未完成の告知が残っている:\n${bad.join('\n')}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------- §6.5
test.describe('5. 全リンク・ボタンに可視フォーカスが出る', () => {
  for (const file of NAV_PAGES) {
    test(file, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, file);
      const missing = await page.evaluate(() => {
        const bad = [];
        const targets = [...document.querySelectorAll('a[href], button')];
        for (const el of targets) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;        // sprite / hidden
          if (getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden' || el.closest('[inert]') || el.disabled) continue;
          el.focus({ focusVisible: true });
          const s = getComputedStyle(el);
          const w = parseFloat(s.outlineWidth) || 0;
          const visible = w >= 2 && s.outlineStyle !== 'none' && s.outlineColor !== 'transparent';
          // A ring drawn with box-shadow counts too.
          const ring = s.boxShadow && s.boxShadow !== 'none';
          if (!visible && !ring) {
            bad.push(`${el.tagName.toLowerCase()}.${el.className || '-'} outline=${s.outlineWidth} ${s.outlineStyle}`);
          }
          el.blur();
        }
        return bad;
      });
      expect(missing, `フォーカスリングが出ない要素:\n${missing.join('\n')}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------- §6.6
test.describe('6. 761〜1400pxでh1とエンブレムの矩形が交差しない', () => {
  // 上限を1100→1400に広げた理由：1101〜1366でも「作品」が金の輪に乗っていた（実測・目視確認済み）。
  // 2026-10（REQ-pilotz-reference）でヒーローを中央寄せにし、エンブレムは h1 の上の流れの中に置いた。
  // 重なる配置ではなくなったが、文字と絵を重ねない約束は同じなので、同じ幅で見張り続ける。
  for (const width of [761, 820, 900, 1024, 1100, 1200, 1280, 1366, 1400]) {
    for (const height of [700, 900]) {
      test(`${width}x${height}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await open(page, 'index.html');
        const geom = await page.evaluate(() => {
          const h1 = document.getElementById('hero-title').getBoundingClientRect();
          const em = document.querySelector('.hero__emblem').getBoundingClientRect();
          const inter = !(em.right <= h1.left || em.left >= h1.right || em.bottom <= h1.top || em.top >= h1.bottom);
          const r = (b) => ({ t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), l: Math.round(b.left) });
          return { inter, h1: r(h1), em: r(em) };
        });
        expect(
          geom.inter,
          `h1 ${JSON.stringify(geom.h1)} とエンブレム ${JSON.stringify(geom.em)} が重なっている`
        ).toBe(false);
      });
    }
  }
});

/* 1401px以上は、ここで「文字と絵が重なっていないか」を直接見る。
   （2026-10の中央寄せ以降、エンブレムは h1 の上にある。白抜き版 emblem-dark.webp は四隅が透明なので、
   下の内側の扱いは安全側に働く。以下は右上に置いていた頃の経緯。）

   要素の矩形どうしでは判定できない。h1のボックスは760px幅の段組み全体で、文字はその手前で終わる。
   エンブレムの画像も四隅に薄い板が入っていて（`emblem-trans.webp` は完全な透明画素が0%）、
   矩形の端は絵ではない。実際に1401pxで矩形は48px重なるが、絵と文字は73px離れている。

   そこで文字は Range の矩形（実際に字が占めている範囲）、絵は要素の矩形から
   薄い部分を除いた内側（各辺4.2%＝不透明度100超の範囲を実測して算出）で見る。
   この指標が正しく検知することは、メディアクエリの上限を1100pxへ戻すと
   1101px=44px・1200px=82pxの重なりを報告することで確認済み。 */
test.describe('6b. 1401px以上で、h1の文字とエンブレムの絵が重ならない', () => {
  const ART_INSET = 0.042;
  for (const width of [1401, 1440, 1500, 1600]) {
    test(`${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, 'index.html');
      const result = await page.evaluate((inset) => {
        const lines = [];
        const walk = (node) => {
          if (node.nodeType === 3 && node.textContent.trim()) {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
              if (rect.width > 1 && rect.height > 1) lines.push(rect);
            }
          }
          node.childNodes.forEach(walk);
        };
        walk(document.getElementById('hero-title'));

        const em = document.querySelector('.hero__emblem').getBoundingClientRect();
        const art = {
          left: em.left + em.width * inset,
          right: em.right - em.width * inset,
          top: em.top + em.height * inset,
          bottom: em.bottom - em.height * inset
        };
        let worst = 0;
        for (const line of lines) {
          const x = Math.min(art.right, line.right) - Math.max(art.left, line.left);
          const y = Math.min(art.bottom, line.bottom) - Math.max(art.top, line.top);
          if (x > 0 && y > 0) worst = Math.max(worst, Math.round(x));
        }
        const textRight = Math.max(...lines.map((line) => line.right));
        return { worst, gap: Math.round(art.left - textRight) };
      }, ART_INSET);

      expect(result.worst, `文字が絵に ${result.worst}px 乗っている（間隔 ${result.gap}px）`).toBe(0);
    });
  }
});

/* width/height属性はCLS対策で全imgに入っている。CSSでwidthだけ上書きするとheight属性が
   残って画像が歪む（2026-08-18に実際に起きた：エンブレムが1440pxで460×330の楕円になった）。
   ブランドマークが幅ごとに別の形になるのは一貫性の致命傷なので、比率を固定して見張る。 */
test.describe('7. エンブレムの縦横比が崩れない', () => {
  const cases = [
    ['index.html', '.hero__emblem', [390, 768, 1024, 1200, 1440]],
    ['404.html', '.error-page img', [390, 1440]],
    ['index.html', '.brand img', [390, 1440]]
  ];
  for (const [page_, selector, widths] of cases) {
    for (const width of widths) {
      test(`${page_} ${selector} ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, page_);
        const ratio = await page.evaluate((sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return +(r.width / r.height).toFixed(3);
        }, selector);
        // 元画像はいずれも正方形
        expect(Math.abs(ratio - 1), `縦横比 ${ratio}（正方形なら1.0）`).toBeLessThan(0.02);
      });
    }
  }
});
