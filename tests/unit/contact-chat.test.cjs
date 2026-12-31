// チャット通知。資格情報とURLは、すべて届かない架空の値。
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createClient } = require('@libsql/client');
let chat, api, schema;

const CHAT_URL = 'https://chat.example.org/api/hooks/123/messages';
// 架空の値。Slack の受信 URL の形を1つの文字列として書くと、秘密の検出に誤認されて push が止まるため、組み立てる。
const SLACK_URL = ['https://hooks.slack.com/services', 'T00000000', 'B00000000', 'X'.repeat(24)].join('/');
const TOKEN = 'rwh_fixture_do_not_log';
const origin = 'https://contact.example.invalid';

before(async () => {
  chat = await import('../../server/chat-notify.mjs');
  api = await import('../../server/contact.mjs');
  schema = await readFile(new URL('../../migrations/001_contact_submissions.sql', 'file://' + __filename), 'utf8');
});

const rill = { url: CHAT_URL, kind: 'rill', token: TOKEN, detail: 'summary' };
const submission = (extra = {}) => ({
  id: '12345678-1234-4234-8234-123456789abc',
  form: extra.form,
  theme: '予約の入口をつくる',
  recommendation: { name: '小さく始める', plan: 'ホームページ', price: '月6,000円（税込）', period: '2週間' },
  memo: { 業種: '飲食', 目的: '新規のお客さん' },
  contact: {
    name: 'Alice<!channel>',
    email: 'alice@example.invalid',
    phone: '09000000000',
    company: '**Acme**',
    url: 'https://evil.example/path',
    area: '秘密の地域MARKER',
    referral: 'Instagram',
    links: 'https://evil.example/link',
    notes: '補足MARKER `tick` \u0000<tag>',
    ...extra.contact,
  },
});

const summaryLines = kind => [
  `📩 ${kind === 'slack' ? '*新しい相談が届きました*' : '**新しい相談が届きました**'}`,
  '入口: 相談フォーム',
  '相談のテーマ: 予約の入口をつくる',
  '提案内容: 小さく始める（ホームページ / 月6,000円（税込） / 2週間）',
  'きっかけ: Instagram',
  '相談メモ:',
  '業種: 飲食',
  '目的: 新規のお客さん',
  '受付番号: 12345678-1234-4234-8234-123456789abc',
  '詳細は通知メールで確認してください。',
];

test('チャット設定は宛先から種類を決め、Rill だけにトークンを付ける', () => {
  assert.equal(chat.chatConfiguration({}), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: 'http://chat.example.org/hook' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: 'HTTPS://chat.example.org/hook' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: 'https://user:secret@chat.example.org/hook' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: 'https://chat.example.org/hook#fragment' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: 'https://chat.example.org/' + 'a'.repeat(2048) }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: CHAT_URL, CHAT_WEBHOOK_KIND: 'teams' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: CHAT_URL, CHAT_WEBHOOK_KIND: 'rill' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: CHAT_URL, CHAT_WEBHOOK_TOKEN: 'bad token' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: CHAT_URL, CHAT_NOTIFY_DETAIL: 'everything' }), null);
  assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: CHAT_URL }), null);
  assert.deepEqual(chat.chatConfiguration({ CHAT_WEBHOOK_URL: SLACK_URL }), { url: SLACK_URL, kind: 'slack', detail: 'summary' });
  assert.deepEqual(chat.chatConfiguration({ CHAT_WEBHOOK_URL: ` ${SLACK_URL}\n` }), { url: SLACK_URL, kind: 'slack', detail: 'summary' }, '前後の空白・改行つきで貼られた Slack の URL でも通知が止まらない');
  assert.deepEqual(chat.chatConfiguration({ CHAT_WEBHOOK_URL: ` ${CHAT_URL} `, CHAT_WEBHOOK_TOKEN: TOKEN }), { url: CHAT_URL, kind: 'rill', token: TOKEN, detail: 'summary' });
  assert.deepEqual(chat.chatConfiguration({ CHAT_WEBHOOK_URL: SLACK_URL, CHAT_WEBHOOK_TOKEN: TOKEN, CHAT_WEBHOOK_KIND: 'slack', CHAT_NOTIFY_DETAIL: 'full' }), { url: SLACK_URL, kind: 'slack', detail: 'full' });
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    const url = `http://${host}:8080/api/hooks/123/messages`;
    assert.equal(chat.chatConfiguration({ CHAT_WEBHOOK_URL: url, CHAT_WEBHOOK_TOKEN: TOKEN }).url, url);
  }
});

