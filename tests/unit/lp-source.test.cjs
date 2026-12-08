const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, existsSync, statSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');
let lp, home;
const attr = (n, key) => n.attrs?.find(a => a.name === key)?.value;
const has = (n, cls) => (attr(n, 'class') || '').split(/\s+/).includes(cls);
function all(n, predicate) { return [...(predicate(n) ? [n] : []), ...(n.childNodes || []).flatMap(c => all(c, predicate))]; }
const one = (n, predicate) => { const found = all(n, predicate); assert.ok(found.length, 'missing expected element'); return found[0]; };
const byClass = (n, cls) => all(n, x => has(x, cls));
const byId = id => one(lp, x => attr(x, 'id') === id);
function text(n) { return ['script', 'style', 'noscript', 'template'].includes(n.tagName) || attr(n, 'aria-hidden') === 'true' ? '' : n.nodeName === '#text' ? n.value : (n.childNodes || []).map(text).join(''); }
const norm = n => (typeof n === 'string' ? n : text(n)).replace(/\s+/g, '');
const findText = (n, cls) => norm(one(n, x => has(x, cls)));
before(async () => { const { parse } = await import('parse5'); lp = parse(read('lp.html'), { sourceCodeLocationInfo: true }); home = parse(read('index.html')); });

test('名刺は実画像と同じ寸法を予約し、表裏の説明と原寸へのリンクを持つ', async () => {
  const { parse } = await import('parse5');
  const about = parse(read('about.html'));
  const sides = ['front', 'back'];
  const cards = all(about, n => n.tagName === 'img' && /^assets\/card-/.test(attr(n, 'src')));
  assert.equal(cards.length, sides.length);
  cards.forEach((card, index) => {
    const side = sides[index], file = `assets/card-${side}.png`;
    const png = readFileSync(path.join(root, file));
    assert.deepEqual([Number(attr(card, 'width')), Number(attr(card, 'height'))], [png.readUInt32BE(16), png.readUInt32BE(20)]);
    assert.equal(attr(card, 'src'), file + '?v=2');
    assert.equal(attr(card.parentNode, 'href'), attr(card, 'src'));
    assert.match(attr(card, 'alt'), side === 'front' ? /連絡先.*二次元コード/ : /ロゴ/);
    if (side === 'front') {
      const contacts = one(card.parentNode.parentNode, n => has(n, 'card-contacts'));
      assert.deepEqual(all(contacts, n => n.tagName === 'a').map(a => attr(a, 'href')),
        ['mailto:lilac.webstudio00@gmail.com', 'tel:08084777876']);
    }
  });
});

const elements = (node, tag) => all(node, n => n.tagName === tag);
test('LPの節と、PC・スマホのナビが掲載順に並ぶ', () => {
  assert.deepEqual(elements(byId('main'), 'section').map(n => attr(n, 'id')),
    ['top', 'draft', 'voices', 'solution', 'projects', 'pricing', 'flow', 'switch', 'compare', 'faq', 'contact']);
  for (const nav of [byClass(lp, 'nav')[0], byId('menu')]) {
    assert.deepEqual(elements(nav, 'a').map(a => [attr(a, 'href'), text(a)]), [
      ['#projects', '制作実績'], ['#pricing', '料金'], ['#compare', '他社との比較'], ['#faq', 'よくある質問'],
    ]);
  }
});

const flowLead = '文章と写真がそろっていれば、制作は最短3日、申し込みから公開まで最短1週間が目安です（5ページまで）。';
const flowPreview = '素材がそろってから、最短3日で確認用の画面をお見せします。直しは何回でも月額内です（5ページまで）。';
const flowNote = '最短の日数は、5ページまでで、文章と写真がそろい、ご確認のお返事が早い場合の目安です。予約つきプランなど機能を加える場合、ページ数が多い場合、文章や写真づくりから始める場合は、お見積もりのときに日数をお伝えします。';
const durationAnswer = '文章と写真がそろっていて5ページまでの場合、制作は最短3日、申し込みから公開までは最短1週間が目安です。ご確認のお返事が早いほど、短くなります。予約つきプランなど機能を加える場合や、ページ数が多い場合、文章や写真づくりから始める場合は、お見積もりのときに日数をお伝えします。実際の公開日は、ご契約の前にお伝えします。';

test('公開までの6段階と、制作・公開の目安を示す条件', () => {
  const flow = byId('flow');
  const steps = elements(flow, 'ol')[0].childNodes.filter(n => n.tagName === 'li');
  assert.deepEqual(steps.map(n => text(elements(n, 'h3')[0])),
    ['申し込み', 'ご連絡', 'お見積もり・ご契約', '文章・写真のお預かり', '制作・ご確認', '公開']);
  assert.equal(findText(flow, 'lead'), flowLead);
  assert.equal(text(elements(steps[4], 'p')[0]), flowPreview);
  assert.equal(findText(flow, 'lp-flow__note'), flowNote);
  assert.deepEqual(byClass(flow, 'lp-number').map(n => n.childNodes[0].value), ['01', '02', '03', '04', '05', '06']);
});

