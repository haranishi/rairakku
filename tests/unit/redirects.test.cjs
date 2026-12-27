const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

// 短い住所の転送（cloudflare/_redirects）。TikTok は自己紹介のリンクが押せないので、
// 手で打つ rairakku.com/tt を、流入元の目印つきの /lp へ送る。
const root = path.resolve(__dirname, '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');

test('/tt は TikTok の目印つきの /lp へ一時転送する', () => {
  const rules = new Map(read('cloudflare/_redirects').split('\n')
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'))
    .map(line => line.split(/\s+/)).map(([from, ...rest]) => [from, rest]));
  const expected = ['/lp?utm_source=tiktok&utm_medium=social&utm_campaign=profile', '302'];
  for (const from of ['/tt', '/tt/']) assert.deepEqual(rules.get(from), expected, from);
});

test('公開するファイルに転送の設定を入れる', () => {
  assert.match(read('scripts/build-dist.sh'), /^cp cloudflare\/_redirects dist\/_redirects$/m);
});