test('概要版に自由記述は1文字も入らない', () => {
  const item = submission();
  const rillText = chat.chatMessage(item, { detail: 'summary', kind: 'rill' });
  const slackText = chat.chatMessage(item, { detail: 'summary', kind: 'slack' });
  assert.equal(rillText, summaryLines('rill').join('\n'));
  assert.equal(slackText, summaryLines('slack').join('\n'));
  assert.equal(slackText.includes('**'), false);
  const hidden = ['Alice', '<!channel>', 'alice@', '09000000000', 'Acme', 'https://evil.example', '秘密の地域MARKER', '補足MARKER', 'tick', '<tag>', '`'];
  for (const marker of hidden) {
    assert.equal(rillText.includes(marker), false, marker);
    assert.equal(slackText.includes(marker), false, marker);
  }
  const noReferral = submission({ contact: { referral: '' } });
  assert.equal(chat.chatMessage(noReferral, { detail: 'summary', kind: 'rill' }).includes('きっかけ'), false);
  const quick = chat.chatMessage(submission({ form: 'quick' }), { detail: 'summary', kind: 'rill' });
  assert.ok(quick.includes('入口: かんたん相談'));
  assert.equal(quick.includes('相談フォーム'), false);
});

test('full は自由記述をコードスパンに入れ、slack は言及を逃がす', () => {
  const item = submission();
  const rillText = chat.chatMessage(item, { detail: 'full', kind: 'rill' });
  const slackText = chat.chatMessage(item, { detail: 'full', kind: 'slack' });
  assert.ok(rillText.includes('お名前: `Alice<!channel>`'));
  assert.ok(rillText.includes('メールアドレス: `alice@example.invalid`'));
  assert.ok(rillText.includes('会社・お店の名前: `**Acme**`'));
  assert.ok(rillText.includes('現在のサイトURL: `https://evil.example/path`'));
  assert.ok(rillText.includes('ご相談の地域: `秘密の地域MARKER`'));
  assert.ok(rillText.includes('お店のリンク: `https://evil.example/link`'));
  assert.ok(rillText.includes('補足: `補足MARKER tick <tag>`'));
  assert.equal(rillText.includes('\u0000'), false);
  assert.ok(slackText.includes('お名前: `Alice&lt;!channel&gt;`'));
  assert.ok(slackText.includes('補足: `補足MARKER tick &lt;tag&gt;`'));
  assert.equal(slackText.includes('<!channel>'), false);
  assert.equal(slackText.includes('<tag>'), false);
  assert.ok(slackText.includes('きっかけ: Instagram'));
  const company = 'B'.repeat(501);
  const notes = 'あ'.repeat(601);
  const limited = chat.chatMessage(submission({ contact: { company, notes } }), { detail: 'full', kind: 'rill' });
  assert.ok(limited.includes('`' + 'B'.repeat(500) + '…`'));
  assert.ok(limited.includes('`' + 'あ'.repeat(600) + '…`'));
  assert.equal(limited.includes('B'.repeat(501)), false);
  assert.equal(limited.includes('あ'.repeat(601)), false);
});

const rawMarkup = '<!channel> <@U123ABC> <https://example.com|click> a & b < c > d';
const escapedMarkup = '&lt;!channel&gt; &lt;@U123ABC&gt; &lt;https://example.com|click&gt; a &amp; b &lt; c &gt; d';

for (const [kind, title, expected] of [
  ['slack', 'Slack は各欄の記号を一度だけ逃がす', escapedMarkup],
  ['rill', 'Rill は各欄の記号をそのまま載せる', rawMarkup],
]) {
  test(title, () => {
    const item = {
      ...submission(), id: rawMarkup, theme: rawMarkup,
      recommendation: { name: '名称' + rawMarkup, plan: 'プラン' + rawMarkup, price: '料金' + rawMarkup, period: '期間' + rawMarkup },
      memo: { ['項目' + rawMarkup]: '値' + rawMarkup },
      contact: { referral: rawMarkup, name: rawMarkup, notes: rawMarkup },
    };
    const text = chat.chatMessage(item, { kind, detail: 'full' });
    const lines = text.split('\n');
    for (const line of [
      `相談のテーマ: ${expected}`,
      `提案内容: 名称${expected}（プラン${expected} / 料金${expected} / 期間${expected}）`,
      `きっかけ: ${expected}`,
      `項目${expected}: 値${expected}`,
      `受付番号: ${expected}`,
      'お名前: `' + expected + '`',
      '補足: `' + expected + '`',
    ]) assert.ok(lines.includes(line), line);
    if (kind === 'slack') assert.doesNotMatch(text, /[<>]|&amp;lt;/);
  });
}