test('乗り換えの案内に札3枚、確認事項3つとFAQのリンクがある', () => {
  const section = byId('switch');
  const cards = elements(byClass(section, 'lp-switch__cards')[0], 'li');
  assert.deepEqual(cards.map(n => text(elements(n, 'h3')[0])),
    ['直しのたびの請求なし', '毎月の費用が分かりやすい', '切り替えまでは今のまま']);
  const check = byClass(section, 'lp-switch__check')[0];
  const list = elements(check, 'ul')[0];
  assert.deepEqual(elements(list, 'li').map(text), [
    '今の契約の解約条件（最低契約期間・違約金・申し出の時期）',
    '今のドメインの名義と、更新の期限',
    '文章や写真のデータが手元にあるか（権利は、前の制作会社との契約で決まっていることがあります）',
  ]);
  assert.deepEqual(elements(check, 'a').map(a => [text(a), attr(a, 'href')]), [['よくある質問', '#faq']]);
  for (const [id, label] of [['flow', '相談だけする'], ['switch', '乗り換えの相談をする']]) {
    const actions = byClass(byId(id), 'lp-center')[0];
    assert.deepEqual(elements(actions, 'a').map(a => [text(a), attr(a, 'href')]), [
      ['ホームページ案を無料で作る', '#draft'], [label, '#contact'],
    ]);
  }
});

test('札・見出し・無料作成の3画面と、解決・比較からの入口', () => {
  const top = byId('top'), draft = byId('draft');
  assert.deepEqual(elements(top, 'li').map(norm), ['制作費0円', '直し何回でも', '最低契約期間なし']);
  const entry = byClass(byId('header'), 'header-cta')[0];
  assert.deepEqual([text(entry), attr(entry, 'href')], ['無料で案を作る', '#draft']);
  const title = elements(top, 'h1')[0];
  assert.deepEqual(title.childNodes.filter(n => n.tagName === 'span').map(text), [
    '秋田・由利本荘のホームページ制作', '“思いを形に”', '月額6,000円（税込）〜で叶う', 'ホームページ制作＆運用代行',
  ]);
  assert.ok(has(one(draft, n => has(n, 'lp-draft-steps')), 'hero__cta'));
  assert.equal(text(elements(draft, 'h2')[0]), 'ホームページ案を無料作成');
  assert.equal(findText(draft, 'lp-draft__ribbon'), '契約不要、申し込みは1分');
  assert.deepEqual(elements(top, 'img').map(img => [attr(img, 'src'), attr(img, 'width'), attr(img, 'height'), attr(img, 'alt')]),
    [['assets/lp/draft-mock.webp', '1200', '760', 'ホームページ案の画面のイメージ（見本）']]);
  assert.match(read('lp.css'), /url\("assets\/lp\/hero-bg\.webp"\)/);
  assert.ok(existsSync(path.join(root, 'assets/lp/hero-bg.webp')));
  const steps = elements(byId('draft-form'), 'fieldset');
  assert.deepEqual(steps.map(n => norm(elements(n, 'legend')[0])), [
    '1/4今回つくりたいサイトに近いものは？', '2/4ホームページで実現したいことは？', '3/4あなたの事業を教えてください',
  ]);
  assert.deepEqual(elements(steps[0], 'label').map(text), ['ホームページ', 'LP（1ページ）', 'おまかせ']);
  assert.deepEqual(elements(steps[1], 'label').map(text), ['問い合わせ', '予約・来店', '採用', 'お店を知ってもらう', 'その他']);
  assert.deepEqual(elements(steps[2], 'label').map(text), ['業種（必須）', 'お店・会社の名前（任意）', 'どんな商品・サービスですか？（必須）', '今のサイトやSNSのURL（任意）']);
  assert.ok(norm(steps[2]).includes('写真は、あとから返信メールに添付できます。'));
  assert.equal(text(byId('quick-draft-note')), '4/4　お名前とメールアドレスを入れ、同意にチェックして「無料で相談する」を押すと、ホームページ案の申し込みになります。');
  assert.doesNotMatch(text(top), /GTR|制作事例|支援事例/);
  for (const id of ['solution', 'compare']) {
    const links = elements(byClass(byId(id), 'lp-center')[0], 'a');
    assert.deepEqual(links.map(a => [attr(a, 'href'), text(a)]), [
      ['#draft', 'ホームページ案を無料で作る'], ['#contact', '相談だけする'],
    ]);
  }
});

test('6枚の悩みと4項目の強みと代表紹介を掲載し、飾りの英字と生成した挿絵を置かない', () => {
  const voices = byId('voices'), solution = byId('solution');
  assert.deepEqual([voices, solution].map(s => norm(elements(s, 'h2')[0])),
    ['こんな悩みを解決します', 'その悩み、ライラックで全部解決できます。']);
  assert.equal(byClass(lp, 'lp-section-word').length, 0);
  assert.equal(byClass(lp, 'lp-issue-shape').length, 0);
  assert.equal(elements(voices, 'img').length, 0);
  const issues = elements(voices, 'li');
  assert.deepEqual(issues.map(norm), [
    '制作費を一括で払うのは高い', '直すたびに料金がかかるのは困る', '長い契約に縛られるのが不安',
    'お店のことを伝える場所がない', '更新できず情報が古いまま', '予約の電話や返信に追われている',
  ]);
  issues.forEach((card, i) => {
    assert.equal(elements(card, 'br').length, 1);
    assert.equal(attr(elements(card, 'svg')[0], 'aria-hidden'), 'true');
    assert.ok(has(card, 'reveal'));
    assert.equal(attr(card, 'data-d'), String(i + 1));
  });
  // アイコンは Phosphor Icons（MIT）。条文を同じ場所に置き、HTMLにも出どころを書く。
  assert.match(read('lp.html'), /Phosphor Icons（MIT License, Copyright \(c\) 2023 Phosphor Icons）/);
  assert.match(read('assets/lp/phosphor-LICENSE.txt'), /MIT License\s+Copyright \(c\) 2023 Phosphor Icons/);
  elements(solution, 'li').forEach((card, i) => {
    const num = one(card, n => has(n, 'lp-number'));
    assert.deepEqual([num.childNodes[0].value, attr(num, 'aria-hidden')], ['0' + (i + 1), 'true']);
    assert.equal(elements(card, 'img').length, 0);
  });
  assert.deepEqual(elements(solution, 'li').map(card => [norm(elements(card, 'h3')[0]), norm(elements(card, 'p')[0])]), [
    ['制作費0円', 'まとまった支払いは要りません。月額はご契約の月から。'],
    ['直し回数無制限', '文章・写真はもちろん、デザインの修正や作り直しも月額内です（5ページまで）。'],
    ['最低契約期間なし', '解約はいつでも申し込めます。'],
    ['予約の受付もおまかせ', '月8,000円（税込）のプランなら、予約の受付と確認メールが自動に。'],
  ]);
  const portrait = elements(byClass(solution, 'lp-representative')[0], 'img')[0];
  assert.equal(attr(portrait, 'src'), 'assets/about-portrait-v2.webp');
  assert.equal(attr(portrait, 'alt'), '代表 西原 一輝の似顔絵');
  assert.ok(text(solution).includes('企画から公開後まで、窓口は代表の西原ひとりです。'));
  assert.equal(text(one(solution, n => attr(n, 'href') === 'about.html')), 'わたしについて');
});

