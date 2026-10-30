// 迷惑な大量送信への備え。止めるのはメールだけで、受付（DBへの保存）は止めない。
//   1. 同じアドレスへ、自動返信を繰り返し送らせない（他人宛ての嫌がらせに使わせない）
//   2. メールの無料枠（Brevo は1日300通。1件の受付で2通）を使い切らせない
//
// 数えるのは直近24時間の受付の行（保存した今の行を含む）。受付時刻の索引で引き、
// 読む行数は notifyPerDay + 1 件で頭打ちにする（荒らされても、読む量が増えない）。
// 判断に失敗したら、これまでどおり両方送る（守りの失敗で、通常の返信を止めない）。

export const LIMITS = Object.freeze({
  windowHours: 24,
  autoReplyPerAddress: 1, // 同じアドレスへの自動返信は、24時間に1通まで（通知は送る）
  autoReplyPerDay: 40, // 24時間の受付がこれを超えたら、自動返信を止める
  notifyPerDay: 120, // 24時間の受付がこれを超えたら、運営者への通知も止める（行はDBに残る）
});

export const SEND_ALL = Object.freeze({ notify: true, autoReply: true, reasons: Object.freeze([]) });

const windowStart = (now, limits) => new Date(now.getTime() - limits.windowHours * 3_600_000).toISOString();

/** rows は { id, received_at, email }。今の行（submission）を含んでよい。 */
export function planMail(rows, submission, now = new Date(), limits = LIMITS) {
  const start = windowStart(now, limits);
  const recent = rows.filter(row => row.received_at >= start);
  const email = String(submission.contact.email).toLowerCase();
  const sameAddress = recent.filter(row => row.id !== submission.id && row.email === email).length;
  const reasons = [];
  let notify = true;
  let autoReply = true;
  if (recent.length > limits.notifyPerDay) { notify = false; autoReply = false; reasons.push('daily_limit'); }
  else if (recent.length > limits.autoReplyPerDay) { autoReply = false; reasons.push('daily_limit'); }
  if (autoReply && sameAddress >= limits.autoReplyPerAddress) { autoReply = false; reasons.push('same_address'); }
  return { notify, autoReply, reasons };
}

// 受付時刻の索引（migrations/001）で、新しい順に先頭から読む。
export const RECENT_SQL = `SELECT id, received_at, lower(json_extract(payload_json, '$.contact.email')) AS email
  FROM contact_submissions WHERE received_at >= ? ORDER BY received_at DESC LIMIT ?`;

export async function recentRows(client, now = new Date(), limits = LIMITS) {
  const [result] = await client.batch([{ sql: RECENT_SQL, args: [windowStart(now, limits), limits.notifyPerDay + 1] }], 'read');
  return result.rows.map(row => ({ id: row.id, received_at: row.received_at, email: row.email }));
}

export async function planMailFor(client, submission, now = new Date(), limits = LIMITS) {
  try { return planMail(await recentRows(client, now, limits), submission, now, limits); }
  catch {
    // 宛先・本文・SDKの例外詳細は出さない。
    console.error(JSON.stringify({ event: 'mail_guard_failed' }));
    return SEND_ALL;
  }
}
