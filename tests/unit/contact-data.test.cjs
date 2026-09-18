const { test } = require('node:test');
const assert = require('node:assert/strict');
const data = require('../../contact-data.js');

const contact = () => ({ name: ' Local test ', email: ' local-test@example.invalid ', company: '', url: '', phone: '', notes: '', area: data.contactFields.area.options[1], referral: '' });
const expected = [
  ['simple', 'booking-starter', 'discovery', 'simple', 'analytics', 'consult'],
  ['standard', 'booking-existing', 'discovery', 'standard', 'analytics', 'consult'],
  ['standard', 'booking-existing', 'discovery', 'standard', 'analytics', 'consult'],
  ['standard', 'booking-existing', 'discovery', 'standard', 'analytics', 'consult'],
  ['simple', 'simple', 'discovery', 'simple', 'analytics', 'consult'],
  ['consult', 'consult', 'discovery', 'consult', 'analytics', 'consult'],
];
for (const intent of [1, 2]) {
  for (let current = 0; current < 6; current++) {
    test(`相談入口${intent}: 状況${current}と目的6種類に合う提案`, () => {
      for (let goal = 0; goal < 6; goal++) {
        const plan = data.recommendation({ intent, current, goal });
        assert.equal(plan.kind, expected[current][goal]);
        assert.ok(plan.description && plan.price && plan.period);
      }
    });
  }
}
test('作りたいもの7種類に合う提案', () => {
  ['standard', 'simple', 'simple', 'custom', 'automation', 'standard', 'consult'].forEach((kind, deliverable) => {
    assert.equal(data.recommendation({ intent: 0, deliverable }).kind, kind);
  });
});
test('予算・時期の注記は必要なときだけ付く', () => {
  const low = data.recommendation({ intent: 0, deliverable: 3, budget: 1, timing: 0 });
  assert.equal(low.notes.length, 2);
  const enough = data.recommendation({ intent: 0, deliverable: 3, budget: 2, timing: 2 });
  assert.deepEqual(enough.notes, []);
  assert.equal(data.recommendation({ intent: 0, deliverable: 6, budget: 0, timing: 0 }).notes.length, 0);
});
test('サーバーとブラウザ共通: 前後の空白を正規化、URLクエリ等を除外', () => {
  const result = data.validateContactFields({ ...contact(), url: 'https://example.invalid/site?discard=yes#part' }, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.value.name, 'Local test');
  assert.equal(result.value.email, 'local-test@example.invalid');
  assert.equal(result.value.url, 'https://example.invalid/site');
});
test('不正な形式・同意なしは項目別エラーになる', () => {
  const result = data.validateContactFields({ ...contact(), name: '　', email: 'no-domain', url: 'javascript:void(0)', phone: '------', area: '', referral: 'invalid' }, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['area', 'consent', 'email', 'name', 'phone', 'referral', 'url']);
  assert.ok(!JSON.stringify(result.errors).includes('javascript:'));
});
test('最大長は全項目で共通に制限する', () => {
  for (const [key, field] of Object.entries(data.contactFields)) {
    assert.ok(data.validateContactFields({ ...contact(), [key]: 'x'.repeat(field.max + 1) }, true).errors[key]);
  }
  assert.equal(data.validateContactFields({ ...contact(), notes: 'あ'.repeat(1000) }, true).errors.notes, undefined);
});
test('不正な型は例外を出さず拒否、未定の回答は受け付ける', () => {
  for (const input of [null, undefined, [], {}, { name: 123 }]) assert.ok(Object.keys(data.validateContactFields(input, false).errors).length);
  assert.equal(data.validAnswers({ intent: 2, industry: 7, role: 2, current: 5, pain: [6], goal: 5, timing: 3, budget: 4 }), true);
  assert.equal(data.validAnswers({ intent: 2, industry: 7, role: 2, current: 5, pain: [1, 6], goal: 5, timing: 3, budget: 4 }), false);
});
