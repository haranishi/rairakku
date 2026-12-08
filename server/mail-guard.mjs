// 日ごとの上限は、受付時刻の索引を使って直近24時間の保存済みの相談から判断する。
export const LIMITS = Object.freeze({
  windowHours: 24,
  autoReplyPerAddress: 1,
  autoReplyPerDay: 40,
  notifyPerDay: 120,
  sourcePerHour: 3,
  summaryIntervalHours: 6,
});

export const NOTIFY_ONLY = Object.freeze({ notify: true, autoReply: false, reasons: Object.freeze(['guard_unavailable']) });

export function guardLimits(env) {
  // 件数をそのままSQLの読み取り上限に使うため、設定ミスでも読みすぎないようにする。
  function setting(key, fallback, min = 0, max = 1000) {
    const value = Number(env[key]);
    return /^\d+$/.test(env[key]) && value >= min && value <= max ? value : fallback;
  }
  return {
    ...LIMITS,
    autoReplyPerAddress: setting('CONTACT_AUTO_REPLY_PER_ADDRESS', LIMITS.autoReplyPerAddress),
    autoReplyPerDay: setting('CONTACT_AUTO_REPLY_PER_DAY', LIMITS.autoReplyPerDay),
    notifyPerDay: setting('CONTACT_NOTIFY_PER_DAY', LIMITS.notifyPerDay),
    sourcePerHour: setting('CONTACT_SOURCE_PER_HOUR', LIMITS.sourcePerHour, 1),
    summaryIntervalHours: setting('CONTACT_SUMMARY_INTERVAL_HOURS', LIMITS.summaryIntervalHours, 1, 168),
  };
}

const hoursBefore = (now, hours) => new Date(now.getTime() - hours * 3_600_000).toISOString();

function addressKey(email) {
  const [local, domain] = email.trim().toLowerCase().split('@');
  const base = local.split('+', 1)[0];
  if (domain === 'gmail.com' || domain === 'googlemail.com') return base.replaceAll('.', '') + '@gmail.com';
  return base + '@' + domain;
}

export function planMail(rows, submission, now = new Date(), limits = LIMITS) {
  const start = hoursBefore(now, limits.windowHours);
  const recent = rows.filter(row => row.received_at >= start);
  if (recent.length > limits.notifyPerDay) return { notify: false, autoReply: false, reasons: ['daily_limit'] };
  if (submission.answers?.purpose === 3) return { notify: true, autoReply: false, reasons: ['sales'] };
  if (recent.length > limits.autoReplyPerDay) return { notify: true, autoReply: false, reasons: ['daily_limit'] };
  const key = addressKey(submission.contact.email);
  const same = recent.filter(row => row.id !== submission.id && addressKey(row.email) === key);
  if (same.length >= limits.autoReplyPerAddress) return { notify: true, autoReply: false, reasons: ['same_address'] };
  return { notify: true, autoReply: true, reasons: [] };
}

// 主DBで今回のINSERTまでを数える。別の受付が先にメール判定へ進んでも、保存順で枠を割り当てる。
export const RECENT_SQL = `SELECT id, received_at, lower(json_extract(payload_json, '$.contact.email')) AS email
  FROM contact_submissions WHERE received_at >= ? AND rowid <= (SELECT rowid FROM contact_submissions WHERE id = ?)
  ORDER BY received_at DESC LIMIT ?`;

export async function recentRows(client, submission, now = new Date(), limits = LIMITS) {
  const [result] = await client.batch([{ sql: RECENT_SQL, args: [hoursBefore(now, limits.windowHours), submission.id, limits.notifyPerDay + 1] }], 'write');
  return result.rows;
}

// 集計の送信権を主DBで予約する。複数のFunctionsが同時に判断しても同じ時間帯に重ねて送らない。
async function claimSummary(client, submission, now, limits) {
  const [, counts] = await client.batch([{
    sql: `UPDATE contact_submissions SET payload_json = json_set(payload_json, '$._notice',
        CASE WHEN EXISTS (SELECT 1 FROM contact_submissions WHERE received_at > ?
          AND json_extract(payload_json, '$._notice') = 'summary') THEN 'suppressed' ELSE 'summary' END)
      WHERE id = ? AND json_extract(payload_json, '$._notice') IS NULL`,
    args: [hoursBefore(now, limits.summaryIntervalHours), submission.id],
  }, {
    // 予約した行があるときだけ日次の実数を集計する。集計に失敗したら予約もロールバックする。
    sql: `SELECT COUNT(*) AS received, COUNT(json_extract(r.payload_json, '$._notice')) AS suppressed
      FROM contact_submissions AS claim CROSS JOIN contact_submissions AS r
      WHERE claim.id = ? AND changes() = 1 AND json_extract(claim.payload_json, '$._notice') = 'summary'
        AND r.received_at >= ? HAVING COUNT(*) > 0`,
    args: [submission.id, hoursBefore(now, limits.windowHours)],
  }], 'write');
  return counts.rows[0];
}

export async function planMailFor(client, submission, now = new Date(), limits = LIMITS) {
  try {
    const rows = await recentRows(client, submission, now, limits);
    if (rows.length <= limits.notifyPerDay && !rows.some(row => row.id === submission.id)) throw new Error('missing_receipt');
    const plan = planMail(rows, submission, now, limits);
    if (!plan.notify) plan.summary = await claimSummary(client, submission, now, limits);
    return plan;
  } catch {
    console.error(JSON.stringify({ event: 'mail_guard_failed' }));
    return NOTIFY_ONLY;
  }
}
