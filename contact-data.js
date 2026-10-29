/* Shared, public vocabulary. No credentials or contact details belong here. */
(function (root) {
  'use strict';
  var questions = {
    intent: { title: '今日は、どちらに近いですか？', label: 'ご相談の入口', options: ['作りたいものが決まっている', '困りごとはあるが、何を頼めばいいか分からない', 'なんとなく相談してみたい'] },
    industry: { title: 'どんなお仕事ですか？', label: '業種', options: ['飲食店・カフェ・バー', '美容・サロン・治療院', '教室・スクール', '宿泊・観光・レジャー', '小売・EC', 'クリニック・医療', '士業・コンサル・BtoB', 'その他・個人'] },
    role: { title: 'お仕事での立場を教えてください。', label: 'お立場', options: ['オーナー・代表（自分で決められる）', '担当者（社内で相談して決める）', '個人・その他'] },
    current: { title: '今のホームページや発信の状況は？', label: '現在の状況', options: ['ホームページがない', 'ある。でも古い・スマホで見づらい', 'ある。でも更新できていない', 'ある。でも問い合わせが来ない', 'SNSだけ運用している', 'よく分からない'] },
    pain: { title: 'いま、困っていることは？', label: 'お困りごと', multiple: true, options: ['新しいお客さんが増えない', '予約・問い合わせの対応に追われる', '紙・Excel・LINEでの管理が大変', 'お店・会社の魅力が伝わっていない気がする', '求人・採用がうまくいかない', '何を頼めばいいか分からない', '特にない・まだ分からない'] },
    deliverable: { title: '作りたいものを教えてください。', label: '作りたいもの', options: ['ホームページ（複数ページ）', '1ページのLP', '予約・問い合わせの仕組み', 'Webアプリ・業務システム', '自動化・データ集計', '今あるサイトのリニューアル', 'その他・相談して決めたい'] },
    goal: { title: '3か月後、こうなっていたら嬉しいのは？', label: '目指したいこと', options: ['新しいお客さんが増える', '予約・問い合わせを自動で受け付けられる', '手作業が減って、本業に集中できる', 'お店・会社の魅力がきちんと伝わる', '数字を見て、次にやることが分かる', '気軽に相談できる相手がいる'] },
    timing: { title: 'いつごろ始めたいですか？', label: '希望の時期', options: ['できるだけ早く（1か月以内）', '3か月以内', '半年以内', 'まだ決めていない'] },
    budget: { title: 'ご予算のイメージはありますか？', label: 'ご予算', options: ['〜10万円', '10〜30万円', '30〜100万円', '100万円〜', '相場を知りたい・未定'] }
  };
  var descriptions = {
    intent: '答えに合わせて、質問を減らします。',
    industry: '業種に合った、お客様とのつながり方を考えます。',
    role: '決め方に合わせて、ご提案の進め方を調整します。',
    current: '今あるものは活かしながら考えます。',
    pain: '困りごとから、必要な仕組みを一緒に整理します。',
    deliverable: '規模と進め方の目安を出します。',
    goal: 'いちばん近いものを1つ。これが、ご相談の目的になります。',
    timing: '急ぎの場合は、小さく始める方法も考えます。',
    budget: '「未定」で大丈夫です。相場も一緒にお伝えします。'
  };
  Object.keys(questions).forEach(function (key) { questions[key].description = descriptions[key]; });
  function route(answers) {
    return ['intent', 'industry', 'role'].concat(answers.intent === 0 ? ['deliverable'] : ['current', 'pain']).concat(['goal', 'theme', 'timing', 'budget', 'summary', 'contact']);
  }
  function recommendation(answers) {
    var kind = 'consult';
    if (answers.intent === 0) {
      if ([0, 5].includes(answers.deliverable)) kind = 'standard';
      if ([1, 2].includes(answers.deliverable)) kind = 'simple';
      if (answers.deliverable === 3) kind = 'custom';
      if (answers.deliverable === 4) kind = 'automation';
    } else {
      var existing = [1, 2, 3].includes(answers.current);
      if ([0, 3].includes(answers.goal)) {
        if (existing) kind = 'standard';
        else if ([0, 4].includes(answers.current)) kind = 'simple';
      }
      if (answers.goal === 1) {
        if (existing) kind = 'booking-existing';
        else if (answers.current === 0) kind = 'booking-starter';
        else if (answers.current === 4) kind = 'simple';
      }
      if (answers.goal === 2) kind = 'discovery';
      if (answers.goal === 4) kind = 'analytics';
    }
    var plans = {
      simple: { name: '小さく始める、サイト・導線づくり', description: 'まずは1ページのサイトを入口に。SNSや予約・問い合わせにつながる導線を整えます。', plan: 'Simple', price: '5万円〜', minPrice: 50000, period: '2〜4週間が目安' },
      standard: { name: '魅力が伝わり、相談につながるサイトへ', description: '複数ページの構成・デザインから、検索されやすさや表示速度まで見直します。', plan: 'Standard', price: '30万円〜', minPrice: 300000, period: '2〜3か月が目安' },
      'booking-starter': { name: '予約・問い合わせの入口をつくる', description: '予約ページを用意し、GoogleマップやLINEからつながる導線を整理します。', plan: 'Simple〜Standard', price: '5万円〜・連携する範囲でお見積もり', minPrice: 50000, period: '1〜2か月が目安' },
      'booking-existing': { name: '今のサイトに、予約・問い合わせの仕組みを', description: '既存サイトを活かして予約・問い合わせ導線を追加し、Googleマップなどとの連携を考えます。', plan: '既存サイトの改善', price: '10〜30万円が目安', minPrice: 100000, period: '1〜2か月が目安' },
      analytics: { name: '数字から、次の改善が分かる状態へ', description: 'GA4の計測設計と週次レポートの自動化をご提案します。サイト全体の作り直しを前提にしません。', plan: 'Simple〜', price: '5万円〜', minPrice: 50000, period: '2〜4週間が目安' },
      custom: { name: '業務に合ったWebアプリ・システムを', description: '必要な機能と使う人を整理し、要件定義から設計・開発を進めます。', plan: 'Custom', price: '50万円〜', minPrice: 500000, period: '要件を整理した後にご提案' },
      automation: { name: '自動化したい作業から、範囲を整理', description: 'まず対象の作業とデータを確認。小さな自動化はSimpleから、独自システムの開発はCustomを目安に考えます。', plan: 'Simple〜Custom', price: '5万円〜・規模に応じてお見積もり', minPrice: 50000, period: '要件を整理した後にご提案' },
      discovery: { name: '手作業を減らす方法を、一緒に整理', description: 'まずは30分の無料相談で、業務のどこを自動化するか整理します。必要な範囲を決めてからご提案します。', plan: 'Custom・要件整理から', price: '制作費は要件を整理してお見積もり', minPrice: null, period: '制作範囲を決めてからご案内' },
      consult: { name: 'まずは、やりたいことを一緒に整理', description: '30分の無料相談で、今の状況と優先したいことを整理します。作るものが決まっていなくても大丈夫です。', plan: '無料相談', price: '相談・お見積もり無料', minPrice: null, period: '制作の範囲・期間はご相談後に確認' }
    };
    var recommendation = Object.assign({ kind: kind }, plans[kind]);
    var upperBudget = [100000, 300000, 1000000, null, null][answers.budget];
    recommendation.notes = [];
    if (upperBudget && recommendation.minPrice > upperBudget) recommendation.notes.push('ご予算に合わせて、優先する範囲を絞るところからご相談できます。');
    if (answers.timing === 0 && !['simple', 'analytics', 'consult'].includes(kind)) recommendation.notes.push('1か月以内をご希望の場合は、先に公開する範囲を絞れるかご相談します。ご希望日までの完成を保証するものではありません。');
    return recommendation;
  }
  var contactFields = {
    name: { label: 'お名前', max: 50 }, email: { label: 'メールアドレス', max: 254 },
    company: { label: '会社・お店の名前', max: 100 }, url: { label: '現在のサイトURL', max: 500 },
    phone: { label: '電話番号', max: 30 }, notes: { label: '補足したいこと', max: 1000 },
    area: { label: 'ご相談の地域', max: 30, options: ['秋田県内（訪問も相談したい）', '県外・オンラインを希望'] },
    referral: { label: 'Lilacを知ったきっかけ', max: 30, options: ['Instagram', 'Google検索', '紹介・口コミ', '名刺・QRコード', 'その他'] }
  };
  // 制御文字と、文字の表示順を入れ替える方向制御文字。メールの件名・本文で表示を偽装できるので、
  // 全項目で拒否する。改行とタブは自由記述(notes)だけ許す。
  // 正規表現は \u エスケープだけで書く（方向制御文字そのものをソースに書かない）。
  var UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
  var LINE_BREAK = /[\t\r\n\u2028\u2029]/;
  // 短いフォームの「お店のリンク」。ホームページ・Instagram・Googleマップなどを、1行に1つずつ書いてもらう。
  // 公開されている http / https のURLだけを受け、? 以降と # 以降は保存しない（相談メモのURL欄と同じ決まり）。
  var LINKS = { text: 600, line: 300, count: 5 };
  function normalizeLink(line) {
    // URLの途中に空白がある行（「URL お店の名前」のような書き方）は、空白が %20 に化けて通ってしまうので拒む。
    if (line.length > LINKS.line || /\s/.test(line)) return '';
    try {
      var url = new URL(line);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hostname.indexOf('.') < 1) return '';
      return url.origin + url.pathname;
    } catch (e) { return ''; }
  }
  function validateLinks(raw) {
    if (raw === undefined || raw === '') return { value: '', error: '' };
    if (typeof raw !== 'string') return { value: '', error: 'お店のリンクの入力を確認してください。' };
    if (raw.length > LINKS.text) return { value: '', error: 'お店のリンクは' + LINKS.text + '文字以内で入力してください。' };
    if (UNSAFE.test(raw) || /[\u2028\u2029]/.test(raw)) return { value: '', error: 'お店のリンクに使えない文字が含まれています。' };
    var found = [], lines = raw.split(/\r\n|\r|\n/).map(function (line) { return line.trim(); }).filter(Boolean);
    for (var i = 0; i < lines.length; i++) {
      var link = normalizeLink(lines[i]);
      if (!link) return { value: '', error: 'お店のリンクは、https:// から始まる形で、1行に1つずつ入力してください。' };
      if (!found.includes(link)) found.push(link);
    }
    if (found.length > LINKS.count) return { value: '', error: 'お店のリンクは' + LINKS.count + 'つまでです。' };
    return { value: found.join('\n'), error: '' };
  }
  function validateContactFields(input, consent, mode) {
    var value = {}, errors = {};
    Object.keys(contactFields).forEach(function (key) {
      var field = contactFields[key], raw = input && input[key];
      if (mode === 'quick' && ['url', 'phone', 'area', 'referral'].includes(key)) {
        value[key] = '';
        if (raw !== undefined && raw !== '') errors[key] = field.label + 'の入力を確認してください。';
        return;
      }
      value[key] = typeof raw === 'string' ? raw.trim() : '';
      if (typeof raw !== 'string') errors[key] = field.label + 'の入力を確認してください。';
      else if (raw.length > field.max) errors[key] = field.label + 'は' + field.max + '文字以内で入力してください。';
      else if (UNSAFE.test(raw) || (key !== 'notes' && LINE_BREAK.test(value[key]))) errors[key] = field.label + 'に使えない文字が含まれています。';
    });
    if (!value.name) errors.name = 'お名前を入力してください。';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) errors.email = 'メールアドレスを例の形式で入力してください（例：you@example.com）。';
    if (mode !== 'quick' && !contactFields.area.options.includes(value.area)) errors.area = 'ご相談の地域を選んでください。';
    if (value.referral && !contactFields.referral.options.includes(value.referral)) errors.referral = '知ったきっかけを選択肢から選んでください。';
    if (value.phone && (!/^[0-9+()\-\s]{6,30}$/.test(value.phone) || value.phone.replace(/\D/g, '').length < 6)) errors.phone = '電話番号は半角数字で入力してください。ハイフン・括弧・＋も使えます。';
    if (value.url) {
      try {
        var url = new URL(value.url);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid');
        value.url = url.origin + url.pathname;
      } catch (e) { errors.url = '公開されている http / https のサイトURLを入力してください。'; }
    }
    if (mode === 'quick') {
      var links = validateLinks(input && input.links);
      value.links = links.value;
      if (links.error) errors.links = links.error;
    }
    if (consent !== true) errors.consent = '情報の利用目的とプライバシーポリシーをご確認のうえ、同意してください。';
    return { value: value, errors: errors };
  }
  function validAnswers(answers) {
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
    return route(answers).filter(function (key) { return questions[key]; }).every(function (key) {
      var q = questions[key], value = answers[key];
      var valid = function (i) { return Number.isInteger(i) && i >= 0 && i < q.options.length; };
      return q.multiple ? Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(valid) && !(value.includes(6) && value.length > 1) : valid(value);
    });
  }
  function theme(answers) {
    return ['新しいお客さんと出会う入口をつくる', '予約・問い合わせを自動で受け付ける仕組みをつくる', '手作業を減らし、本業に集中できる仕組みをつくる', 'お店・会社の魅力が伝わる見せ方を整える', '数字から、次の改善が分かる仕組みをつくる', 'いつでも相談できる伴走相手を見つける'][answers.goal];
  }
  var quickRoute = ['industry', 'deliverable'];
  function validQuickAnswers(answers) {
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
    return quickRoute.every(function (key) {
      var value = answers[key];
      return Number.isInteger(value) && value >= 0 && value < questions[key].options.length;
    });
  }
  function quickTheme(answers) {
    return 'かんたん相談：' + questions.deliverable.options[answers.deliverable];
  }
  function quickRecommendation(answers) {
    return recommendation(answers.deliverable === 6 ? { intent: 2 } : { intent: 0, deliverable: answers.deliverable });
  }
  var data = { questions: questions, route: route, theme: theme, recommendation: recommendation, validAnswers: validAnswers, contactFields: contactFields, validateContactFields: validateContactFields, quickRoute: quickRoute, validQuickAnswers: validQuickAnswers, quickTheme: quickTheme, quickRecommendation: quickRecommendation };
  if (typeof module !== 'undefined' && module.exports) module.exports = data;
  else root.LilacContactData = data;
})(typeof window === 'undefined' ? globalThis : window);
