const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const script = path.resolve(__dirname, '../../scripts/build-ads-config.mjs');
const id = 'AW-123456789';
const labels = { draft: 'AbCdEfGhIjK', consult: 'LmNoPqRsTuV' };
const approval = { GOOGLE_ADS_APPROVED_ON: '2026-12-01' };
const prepared = { GOOGLE_ADS_ID: id, GOOGLE_ADS_LABEL_DRAFT: labels.draft, GOOGLE_ADS_LABEL_CONSULT: labels.consult };
const variables = { ...prepared, ...approval };
function build(t, env, dotenv) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'ads-config-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, 'dist'));
  if (dotenv) writeFileSync(path.join(cwd, '.env'), dotenv);
  const result = spawnSync(process.execPath, [script, 'dist'], { cwd, env, encoding: 'utf8' });
  const file = path.join(cwd, 'dist/ads-config.js');
  return { ...result, output: existsSync(file) ? readFileSync(file, 'utf8') : null };
}
function expectConfig(result, config) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, `window.LilacAdsConfig = ${JSON.stringify(config)};\n`);
  assert.match(result.stdout.trim(), /^ads-config: [^\n]+$/);
}

test('ID とラベルがそろっていても、本人の許可日が無ければ無効のまま', t => {
  const asDotenv = values => Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n');
  for (const [env, dotenv] of [[prepared], [{}, asDotenv(prepared)], [{ ...prepared, GOOGLE_ADS_APPROVED_ON: '' }], [{ GOOGLE_ADS_ID: id }, asDotenv(prepared)]]) {
    const result = build(t, env, dotenv);
    expectConfig(result, null);
    assert.match(result.stdout, /無効（[^）]*GOOGLE_ADS_APPROVED_ON[^）]*）/);
  }
  // 許可日だけがあっても、ID とラベルが無ければ無効。
  expectConfig(build(t, approval), null);
  // 許可日は .env からも読む。
  expectConfig(build(t, {}, asDotenv(variables)), { id, labels });
  expectConfig(build(t, prepared, asDotenv(approval)), { id, labels });
});

test('許可日でない値と未来の日付は受け付けず、値を表示せずに名前を示して止まる', t => {
  for (const value of ['true', 'yes', '1', '2026/12/01', '2026-13-01', '2026-12-32', '2026-12-01 予定', '2099-12-31']) {
    const result = build(t, { ...prepared, GOOGLE_ADS_APPROVED_ON: value });
    assert.equal(result.status, 1, value);
    assert.match(result.stderr, /^ads-config: GOOGLE_ADS_APPROVED_ON [^\d]+\n$/, value);
    assert.equal(result.output, null, value);
  }
});

test('許可日は実在する日だけを使い、うるう年の2月29日を受け付ける', t => {
  for (const date of ['2026-02-30', '2025-02-29', '2024-02-30', '2026-04-31']) {
    const result = build(t, { ...prepared, GOOGLE_ADS_APPROVED_ON: date });
    assert.equal(result.status, 1, date);
    assert.match(result.stderr, /^ads-config: GOOGLE_ADS_APPROVED_ON [^\d]+\n$/);
    assert.equal(result.output, null);
  }
  expectConfig(build(t, { ...prepared, GOOGLE_ADS_APPROVED_ON: '2024-02-29' }), { id, labels });
});

test('広告設定は正式名と別名のどちらでも生成でき、同じ設定元では正式名を優先する', t => {
  const aliases = Object.fromEntries(Object.entries(variables).map(([k, v]) => ['NEXT_PUBLIC_' + k, v]));
  for (const env of [variables, aliases, { ...variables, NEXT_PUBLIC_GOOGLE_ADS_ID: 'AW-987654321' }]) {
    expectConfig(build(t, env), { id, labels });
  }
});

test('.env で不足分を補い、export した値を優先する', t => {
  const dotenv = 'GOOGLE_ADS_APPROVED_ON=2026-12-01\nGOOGLE_ADS_ID=AW-987654321\nGOOGLE_ADS_LABEL_CONSULT=' + labels.consult;
  expectConfig(build(t, {}, dotenv), { id: 'AW-987654321', labels: { consult: labels.consult } });
  for (const key of ['GOOGLE_ADS_ID', 'NEXT_PUBLIC_GOOGLE_ADS_ID']) {
    expectConfig(build(t, { [key]: id }, dotenv), { id, labels: { consult: labels.consult } });
  }
});

test('広告設定は未設定なら無効、ID だけなら警告を1行出す', t => {
  const empty = build(t, {});
  expectConfig(empty, null);
  assert.equal(empty.stderr, '');
  const missing = build(t, { GOOGLE_ADS_ID: id });
  expectConfig(missing, null);
  assert.match(missing.stderr.trim(), /^ads-config: 警告[^\n]*ラベル[^\n]*$/);
});

test('形式が不正な変数は、値を表示せずに名前を示して失敗する', t => {
  for (const [key, value] of [['GOOGLE_ADS_ID', 'AW-123'], ['NEXT_PUBLIC_GOOGLE_ADS_ID', 'bad-id'], ['GOOGLE_ADS_LABEL_DRAFT', 'has a space'], ['GOOGLE_ADS_LABEL_CONSULT', '<invalid-label>']]) {
    const result = build(t, { [key]: value });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(key));
    assert.ok(!result.stderr.includes(value));
    assert.equal(result.output, null);
  }
});

test('空の export は .env の値を隠さず、.env の不正な値は名前だけ示して失敗する', t => {
  const dotenv = `GOOGLE_ADS_APPROVED_ON=2026-12-01\nGOOGLE_ADS_ID=${id}\nGOOGLE_ADS_LABEL_DRAFT=${labels.draft}`;
  expectConfig(build(t, { GOOGLE_ADS_ID: '', NEXT_PUBLIC_GOOGLE_ADS_ID: '' }, dotenv), { id, labels: { draft: labels.draft } });
  const bad = build(t, {}, 'GOOGLE_ADS_LABEL_CONSULT=short');
  assert.equal(bad.status, 1);
  assert.ok(bad.stderr.includes('GOOGLE_ADS_LABEL_CONSULT'));
  assert.ok(!bad.stderr.includes('short'));
  assert.equal(bad.output, null);
});

test('ID は9〜12桁、ラベルは10〜30文字までを受け付け、その外は失敗する', t => {
  for (const [digits, ok] of [[8, false], [9, true], [12, true], [13, false]]) {
    const value = 'AW-' + '1'.repeat(digits);
    const result = build(t, { ...approval, GOOGLE_ADS_ID: value, GOOGLE_ADS_LABEL_DRAFT: labels.draft });
    if (ok) expectConfig(result, { id: value, labels: { draft: labels.draft } });
    else assert.equal(result.status, 1, `${digits}桁`);
  }
  for (const [length, ok] of [[9, false], [10, true], [30, true], [31, false]]) {
    const label = 'a'.repeat(length);
    const result = build(t, { ...approval, GOOGLE_ADS_ID: id, GOOGLE_ADS_LABEL_DRAFT: label });
    if (ok) expectConfig(result, { id, labels: { draft: label } });
    else assert.equal(result.status, 1, `${length}文字`);
  }
});

test('出力先を指定しなければ、使い方を示して終了コード2で止まる', t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'ads-config-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [script], { cwd, env: {}, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /使い方/);
});