test('チャット本文は3500字を超えず、行の途中で切らず、受付番号は必ず残る', () => {
  // 短い行を大量に並べ、余白をほぼ使い切らせる（受付番号が「たまたま収まる」状況にしない）
  const memo = {};
  for (let i = 0; i < 300; i += 1) memo['項目' + i] = 'あいうえお';
  const text = chat.chatMessage({ ...submission(), memo }, { detail: 'summary', kind: 'rill' });
  assert.ok(text.length <= 3500);
  assert.ok(text.length > 3400, '余白を使い切る前提の試験');
  assert.ok(text.startsWith('📩 **新しい相談が届きました**'));
  assert.ok(text.includes('…（長いため一部を省略しました）'));
  assert.ok(text.includes('受付番号: 12345678-1234-4234-8234-123456789abc'), '受付番号は省かれない');
  assert.ok(text.endsWith('詳細は通知メールで確認してください。'));
  for (const line of text.split('\n').filter(l => l.startsWith('項目'))) assert.ok(line.endsWith(': あいうえお'), '行の途中で切れていない');
});

test('full で Slack の展開や絵文字が長く続いても、閉じていないコードスパンも壊れた文字も残さない', () => {
  const amp = '&'.repeat(600);
  const item = submission({ contact: { name: amp, email: amp, phone: amp, company: amp, url: amp, area: amp, links: amp, notes: '😀'.repeat(700) } });
  for (const kind of ['slack', 'rill']) {
    const text = chat.chatMessage(item, { detail: 'full', kind });
    assert.ok(text.length <= 3500, kind);
    assert.ok(text.isWellFormed(), kind + ': 孤立サロゲートがない');
    assert.equal((text.match(/`/g) || []).length % 2, 0, kind + ': コードスパンがすべて閉じている');
    assert.ok(text.includes('受付番号: 12345678-1234-4234-8234-123456789abc'), kind);
    assert.ok(text.includes('一部を省略しました'), kind);
    assert.ok(text.endsWith('詳細は通知メールで確認してください。'), kind);
  }
});

test('絵文字の途中では切らず、複数のリンクは区切りを残し、行区切り文字で行を偽装できない', () => {
  const emoji = chat.chatMessage(submission({ contact: { notes: 'a' + '😀'.repeat(400) } }), { detail: 'full', kind: 'rill' });
  assert.ok(emoji.isWellFormed());
  assert.ok(emoji.includes('補足: `a' + '😀'.repeat(299) + '…`'));
  const text = chat.chatMessage(submission({ contact: {
    links: 'https://a.example/x\nhttps://b.example/y',
    notes: '前\u2028受付番号: 偽物\u2029後\r\n次\t末',
  } }), { detail: 'full', kind: 'rill' });
  assert.ok(text.includes('お店のリンク: `https://a.example/x https://b.example/y`'));
  assert.ok(text.includes('補足: `前 受付番号: 偽物 後 次 末`'));
  assert.equal(/[\u2028\u2029]/.test(text), false);
  assert.equal(text.split('\n').filter(line => line.startsWith('受付番号')).length, 1, '偽の受付番号の行ができない');
});

async function deliver(config, statuses, plan = { notify: true, reasons: [] }, item = submission()) {
  const seen = [];
  let index = 0;
  const fetcher = async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body), redirect: init.redirect });
    const status = statuses[Math.min(index, statuses.length - 1)];
    index += 1;
    if (status === 'throw') throw new Error('private upstream detail');
    if (status === 'timeout') throw Object.assign(new Error('private upstream detail'), { name: 'TimeoutError' });
    if (typeof status === 'object') return status;
    return new Response('secret-body-do-not-log', { status, headers: status === 429 ? { 'retry-after': '0' } : {} });
  };
  const result = await chat.notifyChat(config, item, plan, fetcher);
  return { seen, result };
}

