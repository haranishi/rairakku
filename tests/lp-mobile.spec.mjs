import { test, expect } from '@playwright/test';
import { lineTexts } from './pilotz-shared.mjs';
import { floatingCtaScenario } from './lp-shared.mjs';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(/^https:\/\//, route => route.abort());
});
async function open(page, query = '') {
  await page.goto(`/lp.html?skip-loader${query}`);
  await expect(page.locator('#loader')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

// E1: The free boundary and primary action must be visible immediately; added copy or padding can push them down.
for (const width of [375, 768, 1280]) test(`E1: ${width}px 横はみ出しなし・375pxの初期画面`, async ({ page }) => {
  await page.setViewportSize({ width, height: 812 });
  await open(page, '&mo=off');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if (width === 375) {
    for (const selector of ['#header', '#top h1', '.lp-lead', '.lp-hero__cta .btn--primary', '.lp-free-copy']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, selector).not.toBeNull();
      expect(box.y, selector).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, selector).toBeLessThanOrEqual(812);
    }
    // 3行以内を守るのは本見出し。地域の小見出し（H1内の上段）は別の段なので数えない（2026-11-29）。
    const h1 = await page.locator('#top h1 .lp-title__main').evaluate(el => ({ h: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
    expect(h1.h / h1.line).toBeLessThanOrEqual(3.05);
  }
});

// E5: 固定の相談ボタンは「ヒーローの主CTAが見えている間は隠れ、画面から出たら現れ、相談欄では隠れる」。手順は lp-shared.mjs（E10 と共通）。
test('E5: 固定CTAは主CTAが見える間は隠れ、出たら現れ、相談欄で隠れる', async ({ page }) => {
  await open(page);
  await floatingCtaScenario(page);
});

// E6: Reduced motion must expose content without requiring scroll-triggered reveals.
test('E6: 動きを減らす設定で全要素が最初から見える', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page);
  const states = await page.locator('main .reveal, main [data-mo-reveal], main h1, main h2').evaluateAll(nodes => nodes.map(el => ({ opacity: getComputedStyle(el).opacity, visibility: getComputedStyle(el).visibility, translate: getComputedStyle(el).translate })));
  expect(states.length).toBeGreaterThan(10);
  for (const s of states) { expect(s.opacity).toBe('1'); expect(s.visibility).toBe('visible'); expect(s.translate).toBe('none'); }
});

// E8: 実際に描かれた行を測り、保護語が行をまたいでいないかを、本文の全ての出現で確かめる（両エンジン）。
// 独立レビュー（2026-10-29）で、旧版が一部の要素（料金の注記など）だけを見ており、進め方・迷い・FAQ・相談の同じ語が割れても通ると指摘された。
// WebKit（iPhone）は、<wbr> だけの書き込みでは、「お見積もり」を行の途中で割ることがある（keep-all の規則が LP には無かった）。
test('E8: 375pxで保護語を行の途中で割らない（全ての出現）', async ({ page }) => {
  await open(page, '&mo=off');
  await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; })); // 閉じたFAQの答えも描いて測る
  const lines = await lineTexts(page, 'main p, main li, main dd, main dt, main h1, main h2, main h3, main summary, main figcaption, main .btn, main .textlink');
  for (const term of ['ソース・ドメイン・サーバー', '月額保守', 'お見積もり', '月額3,000円', '2営業日以内', 'ご契約後']) {
    const count = s => s.split(term).length - 1;
    let seen = 0;
    for (const item of lines) {
      const whole = count(item.lines.join('')); if (!whole) continue;
      seen += whole;
      const intact = item.lines.reduce((n, line) => n + count(line), 0);
      expect(intact, `${term}: ${JSON.stringify(item.lines)}`).toBe(whole);
    }
    expect(seen, `${term} が本文に無い`).toBeGreaterThan(0);
  }
});

