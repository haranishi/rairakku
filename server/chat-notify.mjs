// 問い合わせをチャットへ知らせる。受付の成否とは独立で、失敗しても例外は出さない。
// 既定の本文は概要だけ。名前や連絡先は CHAT_NOTIFY_DETAIL=full のときだけ載せる。
// 秘密・URL・本文はログに出さない。

const URL_LIMIT = 2048;
const TOKEN_LIMIT = 200;
const FIELD_LIMIT = 500;
const NOTES_LIMIT = 600;
const MESSAGE_LIMIT = 3500;
const SLACK_RESPONSE_BYTES = 64;
const RETRY_CAP_MS = 1000;
// バッククォート、制御文字、文字の表示順を入れ替える方向制御文字。
const DROP = /[`\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
// 改行・タブ・行区切り文字は、消さずに空白1つへ。複数のリンクが連結されず、行の偽装もできない。
const SEPARATORS = /[\r\n\t\u0085\u2028\u2029]+/g;
const FOOTER = '詳細は通知メールで確認してください。';
const OMITTED = '…（長いため一部を省略しました）';

function webhookKind(raw) {
  if (typeof raw !== 'string' || raw.length > URL_LIMIT) return null;
  // 設定に貼った URL の前後の空白・改行は無視する（Rill 側と同じ）。気づかず通知が止まるのを避ける。
  const value = raw.trim();
  if (/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(value)) return 'slack';
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//.test(value);
  if (!value.startsWith('https://') && !local) return null;
  const url = new URL(value);
  if (url.username || url.password || value.includes('#') || url.hostname.replace(/\.$/, '') === 'hooks.slack.com') return null;
  return /^\/api\/hooks\/\d+\/messages$/.test(url.pathname) ? 'rill' : null;
}

function tokenValue(raw) {
  const token = (raw || '').trim();
  if (!token) return '';
  if (token.length > TOKEN_LIMIT || !/^[\x21-\x7e]+$/.test(token)) return null;
  return token;
}

function validatedConfiguration(config) {
  try {
    const kind = webhookKind(config?.url);
    const requested = (config?.kind || '').trim();
    if (!kind || (requested && requested !== kind)) return null;
    const url = config.url.trim();
    const detail = (config.detail || '').trim() || 'summary';
    if (detail !== 'summary' && detail !== 'full') return null;
    if (kind === 'slack') return { url, kind, detail };
    const token = tokenValue(config.token);
    return token ? { url, kind, detail, token } : null;
  } catch { return null; }
}

export function chatConfiguration(env) {
  return validatedConfiguration({
    url: env?.CHAT_WEBHOOK_URL, kind: env?.CHAT_WEBHOOK_KIND,
    detail: env?.CHAT_NOTIFY_DETAIL, token: env?.CHAT_WEBHOOK_TOKEN,
  });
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
  ['ご希望の日時', 'slots', FIELD_LIMIT],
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
  const purpose = ['consult', 'estimate', 'online', 'sales'][submission.answers?.purpose] || 'consult';
  const headings = {
    consult: `📩 ${bold(kind, '新しい相談が届きました')}`,
    estimate: `📩 ${bold(kind, '新しい見積もり依頼が届きました')}`,
    online: `📩 ${bold(kind, '新しいオンライン相談の申し込みが届きました')}`,
    sales: `📨 ${bold(kind, '営業のご連絡が届きました（返信は必要な場合だけ）')}`,
  };
  const items = [
    required(headings[purpose]),
    required(`入口: ${submission.form === 'quick' ? 'かんたん相談' : '相談フォーム'}`),
    required(`相談のテーマ: ${plain(submission.theme, slack)}`),
  ];
  if (purpose !== 'sales') {
    items.push(required(`提案内容: ${plain(recommendation.name, slack)}（${plain(recommendation.plan, slack)} / ${plain(recommendation.price, slack)} / ${plain(recommendation.period, slack)}）`));
  }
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

async function slackAcknowledged(response) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = (await response.text()).slice(0, SLACK_RESPONSE_BYTES + 1);
    return new TextEncoder().encode(text).byteLength <= SLACK_RESPONSE_BYTES && text.trim() === 'ok';
  }
  const bytes = new Uint8Array(SLACK_RESPONSE_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(bytes.subarray(0, size)).trim() === 'ok';
      if (value.byteLength > bytes.length - size) {
        await reader.cancel().catch(() => {});
        return false;
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

async function deliver(config, text, clientId, fetcher) {
  const rill = config.kind === 'rill';
  // Rill は client_id で重複を防ぐ。Slack は届いた後で応答だけ途切れる場合がある。
  const attempts = rill ? 2 : 1;
  let reason = 'network';
  let retryAfterSeconds;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response;
    try {
      const headers = { 'Content-Type': 'application/json' };
      const payload = { text };
      if (rill) {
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
      if (!rill && status === 200) {
        if (await slackAcknowledged(response)) return null;
        reason = 'unexpected_response';
        break;
      }
      await response.body?.cancel().catch(() => {});
      if (status >= 200 && status < 300) {
        if (rill) return null;
        reason = 'unexpected_response';
        break;
      }
      reason = failureReason(status);
      const retryAfter = status === 429 ? response.headers.get('retry-after') : null;
      if (!rill && retryAfter !== null && /^\d+$/.test(retryAfter) && Number.isSafeInteger(Number(retryAfter))) {
        retryAfterSeconds = Number(retryAfter);
      }
      if (attempt + 1 === attempts || !retryable(status)) break;
      await pause(retryDelay(retryAfter));
    } catch (error) {
      reason = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network';
      await response?.body?.cancel().catch(() => {});
    }
  }
  return { reason, retryAfterSeconds };
}

// plan.notify が偽なら個別投稿しない。summary があれば件数の1通だけを足す。
export async function notifyChat(configuration, submission, plan, fetcher = fetch) {
  const sent = [];
  const failed = [];
  const skipped = [];
  try {
    const config = validatedConfiguration(configuration);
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
      const failure = await deliver(config, job.text, job.clientId, fetcher);
      if (failure) {
        failed.push(job.name);
        console.error(JSON.stringify({ event: 'chat_notify_failed', ...failure }));
      } else {
        sent.push(job.name);
      }
    }
  } catch {
    console.error(JSON.stringify({ event: 'chat_notify_failed', reason: 'unexpected' }));
    if (!sent.includes('notify') && !failed.includes('notify')) failed.push('notify');
  }
  return { sent, failed, skipped };
}
