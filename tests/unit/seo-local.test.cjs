const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { hasRetiredPhone, hashOf } = require('../retired-phone.cjs');
const root = path.resolve(__dirname, '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');
const attr = (n, key) => n.attrs?.find(a => a.name === key)?.value;
const all = (n, check) => [...(check(n) ? [n] : []), ...(n.childNodes || []).flatMap(c => all(c, check))];
const text = n => n.nodeName === '#text' ? n.value : (n.childNodes || []).map(text).join('');
const norm = n => text(n).replace(/\s+/g, '');
let home, lp;
before(async () => { const { parse } = await import('parse5'); home = parse(read('index.html')); lp = parse(read('lp.html')); });

// なぜ必要か: 事業の電話番号を差し替えた PR #47 で、トップの構造化データだけ国番号の形（+81-70-…）が残り、
// 2026-11-29 の検索対策の点検で見つかった。表記の形（ハイフン・国番号）を変えても拾えるように、末尾の並びで調べる。
// リポジトリも公開しているので、配信するファイルだけでなく、試験や説明書も対象にする（番号は試験にも平文で書かない）。
const SKIP = new Set(['node_modules', 'dist', '.git', '.local', '.wrangler', 'test-results', 'playwright-report', 'requirements']);
const TEXT = /\.(html|js|mjs|cjs|json|jsonc|webmanifest|xml|txt|md|css|svg|sh|py|sql|yml|example)$|^_(headers|redirects)$/;
function files(dir) {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
    if (SKIP.has(e.name)) return [];
    const rel = path.join(dir, e.name);
    return e.isDirectory() ? files(rel) : TEXT.test(e.name) ? [rel] : [];
  });
}
test('S1: 使うのをやめた電話番号が、公開するファイルとリポジトリのどこにも無い', () => {
  const scanned = files('.');
  for (const must of ['index.html', 'llms.txt', 'README.md', 'tests/unit/seo-local.test.cjs', 'server/contact.mjs']) assert.ok(scanned.includes(path.normalize(must)), must);
  assert.deepEqual(scanned.filter(f => hasRetiredPhone(read(f))), []);
});
test('S1b: 電話番号の検査は、表記の形を変えても拾い、ほかの番号は拾わない（架空の番号で確かめる）', () => {
  const retired = hashOf('00001234');
  for (const text of ['080-0000-1234', '08000001234', '+81-80-0000-1234', 'tel:+818000001234', '+81 80 0000 1234', '080(0000)1234', '080.0000.1234',
    '080\u20100000\u20111234', '080\u20130000\u20131234', '080\u22120000\u22121234', '080\u00a00000\u00a01234', '０８０－００００－１２３４', '番号は0000 - 1234です']) {
    assert.ok(hasRetiredPhone(text, retired), `見逃した: ${text}`);
  }
  for (const text of ['080-8477-7876', '+81-80-8477-7876', '0000-1235', '1234-0000', '000-1234', '0000円と1234円', '']) {
    assert.ok(!hasRetiredPhone(text, retired), `まちがって拾った: ${text}`);
  }
  assert.ok(!hasRetiredPhone('080-8477-7876 / +81-80-8477-7876'), '今の番号は対象外');
});
test('S2: トップの構造化データの電話番号は事業用の番号', () => {
  const data = all(home, n => n.tagName === 'script' && attr(n, 'type') === 'application/ld+json')
    .map(n => JSON.parse(n.childNodes.map(c => c.value || '').join('')));
  const business = data.find(d => d['@type'] === 'ProfessionalService');
  assert.equal(business.telephone, '+81-80-8477-7876');
});
test('S3: トップの本文から、ホームページ制作の案内ページへ説明つきのリンクがある', () => {
  const links = all(home, n => n.tagName === 'a' && attr(n, 'href') === 'lp.html').map(norm);
  assert.ok(links.some(t => t.includes('秋田のホームページ制作')), JSON.stringify(links));
});
test('S4: 案内ページのH1は1つで「ホームページ制作」を含み、本文・FAQ・フッターに地域の案内を残す', () => {
  const h1 = all(lp, n => n.tagName === 'h1');
  assert.equal(h1.length, 1);
  assert.match(norm(h1[0]), /ホームページ制作/);
  assert.doesNotMatch(norm(h1[0]), /^秋田/);
  const body = norm(all(lp, n => n.tagName === 'body')[0]);
  assert.ok(body.includes('秋田県内'));
  assert.ok(body.includes('秋田県由利本荘市'));
});