// E12m: 相談欄は、見出し → かんたん相談 → 相談メモ → 連絡先3枚の順（両エンジン）。入力は16px以上・高さ48px以上、同意の行とボタンも押せる大きさ。
for (const width of [320, 375, 768]) test(`E12m: ${width}pxの相談欄の並び・入力の大きさ・横はみ出しなし`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, '&mo=off#contact');
  await expect(page.locator('#quick-submit')).toBeEnabled();
  const r = await page.evaluate(() => {
    const rect = s => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, width: b.width }; };
    return {
      over: document.documentElement.scrollWidth - innerWidth,
      intro: rect('.lp-contact__intro'), quick: rect('#contact-quick'), wizard: rect('#contact-wizard'), channels: rect('.lp-channels'),
      inputs: [...document.querySelectorAll('#contact-quick input:not([hidden]):not([type="checkbox"]),#contact-quick select,#contact-quick textarea')]
        .map(n => ({ id: n.id, font: parseFloat(getComputedStyle(n).fontSize), height: n.getBoundingClientRect().height })),
      consentRow: document.querySelector('#contact-quick .wizard-consent').getBoundingClientRect().height,
      button: document.querySelector('#quick-submit').getBoundingClientRect().height,
    };
  });
  expect(r.over).toBeLessThanOrEqual(0);
  expect(r.inputs).toHaveLength(7);
  for (const input of r.inputs) { expect(input.font, input.id).toBeGreaterThanOrEqual(16); expect(input.height, input.id).toBeGreaterThanOrEqual(48); }
  expect(r.consentRow).toBeGreaterThanOrEqual(48); expect(r.button).toBeGreaterThanOrEqual(52);
  expect(r.intro.bottom).toBeLessThanOrEqual(r.quick.top);
  expect(r.quick.bottom).toBeLessThanOrEqual(r.wizard.top);
  expect(r.wizard.bottom).toBeLessThanOrEqual(r.channels.top);
});

// E15: 明るい面（モバイルのメニュー・固定の相談ボタン）のフォーカス枠は、紙色との比が3:1以上。全体の規則の --gold は約2.1:1で足りない。
// 独立レビュー第2回（2026-10-30）で、LPの上書きがヘッダーと本文だけで、この2つが漏れていると指摘された。
test('E15: メニューと固定の相談ボタンのフォーカス枠は、紙色との比が3:1以上', async ({ page, browserName }) => {
  // WebKit（macOS）は、Tab でリンクを巡回しない（:focus-visible を作れない）。規則はエンジンに依らないので、Chromium で確かめる。
  test.skip(browserName === 'webkit', 'WebKit does not Tab to links by default');
  await open(page);
  const measure = locator => locator.evaluate(el => {
    const channel = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    const lum = ([r, g, b]) => .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b);
    const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const probe = document.createElement('i'); probe.style.color = 'var(--paper)'; document.body.append(probe);
    const paper = rgb(getComputedStyle(probe).color); probe.remove();
    const style = getComputedStyle(el), [hi, lo] = [lum(rgb(style.outlineColor)), lum(paper)].sort((x, y) => y - x);
    return { visible: el.matches(':focus-visible'), width: parseFloat(style.outlineWidth), ratio: (hi + .05) / (lo + .05) };
  });
  // キーボードで動かして :focus-visible にする（FAQの E4 と同じ手順）。
  // 固定の相談ボタンは 0.35 秒の切り替え（visibility を含む）で現れる。クラスが外れた直後は、まだ見えない扱いで focus() が空振りし、
  // 続く Tab がページの先頭から始まって不定期に落ちていた（2026-11-29・修正前後とも20回中5回）。起点に焦点が乗るまで置き直す。
  const viaKeyboard = async (first, second) => {
    await expect(async () => { await first.focus(); await expect(first).toBeFocused({ timeout: 100 }); }).toPass();
    await page.keyboard.press('Tab'); await expect(second).toBeFocused(); await page.keyboard.press('Shift+Tab'); await expect(first).toBeFocused();
  };
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: 'instant' }));
  const fab = page.locator('.floating-cta a');
  await expect(page.locator('.floating-cta')).not.toHaveClass(/is-hidden/);
  await viaKeyboard(fab.first(), fab.nth(1));
  for (const link of [fab.first(), fab.nth(1)]) {
    await link.focus(); const m = await measure(link);
    expect(m.visible, '固定CTA: :focus-visible').toBe(true); expect(m.width).toBeGreaterThanOrEqual(2); expect(m.ratio, '固定CTA').toBeGreaterThanOrEqual(3);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#hamburger').click();
  await expect(page.locator('#menu')).toHaveClass(/is-open/);
  const links = page.locator('#menu a');
  await viaKeyboard(links.first(), links.nth(1));
  const m = await measure(links.first());
  expect(m.visible, 'メニュー: :focus-visible').toBe(true); expect(m.width).toBeGreaterThanOrEqual(2); expect(m.ratio, 'メニュー').toBeGreaterThanOrEqual(3);
});