test('LPの実績6件の順序と公開先、制作事例一覧の掲載内容', async () => {
  const cards = elements(byId('projects'), 'article');
  const titles = cards.map(c => text(elements(c, 'h3')[0]));
  assert.deepEqual(titles, ['GT-R体験ドライブ「GTR TOKYO」', '複合施設「にかほのほかに」', '市民科学アプリ「ザリダス」', 'シフト管理アプリ「シュフト」', '花束づくりアプリ「Bouquet Studio」', '3Dの魚さばきアプリ「さばき場」']);
  const urls = ['https://www.gtrtokyo.com/ja', 'https://99glam.com/nikahonohokani/', 'https://zaridasu.com', 'https://sihuto-app.vercel.app', 'https://day88.rairakku.com/', 'https://rairakku.com/100days/day-097-sabakiba/'];
  cards.forEach((card, i) => {
    const link = elements(card, 'a')[0];
    assert.deepEqual(['href', 'target', 'rel'].map(k => attr(link, k)), [urls[i], '_blank', 'noopener']);
  });
  const { parse } = await import('parse5');
  const works = parse(read('works.html')), portfolio = byClass(works, 'work-card');
  assert.equal(portfolio.length, 7);
  for (const [i, file] of [[4, 'bouquet-studio'], [5, 'sabakiba']]) {
    assert.equal(attr(elements(cards[i], 'img')[0], 'src'), `assets/works/${file}.webp`);
    assert.ok(existsSync(path.join(root, `assets/works/${file}.webp`)));
    assert.ok(portfolio.some(c => attr(elements(c, 'a')[0] || { attrs: [] }, 'href') === urls[i]), urls[i]);
  }
  assert.doesNotMatch(read('works.html'), /自社サイト（このサイト）|「find」|非公開案件|4言語|4 Languages/);
  assert.ok(portfolio.some(c => text(elements(c, 'h3')[0]) === '運用データの分析自動化'));
  const facility = portfolio.find(c => text(elements(c, 'h3')[0]) === titles[1]);
  assert.ok(facility);
  for (const card of [facility, cards[1]]) {
    const img = elements(card, 'img')[0], link = elements(card, 'a')[0];
    assert.deepEqual(['src', 'alt', 'width', 'height'].map(k => attr(img, k)),
      ['assets/works/nikahonohokani.webp', '制作事例 にかほのほかにのサイト画面', '1200', '750']);
    assert.deepEqual([text(link), attr(link, 'href')], ['サイトを開く', urls[1]]);
  }
  assert.deepEqual(byClass(facility, 'tag').map(text), ['Website', '施設サイト制作']);
});

test('比較表の見出し・金額・条件と確認日が承認した掲載文に一致する', () => {
  const section = byId('compare'), table = elements(section, 'table')[0];
  assert.equal(text(elements(table, 'caption')[0]), 'ライラックと、AIで自分で作る場合・制作会社に依頼する場合の比較');
  const rows = elements(table, 'tr').map(tr => tr.childNodes.filter(n => n.tagName));
  const [header, ...body] = rows;
  assert.deepEqual(header.map(norm), ['項目', 'ライラック', 'AIで自分で作る', '制作会社']);
  assert.ok(header.every(n => n.tagName === 'th' && attr(n, 'scope') === 'col'));
  for (const [label, ...values] of body) {
    assert.equal(label.tagName, 'th');
    assert.equal(attr(label, 'scope'), 'row');
    assert.ok(values.every(n => n.tagName === 'td'));
  }
  assert.deepEqual(body.map(row => row.map(norm)), [
    ['制作費用', '0円', 'ツール代と自分の時間', '16.5万〜30万円※1'],
    ['毎月の費用', '6,000円〜税込・ドメイン代別', '月590円〜※2', '保守は月5,500円〜※1'],
    ['デザイン', 'お店に合わせて制作', '自分で整える', 'オリジナル'],
    ['公開後の直し', '何回でもデザインも5ページまで', '自分で直す', '修正のたびに支払い※3'],
    ['保守・管理', 'サーバー・不具合対応込み', '自分で管理', '別の契約が必要なことも'],
    ['まとめ', '公開後も任せられる', '時間と手間がかかる', '直すたびに費用がかかることも'],
  ]);
  assert.deepEqual(byClass(section, 'lp-compare-mark').map(text), [
    '※1 2026年12月1日に確かめた公開料金の例です（税込）。制作費は約5ページを一括払いで作る3社の幅で、約4万円の条件付きプランもあります。',
    '※2 独自ドメインが使える有料プランの公開料金の例です（年払いの月換算）。AIで作る機能が別料金のサービスもあります。',
    '※3 修正の内容により、1回1万〜5万円、5万円を超えることもあります（公開料金の例）。数千円の軽い修正や、保守契約に含む会社もあります。',
  ]);
});

