const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { hasRetiredPhone } = require('../retired-phone.cjs');

// 経緯（2026-12-10）: AI向けの説明ファイル llms.txt を公開直下に置いた（REQ-seo-llms-txt-2026-12）。
// 効果は確認されていない任意のファイルで、置くだけなら害は小さい。
// ただし中身が公開ページとずれると、AIが古い料金や誤った条件を案内する。
// 料金・URL・旧表記・ビルドへの組み込みを、文字列として照合して見張る。
const root = path.resolve(__dirname, '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const llms = read('llms.txt');
const ORIGIN = 'https://rairakku.com';

test('L1 llms.txt は H1 で始まり、直後に要約の引用がある', () => {
  const lines = llms.split('\n');
  assert.match(lines[0], /^# \S/, '1行目が H1 ではない');
  const next = lines.slice(1).find(line => line.trim() !== '');
  assert.match(next, /^> \S/, 'H1 の直後に要約の引用（>）が無い');
});

test('L2 料金と条件が /lp と同じ表記で、旧表記・誤表記がない', () => {
  const lp = read('lp.html');
  for (const amount of ['6,000', '8,000', '19,800']) {
    assert.ok(llms.includes(amount), `llms.txt に ${amount} 円が無い`);
    assert.ok(lp.includes(amount), `/lp に ${amount} 円が無い。llms.txt の料金と食い違っている`);
  }
  // 「直し無制限」は、5ページまで・受け付けた順・ドメイン別の条件とセットでしか言わない（LPと同じ）。
  for (const must of ['制作費0円', '税込', '5ページまで', '回数の制限がありません', '受け付けた順に対応します', '最低契約期間はありません', '独自ドメインの取得・更新料は別料金']) {
    assert.ok(llms.includes(must), `llms.txt に「${must}」が無い`);
  }
  for (const banned of ['月額0円', '一人で完結', '買い取り', '買取', 'お渡し', '月3,000円']) {
    assert.ok(!llms.includes(banned), `llms.txt に旧表記・誤表記「${banned}」がある`);
  }
  assert.ok(!hasRetiredPhone(llms), 'llms.txt に、使うのをやめた電話番号がある');
});

// 2026-12-10: 最初の版は、LPに無い言葉（予約フォーム・空き状況・ブログ）を、プランの中身として書いていた。
// 公開ページに無い事実をAIに案内させないため、プランの中身・条件の言い回しは、LPに実在する句だけにする。
// タグと空白を落として比べる（LPは句を折り返しのために細かく区切っている）。
test('L2b プランの中身と条件の言い回しは、LPにある句だけ', () => {
  const squash = html => html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, '');
  const lp = squash(read('lp.html'));
  const body = llms.replace(/\s+/g, '');
  const phrases = [
    'ホームページの全部', '予約の受付と管理', '確認メール', 'Googleカレンダー',
    '予約つきの全部', '記事の下書き月2本', '公開はお店で', '毎月の短い報告',
    '検索の順位や問い合わせの数を保証するものではありません',
    '文章・写真の差し替え、情報の追加と修正、デザインの修正・作り直しは、回数の制限がありません',
    '受け付けた順に対応します', 'サーバー代も月額に含みます',
    '会員機能、ネットショップ、6ページ目以降の追加、撮影、ロゴやチラシの制作、有料の外部サービスの利用料',
    '内容をうかがってお見積もりします',
    '解約はいつでも申し込め', '解約すると、サイトの公開と予約の受付を停止します', 'お預かりした文章・写真・ロゴ',
    'ご相談・お見積もり・簡単なご提案', '作成までは無料です', 'トップページのたたき台1案', '申し込みだけでは契約になりません',
  ];
  for (const phrase of phrases) {
    assert.ok(body.includes(phrase), `llms.txt に「${phrase}」が無い（この試験の句の一覧が古いか、言い回しを変えた）`);
    assert.ok(lp.includes(phrase), `/lp に「${phrase}」が無い。llms.txt が公開ページに無いことを案内している`);
  }
  // 最初の版が入れていた、LPに無い言葉。
  for (const invented of ['予約フォーム', '空き状況', 'ブログ', 'アクセス報告']) {
    assert.ok(!llms.includes(invented), `llms.txt に、LPに無い言葉「${invented}」がある`);
  }
});

test('L3 載せたURLはすべて公開ページを指す', async () => {
  const { collectPages } = await import('../../scripts/build-ai-files.mjs');
  const pages = collectPages(root);
  const urls = [...llms.matchAll(/\]\(([^)]*)\)/g)].map(match => match[1]);
  const allowed = new Set([ORIGIN + '/100days/', ORIGIN + '/llms-full.txt']);
  const sitemap = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  for (const url of [...sitemap, ORIGIN + '/legal', ORIGIN + '/privacy']) {
    assert.ok(url.startsWith(ORIGIN + '/'), url);
    const pathname = url.slice(ORIGIN.length);
    const file = pathname === '/' ? 'index.html' : pathname.slice(1) + '.html';
    assert.ok(existsSync(path.join(root, file)), file);
    allowed.add(url);
  }
  for (const { canonical, mdPath } of pages) {
    if (canonical.startsWith(ORIGIN + '/lab/')) allowed.add(canonical);
    allowed.add(ORIGIN + mdPath);
    assert.ok(urls.includes(ORIGIN + mdPath), mdPath);
  }
  for (const url of urls) assert.ok(allowed.has(url), '対象外のURLがある ' + url);
  for (const name of ['/', '/lp', '/about', '/services', '/works', '/legal', '/privacy', '/mozaiker',
    '/sonomama-code', '/lab/', '/lab/links/', '/100days/', '/llms-full.txt']) {
    assert.ok(urls.includes(ORIGIN + name), name);
  }
});

test('L4 build-dist.sh と local-server.mjs が llms.txt を配信対象に入れている', () => {
  const copyLine = read('scripts/build-dist.sh').split('\n').find(line => line.includes('robots.txt'));
  assert.ok(copyLine && copyLine.includes('llms.txt'), 'build-dist.sh のコピー一覧に llms.txt が無い。dist に入らず本番で404になる');
  assert.ok(read('scripts/local-server.mjs').includes("'llms.txt'"), 'local-server.mjs の配信一覧に llms.txt が無い');
});

test('L5 メールアドレスと電話番号を直書きしない', () => {
  assert.ok(!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(llms), 'メールアドレスが書いてある。連絡先は /legal に任せる');
  assert.ok(!/0\d{1,4}-\d{1,4}-\d{3,4}/.test(llms), '電話番号が書いてある。連絡先は /legal に任せる');
});
