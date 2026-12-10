const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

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
  for (const must of ['制作費0円', '税込', '最低契約期間はありません', '回数に制限がありません', '独自ドメインの取得・更新料は別料金']) {
    assert.ok(llms.includes(must), `llms.txt に「${must}」が無い`);
  }
  for (const banned of ['月額0円', '一人で完結', '買い取り', '買取', 'お渡し', '月3,000円', '070-9291-5503']) {
    assert.ok(!llms.includes(banned), `llms.txt に旧表記・誤表記「${banned}」がある`);
  }
});

test('L3 載せたURLはすべて公開ページを指す', () => {
  const urls = [...llms.matchAll(/\]\((https?:[^)\s]+)\)/g)].map(match => match[1]);
  assert.ok(urls.length >= 5, 'リンクが少なすぎる');
  const sitemap = read('sitemap.xml');
  for (const url of urls) {
    assert.ok(url.startsWith(`${ORIGIN}/`), `正式なオリジン以外のURLがある: ${url}`);
    const pathname = url.slice(ORIGIN.length);
    const file = pathname === '/' ? 'index.html' : `${pathname.slice(1)}.html`;
    assert.ok(existsSync(path.join(root, file)), `${url} に対応するファイル ${file} が無い`);
    if (!['/legal', '/privacy'].includes(pathname)) {
      assert.ok(sitemap.includes(`<loc>${url}</loc>`), `${url} が sitemap.xml に無い（非公開のページを案内していないか）`);
    }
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
