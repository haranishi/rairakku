// スマホ幅で、行の途中で割れていた3つの句が、1行に収まること（2026-10-27 採点・第2周の指摘）。
//
// なぜ失敗したか:
// 1. 折り返しの区切り（<wbr>）は、日本語の文節分割（BudouX）が自動で入れる。保護語の一覧（scripts/phrase-rules.cjs）に
//    無い句は、文節の切れ目で行が割れる。「「人が／やらなくていいこと」」は「人が」だけの短い行を残し、
//    「全部／任せられる。」「資産が／残る・縛りなし」は、意味のまとまりを2行に割っていた。
// 2. 見つけられなかった理由: 既存の検査は「1〜3文字だけの孤立行」しか見ていなかった。2行に割れていても、
//    孤立行でなければ通る。句ごとに「1行に収まるか」を測る検査が無かった。
// 3. 同じ型の見落とし: 新しい文を足したとき、折り返しの崩れは目で見ないと気づけない。割れて困る句は、
//    保護語に足し（`npm run phrase`）、ここへ同じ形で足す。
// 4. WebKit（iPhone）は、keep-all でも開きかっこ「の直後で折れ、「だけが行末に残った。Chromium だけで確かめると
//    通ってしまう。この検査は両方のエンジンで動かす（webkit-mobile のプロジェクトは、ファイル名の mobile で対象になる）。
// 検査: 幅5通りで、句の文字の範囲の「行の上端」が1種類だけであること（2種類以上なら、行をまたいでいる）。
import { test, expect } from '@playwright/test';

const WIDTHS = [320, 360, 375, 390, 414];
// minWidth: この幅より狭い画面では、句が列に収まらない（物理的に不可能）ので測らない。
// 「「人がやらなくていいこと」を」は226px。サービスの説明の列は、320pxの画面で222px（アイコンの分だけ狭い）。
const PHRASES = [
  { scope: '#services-title', text: '全部任せられる。', minWidth: 0 },
  { scope: '#services', text: '「人がやらなくていいこと」', minWidth: 360 },
  { scope: '.pricing-note', text: 'お渡し＝資産が残る・縛りなし', minWidth: 0 },
];

/** 句の文字の範囲が、何本の行にまたがるか（行の上端の種類の数）。 */
async function lineCount(page, scope, phrase) {
  return page.evaluate(([scope, phrase]) => {
    const root = document.querySelector(scope);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let full = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { nodes.push({ n, start: full.length }); full += n.nodeValue; }
    const i = full.indexOf(phrase);
    if (i < 0) return { found: false };
    const at = (pos) => { let k = nodes.length - 1; while (k > 0 && nodes[k].start > pos) k -= 1; return { node: nodes[k].n, offset: pos - nodes[k].start }; };
    const a = at(i), b = at(i + phrase.length - 1);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset + 1);
    const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
    return { found: true, lines: tops.size };
  }, [scope, phrase]);
}

for (const mode of [{ name: '静止（?mo=off）', query: '?skip-loader&mo=off' }, { name: '通常（全動作）', query: '?skip-loader' }]) {
  test(`スマホ幅で、割れて困る3つの句が1行に収まる: ${mode.name}`, async ({ page }) => {
    await page.route(/^https:\/\//, (route) => route.abort());
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/index.html${mode.query}`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      // 全動作では、章の見出しを分割して出現させる。出現が終わるまで、各句を画面に入れて待つ。
      for (const { scope } of PHRASES) {
        await page.evaluate((s) => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector(s).scrollIntoView({ block: 'center' }); }, scope);
        await page.waitForTimeout(mode.query.includes('mo=off') ? 50 : 1700);
      }
      for (const { scope, text, minWidth } of PHRASES) {
        if (width < minWidth) continue;
        const r = await lineCount(page, scope, text);
        expect(r.found, `${mode.name} ${width}px: 「${text}」が見つかる`).toBe(true);
        expect(r.lines, `${mode.name} ${width}px: 「${text}」は1行に収まる（${r.lines}行にまたがっている）。型: 保護語に無い句が文節の切れ目で割れた（2026-10-27の採点）`).toBe(1);
      }
    }
  });
}
