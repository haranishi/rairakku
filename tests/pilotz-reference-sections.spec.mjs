// REQ-pilotz-reference-2026-10 T3: 実績を1件ずつ大きく・進め方を4段階と合言葉に・Aboutに事業概要。
// ヒーロー・導入帯・章の目印（T1・T2）は pilotz-reference.spec.mjs。
// 実績のカード（.works-grid / .work-card）は works・blog・about でも使うので、ホームだけが変わったことも確かめる。
import { test, expect } from '@playwright/test';
import { openHome, scrollToY, lineTexts, expectNoOrphans } from './pilotz-shared.mjs';

test.beforeEach(async ({ page }) => {
  // 外部への通信は遮断する（他の spec と同じ）。Googleフォントが無い状態（代替フォント）で測る。
  await page.route(/^https:\/\//, route => route.abort());
});

const GOLD = 'rgb(200, 169, 106)';

/** 実績の各件の、カード・メディア・本文の矩形（ページ座標）。 */
const workRows = (page) => page.evaluate(() => [...document.querySelectorAll('#works .work-card')].map((card) => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top + scrollY, b: b.bottom + scrollY, w: b.width, h: b.height }; };
  return { card: box(card), media: box(card.querySelector('.work-card__media')), body: box(card.querySelector('.work-card__body')) };
}));

// ================================================================ 実績

test('T3 実績: 1440pxで1列・1件ずつ。メディアが行の55%以上で本文と横に並び、偶数件は左右が入れ替わる', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const grid = await page.locator('#works .works-grid').evaluate(el => ({ columns: getComputedStyle(el).gridTemplateColumns.split(' ').length, reset: getComputedStyle(el).counterReset }));
  expect(grid).toEqual({ columns: 1, reset: 'work 0' });
  const rows = await workRows(page);
  expect(rows).toHaveLength(4);
  rows.forEach(({ card, media, body }, i) => {
    const n = `${i + 1}件目`;
    expect(media.w / card.w, `${n}: メディアの幅が行の ${Math.round(media.w / card.w * 100)}%`).toBeGreaterThanOrEqual(0.55);
    expect(Math.abs(media.w / media.h - 1.6), `${n}: メディアは16:10`).toBeLessThanOrEqual(1.6 * 0.02);
    expect(media.t < body.b && body.t < media.b, `${n}: メディアと本文が横に並ぶ`).toBe(true);
    if (i % 2 === 0) expect(media.r, `${n}: 奇数件はメディアが左`).toBeLessThanOrEqual(body.l);
    else expect(body.r, `${n}: 偶数件は本文が左・メディアが右`).toBeLessThanOrEqual(media.l);
    if (i) {
      expect(card.l, `${n}: 同じ1列に並ぶ`).toBeCloseTo(rows[0].card.l, 0);
      expect(card.t - rows[i - 1].card.b, `${n}: 前の件との間が56px以上`).toBeGreaterThanOrEqual(56);
    }
  });
});

test('T3 実績: 枠と影は外周から外れ、メディアにだけ付く。本文の頭に金の大きな連番。画面のない「社内向け」は点線の面', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const r = await page.evaluate(() => [...document.querySelectorAll('#works .work-card')].map((card) => {
    const cs = getComputedStyle(card), media = getComputedStyle(card.querySelector('.work-card__media'));
    const no = getComputedStyle(card.querySelector('.work-card__body'), '::before');
    return {
      card: { border: cs.borderTopWidth, shadow: cs.boxShadow, bg: cs.backgroundColor, increment: cs.counterIncrement },
      media: { shadow: media.boxShadow, radius: parseFloat(media.borderTopLeftRadius), border: media.borderTopStyle, note: card.querySelector('.work-card__media--note') !== null },
      no: { content: no.content, color: no.color, size: parseFloat(no.fontSize) },
      noteText: card.querySelector('.note') ? card.querySelector('.note').textContent : null,
    };
  }));
  for (const [i, x] of r.entries()) {
    const n = `${i + 1}件目`;
    expect(x.card, `${n}: カードの外周に枠・影・地がない`).toEqual({ border: '0px', shadow: 'none', bg: 'rgba(0, 0, 0, 0)', increment: 'work 1' });
    expect(x.media.radius, `${n}: メディアは角丸`).toBeGreaterThan(10);
    expect(x.no.content, `${n}: 連番（CSSカウンター・読み上げない）`).toContain('counter(work, decimal-leading-zero)');
    expect(x.no.color, `${n}: 連番は金`).toBe(GOLD);
    expect(x.no.size, `${n}: 連番は大きい`).toBeGreaterThanOrEqual(40);
    if (x.media.note) {
      expect(x.media.border, `${n}: 画面のない枠は点線`).toMatch(/dashed|dotted/);
      expect(x.media.shadow, `${n}: 点線の面には影を付けない`).toBe('none');
      expect(x.noteText, `${n}: 「社内向け」の注記は変えていない`).toBe('社内向けお客様の業務データを扱うため、画面は掲載していません');
    } else {
      expect(x.media.shadow, `${n}: 画面には影`).not.toBe('none');
    }
  }
  expect(r.filter(x => x.media.note)).toHaveLength(1);
});