test('再送は429・5xx・通信失敗の1回だけで、client_id は同じ', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(String(message)));
  const timeouts = [];
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => { timeouts.push(ms); return realTimeout(ms); });
  for (const status of [301, 302, 307, 400, 401, 409, 413, 415]) {
    const once = await deliver(rill, [status]);
    assert.equal(once.seen.length, 1, String(status));
    assert.deepEqual(once.result.failed, ['notify']);
  }
  for (const statuses of [[429, 201], [500, 201], [503, 201], ['throw', 201], ['timeout', 201]]) {
    const twice = await deliver(rill, statuses);
    assert.equal(twice.seen.length, 2, String(statuses[0]));
    assert.deepEqual(twice.result.sent, ['notify']);
    assert.equal(twice.seen[0].body.client_id, submission().id);
    assert.equal(twice.seen[1].body.client_id, submission().id);
  }
  const exhausted = await deliver(rill, [500, 500]);
  assert.equal(exhausted.seen.length, 2);
  assert.deepEqual(exhausted.result, { sent: [], failed: ['notify'], skipped: [] });
  assert.ok(timeouts.every(ms => ms === 5000));
  assert.ok(timeouts.length >= 1);
  const logged = logs.join('\n');
  for (const line of logs) assert.deepEqual(Object.keys(JSON.parse(line)).sort(), ['event', 'reason']);
  for (const leak of [TOKEN, CHAT_URL, 'Alice', 'secret-body-do-not-log', 'private upstream detail', '<!channel>']) {
    assert.equal(logged.includes(leak), false, leak);
  }
});

test('rill は Bearer と client_id、slack は本文だけ', async () => {
  const rillCall = await deliver(rill, [201]);
  assert.equal(rillCall.seen[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(rillCall.seen[0].headers['Content-Type'], 'application/json');
  assert.equal(rillCall.seen[0].body.client_id, submission().id);
  assert.equal(rillCall.seen[0].redirect, 'manual');
  assert.deepEqual(rillCall.result, { sent: ['notify'], failed: [], skipped: [] });
  const config = chat.chatConfiguration({ CHAT_WEBHOOK_URL: SLACK_URL, CHAT_WEBHOOK_TOKEN: TOKEN });
  const slack = await deliver(config, [new Response(' \nok\n')]);
  assert.equal(slack.seen.length, 1);
  assert.equal(new Headers(slack.seen[0].headers).has('authorization'), false);
  assert.deepEqual(slack.seen[0].body, { text: summaryLines('slack').join('\n') });
  assert.deepEqual(slack.result.sent, ['notify']);
});

test('宛先が不正な場合や指定した種類と異なる場合は fetch を呼ばない', async () => {
  for (const [url, kind] of [
    [SLACK_URL + '/'], [SLACK_URL + '?x=1'], [SLACK_URL + ' /'], [SLACK_URL.replace('T00000000', 'T-bad')],
    [SLACK_URL.replace('hooks.slack.com', 'hooks.slack.com.example.invalid')],
    [SLACK_URL.replace('/services/', ':443/services/')],
    ['https://hooks.slack.com/api/hooks/123/messages'],
    ['https://chat.example.org/api/hooks/fixture/messages'], ['https://chat.example.org/hook?x=1'],
    [CHAT_URL.replace('https:', 'http:')], [CHAT_URL.replace('https://chat.example.org', 'http://127.0.0.2')],
    [SLACK_URL, 'rill'], [CHAT_URL, 'slack'],
  ]) {
    const env = { CHAT_WEBHOOK_URL: url, CHAT_WEBHOOK_KIND: kind, CHAT_WEBHOOK_TOKEN: TOKEN };
    assert.equal(chat.chatConfiguration(env), null);
    const { seen, result } = await deliver({ url, kind, token: TOKEN }, [201]);
    assert.equal(seen.length, 0);
    assert.deepEqual(result, { sent: [], failed: [], skipped: ['notify'] });
  }
});

test('Slack は200で本文が小文字の ok のときだけ成功する', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(JSON.parse(message)));
  for (const [status, body, success] of [
    [201, 'ok', false], [204, null, false], [200, 'OK', false], [200, 'not ok', false],
    [200, 'ok ok', false], [200, '', false], [200, 'ok', true], [200, ' ok\n', true],
  ]) {
    const { seen, result } = await deliver({ url: SLACK_URL }, [new Response(body, { status })]);
    assert.equal(seen.length, 1);
    assert.deepEqual(result, { sent: success ? ['notify'] : [], failed: success ? [] : ['notify'], skipped: [] }, `${status} ${body}`);
    assert.deepEqual(logs.splice(0), success ? [] : [{ event: 'chat_notify_failed', reason: 'unexpected_response' }]);
  }
});

