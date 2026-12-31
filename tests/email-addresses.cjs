// メールアドレスの検査に使う見本。単体（contact-data.js）と、実際のブラウザの標準の検査の両方に、同じ一覧をかける。
// ドメインは予約済みの .invalid など、届かないものだけを使う。
const accepted = [
  'taro@example.invalid', 'taro.yamada@example.invalid', 'taro_yamada-2@example.invalid', 'TARO@Example.INVALID', '1234567890@example.invalid', 'a@b.invalid',
  'taro+shop@example.invalid', "o'brien@example.invalid", '!#$%&*/=?^`{|}~@example.invalid', // 記号（+ の振り分け用など）
  'taro..yamada@mobile.example.invalid', 'taro.@mobile.example.invalid', '.taro@mobile.example.invalid', // 昔の携帯電話のアドレス
  'info@my-shop.co.example.invalid', 'info@3-peaks.example.invalid', 'info@a.b.c.d.example.invalid', 'info@xn--eckwd4c7c.xn--zckzah', // 日本語ドメインの、英数字での書き方
  'a@' + 'b'.repeat(63) + '.invalid', 'l'.repeat(64) + '@' + ('d'.repeat(59) + '.').repeat(3) + 'invalid',
];
accepted.push('x'.repeat(254 - '@example.invalid'.length) + '@example.invalid'); // 上限の254字
const rejected = [
  'name@example..invalid', 'name@example.invalid.', 'name@.example.invalid', // ドメインの「.」の書き間違い
  'name@example.invalid、', 'name@example.invalid。', 'name@example.invalid,', 'name@example,invalid', 'name@example.invalid>', '<name@example.invalid>', // 前後に付いた記号
  'name', 'name@', '@example.invalid', 'name.example.invalid', 'name@@example.invalid', 'name@example@example.invalid',
  'na me@example.invalid', 'name@exam ple.invalid', 'name@exam_ple.invalid', 'name@-example.invalid', 'name@example-.invalid', 'a@' + 'b'.repeat(64) + '.invalid',
  'ｎａｍｅ@example.invalid', '山田@example.invalid', 'name＠example.invalid', 'name@example．invalid', // 全角
];
// ブラウザの標準は通すが、このサイトでは止める（返信が届かない書きかけ）。
const stricter = ['name@example'];
module.exports = { accepted, rejected, stricter };
