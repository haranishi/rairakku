// Brevoの送信APIで、受付の通知と自動返信を送る。
//
// 設計の前提: メールは保存の「おまけ」であって、受付の成否を左右しない。
// 送信に失敗しても受付は成立させ、DBの行を唯一の正とする。逆に、送れなかった
// ことに誰も気づけないと運用が壊れるので、失敗は必ずログに残す（本文・連絡先は
// 出さない）。
//
// 送るのは新規保存のときだけ。同じ受付IDの再送で二重に届かないようにする。

const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

// 3つ揃ったときだけメールを有効にする。1つでも欠けたら黙って送らない
// （ローカル・Previewで本番の宛先へ飛ばさないため）。
export function mailConfiguration(env) {
  const from = (env.CONTACT_NOTIFY_FROM || '').trim();
  const to = (env.CONTACT_NOTIFY_TO || '').trim();
  if (!env.BREVO_API_KEY || !EMAIL.test(from) || !EMAIL.test(to)) return null;
  return { key: env.BREVO_API_KEY, from, to };
}

// 入力欄に自由に書ける文字列（お名前・会社名・URL・電話・補足）は、運営者への通知にだけ載せる。
// 自動返信にも載せると、フォームが「任意の宛先へ、任意の文章を、Lilacの名前で送る」中継になってしまう
// （宛先も入力欄に書けるため）。お名前も同じ。50文字あれば誘導文とURLを書けるので、挨拶にも宛名にも使わない。
// メールアドレスも同じ（victim+好きな文字@gmail.com のように、宛先の中に文字を仕込める）。受信者は自分のアドレスを知っている。
// 自動返信に残るのは、選択肢で決まる内容・サーバーが決めた提案・受付番号だけ。
function lines(submission, { freeText }) {
  const c = submission.contact;
  const optional = [
    ...(freeText ? [['会社・お店の名前', c.company], ['現在のサイトURL', c.url], ['電話番号', c.phone]] : []),
    ['ご相談の地域', c.area], ['Lilacを知ったきっかけ', c.referral],
  ].filter(([, value]) => value);
  return [
    `受付番号: ${submission.id}`,
    ...(submission.form === 'quick' ? ['入口: かんたん相談（短いフォーム）'] : []),
    '',
    ...(freeText ? [`お名前: ${c.name}`, `メールアドレス: ${c.email}`] : []),
    ...optional.map(([label, value]) => `${label}: ${value}`),
    // お店のリンクも自由に書ける文字列なので、運営者への通知にだけ載せる（自動返信には載せない）。
    ...(freeText && c.links ? ['お店のリンク:', ...c.links.split('\n').map(link => `  ${link}`)] : []),
    '',
    `相談のテーマ: ${submission.theme}`,
    `提案した内容: ${submission.recommendation.name}（${submission.recommendation.plan} / ${submission.recommendation.price} / ${submission.recommendation.period}）`,
    '',
    submission.form === 'quick' ? '— ご入力の内容 —' : '— 相談メモ —',
    ...Object.entries(submission.memo).map(([label, value]) => `${label}: ${value}`),
    ...(freeText && c.notes ? ['', '— 補足 —', c.notes] : []),
  ].join('\n');
}

// Brevoは message.headers に空オブジェクトを渡すと400を返す。使わない項目は
// キーごと省く。
function notification(config, submission) {
  return {
    sender: { name: 'Lilac お問い合わせ', email: config.from },
    to: [{ email: config.to }],
    replyTo: { email: submission.contact.email, name: submission.contact.name },
    subject: `【相談】${submission.contact.name} 様 / ${submission.recommendation.plan} / ${submission.theme}`,
    textContent: `サイトのフォームから相談が届きました。\n\n${lines(submission, { freeText: true })}\n\nこのメールに返信すると、相談者へ直接返信できます。\n`,
  };
}

function autoReply(config, submission) {
  return {
    sender: { name: 'Lilac（ライラック）', email: config.from },
    // 宛先の表示名（To: "○○" <...>）も受信ソフトに表示される文字列なので、お名前は付けない。
    to: [{ email: submission.contact.email }],
    replyTo: { email: config.to, name: 'Lilac（ライラック）' },
    subject: `ご相談を受け付けました（受付番号 ${submission.id}）｜Lilac`,
    textContent: [
      'ご相談ありがとうございます。以下の内容で受け付けました。',
      '担当の西原より、2営業日以内にこのメールへ返信します。',
      'この時点では予約・契約は確定していません。',
      '',
      lines(submission, { freeText: false }),
      '',
      '※ お名前や補足、URLなどの自由記述は、このメールには載せていません。担当者が直接確認します。',
      '',
      'お心当たりがない場合は、お手数ですがこのメールを破棄してください。',
      '',
      'Lilac（ライラック） 西原一輝',
      'https://rairakku.com',
    ].join('\n'),
  };
}

async function send(config, message, fetcher) {
  const response = await fetcher(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', accept: 'application/json', 'api-key': config.key },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('mail_rejected');
}

// 通知と自動返信は独立して送る。片方が落ちても、もう片方は届かせる。
// 例外は外へ投げない（受付は成立済みのため）。返り値は検証用。
export async function notifySubmission(config, submission, fetcher = fetch) {
  const results = await Promise.allSettled([
    send(config, notification(config, submission), fetcher),
    send(config, autoReply(config, submission), fetcher),
  ]);
  const failed = ['notify', 'auto_reply'].filter((_, index) => results[index].status === 'rejected');
  // 宛先・本文・SDKの例外詳細は出さない。どちらが落ちたかだけ残す。
  if (failed.length) console.error(JSON.stringify({ event: 'notify_failed', parts: failed }));
  return { sent: ['notify', 'auto_reply'].filter(part => !failed.includes(part)), failed };
}
