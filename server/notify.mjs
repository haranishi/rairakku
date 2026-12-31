// Brevoの送信APIで、受付の通知と自動返信を送る。
//
// 設計の前提: メールは保存の「おまけ」であって、受付の成否を左右しない。
// 送信に失敗しても受付は成立させ、DBの行を唯一の正とする。逆に、送れなかった
// ことに誰も気づけないと運用が壊れるので、失敗は必ずログに残す（本文・連絡先は
// 出さない）。
//
// 送るのは新規保存のときだけ。同じ受付IDの再送で二重に届かないようにする。

import { NOTIFY_ONLY } from './mail-guard.mjs';

const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

const TIMEOUT_MS = 5000;
const RETRY_PAUSE_MS = 1000;

const address = value => (value || '').trim();

// 欠けている、または形が不正なメール設定の名前。受け付けたのに送れないとき、
// contact.mjs がこの名前だけをログに残す（値は出さない）。
export function missingMailSettings(env) {
  return [
    ['CONTACT_NOTIFY_FROM', EMAIL.test(address(env.CONTACT_NOTIFY_FROM))],
    ['CONTACT_NOTIFY_TO', EMAIL.test(address(env.CONTACT_NOTIFY_TO))],
    ['BREVO_API_KEY', !!env.BREVO_API_KEY],
  ].filter(([, valid]) => !valid).map(([name]) => name);
}

// 3つ揃ったときだけメールを有効にする。1つでも欠けたら送らない
// （ローカル・Previewで本番の宛先へ飛ばさないため）。
export function mailConfiguration(env) {
  if (missingMailSettings(env).length) return null;
  return { key: env.BREVO_API_KEY, from: address(env.CONTACT_NOTIFY_FROM), to: address(env.CONTACT_NOTIFY_TO) };
}

// 入力欄に自由に書ける文字列（お名前・会社名・URL・電話・補足）は、運営者への通知にだけ載せる。
// 自動返信にも載せると、フォームが「任意の宛先へ、任意の文章を、Lilacの名前で送る」中継になってしまう
// （宛先も入力欄に書けるため）。お名前も同じ。50文字あれば誘導文とURLを書けるので、挨拶にも宛名にも使わない。
// メールアドレスも同じ（victim+好きな文字@gmail.com のように、宛先の中に文字を仕込める）。受信者は自分のアドレスを知っている。
// 自動返信に残るのは、選択肢で決まる内容・サーバーが決めた提案・受付番号だけ。
function purposeKey(submission) {
  return ['consult', 'estimate', 'online', 'sales'][submission.answers?.purpose] || 'consult';
}

