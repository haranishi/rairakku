const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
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
const SKIP = new Set(['node_modules', 'dist', '.git', '.local', 'test-results', 'tests', 'requirements', '.env']);
function files(dir) {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
    if (SKIP.has(e.name)) return [];
    const rel = path.join(dir, e.name);
    return e.isDirectory() ? files(rel) : /\.(html|js|mjs|json|webmanifest|xml|txt)$/.test(e.name) ? [rel] : [];
  });
}
test('S1: 使うのをやめた電話番号が、公開するファイルのどこにも無い', () => {
  const found = files('.').filter(f => /9291[-‐‑\s]?5503/.test(read(f)));
  assert.deepEqual(found, []);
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