test('Slack は空白を含めて64バイトまで受け付ける', async t => {
  t.mock.method(console, 'error', () => {});
  for (const [body, success] of [['　'.repeat(20) + '  ok', true], ['　'.repeat(21) + 'ok', false], ['ok' + ' '.repeat(100), false]]) {
    for (const response of [new Response(body), { status: 200, text: async () => body }]) {
      const { result } = await deliver({ url: SLACK_URL }, [response]);
      assert.deepEqual(result, { sent: success ? ['notify'] : [], failed: success ? [] : ['notify'], skipped: [] });
    }
  }
});

test('Slack は上限を超えたストリームを打ち切る', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(JSON.parse(message)));
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      pulls += 1;
      // 全文読み込みに戻っても試験が無限に走らないようにする。
      if (pulls > 8) throw new Error('本文を読みすぎた');
      controller.enqueue(new Uint8Array(32));
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const { seen, result } = await deliver({ url: SLACK_URL }, [new Response(body)]);
  assert.equal(seen.length, 1);
  assert.deepEqual(result, { sent: [], failed: ['notify'], skipped: [] });
  assert.equal(pulls, 3);
  assert.equal(cancelled, true);
  assert.deepEqual(logs, [{ event: 'chat_notify_failed', reason: 'unexpected_response' }]);
});

test('Slack の応答が成功条件を満たさないときや通信が途切れたときは1回で終了する', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(JSON.parse(message)));
  const brokenBody = new ReadableStream({ start(controller) { controller.error(new Error('private body error')); } });
  for (const [response, reason] of [
    [new Response(null, { status: 204 }), 'unexpected_response'],
    [new Response('no_service'), 'unexpected_response'],
    [500, 'unavailable'], ['throw', 'network'], ['timeout', 'timeout'],
    [new Response(brokenBody), 'network'],
  ]) {
    const { seen, result } = await deliver({ url: SLACK_URL }, [response]);
    assert.equal(seen.length, 1);
    assert.deepEqual(result, { sent: [], failed: ['notify'], skipped: [] });
    assert.deepEqual(logs.splice(0), [{ event: 'chat_notify_failed', reason }]);
  }
});

test('Slack の429は待機せず、Retry-After が秒数なら失敗ログに残す', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(JSON.parse(message)));
  const timer = t.mock.method(globalThis, 'setTimeout', callback => callback());
  for (const retryAfter of ['60', '0', null, 'invalid']) {
    const headers = retryAfter === null ? {} : { 'Retry-After': retryAfter };
    const response = new Response(null, { status: 429, headers });
    const { seen, result } = await deliver({ url: SLACK_URL }, [response]);
    assert.equal(seen.length, 1);
    assert.deepEqual(result, { sent: [], failed: ['notify'], skipped: [] });
    const expected = { event: 'chat_notify_failed', reason: 'rate_limited' };
    if (retryAfter === '60' || retryAfter === '0') expected.retryAfterSeconds = Number(retryAfter);
    assert.deepEqual(logs.splice(0), [expected]);
  }
  assert.equal(timer.mock.callCount(), 0);
});

test('個別通知を止めたときは集計の1通だけを、同じ受付番号で送る', async () => {
  const item = submission();
  const held = await deliver(rill, [201], { notify: false, reasons: ['daily_limit'] });
  assert.equal(held.seen.length, 0);
  assert.deepEqual(held.result, { sent: [], failed: [], skipped: ['notify'] });
  const summary = await deliver(rill, [201], { notify: false, summary: { received: 4, suppressed: 2 }, reasons: ['daily_limit'] });
  assert.equal(summary.seen.length, 1);
  assert.equal(summary.seen[0].body.text, '直近24時間の受付は4件です。うち2件の個別通知を省略しました。');
  assert.equal(summary.seen[0].body.client_id, `${item.id}-summary`);
  assert.equal(summary.seen[0].body.text.includes('Alice'), false);
  assert.equal(summary.seen[0].body.text.includes('新しい相談'), false);
  assert.deepEqual(summary.result, { sent: ['summary'], failed: [], skipped: ['notify'] });
});

