const { test } = require('node:test');
const assert = require('node:assert/strict');
const data = require('../../contact-data.js');

const quickContact = () => ({ name: ' Test ', email: ' test@example.invalid ', company: '', notes: '' });
test('quickは地域なしで送れ、空の項目を補う', () => {
  const result = data.validateContactFields(quickContact(), true, 'quick');
  assert.deepEqual(result, { value: { name: 'Test', email: 'test@example.invalid', company: '', url: '', phone: '', notes: '', area: '', referral: '' }, errors: {} });
  assert.deepEqual(data.validateContactFields({ ...quickContact(), url: '', phone: '', area: '', referral: '' }, true, 'quick'), result);
});
test('quickの回答は2つの整数が必須', () => {
  assert.deepEqual(data.quickRoute, ['industry', 'deliverable']);
  for (let industry = 0; industry < 8; industry++) for (let deliverable = 0; deliverable < 7; deliverable++) {
    const answers = { industry, deliverable, extra: '捨てる' };
    assert.equal(data.validQuickAnswers(answers), true);
    assert.equal(data.quickTheme(answers), 'かんたん相談：' + data.questions.deliverable.options[deliverable]);
    assert.deepEqual(data.quickRecommendation(answers), data.recommendation(deliverable === 6 ? { intent: 2 } : { intent: 0, deliverable }));
  }
  for (const answers of [null, [], {}, undefined]) assert.equal(data.validQuickAnswers(answers), false);
  for (const key of data.quickRoute) {
    for (const value of [undefined, -1, 8, 0.5, '0', null, ...(key === 'deliverable' ? [7] : [])]) {
      assert.equal(data.validQuickAnswers({ industry: 0, deliverable: 6, [key]: value }), false, `${key}: ${value}`);
    }
  }
});
test('quickは必須・形式・同意・長さを検査する', () => {
  for (const key of ['name', 'email']) for (const value of ['', undefined, null]) {
    assert.ok(data.validateContactFields({ ...quickContact(), [key]: value }, true, 'quick').errors[key]);
  }
  assert.ok(data.validateContactFields({ ...quickContact(), email: 'invalid' }, true, 'quick').errors.email);
  assert.ok(data.validateContactFields(quickContact(), false, 'quick').errors.consent);
  for (const key of ['name', 'email', 'company', 'notes']) {
    assert.ok(data.validateContactFields({ ...quickContact(), [key]: 'a'.repeat(data.contactFields[key].max + 1) }, true, 'quick').errors[key]);
  }
});
test('quickのURL・電話・地域・きっかけは空文字か未指定だけ', () => {
  for (const key of ['url', 'phone', 'area', 'referral']) for (const value of ['https://example.invalid/', '0123456789', '県外・オンラインを希望', 'Instagram', ' ', null, 0, false, []]) {
    assert.ok(data.validateContactFields({ ...quickContact(), [key]: value }, true, 'quick').errors[key], `${key}: ${value}`);
  }
});
test('quickも制御文字と方向制御文字を拒む', () => {
  for (const key of Object.keys(data.contactFields)) for (const value of ['a\u0000b', 'a\u202eb', 'a\u2066b']) {
    assert.ok(data.validateContactFields({ ...quickContact(), [key]: value }, true, 'quick').errors[key]);
  }
  assert.equal(data.validateContactFields({ ...quickContact(), notes: '1行目\n2行目\t補足' }, true, 'quick').errors.notes, undefined);
});
test('第3引数なしは地域が必須で、未指定の欄も拒む', () => {
  assert.deepEqual(Object.keys(data.validateContactFields(quickContact(), true).errors).sort(), ['area', 'phone', 'referral', 'url']);
  assert.deepEqual(data.validateContactFields({ ...contact(), url: 'https://example.invalid/path?q=1#part', phone: '0123-45-6789', referral: 'Instagram' }, true), {
    value: { name: 'Local test', email: 'local-test@example.invalid', company: '', url: 'https://example.invalid/path', phone: '0123-45-6789', notes: '', area: '県外・オンラインを希望', referral: 'Instagram' }, errors: {},
  });
});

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
test('制御文字と文字方向の制御文字は全項目で拒否する（メール表示の偽装対策）', () => {
  const unsafe = ['a\u0000b', 'a\u0007b', 'a\u001bb', 'a\u007fb', 'a\u0085b', 'a\u202eb', 'a\u202ab', 'a\u2066b', 'a\u2069b'];
  for (const key of ['name', 'company', 'phone', 'notes']) {
    for (const text of unsafe) assert.ok(data.validateContactFields({ ...contact(), [key]: text }, true).errors[key], `${key} に ${JSON.stringify(text)} を通した`);
  }
  assert.ok(data.validateContactFields({ ...contact(), email: 'a\u202e@example.invalid' }, true).errors.email);
  assert.ok(data.validateContactFields({ ...contact(), url: 'https://example.invalid/a\u202eb' }, true).errors.url);
});

test('改行は補足だけ許し、他の項目では前後以外の改行を拒否する', () => {
  assert.equal(data.validateContactFields({ ...contact(), notes: '1行目\r\n2行目\t字下げ' }, true).errors.notes, undefined);
  for (const key of ['name', 'company', 'phone']) assert.ok(data.validateContactFields({ ...contact(), [key]: 'a\nb' }, true).errors[key], `${key} の途中の改行`);
  const trimmed = data.validateContactFields({ ...contact(), name: '\n Test \n' }, true);
  assert.equal(trimmed.errors.name, undefined, '前後の改行・空白は今までどおり取り除く');
  assert.equal(trimmed.value.name, 'Test');
});

test('日本語・絵文字・結合文字など、ふつうの入力は拒否しない', () => {
  for (const name of ['田中 太郎', 'Zoë Müller', '👩‍💻 Dev', 'ｶﾀｶﾅ', 'العربية', 'a‎b']) {
    assert.deepEqual(data.validateContactFields({ ...contact(), name }, true).errors, {}, name);
  }
});

test('不正な型は例外を出さず拒否、未定の回答は受け付ける', () => {
  for (const input of [null, undefined, [], {}, { name: 123 }]) assert.ok(Object.keys(data.validateContactFields(input, false).errors).length);
  assert.equal(data.validAnswers({ intent: 2, industry: 7, role: 2, current: 5, pain: [6], goal: 5, timing: 3, budget: 4 }), true);
  assert.equal(data.validAnswers({ intent: 2, industry: 7, role: 2, current: 5, pain: [1, 6], goal: 5, timing: 3, budget: 4 }), false);
});
