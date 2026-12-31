// 使うのをやめた電話番号が残っていないかを調べる部品（テストではない）。llms-txt・seo-local の試験が使う。
// リポジトリは公開なので、番号そのものは書かず、下8桁のハッシュと比べる。
// （8桁なので総当たりで戻せる。秘密を守る仕組みではなく、番号が検索やコピーで広まらないようにする置き方。）
const { createHash } = require('node:crypto');

const hashOf = digits => createHash('sha256').update(`rairakku/retired-phone/${digits}`).digest('hex');
const RETIRED = '4def2a3ff4be705168a82dd2073ebe2e3ad20d7844cc63825911458664dc18d1';

// 4桁＋4桁の並びを、重なりも含めて全部拾う。間の記号（ハイフン類・空白・点・かっこ）や、全角・国番号の形が違っても同じ番号と見る。
const PAIRS = /(?=(\d{4})[\s\p{Pd}\p{Cf}−ー.・()]{0,3}(\d{4}))/gu;

function hasRetiredPhone(text, retired = RETIRED) {
  const seen = new Set();
  for (const [, head, tail] of text.normalize('NFKC').matchAll(PAIRS)) seen.add(head + tail);
  return [...seen].some(digits => hashOf(digits) === retired);
}

module.exports = { hasRetiredPhone, hashOf };