for (const width of [980, 768, 390]) {
  test(`T3 実績: 981px未満は縦に積む（メディアの下に本文・${width}px）`, async ({ page }) => {
    await openHome(page, width, 900, { still: true });
    for (const [i, { card, media, body }] of (await workRows(page)).entries()) {
      expect(body.t, `${i + 1}件目: 本文がメディアの下`).toBeGreaterThanOrEqual(media.b - 1);
      expect(Math.abs(media.w - card.w), `${i + 1}件目: メディアが行いっぱい`).toBeLessThanOrEqual(1);
      expect(Math.abs(media.w / media.h - 1.6), `${i + 1}件目: メディアは16:10`).toBeLessThanOrEqual(1.6 * 0.02);
    }
  });
}

test('T3 実績: 981pxからは2列（境目の幅）', async ({ page }) => {
  await openHome(page, 981, 900, { still: true });
  const [first, second] = await workRows(page);
  expect(first.media.r).toBeLessThanOrEqual(first.body.l);
  expect(second.body.r).toBeLessThanOrEqual(second.media.l);
  expect(first.media.w / first.card.w).toBeGreaterThanOrEqual(0.55);
});

for (const width of [1200, 1440]) {
  test(`T3 実績: 章の目印が出ている間も、実績の行は目印に重ならない（${width}px）`, async ({ page }) => {
    await openHome(page, width, 900);
    const cards = page.locator('#works .work-card');
    for (let i = 0; i < 4; i++) {
      await scrollToY(page, await cards.nth(i).evaluate(el => Math.round(el.getBoundingClientRect().top + scrollY - 120)));
      await expect(page.locator('.rail')).toHaveClass(/is-visible/);
      const g = await cards.nth(i).evaluate((card) => {
        // 視差で拡大した画像・動画は、枠（overflow: hidden）に切られて見えない。枠の右端より外は、見える範囲に数えない。
        const visibleRight = (el) => {
          let r = el.getBoundingClientRect().right;
          for (let p = el.parentElement; p && p !== card.parentElement; p = p.parentElement) {
            if (/hidden|clip/.test(getComputedStyle(p).overflowX)) r = Math.min(r, p.getBoundingClientRect().right);
          }
          return r;
        };
        const right = Math.max(...[card, ...card.querySelectorAll('*')].map(visibleRight));
        return { right, rail: document.querySelector('.rail').getBoundingClientRect().left, vw: innerWidth, scrollWidth: document.documentElement.scrollWidth };
      });
      expect(g.right, `${i + 1}件目の右端 ${Math.round(g.right)}px が目印の左端 ${Math.round(g.rail)}px に重なる`).toBeLessThan(g.rail);
      expect(g.scrollWidth).toBeLessThanOrEqual(g.vw + 1);
    }
  });
}

test('T3 実績: ホームの動画は、画面に入ったときだけ再生し、離れると止まる（今の挙動のまま）', async ({ page }) => {
  await openHome(page, 1440, 900);
  for (const i of [0, 1]) {
    const video = page.locator('#works video.work-demo').nth(i);
    await video.scrollIntoViewIfNeeded();
    await expect.poll(() => video.evaluate(el => el.currentTime), { message: `${i + 1}本目が再生される` }).toBeGreaterThan(0);
    await page.evaluate(() => document.getElementById('contact').scrollIntoView({ behavior: 'instant' }));
    await expect.poll(() => video.evaluate(el => el.paused), { message: `${i + 1}本目が止まる` }).toBe(true);
  }
});

