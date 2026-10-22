const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

// 「Trojan Source」対策。文字の表示順を入れ替える方向制御文字や、見えない制御文字がソースに入ると、
// 画面で読むコードと実際に動くコードが食い違う。必要なときは \uXXXX の ASCII 表記で書く。
// （2026-10-22 に、エスケープを書いたつもりが生の文字として保存される事故が実際に起きた。）
const root = path.resolve(__dirname, '../..');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.local', '.wrangler', 'test-results', 'playwright-report', 'marketingskills', 'raw', 'assets', '.claude']);
const TEXT = /\.(?:js|mjs|cjs|html|css|json|jsonc|md|sh|sql|txt|xml|svg|webmanifest|py|example)$|(?:^|\/)_headers$/;

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name)); }
    else if (TEXT.test(entry.name) || TEXT.test(path.join(dir, entry.name))) yield path.join(dir, entry.name);
  }
}
const suspicious = code => code === 0x2028 || code === 0x2029 || code === 0x7f || (code >= 0x80 && code <= 0x9f)
  || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || (code < 0x20 && ![0x09, 0x0a, 0x0d].includes(code));

test('ソースに、生の制御文字・方向制御文字が入っていない', () => {
  let scanned = 0;
  const found = [];
  for (const file of walk(root)) {
    scanned++;
    const text = readFileSync(file, 'utf8');
    for (let i = 0; i < text.length; i++) {
      if (suspicious(text.charCodeAt(i))) { found.push(`${path.relative(root, file)}:${text.slice(0, i).split('\n').length} U+${text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')}`); break; }
    }
  }
  assert.ok(scanned > 40, `走査した数が少なすぎる（${scanned}件）。除外しすぎていないか`);
  assert.deepEqual(found, [], '生の制御文字・方向制御文字は \\uXXXX と書く');
});