test('公開ファイルに比較先の社名・最上級の表現がない', () => {
  // 比べた会社の名前は、公開するこのリポジトリに書かない。手元の控え（git管理外・1行に1件）があるときだけ照合する。
  const local = 'requirements/competitor-names.txt';
  const names = existsSync(path.join(root, local)) ? read(local).split('\n').map(s => s.trim()).filter(Boolean) : [];
  const prohibited = new RegExp([...names.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), '最安', '唯一', 'No\\.1'].join('|'), 'i');
  const files = readdirSync(root, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name);
  for (const dir of ['assets', 'lab', 'cloudflare']) {
    for (const file of readdirSync(path.join(root, dir), { recursive: true })) files.push(path.join(dir, file));
  }
  for (const file of files.filter(f => /\.(?:html|css|js|xml|svg|txt|webmanifest)$/.test(f) || /_(?:routes\.json|headers)$/.test(f))) {
    const source = read(file);
    if (!file.startsWith('lab/')) {
      const obsolete = /税込5万円|買い取|買取|最低利用期間|ドメイン(?:代|とサーバー代)込み|独自ドメイン1件の通常の更新料/;
      assert.doesNotMatch(source, obsolete, file);
      assert.doesNotMatch(source.replace(/<[^>]*>/g, ''), obsolete, file);
    }
    assert.doesNotMatch(source, prohibited, file);
    if (file.endsWith('.html')) assert.doesNotMatch(source.replace(/<[^>]*>/g, ''), prohibited, file);
  }
});

const monthlyPlans = [
  ['Website', 'ホームページ', '6,000'],
  ['Booking', 'ホームページ＋予約', '8,000'],
  ['Articles', '記事サポート', '19,800'],
];
test('U1: 月額3プラン・詳細・FAQ・特商法で金額と条件が一致する', async () => {
  const { parse } = await import('parse5');
  const rows = doc => byClass(doc, 'pricing-details')[0].childNodes.filter(n => n.tagName === 'div').map(norm);
  const homeRows = rows(home);
  assert.equal(homeRows.length, 5);
  assert.equal(homeRows[0], '月額に含まれるもの文章・写真の差し替え、情報の追加と修正、デザインの修正・作り直しは、回数の制限がありません。受け付けた順に対応します。サーバー代も月額に含みます。');
  assert.equal(homeRows[1], '別料金（事前にお見積もり）独自ドメインの取得・更新料、会員機能、ネットショップ、6ページ目以降の追加、撮影、ロゴやチラシの制作、有料の外部サービス（カード決済の手数料など）。Webアプリや業務システム、自動化も内容をうかがってお見積もりします。予約のカード決済は、お店の名義で決済会社へのお申し込みと審査が必要です。');
  assert.equal(homeRows[3], '解約後とデータ解約すると、サイトの公開と予約の受付を停止します。サイトのデータのお渡しはありません。お預かりした素材と予約されたお客様の情報はご契約者のもので、引き継ぎはご相談のうえお手伝いします。ドメインを移すときの実費はお客様のご負担です。');
  // LP はカードの事前決済を出さない（本人の指示 12/1）。ほかの文はホームと同じ。
  const withoutCardPrepay = row => row.replace('有料の外部サービス（カード決済の手数料など）。', '有料の外部サービスの利用料。').replace('予約のカード決済は、お店の名義で決済会社へのお申し込みと審査が必要です。', '');
  assert.deepEqual(rows(lp).slice(0, -1), homeRows.map(withoutCardPrepay));
  assert.doesNotMatch(norm(byId('main')), /事前決済|予約のカード決済|カード決済の手数料/);
  assert.equal(rows(lp).at(-1), '無料の範囲ご相談・お見積もり・簡単なご提案と、ホームページ案の作成までは無料です。制作費は0円で、ご契約の月から月額が始まります。');
  assert.equal(findText(lp, 'lp-price-mark'), '※直しは文章・写真の差し替え、情報の追加と修正、デザインの修正と作り直し。独自ドメインの取得・更新料は別料金です。');
  const services = parse(read('services.html'));
  assert.deepEqual(rows(services), homeRows);
  const features = doc => byClass(doc, 'price-card').map(card => all(card, n => n.tagName === 'li').map(text));
  assert.deepEqual(features(home)[0], ['5ページまでの制作', '文章・写真・デザインの直しは回数無制限', '問い合わせフォーム・スマホ対応', 'サーバー代込み（ドメイン代は別）']);
  for (const doc of [lp, home, services]) {
    const cards = byClass(doc, 'price-card');
    assert.deepEqual(cards.map(c => [findText(c, 'plan-en'), findText(c, 'plan'), findText(c, 'amount')]),
      monthlyPlans.map(([en, name, price]) => [en, name, '¥' + price + '/月・税込']));
    assert.deepEqual(cards.map(c => has(c, 'is-featured')), [false, true, false]);
    for (const c of cards) assert.doesNotMatch(text(c), /人気/);
    assert.deepEqual(features(doc).map(items => items.length), [4, 4, 4]);
    assert.deepEqual(features(doc), doc === lp ? [
      ['5ページまで', '直し無制限※', 'サーバー代込み（ドメイン代別）', 'スマホ対応'],
      ['ホームページの全部', '予約の受付と管理', '確認メール', 'Googleカレンダー'],
      ['予約つきの全部', '記事の下書き月2本', '公開はお店で', '毎月の短い報告'],
    ] : features(home));
    const note = byClass(doc, 'pricing-note')[0];
    const rawText = n => n.nodeName === '#text' ? n.value : (n.childNodes || []).map(rawText).join('');
    assert.equal(rawText(note), '制作費 0円／最低契約期間なし／解約すると公開は停止します');
    assert.equal(text(elements(note, 'b')[0]), '0円');
  }
  const question = data().find(s => s['@type'] === 'FAQPage').mainEntity.find(q => q.name === '費用の総額は、どう決まりますか？');
  assert.ok(question.acceptedAnswer.text.includes('月額（' + monthlyPlans.map(p => p[2] + '円').join('・') + '、税込）'));
  const legal = parse(read('legal.html'));
  for (const [label, expected] of [
    ['対価以外に必要な費用', '通信費がかかります。月額プランでは、サーバー代は月額に含みます。独自ドメインの取得・更新料は別料金で、ご契約者のご負担です。会員機能・ネットショップ・6ページ目以降の追加・撮影などは別料金で、事前にお見積もりします。予約機能のカード決済は、ご契約者の名義で決済会社へ申し込み、審査を受けていただきます。決済手数料などの外部サービスの利用料と、解約後のドメイン移管の実費は、ご契約者のご負担です。'],
    ['修正・保守', '月額プランの直し（文章・写真の差し替え、情報の追加と修正、デザインの修正・作り直し）は回数の制限がなく、受け付けた順に対応します。別料金の作業と、月額プラン以外の保守は、個別のお見積もり・契約で定めます。'],
    ['解約後の扱いとデータ', '解約後はサイトの公開と予約の受付を停止します。サイトのデータはLilacが管理するもので、お渡ししません。お預かりした文章・写真・ロゴと予約されたお客様の情報はご契約者のものです。予約の情報は解約のときにお渡しします。その後の保管と削除はご契約で定めます。引き継ぎはご相談のうえお手伝いします。'],
  ]) {
    const header = one(legal, n => n.tagName === 'th' && text(n) === label);
    assert.equal(text(elements(header.parentNode, 'td')[0]), expected);
  }
  assert.ok(text(legal).includes('ご相談・お見積もり・ホームページ案の作成だけで契約が成立することはありません。'));
  assert.ok(text(legal).includes('月額プランに最低契約期間はなく、'));
  const row = one(legal, n => n.tagName === 'th' && text(n) === '販売価格').parentNode;
  assert.ok(text(row).includes('月額プラン（税込・制作費0円）：' + monthlyPlans.map(([, name, price]) => name + ' ' + price + '円').join('、') + '。'));
});

