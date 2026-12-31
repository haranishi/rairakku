const { test } = require('node:test');
const assert = require('node:assert/strict');
const data = require('../../contact-data.js');
const addresses = require('../email-addresses.cjs');

const quickContact = () => ({ name: ' Test ', email: ' test@example.invalid ', company: '', notes: '' });
test('quickは地域なしで送れ、空の項目を補う', () => {
  const result = data.validateContactFields(quickContact(), true, 'quick');
  assert.deepEqual(result, { value: { name: 'Test', email: 'test@example.invalid', company: '', url: '', phone: '', notes: '', area: '', referral: '', links: '' }, errors: {} });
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
test('正しいメールアドレスは弾かず、書き間違いは送る前に止める（2つのフォーム共通）', () => {
  const both = email => [data.validateContactFields({ ...quickContact(), email }, true, 'quick'), data.validateContactFields({ ...contact(), email }, true)];
  for (const email of addresses.accepted) for (const result of both(email)) {
    assert.equal(result.errors.email, undefined, email);
    assert.equal(result.value.email, email, '書いたとおりに残す');
  }
  assert.equal(addresses.accepted.at(-1).length, data.contactFields.email.max, '上限いっぱいの長さも試す');
  for (const email of [...addresses.rejected, ...addresses.stricter]) for (const result of both(email)) assert.match(result.errors.email || '', /半角.*you@example\.com/, email);
});
test('日本語ドメインは両フォームで英数字表記にそろえ、変換後の長さと形式も検査する', () => {
  for (const mode of ['quick', undefined]) {
    const validate = email => data.validateContactFields({ ...(mode ? quickContact() : contact()), email }, true, mode);
    assert.deepEqual(validate(' Info+shop@例え.jp '), validate('Info+shop@xn--r8jz45g.jp'));
    for (const email of ['名前@例え.jp', 'a@例え', 'a@例え..jp', 'a@例え.jp/path', 'a@例え.jp:443',
      'a@例え.jp#x', 'a@例え.jp?x', 'a@例え.jp@other.jp', 'a@例え%2ejp', 'a@例え．jp', 'a@１２７.１',
      'a@' + '例'.repeat(60) + '.jp']) {
      assert.ok(validate(email).errors.email, email);
    }
    assert.match(validate('a'.repeat(245) + '@例え.jp').errors.email, /254文字以内/);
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
  ['simple', 'booking-starter', 'discovery', 'simple', 'analytics', 'consult'],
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
  ['standard', 'simple', 'booking-starter', 'custom', 'automation', 'standard', 'consult'].forEach((kind, deliverable) => {
    assert.equal(data.recommendation({ intent: 0, deliverable }).kind, kind);
  });
});
test('月額と個別見積もりを区別し、希望プランは5択で受け付ける', () => {
  assert.deepEqual(data.questions.budget.options, [
    'ホームページ（月6,000円）', 'ホームページ＋予約（月8,000円）', '記事サポート（月19,800円）',
    'Webアプリ・システム（お見積もり）', '相談して決めたい',
  ]);
  for (const deliverable of [0, 1, 5]) {
    const rec = data.quickRecommendation({ deliverable });
    assert.deepEqual([rec.plan, rec.price, rec.minPrice], ['ホームページ', '月6,000円（税込）', 6000]);
  }
  const booking = data.quickRecommendation({ deliverable: 2 });
  assert.deepEqual([booking.plan, booking.price, booking.minPrice], ['ホームページ＋予約', '月8,000円（税込）', 8000]);
  for (const answers of [{ intent: 0, deliverable: 3 }, { intent: 0, deliverable: 4 },
    { current: 1, goal: 1 }, { current: 1, goal: 4 }, { goal: 2 }]) {
    const rec = data.recommendation(answers);
    assert.deepEqual([rec.price, rec.minPrice, rec.period], ['お見積もり', null, '内容と素材の状況でご案内']);
  }
});
test('プランの希望を一括予算として扱わず、時期の注記だけ付ける', () => {
  const low = data.recommendation({ intent: 0, deliverable: 3, budget: 1, timing: 0 });
  assert.equal(low.notes.length, 2);
  assert.match(low.notes[0], /ご相談のときに確かめます/);
  assert.match(low.notes[1], /1か月以内/);
  const enough = data.recommendation({ intent: 0, deliverable: 3, budget: 2, timing: 2 });
  assert.deepEqual(enough.notes, ['お選びの月額プランでできる範囲は、ご相談のときに確かめます。']);
  assert.equal(enough.price, 'お見積もり');
  assert.equal(data.recommendation({ intent: 0, deliverable: 6, budget: 0, timing: 0 }).notes.length, 0);
});
test('選んだ希望プランと提案の金額が食い違わない', () => {
  const price = answers => data.recommendation({ intent: 0, ...answers }).price;
  assert.equal(price({ deliverable: 0, budget: 0 }), '月6,000円（税込）');
  assert.equal(price({ deliverable: 0, budget: 1 }), '月8,000円（税込）');
  assert.equal(price({ deliverable: 0, budget: 2 }), '月19,800円（税込）');
  assert.equal(price({ deliverable: 2, budget: 2 }), '月19,800円（税込）');
  assert.equal(price({ deliverable: 0, budget: 3 }), 'お見積もり');
  assert.equal(price({ deliverable: 0, budget: 4 }), '月6,000円（税込）');
  const needsBooking = data.recommendation({ intent: 0, deliverable: 2, budget: 0 });
  assert.equal(needsBooking.price, '月8,000円（税込）');
  assert.match(needsBooking.notes[0], /予約の受付は/);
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
});
test('相談文は5000 UTF-16コード単位まで受け付け、超過した字数を返す', () => {
  const max = data.contactFields.notes.max;
  assert.equal(max, 5000);
  for (const [mode, fields, label] of [[undefined, contact(), '補足したいこと'], ['quick', quickContact(), 'ご相談内容']]) {
    const check = notes => data.validateContactFields({ ...fields, notes }, true, mode);
    const full = 'あ'.repeat(max);
    for (const notes of [full, 'あ'.repeat(max - 2) + '🌸']) {
      const result = check(notes);
      assert.deepEqual(result.errors, {});
      assert.equal(result.value.notes, notes);
    }
    for (const [suffix, excess] of [['あ', 1], ['🌸', 2]]) {
      assert.deepEqual(check(full + suffix).errors, {
        notes: label + 'は' + max + '文字以内で入力してください（あと' + excess + '字減らしてください）。',
      });
    }
  }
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

// ---- お店のリンク（quick のときだけ・改行区切りで複数） ----
const links = raw => data.validateContactFields({ ...quickContact(), links: raw }, true, 'quick');
test('お店のリンクは、複数を正規化し、同じものは1つにまとめる', () => {
  const raw = ' https://example.invalid/shop?utm=1#top \r\n\n https://www.instagram.com/shop.lk/ \nhttps://example.invalid/shop\nhttp://example.invalid/map/ ';
  const result = links(raw);
  assert.deepEqual(result.errors, {});
  assert.equal(result.value.links, 'https://example.invalid/shop\nhttps://www.instagram.com/shop.lk/\nhttp://example.invalid/map/');
  // 正規化したものを送り直しても同じ（クライアントが正規化して送り、サーバーが検査し直しても変わらない）
  assert.equal(links(result.value.links).value.links, result.value.links);
});
test('お店のリンクは、未指定・空・空行だけなら空で、エラーにならない', () => {
  for (const raw of [undefined, '', '\n  \n']) assert.deepEqual([links(raw).value.links, links(raw).errors.links], ['', undefined], String(raw));
});
test('お店のリンクは、URLでないもの・安全でないものを拒む', () => {
  const bad = ['example.invalid/shop', 'www.example.invalid', '@shop.lk', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.invalid/', 'https://user:pw@example.invalid/', 'https://localhost/', 'https://example.invalid/ お店', '文字だけ', 'https://example.invalid/\n見てください'];
  for (const raw of bad) {
    const result = links(raw);
    assert.equal(result.errors.links, 'お店のリンクは、https:// から始まる形で、1行に1つずつ入力してください。', raw);
    assert.equal(result.value.links, '', raw);
  }
});
test('お店のリンクは、5つまで・600文字まで・1行300文字まで・制御文字なし・文字列だけ', () => {
  const many = n => Array.from({ length: n }, (_, i) => 'https://e' + i + '.example.invalid/').join('\n');
  assert.equal(links(many(5)).errors.links, undefined);
  assert.equal(links(many(6)).errors.links, 'お店のリンクは5つまでです。');
  assert.equal(links('https://example.invalid/' + 'a'.repeat(276)).errors.links, undefined); // ちょうど300文字
  assert.ok(links('https://example.invalid/' + 'a'.repeat(277)).errors.links); // 301文字
  assert.equal(links('x'.repeat(601)).errors.links, 'お店のリンクは600文字以内で入力してください。');
  for (const raw of ['https://example.invalid/\u0000', 'https://example.invalid/\u202e', 'https://example.invalid/\u2028x']) assert.equal(links(raw).errors.links, 'お店のリンクに使えない文字が含まれています。', escape(raw));
  for (const raw of [123, null, ['https://example.invalid/'], {}]) assert.equal(links(raw).errors.links, 'お店のリンクの入力を確認してください。', String(raw));
});
test('お店のリンクは、相談メモ（第3引数なし）では見ない', () => {
  const result = data.validateContactFields({ name: 'Test', email: 'test@example.invalid', company: '', url: '', phone: '', notes: '', area: '県外・オンラインを希望', referral: '', links: 'x' }, true);
  assert.deepEqual(result.errors, {});
  assert.equal('links' in result.value, false);
});

// ---- ご用件（purpose）とご希望の日時（slots） ----
test('ご用件の語彙・経路・テーマ・提案は4用件で設計どおり', () => {
  assert.deepEqual(data.purposes, ['consult', 'estimate', 'online', 'sales']);
  assert.equal(data.questions.purpose.label, 'ご用件');
  assert.deepEqual(data.questions.purpose.options, [
    'まずは相談したい', '見積もりを依頼したい', 'オンラインで話したい', '営業・ご提案のご連絡',
  ]);
  assert.deepEqual(data.quickRoute, ['industry', 'deliverable']);
  for (const key of ['consult', 'estimate', 'online']) {
    assert.deepEqual(data.quickRouteFor(key), ['purpose', 'industry', 'deliverable'], key);
  }
  assert.deepEqual(data.quickRouteFor('sales'), ['purpose']);
  assert.equal(data.quickTheme({ purpose: 0, deliverable: 0 }), 'かんたん相談：ホームページ（複数ページ）');
  assert.equal(data.quickTheme({ purpose: 1, deliverable: 0 }), '見積もり依頼：ホームページ（複数ページ）');
  assert.equal(data.quickTheme({ purpose: 2, deliverable: 6 }), 'オンライン相談：その他・相談して決めたい');
  assert.equal(data.quickTheme({ purpose: 3 }), '営業・ご提案のご連絡');
  assert.deepEqual(data.quickRecommendation({ purpose: 3 }), {
    kind: 'sales', name: '営業・ご提案のご連絡', plan: '営業', price: '-', period: '-', description: '', notes: [],
  });
  for (const purpose of [0, 1, 2]) {
    assert.deepEqual(data.quickRecommendation({ purpose, deliverable: 2 }), data.quickRecommendation({ deliverable: 2 }));
  }
});

test('validQuickAnswersは用件なし旧形式と4用件を区別し、営業は業種なしを通し不正値を拒む', () => {
  assert.equal(data.validQuickAnswers({ industry: 0, deliverable: 6 }), true);
  for (const purpose of [0, 1, 2]) {
    assert.equal(data.validQuickAnswers({ purpose, industry: 0, deliverable: 6 }), true);
    assert.equal(data.validQuickAnswers({ purpose }), false);
    assert.equal(data.validQuickAnswers({ purpose, industry: 0 }), false);
    assert.equal(data.validQuickAnswers({ purpose, deliverable: 6 }), false);
  }
  assert.equal(data.validQuickAnswers({ purpose: 3 }), true);
  assert.equal(data.validQuickAnswers({ purpose: 3, industry: '無視される余分な値' }), true);
  for (const bad of [-1, 4, 0.5, '0', null, NaN, []]) {
    assert.equal(data.validQuickAnswers({ purpose: bad, industry: 0, deliverable: 6 }), false, String(bad));
  }
});

test('4用件の連絡先検証: オンラインはslots必須、営業は会社名とご提案内容必須、それ以外はslots拒否', () => {
  // consult / estimate: 必須は name・email のみ、slots は含まれず値があればエラー
  for (const purpose of ['consult', 'estimate']) {
    const ok = data.validateContactFields(quickContact(), true, 'quick', purpose);
    assert.deepEqual(ok.errors, {}, purpose);
    assert.equal('slots' in ok.value, false, purpose);
    for (const badSlot of ['12/15午後', ' ', null, 0]) {
      assert.ok(data.validateContactFields({ ...quickContact(), slots: badSlot }, true, 'quick', purpose).errors.slots, `${purpose}: ${String(badSlot)}`);
    }
  }
  // online: slots 必須、前後空白トリム、300字・1行・制御文字なし
  for (const empty of [undefined, '', '   ']) {
    assert.equal(data.validateContactFields({ ...quickContact(), slots: empty }, true, 'quick', 'online').errors.slots, 'ご希望の日時を入力してください。');
  }
  const onlineOk = data.validateContactFields({ ...quickContact(), slots: '  12/15（火）午後  ' }, true, 'quick', 'online');
  assert.deepEqual(onlineOk.errors, {});
  assert.equal(onlineOk.value.slots, '12/15（火）午後');
  assert.ok(data.validateContactFields({ ...quickContact(), slots: 'あ'.repeat(301) }, true, 'quick', 'online').errors.slots);
  for (const bad of ['12/15\n12/16', '12/15\t午後', '12/15\u0000', '12/15\u202e', '12/15\u2066']) {
    assert.ok(data.validateContactFields({ ...quickContact(), slots: bad }, true, 'quick', 'online').errors.slots, JSON.stringify(bad));
  }
  // sales: company と notes が必須、slots があるとエラー、5000字超過は「ご提案の内容」
  const salesEmpty = data.validateContactFields(quickContact(), true, 'quick', 'sales');
  assert.equal(salesEmpty.errors.company, '会社名を入力してください。');
  assert.equal(salesEmpty.errors.notes, 'ご提案の内容を入力してください。');
  const salesOk = data.validateContactFields({ ...quickContact(), company: 'テスト株式会社', notes: 'ご提案の内容です。' }, true, 'quick', 'sales');
  assert.deepEqual(salesOk.errors, {});
  assert.equal('slots' in salesOk.value, false);
  assert.ok(data.validateContactFields({ ...quickContact(), company: 'A社', notes: '提案', slots: '12/15' }, true, 'quick', 'sales').errors.slots);
  const salesOver = data.validateContactFields({ ...quickContact(), company: 'A社', notes: 'あ'.repeat(5001) }, true, 'quick', 'sales');
  assert.equal(salesOver.errors.notes, 'ご提案の内容は5000文字以内で入力してください（あと1字減らしてください）。');
  // 相談メモ（mode なし）: slots が未指定・空なら通って value に入らず、値があれば拒否
  const wizardOk = data.validateContactFields(contact(), true);
  assert.deepEqual(wizardOk.errors, {});
  assert.equal('slots' in wizardOk.value, false);
  assert.ok(data.validateContactFields({ ...contact(), slots: '12/15午後' }, true).errors.slots);
});

test('営業では欄の名前どおり「サービス資料・サイトのURL」でエラーを返し、ほかは今までの「お店のリンク」のまま', () => {
  const input = { name: 'A', email: 'a@example.invalid', company: 'X社', notes: '提案', links: 'not a url' };
  assert.equal(data.validateContactFields(input, true, 'quick', 'sales').errors.links, 'サービス資料・サイトのURLは、https:// から始まる形で、1行に1つずつ入力してください。');
  const consult = data.validateContactFields(input, true, 'quick', 'consult').errors.links;
  assert.equal(consult, 'お店のリンクは、https:// から始まる形で、1行に1つずつ入力してください。');
  assert.equal(data.validateContactFields(input, true, 'quick').errors.links, consult);
  const many = { ...input, links: Array.from({ length: 6 }, (_, i) => 'https://example.invalid/' + i).join('\n') };
  assert.equal(data.validateContactFields(many, true, 'quick', 'sales').errors.links, 'サービス資料・サイトのURLは5つまでです。');
  assert.equal(data.validateContactFields(many, true, 'quick', 'estimate').errors.links, 'お店のリンクは5つまでです。');
});
