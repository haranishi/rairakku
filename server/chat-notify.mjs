// 問い合わせをチャットへ知らせる。受付の成否とは独立で、失敗しても例外は出さない。
// 既定の本文は概要だけ。名前や連絡先は CHAT_NOTIFY_DETAIL=full のときだけ載せる。
// 秘密・URL・本文はログに出さない。

const URL_LIMIT = 2048;
const TOKEN_LIMIT = 200;
const FIELD_LIMIT = 500;
const NOTES_LIMIT = 600;
const MESSAGE_LIMIT = 3500;
const RETRY_CAP_MS = 1000;
// バッククォート、制御文字、文字の表示順を入れ替える方向制御文字。
const DROP = /[`\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
// 改行・タブ・行区切り文字は、消さずに空白1つへ。複数のリンクが連結されず、行の偽装もできない。
const SEPARATORS = /[\r\n\t\u0085\u2028\u2029]+/g;
const FOOTER = '詳細は通知メールで確認してください。';
const OMITTED = '…（長いため一部を省略しました）';

function webhookUrl(raw) {
  const value = (raw || '').trim();
  if (!value.startsWith('https://') || value.length > URL_LIMIT) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !url.hostname) return null;
    return value;
  } catch { return null; }
}

function tokenValue(raw) {
  const token = (raw || '').trim();
  if (!token) return '';
  if (token.length > TOKEN_LIMIT || !/^[\x21-\x7e]+$/.test(token)) return null;
  return token;
}

// URLが妥当なときだけ設定を返す。種類を省略したら、トークンがあれば rill、無ければ slack。
export function chatConfiguration(env) {
  try {
    const url = webhookUrl(env?.CHAT_WEBHOOK_URL);
    if (!url) return null;
    const token = tokenValue(env.CHAT_WEBHOOK_TOKEN);
    const requested = (env.CHAT_WEBHOOK_KIND || '').trim();
    let kind;
    if (!requested) {
      if (token === null) return null;
      kind = token ? 'rill' : 'slack';
    } else if (requested === 'slack') kind = 'slack';
    else if (requested === 'rill') {
      if (!token) return null;
      kind = 'rill';
    } else return null;
    const detail = (env.CHAT_NOTIFY_DETAIL || '').trim();
    if (detail && detail !== 'summary' && detail !== 'full') return null;
    const config = { url, kind, detail: detail === 'full' ? 'full' : 'summary' };
    if (kind === 'rill') config.token = token;
    return config;
  } catch { return null; }
}

function escapeSlack(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function plain(value, slack) {
  const text = String(value ?? '');
  return slack ? escapeSlack(text) : text;
}

function cut(text, limit) {
  if (text.length <= limit) return text;
  let end = limit;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end) + '…';
}

// 自由記述はコードスパンに入れる。バッククォートと制御文字を先に除き、slack は & < > を逃がす。
function codeSpan(value, { slack, limit }) {
  const cleaned = cut(String(value ?? '').replace(SEPARATORS, ' ').replace(DROP, '').trim(), limit);
  return '`' + (slack ? escapeSlack(cleaned) : cleaned) + '`';
}

function bold(kind, text) {
  return kind === 'slack' ? `*${text}*` : `**${text}**`;
}

const FREE_TEXT = [
  ['お名前', 'name', FIELD_LIMIT],
  ['メールアドレス', 'email', FIELD_LIMIT],
  ['電話番号', 'phone', FIELD_LIMIT],
  ['会社・お店の名前', 'company', FIELD_LIMIT],
  ['現在のサイトURL', 'url', FIELD_LIMIT],
  ['ご相談の地域', 'area', FIELD_LIMIT],
  ['お店のリンク', 'links', NOTES_LIMIT],
  ['補足', 'notes', NOTES_LIMIT],
];

// 長すぎるときは、行の単位で省く。途中で切ると、コードスパンの閉じが落ちて装飾やリンクが効いてしまう。
// 必須の行（見出し・入口・テーマ・提案・きっかけ・受付番号）は必ず残す。
function fitLines(items) {
  const reserved = items.filter(item => item.required).reduce((sum, item) => sum + item.text.length + 1, 0);
  let room = MESSAGE_LIMIT - FOOTER.length - OMITTED.length - 2 - reserved;
  const kept = [];
  let omitted = false;
  for (const item of items) {
    if (!item.required) {
      if (item.text.length + 1 > room) { omitted = true; continue; }
      room -= item.text.length + 1;
    }
    kept.push(item.text);
  }
  if (omitted) kept.push(OMITTED);
  kept.push(FOOTER);
  return kept.join('\n');
}

export function chatMessage(submission, { detail = 'summary', kind = 'rill' } = {}) {
  const slack = kind === 'slack';
  const contact = submission.contact || {};
  const recommendation = submission.recommendation || {};
  const required = text => ({ text, required: true });
  const optional = text => ({ text, required: false });
  const items = [
    required(`📩 ${bold(kind, '新しい相談が届きました')}`),
    required(`入口: ${submission.form === 'quick' ? 'かんたん相談' : '相談フォーム'}`),
    required(`相談のテーマ: ${plain(submission.theme, slack)}`),
    required(`提案内容: ${plain(recommendation.name, slack)}（${plain(recommendation.plan, slack)} / ${plain(recommendation.price, slack)} / ${plain(recommendation.period, slack)}）`),
  ];
  if (contact.referral) items.push(required(`きっかけ: ${plain(contact.referral, slack)}`));
  const memo = Object.entries(submission.memo || {});
  if (memo.length) {
    items.push(optional('相談メモ:'));
    for (const [label, value] of memo) items.push(optional(`${plain(label, slack)}: ${plain(value, slack)}`));
  }
  items.push(required(`受付番号: ${plain(submission.id, slack)}`));
  if (detail === 'full') {
    for (const [label, key, limit] of FREE_TEXT) {
      if (!contact[key]) continue;
      const span = codeSpan(contact[key], { slack, limit });
      if (span !== '``') items.push(optional(`${label}: ${span}`));
    }
  }
  return fitLines(items);
}

function failureReason(status) {
  if (status === 401) return 'unauthorized';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'rejected';
}

function retryable(status) {
  return status === 429 || status >= 500;
}

function retryDelay(header) {
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  // 受付の後処理を何分も止めない。Retry-After が長くても待ちは1秒まで。
  return Math.min(Math.floor(seconds * 1000), RETRY_CAP_MS);
}

async function pause(ms) {
  if (ms <= 0) return;
  await new Promise(resolve => setTimeout(resolve, ms));
}

async function deliver(config, text, clientId, fetcher) {
  let reason = 'network';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      const headers = { 'Content-Type': 'application/json' };
      const payload = { text };
      if (config.kind === 'rill') {
        headers.Authorization = `Bearer ${config.token}`;
        payload.client_id = clientId;
      }
      response = await fetcher(config.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      const status = response.status;
      if (status >= 200 && status < 300) {
        await response.body?.cancel().catch(() => {});
        return true;
      }
      reason = failureReason(status);
      const delay = status === 429 ? retryDelay(response.headers.get('retry-after')) : 0;
      await response.body?.cancel().catch(() => {});
      if (attempt === 1 || !retryable(status)) break;
      await pause(delay);
    } catch (error) {
      reason = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network';
      await response?.body?.cancel().catch(() => {});
      if (attempt === 1) break;
    }
  }
  console.error(JSON.stringify({ event: 'chat_notify_failed', reason }));
  return false;
}

// plan.notify が偽なら個別投稿しない。summary があれば件数の1通だけを足す。
export async function notifyChat(config, submission, plan, fetcher = fetch) {
  const sent = [];
  const failed = [];
  const skipped = [];
  try {
    if (!config || !plan?.notify) skipped.push('notify');
    const jobs = [];
    if (config && plan?.notify) {
      jobs.push({ name: 'notify', clientId: String(submission.id), text: chatMessage(submission, config) });
    }
    if (config && plan?.summary) {
      const received = Number(plan.summary.received);
      const suppressed = Number(plan.summary.suppressed);
      jobs.push({
        name: 'summary',
        clientId: `${submission.id}-summary`,
        text: `直近24時間の受付は${Number.isFinite(received) ? received : 0}件です。うち${Number.isFinite(suppressed) ? suppressed : 0}件の個別通知を省略しました。`,
      });
    }
    for (const job of jobs) {
      const ok = await deliver(config, job.text, job.clientId, fetcher);
      (ok ? sent : failed).push(job.name);
    }
  } catch {
    console.error(JSON.stringify({ event: 'chat_notify_failed', reason: 'unexpected' }));
    if (!sent.includes('notify') && !failed.includes('notify')) failed.push('notify');
  }
  return { sent, failed, skipped };
}