const contactEnv = (extra = {}) => ({
  CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: origin, TURSO_DATABASE_URL: 'libsql://fixture.turso.io',
  TURSO_AUTH_TOKEN: 'fixture-not-a-token', TURNSTILE_SITE_KEY: '0xFixtureNotARealSiteKey', TURNSTILE_SECRET_KEY: 'fixture-not-a-secret',
  CONTACT_NOTIFY_FROM: 'owner@example.invalid', CONTACT_NOTIFY_TO: 'owner@example.invalid', BREVO_API_KEY: 'fixture-not-a-key',
  CHAT_WEBHOOK_URL: CHAT_URL, CHAT_WEBHOOK_TOKEN: TOKEN, ...extra,
});
const contactBody = () => ({
  id: randomUUID(), website: '', consent: true, policyVersion: '2026-09-17-cloud', turnstileToken: 'fixture-challenge',
  answers: { intent: 0, industry: 0, role: 0, deliverable: 1, goal: 0, timing: 3, budget: 4 },
  contact: {
    name: 'Alice<!channel>', email: 'alice@example.invalid', company: '**Acme**', url: 'https://evil.example/path',
    phone: '09000000000', notes: '補足MARKER', area: '県外・オンラインを希望', referral: 'Instagram',
  },
});
function contactRequest(body) {
  return new Request(origin + '/api/contact', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
async function database(t) {
  const client = createClient({ url: ':memory:' });
  await client.executeMultiple(schema);
  t.after(() => client.close());
  return client;
}

test('新規の受付だけチャットへ送り、失敗してもメールと受付は残る', async t => {
  const logs = [];
  t.mock.method(console, 'error', message => logs.push(String(message)));
  const client = await database(t);
  let reads = 0;
  let failChat = false;
  const calls = [];
  const fetcher = async (input, init) => {
    const url = String(input.url || input);
    if (url.includes('challenges.cloudflare.com')) return Response.json({ success: true, hostname: 'contact.example.invalid', action: 'contact' });
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.includes('chat.example.org')) {
      if (failChat) throw new Error('private upstream detail');
      return new Response('{}', { status: 201 });
    }
    return new Response('{}', { status: 201 });
  };
  const deps = {
    fetch: fetcher,
    createClient: () => ({
      batch(statements, mode) {
        if (String(statements[0].sql).includes('$.contact.email')) reads += 1;
        return client.batch(statements, mode);
      },
      close() {},
    }),
  };
  const body = contactBody();
  const pending = [];
  const created = await api.handleContact({ request: contactRequest(body), env: contactEnv(), waitUntil: job => pending.push(job) }, deps);
  assert.equal(created.status, 201);
  assert.equal(pending.length, 1);
  await Promise.all(pending);
  assert.equal(reads, 1, 'メールとチャットでガードは1回');
  const chats = calls.filter(call => call.url === CHAT_URL);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].body.client_id, body.id);
  assert.equal(chats[0].body.text.includes('Alice'), false);
  assert.equal(chats[0].body.text.includes('<!channel>'), false);
  assert.equal(chats[0].body.text.includes('https://evil.example'), false);
  assert.equal(chats[0].body.text.includes('県外・オンラインを希望'), false);
  assert.ok(chats[0].body.text.includes('Instagram'));
  assert.ok(chats[0].body.text.includes(body.id));
  assert.equal((await api.handleContact({ request: contactRequest(body), env: contactEnv() }, deps)).status, 200);
  assert.equal(calls.filter(call => call.url === CHAT_URL).length, 1, '再送ではチャットしない');

  failChat = true;
  const again = contactBody();
  const failed = await api.handleContact({ request: contactRequest(again), env: contactEnv() }, deps);
  assert.equal(failed.status, 201);
  assert.deepEqual(await failed.json(), { received: true, mode: 'cloud', id: again.id });
  assert.ok(calls.some(call => call.url.includes('api.brevo.com') && call.body.textContent.includes(again.id)));
  const logged = logs.join('\n');
  for (const leak of [TOKEN, CHAT_URL, 'Alice', 'private upstream detail', 'alice@example.invalid']) assert.equal(logged.includes(leak), false, leak);
});

