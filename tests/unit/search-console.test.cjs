const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
// Search Console の所有権の確認は、トップページの <head> にあるメタタグで保つ（2026-10-30・URLプレフィックス https://rairakku.com/）。
// 消すと確認が外れ、検索パフォーマンスやサイトマップの情報が見えなくなる。値は公開されるもので、秘密ではない。
const TOKEN = 'fR3uKQe8svPHmpwvZlM-4leokLnl2bMmtjtHSgtrP4A';
test('トップページの head に、Search Console の所有権確認のメタタグが1つだけある', async () => {
  const { parse } = await import('parse5');
  const tree = parse(readFileSync(path.join(root, 'index.html'), 'utf8'));
  const walk = (n, f, out = []) => { if (f(n)) out.push(n); for (const c of n.childNodes || []) walk(c, f, out); return out; };
  const attr = (n, k) => n.attrs?.find(a => a.name === k)?.value;
  const head = walk(tree, n => n.tagName === 'head')[0];
  const tags = walk(head, n => n.tagName === 'meta' && attr(n, 'name') === 'google-site-verification');
  assert.equal(tags.length, 1);
  assert.equal(attr(tags[0], 'content'), TOKEN);
  assert.equal(walk(tree, n => n.tagName === 'meta' && attr(n, 'name') === 'google-site-verification').length, 1, 'body など head の外に重複が無い');
});