test('公開ページの本文・メタ情報・構造化データ・フォームに旧料金や人気の札を載せない', async () => {
  const oldTerms = /¥(?:50,000|300,000|500,000|3,000)|(?:5万円|50,000円)[〜～]|50,000円から|30万円|50万円|月額?3,000|お渡し・縛りなし|お渡し＝|「人気」の札|class="price-badge/;
  const files = [...readdirSync(root).filter(f => f.endsWith('.html')),
    ...readdirSync(path.join(root, 'lab'), { recursive: true }).filter(f => f.endsWith('.html')).map(f => path.join('lab', f)),
    'contact-data.js', 'contact.js'];
  for (const f of files) {
    let source = read(f);
    if (f === 'lp.html' || f === 'lp-b.html') {
      // 比較表の「一括払い」の例にだけ、旧プランの禁止語「30万円」が含まれる。
      const tree = f === 'lp.html' ? lp : (await import('parse5')).parse(source, { sourceCodeLocationInfo: true });
      const table = one(tree, n => has(n, 'lp-compare'));
      const loc = setupCostCells(table)[3].sourceCodeLocation;
      const cell = source.slice(loc.startTag.endOffset, loc.endTag.startOffset);
      assert.equal(cell.replace(/<[^>]*>/g, ''), '16.5万〜30万円※1');
      source = source.slice(0, loc.startTag.endOffset) + cell.replace('30万円', '') + source.slice(loc.endTag.startOffset);
    }
    assert.doesNotMatch(source, oldTerms, f);
    assert.doesNotMatch(source.replace(/<[^>]*>/g, ''), oldTerms, f);
  }
});
// 禁止表現は、可視テキストだけでなく、検索結果・共有画面・読み上げに出る所（title・meta・alt・title属性・aria-label・構造化データ）にも持ち込まない。
// 独立レビュー（2026-10-29）で、似顔絵の alt を「補助金で完全無料」に変えても旧検査が通ることが分かり、対象を広げた。
const FORBIDDEN = /買い切り|月額なし|月額0|(?<![\d,])0円|完全無料|無料試作|試作|最短|先着|モニター|紹介特典|追加費用なし|追加料金なし|インボイス|補助金|株式会社|SNS運用|自動化|Webアプリ|システム開発|アプリ開発|CROSSROAD|クロスロード|交差点|まちの店/i;
function jsonStrings(v) { return typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(jsonStrings) : []; }
function setupCostCells(table) {
  const heading = one(table, n => n.tagName === 'th' && attr(n, 'scope') === 'row' && norm(n) === '制作費用');
  return heading.parentNode.childNodes.filter(n => ['td', 'th'].includes(n.tagName));
}
function publicStrings() {
  const body = one(lp, n => n.tagName === 'body');
  const project = elements(byId('projects'), 'article').find(a => norm(elements(a, 'h3')[0]) === 'シフト管理アプリ「シュフト」');
  const description = findText(project, 'lp-copy');
  assert.equal(description, '週単位でシフトを管理できる、スタッフとマネージャー向けのWebアプリ。');
  const out = [norm(body).replace(description, ''), norm(one(lp, n => n.tagName === 'title'))];
  for (const n of all(lp, x => x.attrs)) {
    for (const key of ['alt', 'title', 'aria-label', 'aria-description', 'placeholder']) if (attr(n, key)) out.push(attr(n, key).replace(/\s+/g, ''));
    if (n.tagName === 'meta' && attr(n, 'content')) out.push(attr(n, 'content').replace(/\s+/g, ''));
  }
  for (const s of data()) out.push(...jsonStrings(s).map(x => x.replace(/\s+/g, '')));
  return out;
}
test('U2: 公開される文字列（本文・title・meta・alt・aria-label・構造化データ）に禁止表現を持ち込まない', () => {
  for (const s of publicStrings()) {
    // 承認された条件付きの日数を含む文だけを除外し、それ以外の「最短」を検出する。
    const remaining = [flowLead, flowPreview, flowNote, durationAnswer].reduce((str, approved) => str.replace(approved, approved.replaceAll('最短', '')), s);
    const checked = remaining.replace(/制作費(?:用|は)?0円/g, '').replaceAll('Webアプリや業務システム、自動化も内容をうかがってお見積もりします。', '');
    assert.doesNotMatch(checked, FORBIDDEN, s.slice(0, 40));
  }
});
test('U3: 無料は相談・見積もり・提案・トップページのたたき台1案まで', () => {
  const body = one(lp, n => n.tagName === 'body');
  for (const node of all(body, n => n.nodeName === '#text' && n.value.includes('無料'))) {
    if (['script', 'style'].includes(node.parentNode.tagName) || all(node.parentNode, n => attr(n, 'aria-hidden') === 'true').includes(node.parentNode)) continue;
    let scope = node.parentNode;
    while (scope && !has(scope, 'lp-tile') && !['li', 'p', 'dd', 'h2', 'details', 'article', 'a', 'button'].includes(scope.tagName)) scope = scope.parentNode;
    assert.ok(scope, `無料の範囲がない: ${node.value}`);
    if (has(scope, 'header-cta')) {
      assert.deepEqual([norm(scope), attr(scope, 'href')], ['無料で案を作る', '#draft']);
      continue;
    }
    assert.match(norm(scope), /相談|見積もり|ご提案|ホームページ案を無料(?:作成|で作る)/);
  }
  // 制作費と毎月の支払い開始時期を、各節の文として検査する。
  const sentences = {
    draft: ['案はトップページのたたき台1案です。内容を確認し、2営業日以内を目安にメールでご連絡します。申し込みだけでは契約になりません。'],
    pricing: ['ご相談・お見積もり・簡単なご提案と、ホームページ案の作成までは無料です。制作費は0円で、ご契約の月から月額が始まります。'],
    faq: ['ご相談・お見積もり・簡単なご提案と、ホームページ案の作成までは無料です。制作費は0円で、ご契約の月から月額が始まります。'],
  };
  for (const [id, list] of Object.entries(sentences)) for (const s of list) assert.ok(norm(byId(id)).includes(norm(s)), `${id}: ${s}`);

});
function data() { return all(lp, n => n.tagName === 'script' && attr(n, 'type') === 'application/ld+json').map(n => JSON.parse(n.childNodes.map(c => c.value || '').join(''))); }
test('U4: FAQ・価格・パンくずが構造化データと一致', () => {
  const schemas = data(); assert.equal(schemas.length, 4);
  const faq = schemas.find(s => s['@type'] === 'FAQPage'); assert.equal(faq.mainEntity.length, 11);
  const screen = byClass(lp, 'lp-faq__item').map(n => [text(one(n, x => x.tagName === 'summary')), text(byClass(n, 'lp-faq__a')[0])]);
  assert.deepEqual(faq.mainEntity.map(q => [q.name, q.acceptedAnswer.text]), screen);
  assert.deepEqual(screen.map(([q]) => q), [
    '見積もりやご相談は、本当に無料ですか？', '費用の総額は、どう決まりますか？',
    'お支払いは、いつ・どうやってですか？', '公開したあとにも、費用はかかりますか？',
    '作ったサイトは、誰のものになりますか？', '連絡が取れなくなることはありませんか？',
    '制作期間は、どれくらいですか？', '文章や写真が、まだ用意できていなくても大丈夫ですか？',
    '秋田県内なら、会って相談できますか？', '秋田県外でも頼めますか？',
    '他社で作ったホームページから、乗り換えられますか？',
  ]);
  const claims = [norm(byId('flow')), norm(byId('switch')), findText(byId('contact'), 'lp-contact__hint'),
    ...[6, 8, 10].map(i => screen[i].join(''))];
  for (const claim of claims) {
    assert.doesNotMatch(claim, /最安|唯一|No[.．]\s*1|必ず|100[%％]|絶対|業界初|そのまま使えます|無料で移管|ドメインを引き継げます/i);
  }
  const approved = [
    ['制作期間は、どれくらいですか？', durationAnswer],
    ['秋田県内なら、会って相談できますか？', 'はい。秋田県内であれば、どこでも対面でご相談いただけます。場所はご相談のうえ決めます。県外の方は、全国オンラインで対応します。'],
    ['他社で作ったホームページから、乗り換えられますか？', 'はい。乗り換えでも、制作費は0円です（5ページまで）。新しいサイトの確認が済むまで、今のサイトは公開したままで大丈夫です。月額はご契約の月から始まるため、今のサイトの費用と重なる月が出ることがあります。公開日はご契約の前にお伝えしますので、今の契約を解約する時期は、それに合わせて決められます。今のドメインを引き続き使えるかは、状況をうかがってからご案内します。今の契約の解約条件（最低契約期間・違約金など）は、契約先ごとに決まっています。先にご確認ください。'],
    ['見積もりやご相談は、本当に無料ですか？', 'はい。ご相談・お見積もり・簡単なご提案と、ホームページ案の作成までは無料です。制作費は0円で、ご契約の月から月額が始まります。お申し込みだけで契約が成立することはありません。'],
    ['費用の総額は、どう決まりますか？', 'お選びのプランの月額（6,000円・8,000円・19,800円、税込）です。独自ドメインの取得・更新料、会員機能やネットショップ、6ページ目以降の追加、撮影などは別料金で、事前にお見積もりします。有料の外部サービスの利用料は別にかかります。'],
    ['公開したあとにも、費用はかかりますか？', '毎月の月額がかかります。文章・写真・デザインの直し（情報の追加と修正を含む）は回数の制限がありません。サーバー代は月額に含み、独自ドメインの取得・更新料は別料金です。'],
    ['作ったサイトは、誰のものになりますか？', 'サイトのデータはLilacが管理するもので、解約すると公開を停止し、データのお渡しはありません。お預かりした文章・写真・ロゴと、予約されたお客様の情報はお客様のものです。引き継ぎはご相談のうえお手伝いします。'],
  ];
  const answers = new Map(screen);
  for (const [question, answer] of approved) assert.equal(answers.get(question), answer);
  const service = schemas.find(s => s['@type'] === 'Service');
  assert.deepEqual(service.offers.map(o => o.priceSpecification.price), byClass(lp, 'amount').map(n => Number(norm(n).replace(/\D/g, ''))));
  assert.deepEqual(service.offers.map(o => [o.name, o.priceSpecification.priceCurrency, o.priceSpecification.unitCode, o.priceSpecification.valueAddedTaxIncluded]),
    monthlyPlans.map(([, name]) => [name, 'JPY', 'MON', true]));
  assert.equal(schemas.find(s => s['@type'] === 'BreadcrumbList').itemListElement.at(-1).item, 'https://rairakku.com/lp');
});
test('U5: メタデータ・言語・見出し・画像寸法', () => {
  const meta = key => attr(one(lp, n => n.tagName === 'meta' && (attr(n, 'property') === key || attr(n, 'name') === key)), 'content');
  const title = 'ホームページ制作｜Lilac（ライラック）秋田・由利本荘';
  assert.equal(text(one(lp, n => n.tagName === 'title')), title);
  for (const key of ['og:title', 'twitter:title']) assert.equal(meta(key), title);
  const description = '秋田・由利本荘のホームページ制作 Lilac（ライラック）。制作費0円・月額6,000円（税込）から。文章・写真・デザインの直しは回数無制限、ドメイン代は別。最低契約期間なし。ホームページ案の無料作成を受け付けています。';
  for (const key of ['description', 'og:description', 'twitter:description']) assert.equal(meta(key), description);
  assert.equal(attr(one(lp, n => attr(n, 'rel') === 'canonical'), 'href'), 'https://rairakku.com/lp');
  assert.equal(data().find(s => s['@type'] === 'Service').description, description);
  assert.equal(meta('og:url'), 'https://rairakku.com/lp');
  for (const key of ['og:image', 'twitter:image']) assert.equal(meta(key), 'https://rairakku.com/assets/og-lp.png');
  assert.equal(meta('og:image:width'), '1200'); assert.equal(meta('og:image:height'), '630');
  assert.equal(attr(one(lp, n => n.tagName === 'html'), 'lang'), 'ja'); assert.equal(all(lp, n => n.tagName === 'h1').length, 1);
  for (const img of all(lp, n => n.tagName === 'img')) {
    assert.notEqual(attr(img, 'alt'), undefined); for (const key of ['width', 'height']) assert.ok(Number(attr(img, key)) > 0);
  }
});
test('U6: アンカー・ローカル参照が実在し、インライン実行なし', () => {
  const ids = new Set(all(lp, n => attr(n, 'id')).map(n => attr(n, 'id')));
  for (const node of all(lp, n => n.attrs)) {
    for (const key of ['href', 'src', 'srcset']) {
      let values = attr(node, key); if (!values) continue;
      values = key === 'srcset' ? values.split(',').map(s => s.trim().split(/\s+/)[0]) : [values];
      for (const value of values) {
        if (value.startsWith('#')) { assert.ok(ids.has(value.slice(1)), value); continue; }
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) continue;
        const file = decodeURIComponent(value.split(/[?#]/)[0]).replace(/^\//, '');
        assert.ok(existsSync(path.join(root, file)), value);
      }
    }
    assert.ok(!node.attrs.some(a => /^on/i.test(a.name)), 'inline event handler');
    if (node.tagName === 'script' && !attr(node, 'src')) assert.equal(attr(node, 'type'), 'application/ld+json');
  }
  for (const a of all(lp, n => n.tagName === 'a' && /相談/.test(text(n)))) {
    assert.equal(attr(a, 'href'), text(a) === 'ご相談内容を短くする' ? '#quick-notes' : '#contact');
  }
});
test('U7: ビルド・ローカル配信・計測・サイトマップへの登録', () => {
  assert.match(read('scripts/build-dist.sh'), /cp lp\.css lp-b\.css lp-draft\.js dist\//);
  const server = read('scripts/local-server.mjs');
  assert.match(server, /\['lp\.html', 'lp\.css', 'lp-draft\.js', 'lp-b\.html', 'lp-b\.css'\]\.forEach\(f => files\.add\(f\)\);\nconst pages/);
  const scripts = elements(lp, 'script').map(n => attr(n, 'src')).filter(Boolean);
  assert.ok(scripts.includes('contact-quick.js?v=5'));
  assert.ok(scripts.indexOf('lp-draft.js?v=6') > scripts.indexOf('contact-quick.js?v=5'));
  assert.match(read('sitemap.xml'), /<loc>https:\/\/rairakku\.com\/lp<\/loc>/);
  assert.match(read('site-events.js'), /var pages = \[[^\]]*'lp'/);
  assert.match(read('scripts/phrase-wrap.mjs'), /DEFAULT_FILES = \['index.html', 'lp.html', 'start.html', 'lp-b.html'\]/);
  assert.ok(statSync(path.join(root, 'lp.css')).size <= 40 * 1024);
});
// なぜ失敗したか: 最初の実装は、セクションのIDを #process・#works にしていた。ホームの styles.css・motion.css には、この2つのIDに掛かる規則
// （夜の舞台: 4段階を同じ場所に重ねて段階的に薄くする／枠なしの帯）が大量にあり、LPにも効いた。動きの段階 full では、進め方の3ステップが出現後も
// 不透明にならず（motion-pages の検査で発覚）、見た目を戻す !important が24個に増えた。IDを分け、衝突そのものを無くした。
test('U9: ホームのID付き規則と衝突するIDを使わない／LPのCSSに !important を使わない', () => {
  const ids = new Set(all(lp, n => attr(n, 'id')).map(n => attr(n, 'id')));
  for (const id of ['process', 'works', 'rail', 'scene', 'services']) assert.ok(!ids.has(id), `#${id} はホームのID付き規則に当たる`);
  // 見るのは宣言だけ（コメントで理由を書いても、検査に引っかからないようにする）。
  assert.doesNotMatch(read('lp.css').replace(/\/\*[\s\S]*?\*\//g, ''), /!important/, 'lp.css に !important（共通CSSとの衝突を力で押し返す書き方）がある');
});
test('U8: 必須の主張と特商法へのリンクが残る', () => {
  const copy = norm(one(lp, n => n.tagName === 'body'));
  for (const term of ['お見積もり', 'ご契約の月から', '独自ドメインの取得・更新料', '最低契約期間なし', 'サイトのデータのお渡しはありません', '2営業日以内', '個人事業']) assert.ok(copy.includes(term), term);
  assert.ok(all(lp, n => n.tagName === 'a' && attr(n, 'href') === 'legal.html' && /特定商取引法/.test(text(n))).length);
});
// なぜ必要か: 「かんたん相談」のフォームは、ページを開いた時点（JS前）から画面にある静的なHTMLで、ホームとLPに同じものが2つある。
// 片方だけ直すと、項目・必須・文字数・自動入力・説明文がずれ、サーバーの検査（contact-data.js）と食い違う。
// LPは、ホームページ制作に絞った訴求なので、「ご希望」の選択肢から Webアプリ・自動化の2つだけを外す（D2）。
// またホームだけに置いた「ご用件」の部品（data-purpose-ui / data-purpose-only）も除いて比較する（REQ-contact-purpose-2026-12）。それ以外は、ホームと一字一句同じにする。
test('U10: LPのかんたん相談フォームは、ホームのものから「Webアプリ」「自動化」の2択と「ご用件」部品を除いただけ', () => {
  const OMIT = new Set(['Webアプリ・業務システム', '自動化・データ集計']);
  const form = doc => one(doc, n => attr(n, 'id') === 'contact-quick');
  const isPurposeOnly = n => n.attrs?.some(a => a.name === 'data-purpose-ui' || a.name === 'data-purpose-only');
  const ser = n => n.nodeName === '#text' ? n.value.replace(/\s+/g, ' ')
    : n.nodeName === '#comment' ? ''
      : isPurposeOnly(n) ? ''
        : n.tagName === 'option' && OMIT.has(text(n).trim()) ? ''
          : `<${n.tagName}${(n.attrs || []).map(a => ` ${a.name}="${a.value}"`).join('')}>${(n.childNodes || []).map(ser).join('')}</${n.tagName}>`;
  const clean = s => s.replace(/> +</g, '> <');
  const [lpForm, homeForm] = [clean(ser(form(lp))), clean(ser(form(home)))];
  assert.ok(lpForm.length > 3000, 'フォームが空');
  assert.equal(lpForm, homeForm);
  const labels = all(form(lp), n => n.tagName === 'option').map(text);
  for (const omitted of OMIT) assert.ok(!labels.includes(omitted), omitted);
  assert.equal(labels.filter(l => l === '相談して決めたい（未定でOK）').length, 1);
});