function lines(submission, { freeText }) {
  const c = submission.contact;
  const purpose = purposeKey(submission);
  if (purpose === 'sales') {
    return [
      `受付番号: ${submission.id}`,
      '入口: かんたん相談（短いフォーム）',
      '',
      ...(freeText ? [`会社名: ${c.company}`, `お名前: ${c.name}`, `メールアドレス: ${c.email}`] : []),
      ...(freeText && c.links ? ['サービス資料・サイトのURL:', ...c.links.split('\n').map(link => `  ${link}`)] : []),
      '',
      '— ご入力の内容 —',
      ...Object.entries(submission.memo).map(([label, value]) => `${label}: ${value}`),
      ...(freeText && c.notes ? ['', '— ご提案の内容 —', c.notes] : []),
    ].join('\n');
  }
  const optional = [
    ...(freeText ? [['会社・お店の名前', c.company], ['現在のサイトURL', c.url], ['電話番号', c.phone], ['ご希望の日時', c.slots]] : []),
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

function notification(config, submission) {
  const purpose = purposeKey(submission);
  const subjects = {
    consult: `【相談】${submission.contact.name} 様 / ${submission.recommendation.plan} / ${submission.theme}`,
    estimate: `【見積もり】${submission.contact.name} 様 / ${submission.recommendation.plan} / ${submission.theme}`,
    online: `【オンライン相談】${submission.contact.name} 様 / ${submission.recommendation.plan} / ${submission.theme}`,
    sales: `【営業】${submission.contact.company}（${submission.contact.name} 様）`,
  };
  const openings = {
    consult: 'サイトのフォームから相談が届きました。',
    estimate: 'サイトのフォームから見積もり依頼が届きました。',
    online: 'サイトのフォームからオンライン相談の申し込みが届きました。',
    sales: 'サイトのフォームから営業・ご提案のご連絡が届きました（自動返信は送っていません）。',
  };
  const closing = purpose === 'sales'
    ? 'このメールに返信すると、先方へ直接返信できます（返信は必要な場合だけで構いません）。'
    : 'このメールに返信すると、相談者へ直接返信できます。';
  return {
    sender: { name: 'Lilac お問い合わせ', email: config.from },
    to: [{ email: config.to }],
    replyTo: { email: submission.contact.email, name: submission.contact.name },
    subject: subjects[purpose],
    textContent: `${openings[purpose]}\n\n${lines(submission, { freeText: true })}\n\n${closing}\n`,
  };
}

function summaryNotification(config, counts) {
  return {
    sender: { name: 'Lilac お問い合わせ', email: config.from },
    to: [{ email: config.to }],
    subject: '【相談】問い合わせの個別通知が上限に達しました',
    textContent: `直近24時間の受付は${counts.received}件です。うち${counts.suppressed}件の個別通知を省略しました。\n保存済みの問い合わせをご確認ください。\n`,
  };
}

function autoReply(config, submission) {
  const purpose = purposeKey(submission);
  const subjects = {
    consult: `ご相談を受け付けました（受付番号 ${submission.id}）｜Lilac`,
    estimate: `見積もりのご依頼を受け付けました（受付番号 ${submission.id}）｜Lilac`,
    online: `オンライン相談のお申し込みを受け付けました（受付番号 ${submission.id}）｜Lilac`,
  };
  const openings = {
    consult: 'ご相談ありがとうございます。以下の内容で受け付けました。',
    estimate: '見積もりのご依頼ありがとうございます。以下の内容で受け付けました。',
    online: 'オンライン相談のお申し込みありがとうございます。以下の内容で受け付けました。',
  };
  return {
    sender: { name: 'Lilac（ライラック）', email: config.from },
    // 宛先の表示名（To: "○○" <...>）も受信ソフトに表示される文字列なので、お名前は付けない。
    to: [{ email: submission.contact.email }],
    replyTo: { email: config.to, name: 'Lilac（ライラック）' },
    subject: subjects[purpose] || subjects.consult,
    textContent: [
      openings[purpose] || openings.consult,
      '担当の西原より、2営業日以内にこのメールへ返信します。',
      ...(purpose === 'online' ? ['オンライン相談の日程は、ご希望の日時をもとに、メールで調整します。'] : []),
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

// 時間切れ・429・5xx のときだけ、1回やり直す。ほかの4xx（鍵や宛先の誤り）は、やり直しても変わらない。
// 時間切れと5xxには、Brevoが受け取ったのに応答だけ失われた場合が混ざる。1通ごとに決めた idempotencyKey を
// やり直しでも同じ値で送り、二重に届かないようにする（チャット通知の client_id と同じ考え方）。
// Brevoは message.headers に空オブジェクトを渡すと400を返す。headers に入れるのはこの鍵だけにする。
async function send(config, message, fetcher) {
  const body = JSON.stringify({ ...message, headers: { idempotencyKey: crypto.randomUUID() } });
  for (let retried = false; ; retried = true) {
    let response;
    try {
      response = await fetcher(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', accept: 'application/json', 'api-key': config.key },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (retried || !['TimeoutError', 'AbortError'].includes(error?.name)) throw error;
      continue;
    }
    await response.body?.cancel().catch(() => {});
    if (response.ok) return;
    if (retried || (response.status !== 429 && response.status < 500)) throw new Error('mail_rejected');
    await new Promise(resolve => setTimeout(resolve, RETRY_PAUSE_MS));
  }
}

// 通知と自動返信は独立して送る。片方が落ちても、もう片方は届かせる。
// plan（mail-guard.mjs）で止めた分は送らない。止めたことだけをログに残す。
// 例外は外へ投げない（受付は成立済みのため）。返り値は検証用。
export async function notifySubmission(config, submission, fetcher = fetch, plan = NOTIFY_ONLY) {
  const sales = purposeKey(submission) === 'sales';
  const parts = [
    ['notify', plan.notify, () => notification(config, submission)],
    ['auto_reply', plan.autoReply && !sales, () => autoReply(config, submission)],
  ];
  if (plan.summary) parts.push(['summary', true, () => summaryNotification(config, plan.summary)]);
  const active = parts.filter(([, enabled]) => enabled);
  const skipped = parts.filter(([, enabled]) => !enabled).map(([name]) => name);
  // 宛先・本文は出さない。何を、なぜ止めたかだけ残す。
  if (skipped.length) console.warn(JSON.stringify({ event: 'mail_limited', skipped, reasons: plan.reasons }));
  const results = await Promise.allSettled(active.map(([, , build]) => send(config, build(), fetcher)));
  const failed = active.filter((_, index) => results[index].status === 'rejected').map(([name]) => name);
  // 宛先・本文・SDKの例外詳細は出さない。どちらが落ちたかだけ残す。
  if (failed.length) console.error(JSON.stringify({ event: 'notify_failed', parts: failed }));
  return { sent: active.map(([name]) => name).filter(name => !failed.includes(name)), failed, skipped };
}