test('T3 実績: works・blog・about のカードと並びは従来のまま（ホームだけを変えた）', async ({ page }) => {
  const read = (file) => page.evaluate(() => {
    const grid = document.querySelector('.works-grid'), cs = getComputedStyle(grid);
    const card = document.querySelector('.work-card');
    const cards = [...document.querySelectorAll('.works-grid > *')].map(el => el.getBoundingClientRect());
    return {
      columns: cs.gridTemplateColumns.split(' ').map(v => Math.round(parseFloat(v))), rowGap: cs.rowGap,
      sameRow: cards.length > 1 && Math.abs(cards[0].top - cards[1].top) < 1,
      card: card && (() => { const c = getComputedStyle(card); return { display: c.display, border: c.borderTopWidth, shadow: c.boxShadow !== 'none', overflow: c.overflow, bg: c.backgroundColor, no: getComputedStyle(card.querySelector('.work-card__body'), '::before').content }; })(),
    };
  });
  for (const file of ['works.html', 'blog.html', 'about.html']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${file}?skip-loader`, { waitUntil: 'load' });
    await page.evaluate(() => document.documentElement.classList.remove('js', 'mo'));
    const wide = await read(file);
    expect(wide.columns, `${file}: 1440pxは2列のまま`).toHaveLength(2);
    expect(wide.columns[0], `${file}: 2列は同じ幅`).toBe(wide.columns[1]);
    expect(wide.rowGap, `${file}: 行の間も従来のまま`).toBe('34px');
    expect(wide.sameRow, `${file}: 1件目と2件目が横に並ぶ`).toBe(true);
    if (file !== 'about.html') { // about.html の .works-grid の中身は名刺の figure で、カードではない
      expect(wide.card, `${file}: カードの見た目（枠・影・白地・連番なし）は従来のまま`).toEqual({
        display: file === 'blog.html' ? 'flex' : 'block', border: '1px', shadow: true, overflow: 'hidden', bg: 'rgb(255, 255, 255)', no: 'none',
      });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await read(file)).columns, `${file}: 390pxは1列のまま`).toHaveLength(1);
  }
});

// ================================================================ 進め方

test('T3 進め方: 4段階（企画・制作・運用・改善）で、各段階に合言葉が1つ。旧5段階の事実の語を落としていない', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const r = await page.evaluate(() => {
    const section = document.getElementById('process');
    const steps = [...section.querySelectorAll('.process-step')];
    return {
      narrow: section.querySelector('.container').classList.contains('narrow'),
      list: section.querySelector('ol.process') !== null && steps.every(li => li.tagName === 'LI'),
      names: steps.map(s => [...s.querySelector('h3').childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()),
      en: steps.map(s => s.querySelectorAll('h3 .en').length),
      words: steps.map(s => [...s.querySelectorAll('.process-step__word')].map(w => w.textContent.trim())),
      text: section.textContent.replace(/\s+/g, ''),
    };
  });
  expect(r.narrow, '幅を絞る container narrow は外した').toBe(false);
  expect(r.list, '順番のある一覧（ol と li）').toBe(true);
  expect(r.names).toEqual(['企画', '制作', '運用', '改善']);
  expect(r.en, '見出しの英語（.en）は各段階に1つ').toEqual([1, 1, 1, 1]);
  expect(r.words).toEqual([['聞く。'], ['描く。'], ['届ける。'], ['咲かせる。']]);
  for (const fact of ['無理な営業はしません', 'できること／できないこと', '文章・写真・デザインの直しは月額に含みます', '解約の条件とデータの扱い', 'ご契約の前にお伝えします', 'アクセス解析']) {
    expect(r.text, `「${fact}」が残っている`).toContain(fact);
  }
});

test('T3 進め方: 花が段階ごとに開いていく（.25→.5→.75→1。章の目印と同じ4枚の楕円・読み上げない）', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const r = await page.evaluate(() => [...document.querySelectorAll('#process .process-step')].map((step) => {
    const svg = step.querySelector('svg.process-step__bloom');
    const angle = (el) => { const m = getComputedStyle(el).transform.match(/matrix\(([^)]+)\)/); const [a, b] = m ? m[1].split(',').map(Number) : [1, 0]; return Math.atan2(b, a) * 180 / Math.PI; };
    return { open: parseFloat(getComputedStyle(step).getPropertyValue('--open')), hidden: svg.getAttribute('aria-hidden'), petals: svg.querySelectorAll('ellipse').length, angles: [...svg.querySelectorAll('ellipse')].map(angle) };
  }));
  expect(r.map(s => s.open)).toEqual([0.25, 0.5, 0.75, 1]);
  for (const [i, s] of r.entries()) {
    expect(s.hidden).toBe('true');
    expect(s.petals).toBe(4);
    // 章の目印（.rail__bloom）と同じ式: 4枚目は 14° + 開き × 121°。満開で 0・45・90・135°。
    expect(s.angles[3], `${i + 1}段階目の4枚目の角度`).toBeCloseTo(14 + s.open * 121, 0);
    if (i) expect(s.angles[3], `${i + 1}段階目は前より開いている`).toBeGreaterThan(r[i - 1].angles[3]);
  }
  expect(r[3].angles.map(Math.round), '最後の段階は満開').toEqual([0, 45, 90, 135]);
});

for (const [width, cols, rows] of [[1440, 4, 1], [1100, 4, 1], [1099, 2, 2], [768, 2, 2], [760, 1, 4], [390, 1, 4]]) {
  test(`T3 進め方: ${width}pxは${cols}列×${rows}行`, async ({ page }) => {
    await openHome(page, width, 900, { still: true });
    const g = await page.evaluate(() => {
      const steps = [...document.querySelectorAll('#process .process-step')];
      const boxes = steps.map(el => el.getBoundingClientRect());
      return {
        lefts: new Set(boxes.map(b => Math.round(b.left))).size, tops: new Set(boxes.map(b => Math.round(b.top))).size,
        lines: steps.map(el => { const a = getComputedStyle(el, '::after'); return a.content === 'none' ? 0 : parseFloat(a.width) || 0; }),
        scrollWidth: document.documentElement.scrollWidth, vw: innerWidth,
      };
    });
    expect([g.lefts, g.tops]).toEqual([cols, rows]);
    if (cols === 4) {
      // 4列のときだけ、段階どうしを細い線でつなぐ（最後は消えていく線）
      for (const [i, w] of g.lines.slice(0, 3).entries()) expect(w, `${i + 1}段階目から次へつなぐ線`).toBeGreaterThan(40);
    } else {
      expect(g.lines, '4列でないときは、つなぐ線を出さない').toEqual([0, 0, 0, 0]);
    }
    expect(g.scrollWidth).toBeLessThanOrEqual(g.vw + 1);
  });
}

// ================================================================ 事業概要

test('T3 事業概要: Aboutのグリッド直後の全幅帯に、屋号・代表・開業・事業内容・所在地・連絡先の表がある', async ({ page }) => {
  await openHome(page, 1440, 900, { still: true });
  const r = await page.evaluate(() => {
    const dl = document.querySelector('#about dl.profile');
    const stats = document.querySelector('#about .about-stats');
    const link = dl && dl.querySelector('a');
    return dl && {
      afterStats: !!(stats.compareDocumentPosition(dl) & Node.DOCUMENT_POSITION_FOLLOWING),
      bandAfterGrid: dl.parentElement.matches('.about-grid + .profile-band'),
      outsideBody: !dl.closest('.about-body'),
      title: dl.previousElementSibling && dl.previousElementSibling.textContent.trim(),
      rows: [...dl.querySelectorAll('dt')].map(dt => [dt.textContent.trim(), dt.nextElementSibling.textContent.replace(/\s+/g, '')]),
      link: link && { href: link.getAttribute('href'), target: !!document.querySelector(link.getAttribute('href')) },
    };
  });
  expect(r, 'dl.profile がある').toBeTruthy();
  expect(r.afterStats, '.about-stats の後').toBe(true);
  expect(r.bandAfterGrid, '.about-grid直後の帯の中').toBe(true);
  expect(r.outsideBody, '.about-bodyの外').toBe(true);
  expect(r.title).toBe('事業概要');
  expect(r.rows).toEqual([
    ['屋号', 'Lilac（ライラック）'],
    ['代表', '西原一輝'],
    ['開業', '2026年'],
    ['事業内容', 'Webサイト・LP制作／Webアプリ・システム開発／業務自動化・分析'],
    ['所在地', '秋田県由利本荘市（全国オンライン対応）'],
    ['連絡先', 'メール・電話は下の「お問い合わせ」に記載'],
  ]);
  expect(r.link, '「お問い合わせ」から下の連絡先へ移れる').toEqual({ href: '#contact', target: true });
});

test('T3 事業概要: インボイスの語・番地を載せず、所在地は legal.html と同じ市まで', async ({ page }) => {
  await openHome(page, 1440, 900);
  const home = await page.evaluate(() => {
    const dd = [...document.querySelectorAll('#about .profile dt')].find(dt => dt.textContent.trim() === '所在地').nextElementSibling;
    const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => JSON.parse(s.textContent)).find(j => j.address);
    return { body: document.body.innerText, place: dd.textContent.trim(), ld: `${ld.address.addressRegion}${ld.address.addressLocality}` };
  });
  expect(home.body, 'インボイスの語を出さない').not.toMatch(/インボイス|適格請求書|登録番号|T\d{13}/);
  expect(home.place, '番地・丁目などの数字を出さない').not.toMatch(/[0-9０-９]|丁目|番地|番|号/);
  await page.goto('/legal.html?skip-loader', { waitUntil: 'load' });
  const legal = await page.evaluate(() => [...document.querySelectorAll('.legal-table tr')].find(tr => tr.querySelector('th').textContent.trim() === '所在地').querySelector('td').textContent.trim());
  const city = (text) => (text.match(/^(.+?[都道府県].+?[市区町村])/) || [])[1];
  expect(city(legal), 'legal.html の所在地').toBe('秋田県由利本荘市');
  expect(city(home.place), 'ホームの所在地は legal.html と同じ市まで').toBe(city(legal));
  expect(home.ld, '構造化データの住所とも同じ').toBe(city(legal));
});

// ================================================================ 折り返し・横スクロール・ずれ

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`T3 折り返し: 実績・進め方・事業概要の見出し・合言葉・説明に、1文字だけの行がない（${width}px）`, async ({ page }) => {
    await openHome(page, width, height, { still: true });
    for (const [selector, label] of [
      ['#works .work-card h3', '実績の見出し'],
      ['#works .work-card__body > p:not(.work-card__result)', '実績の説明'],
      ['#works .note small', '社内向けの注記'],
      ['#process .process-step h3', '進め方の見出し'],
      ['#process .process-step__word', '合言葉'],
      ['#process .process-step__body > p:last-child', '進め方の説明'],
      ['#about .profile__title, #about .profile dd', '事業概要'],
    ]) expectNoOrphans(await lineTexts(page, selector), `${width}px ${label}`);
    // 合言葉は1行に収まる（「咲かせ/る。」のように割らない）
    for (const { text, lines } of await lineTexts(page, '#process .process-step__word')) expect(lines, text).toHaveLength(1);
  });
}

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`T3 横スクロール: 実績・進め方・事業概要を読み進めても、横にはみ出さない（${width}px）`, async ({ page }) => {
    await openHome(page, width, height);
    const end = await page.evaluate(() => document.getElementById('contact').offsetTop);
    for (let y = await page.evaluate(() => document.getElementById('works').offsetTop - 200); y <= end; y += Math.round(height * 0.8)) {
      await scrollToY(page, y);
      const g = await page.evaluate(() => {
        let worst = null;
        // 視差で拡大した画像・動画は、枠（overflow: hidden）に切られて見えない。枠の内側に切った範囲だけを、はみ出しとして数える。
        const visible = (el, b) => {
          let l = b.left, r = b.right;
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            if (/hidden|clip/.test(getComputedStyle(p).overflowX)) { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); r = Math.min(r, q.right); }
          }
          return [l, r];
        };
        for (const el of document.querySelectorAll('#works *, #process *, #about *')) {
          const b = el.getBoundingClientRect();
          if (!b.width && !b.height) continue;
          const [vl, vr] = visible(el, b);
          const over = Math.max(vr - innerWidth, -vl);
          if (over > 1 && (!worst || over > worst.over)) worst = { over: Math.round(over), el: `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}` };
        }
        return { scrollWidth: document.documentElement.scrollWidth, vw: innerWidth, worst };
      });
      expect(g.worst, `y=${y}: 画面の外にはみ出した要素`).toBeNull();
      expect(g.scrollWidth).toBeLessThanOrEqual(g.vw + 1);
    }
  });
}

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`T3 CLS: 実績から事業概要・お問い合わせまで読み進めても、レイアウトのずれは0.02以下（${width}px）`, async ({ page }) => {
    await page.addInitScript(() => {
      window.__cls = 0;
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
        .observe({ type: 'layout-shift', buffered: true });
    });
    await openHome(page, width, height);
    const end = await page.evaluate(() => document.getElementById('contact').offsetTop);
    for (let y = 0; y <= end; y += 240) await scrollToY(page, y);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__cls)).toBeLessThanOrEqual(0.02);
  });
}