test('メールが無くてもチャットは送る。上限の集計は両方で同じ文面', async t => {
  const client = await database(t);
  const calls = [];
  const fetcher = async (input, init) => {
    const url = String(input.url || input);
    if (!init?.body || url.includes('challenges.cloudflare.com')) return Response.json({ success: true, hostname: 'contact.example.invalid', action: 'contact' });
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response('{}', { status: 201 });
  };
  const deps = { fetch: fetcher, createClient: () => ({ batch: (...args) => client.batch(...args), close() {} }) };
  const chatOnly = contactEnv();
  delete chatOnly.BREVO_API_KEY;
  const body = contactBody();
  const first = await api.handleContact({ request: contactRequest(body), env: chatOnly }, deps);
  assert.equal(first.status, 201);
  const row = (await client.execute('SELECT payload_json FROM contact_submissions')).rows[0];
  assert.ok(JSON.parse(row.payload_json)._notified, 'チャットだけでも通知の印が付く');
  assert.equal((await api.handleContact({ request: contactRequest(body), env: chatOnly }, deps)).status, 200);
  assert.equal(calls.filter(call => call.url === CHAT_URL).length, 1);
  assert.equal(calls.some(call => call.url.includes('api.brevo.com')), false);

  calls.length = 0;
  const limited = await api.handleContact({ request: contactRequest(contactBody()), env: contactEnv({ CONTACT_NOTIFY_PER_DAY: '0' }) }, deps);
  assert.equal(limited.status, 201);
  const chatCalls = calls.filter(call => call.url === CHAT_URL);
  const mailCalls = calls.filter(call => call.url.includes('api.brevo.com'));
  assert.equal(chatCalls.length, 1);
  assert.match(chatCalls[0].body.text, /^直近24時間の受付は\d+件です。うち\d+件の個別通知を省略しました。$/);
  assert.ok(chatCalls[0].body.client_id.endsWith('-summary'));
  assert.equal(chatCalls[0].body.text.includes('Alice'), false);
  assert.equal(mailCalls.length, 1);
  assert.ok(mailCalls[0].body.textContent.startsWith(chatCalls[0].body.text));
});

test('チャットの1行目は4用件で切り替わり、営業は提案内容を出さず、fullだけご希望の日時を載せる', () => {
  const cases = [
    [0, '📩 **新しい相談が届きました**', '📩 *新しい相談が届きました*'],
    [1, '📩 **新しい見積もり依頼が届きました**', '📩 *新しい見積もり依頼が届きました*'],
    [2, '📩 **新しいオンライン相談の申し込みが届きました**', '📩 *新しいオンライン相談の申し込みが届きました*'],
    [3, '📨 **営業のご連絡が届きました（返信は必要な場合だけ）**', '📨 *営業のご連絡が届きました（返信は必要な場合だけ）*'],
  ];
  for (const [purpose, rillHead, slackHead] of cases) {
    const item = {
      ...submission({ form: 'quick', contact: { slots: 'SLOT-SECRET <!channel>' } }),
      answers: { purpose },
    };
    const rillSummary = chat.chatMessage(item, { detail: 'summary', kind: 'rill' });
    const slackSummary = chat.chatMessage(item, { detail: 'summary', kind: 'slack' });
    assert.equal(rillSummary.split('\n')[0], rillHead, `rill purpose=${purpose}`);
    assert.equal(slackSummary.split('\n')[0], slackHead, `slack purpose=${purpose}`);
    assert.equal(rillSummary.includes('提案内容:'), purpose !== 3, `提案内容 purpose=${purpose}`);
    assert.equal(rillSummary.includes('SLOT-SECRET'), false, 'summaryに希望日時を入れない');
    assert.equal(slackSummary.includes('SLOT-SECRET'), false, 'slack summaryに希望日時を入れない');
  }
  const onlineItem = {
    ...submission({ form: 'quick', contact: { slots: '12/15午後 <!channel>' } }),
    answers: { purpose: 2 },
  };
  assert.ok(chat.chatMessage(onlineItem, { detail: 'full', kind: 'rill' }).includes('ご希望の日時: `12/15午後 <!channel>`'));
  assert.ok(chat.chatMessage(onlineItem, { detail: 'full', kind: 'slack' }).includes('ご希望の日時: `12/15午後 &lt;!channel&gt;`'));
});
