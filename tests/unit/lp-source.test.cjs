const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, existsSync, statSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');
const contactData = require(path.join(root, 'contact-data.js'));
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
test('新LPの節・3本の帯・PCナビがFigma案Aの順に並び、ハンバーガーとローダーを置かない', () => {
  assert.deepEqual(elements(byId('main'), 'section').map(n => attr(n, 'id')),
    ['top', 'projects', 'voices', 'solution', 'pricing', 'compare', 'flow', 'faq', 'contact']);
  assert.equal(all(lp, n => ['menu', 'hamburger', 'loader', 'switch'].includes(attr(n, 'id'))).length, 0);
  const nav = byClass(lp, 'nav')[0];
  assert.deepEqual(elements(nav, 'a').map(a => [attr(a, 'href'), text(a)]), [
    ['#projects', '制作実績'], ['#compare', 'ライラックを選ぶ理由'], ['#pricing', '料金'], ['#flow', '制作の流れ'], ['#faq', 'よくある質問'],
  ]);
  const headerLinks = elements(byClass(byId('header'), 'lpa-header__actions')[0], 'a');
  assert.deepEqual(headerLinks.map(a => [attr(a, 'href'), attr(a, 'data-lead'), text(a)]), [
    ['#contact', 'consult', '相談だけする'], ['#draft', 'draft', '無料で案を作る'],
  ]);
  const bands = byClass(lp, 'lpa-band');
  assert.equal(bands.length, 3);
  assert.deepEqual(bands.map(b => {
    const a = elements(b, 'a')[0];
    return [attr(a, 'href'), attr(a, 'data-lead'), norm(a)];
  }), [
    ['#draft', 'draft', 'ホームページ案を無料で作る'],
    ['#contact', 'consult', '無料で相談する'],
    ['#draft', 'draft', 'ホームページ案を無料で作る'],
  ]);
});

const compareDurationCell = '最短3日公開まで最短1週間が目安※4';
const compareDurationNote = '※4最短の日数は、5ページまでで、文章と写真がそろい、ご確認のお返事が早い場合の目安です。';
const flowLead = '文章と写真がそろっていれば、申し込みから公開まで最短1週間が目安です。';
const flowPreview = '素材がそろってから、最短3日で確認用の画面をお見せします。';
const flowNote = '最短の日数は、5ページまでで、文章と写真がそろい、ご確認のお返事が早い場合の目安です。';
const durationAnswer = '文章と写真がそろっていて5ページまでの場合、制作は最短3日、申し込みから公開までは最短1週間が目安です。ご確認のお返事が早いほど、短くなります。予約つきプランなど機能を加える場合や、ページ数が多い場合、文章や写真づくりから始める場合は、お見積もりのときに日数をお伝えします。実際の公開日は、ご契約の前にお伝えします。';

test('公開までの6段階と、制作・公開の目安を示す条件', () => {
  const flow = byId('flow');
  const steps = elements(flow, 'ol')[0].childNodes.filter(n => n.tagName === 'li');
  assert.deepEqual(steps.map(n => norm(elements(n, 'h3')[0])),
    ['申し込み', 'ご連絡', 'お見積もり・ご契約', '文章・写真のお預かり', '制作・ご確認', '公開']);
  assert.equal(findText(flow, 'lpa-lead'), flowLead);
  assert.equal(norm(elements(steps[4], 'p')[0]), flowPreview);
  assert.equal(findText(flow, 'lp-flow__note'), flowNote);
  assert.deepEqual(byClass(flow, 'lpa-flow__num').map(n => n.childNodes[0].value), ['01', '02', '03', '04', '05', '06']);
  assert.deepEqual(elements(flow, 'ol')[0].childNodes.filter(n => n.tagName === 'li').map(li => attr(elements(li, 'img')[0], 'src')),
    ['assets/lp/flow-1.webp', 'assets/lp/flow-2.webp', 'assets/lp/flow-3.webp', 'assets/lp/flow-4.webp', 'assets/lp/flow-5.webp', 'assets/lp/flow-6.webp']);
});

test('最初の画面の見出し・丸札3つ・ノートPC2台・CTAが揃う', () => {
  const top = byId('top');
  assert.equal(norm(elements(top, 'h1')[0]), 'プロが作るホームページ制作が制作費0円月額6,000円（税込）〜');
  assert.equal(findText(top, 'lpa-fv__note'), '※5ページまで・独自ドメインの取得・更新料は別です');
  assert.deepEqual(elements(top, 'li').map(norm), ['公開後の直し何回でも', '最低契約期間なし', 'サーバー代込み']);
  assert.deepEqual(elements(top, 'img').map(img => attr(img, 'src')), ['assets/lp/laptop-gtr.webp', 'assets/lp/laptop-nikaho.webp']);
  const cta = one(top, n => has(n, 'lpa-fv__cta'));
  assert.ok(has(cta, 'hero__cta'));
  assert.equal(findText(cta, 'lpa-fv__pill'), '契約不要・申し込みは1分');
  assert.deepEqual(elements(cta, 'a').map(a => [attr(a, 'href'), attr(a, 'data-lead'), norm(a)]), [
    ['#draft', 'draft', 'ホームページ案を無料で作る'], ['#contact', 'consult', '相談だけする'],
  ]);
  assert.ok(byId('draft'));
});

test('5枚の悩みと人4枚、4項目のPOINTと絵4枚、代表紹介を掲載する', () => {
  const voices = byId('voices'), solution = byId('solution');
  assert.deepEqual([voices, solution].map(s => norm(elements(s, 'h2')[0])),
    ['こんなお悩み、ありませんか？', 'その悩み、ライラックで全部解決できます。']);
  const issues = elements(voices, 'li');
  assert.deepEqual(issues.map(norm), [
    'ホームページがほしいけど、何十万円も出せない…',
    'ちょっと直したいだけなのに、そのたびに料金を請求される',
    '長い契約に縛られて、やめたくてもやめられなさそう',
    '予約の電話やメールの返信に追われて、本業が進まない',
    '作ってもらったあと、連絡が取れなくなったらどうしよう',
  ]);
  assert.deepEqual(byClass(voices, 'lpa-pain__person').map(img => attr(img, 'src')),
    ['assets/lp/person-1.webp', 'assets/lp/person-2.webp', 'assets/lp/person-3.webp', 'assets/lp/person-4.webp']);
  const points = byClass(solution, 'lpa-point');
  assert.equal(points.length, 4);
  assert.deepEqual(points.map(card => [norm(elements(card, 'h3')[0]), norm(elements(card, 'p')[0]), attr(elements(card, 'img')[0], 'src')]), [
    ['制作費0円', 'まとまった支払いは要りません。月額はご契約の月から。', 'assets/lp/point-1.webp'],
    ['直し回数無制限', '文章・写真はもちろん、デザインの修正や作り直しも月額内です（5ページまで）。', 'assets/lp/point-2.webp'],
    ['最低契約期間なし', '解約はいつでも申し込めます。', 'assets/lp/point-3.webp'],
    ['予約の受付もおまかせ', '月8,000円（税込）のプランなら、予約の受付と確認メールが自動に。', 'assets/lp/point-4.webp'],
  ]);
  const portrait = elements(byClass(solution, 'lpa-rep')[0], 'img')[0];
  assert.equal(attr(portrait, 'src'), 'assets/about-portrait-v2.webp');
  assert.equal(attr(portrait, 'alt'), '代表 西原 一輝の似顔絵');
  assert.ok(norm(solution).includes('企画から公開後まで、窓口は代表の西原ひとりです。'));
  assert.equal(norm(one(solution, n => attr(n, 'href') === 'about.html')), 'わたしについて');
});

test('LPの実績2件の順序と公開先、制作事例一覧の掲載内容', async () => {
  const cards = elements(byId('projects'), 'article');
  assert.deepEqual(cards.map(c => [findText(c, 'lpa-work__tag'), norm(elements(c, 'h3')[0])]), [
    ['多言語サイトの運用支援', 'GTRTOKYO'],
    ['施設の公式サイト', 'にかほのほかに'],
  ]);
  const urls = ['https://www.gtrtokyo.com/ja', 'https://99glam.com/nikahonohokani/'];
  cards.forEach((card, i) => {
    const link = elements(card, 'a')[0];
    assert.deepEqual(['href', 'target', 'rel'].map(k => attr(link, k)), [urls[i], '_blank', 'noopener']);
  });
  const { parse } = await import('parse5');
  const works = parse(read('works.html')), portfolio = byClass(works, 'work-card');
  assert.equal(portfolio.length, 7);
  assert.doesNotMatch(read('works.html'), /自社サイト（このサイト）|「find」|非公開案件|4言語|4 Languages/);
  assert.ok(portfolio.some(c => text(elements(c, 'h3')[0]) === '運用データの分析自動化'));
  const facility = portfolio.find(c => text(elements(c, 'h3')[0]) === '複合施設「にかほのほかに」');
  assert.ok(facility);
  assert.deepEqual(byClass(facility, 'tag').map(text), ['Website', '施設サイト制作']);
});

test('比較表の7行・注釈※1〜※5が承認した掲載文に一致し、仮の※6を含まない', () => {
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
    ['制作費用', '0円5ページまで', 'ツール代と自分の時間', '16.5万〜30万円※1'],
    ['月額費用', '6,000円〜税込・ドメイン代別', '月590円〜※2', '保守は月5,500円〜※1'],
    ['制作期間', '最短3日公開まで最短1週間が目安※4', '数日〜（自分次第）', '1〜3か月ほど（会社による）'],
    ['デザインの自由度', 'お店に合わせて制作作り直しも月額内', '自分で整える', 'オリジナル'],
    ['更新頻度', '何回でも5ページまで', '自分でいつでも', '修正のたびに支払い※3'],
    ['SEO対策', '検索の基本設定込み順位は保証しません※5', '基本設定は自分で', '別料金のことも'],
    ['スマホ対応', '標準で対応', '多くは標準', '標準が多い'],
  ]);
  assert.deepEqual(byClass(section, 'lp-compare-mark').map(norm), [
    '※12026年12月1日に確かめた公開料金の例です（税込）。制作費は約5ページを一括払いで作る3社の幅で、約4万円の条件付きプランもあります。',
    '※2独自ドメインが使える有料プランの公開料金の例です（年払いの月換算）。AIで作る機能が別料金のサービスもあります。',
    '※3修正の内容により、1回1万〜5万円、5万円を超えることもあります（公開料金の例）。数千円の軽い修正や、保守契約に含む会社もあります。',
    compareDurationNote,
    '※5検索に必要な基本の設定を含みます。検索順位や問い合わせ数は保証しません。',
  ]);
  assert.doesNotMatch(norm(section), /※6|仮の文/);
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
  assert.doesNotMatch(norm(byId('main')), /事前決済|予約のカード決済|カード決済の手数料/);
  assert.equal(findText(lp, 'lp-price-mark'), '※直しは文章・写真の差し替え、情報の追加と修正、デザインの修正と作り直し。独自ドメインの取得・更新料は別料金です。');
  assert.deepEqual(elements(byClass(lp, 'lpa-pricing__chips')[0], 'li').map(norm),
    ['制作費0円', '最低契約期間なし', '解約すると公開は停止します']);
  // 料金の「くわしい条件」（6項目）は、旧LPの承認済みの文をそのまま畳んで残す（レビューで欠けを指摘され復元）。
  // LP はカードの事前決済を出さない（本人の指示 12/1）。ほかの文はホームと同じ。
  const withoutCardPrepay = row => row.replace('有料の外部サービス（カード決済の手数料など）。', '有料の外部サービスの利用料。').replace('予約のカード決済は、お店の名義で決済会社へのお申し込みと審査が必要です。', '');
  const lpRows = rows(lp);
  assert.equal(lpRows.length, 6);
  assert.deepEqual(lpRows.slice(0, -1), homeRows.map(withoutCardPrepay));
  assert.equal(lpRows.at(-1), '無料の範囲ご相談・お見積もり・簡単なご提案と、ホームページ案の作成までは無料です。制作費は0円で、ご契約の月から月額が始まります。');
  const more = byClass(lp, 'lpa-pricing__details')[0];
  assert.equal(more.tagName, 'details');
  assert.equal(attr(more, 'open'), undefined, '既定は畳む');
  assert.equal(norm(one(more, n => n.tagName === 'summary')), '料金のくわしい条件を見る');
  const services = parse(read('services.html'));
  assert.deepEqual(rows(services), homeRows);
  const features = doc => byClass(doc, 'price-card').map(card => all(card, n => n.tagName === 'li').map(norm));
  assert.deepEqual(features(home)[0], ['5ページまでの制作', '文章・写真・デザインの直しは回数無制限', '問い合わせフォーム・スマホ対応', 'サーバー代込み（ドメイン代は別）']);
  for (const doc of [lp, home, services]) {
    const cards = byClass(doc, 'price-card');
    assert.deepEqual(cards.map(c => [findText(c, 'plan-en').toLowerCase(), findText(c, 'plan'), findText(c, 'amount')]),
      monthlyPlans.map(([en, name, price]) => [en.toLowerCase(), name, '¥' + price + '/月・税込']));
    for (const c of cards) assert.doesNotMatch(text(c), /人気/);
    assert.deepEqual(features(doc).map(items => items.length), [4, 4, 4]);
    if (doc === lp) {
      assert.deepEqual(cards.map(c => has(c, 'is-primary')), [true, false, false]);
      assert.deepEqual(features(doc), [
        ['5ページまで', '直し無制限※', 'サーバー代込み', 'スマホ対応'],
        ['ホームページの全部', '予約の受付と管理', '確認メール', 'Googleカレンダー'],
        ['予約つきの全部', '記事の下書き月2本', '公開はお店で', '毎月の短い報告'],
      ]);
    } else {
      assert.deepEqual(cards.map(c => has(c, 'is-featured')), [false, true, false]);
      assert.deepEqual(features(doc), features(home));
      const note = byClass(doc, 'pricing-note')[0];
      const rawText = n => n.nodeName === '#text' ? n.value : (n.childNodes || []).map(rawText).join('');
      assert.equal(rawText(note), '制作費 0円／最低契約期間なし／解約すると公開は停止します');
      assert.equal(text(elements(note, 'b')[0]), '0円');
    }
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
const FORBIDDEN = /買い切り|月額なし|月額0|(?<![\d,])0円|完全無料|無料試作|試作|最短|先着|モニター|紹介特典|追加費用なし|追加料金なし|インボイス|補助金|株式会社|SNS運用|自動化|Webアプリ|システム開発|アプリ開発|CROSSROAD|クロスロード|交差点|まちの店/i;
function jsonStrings(v) { return typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(jsonStrings) : []; }
function setupCostCells(table) {
  const heading = one(table, n => n.tagName === 'th' && attr(n, 'scope') === 'row' && norm(n) === '制作費用');
  return heading.parentNode.childNodes.filter(n => ['td', 'th'].includes(n.tagName));
}
function publicStrings() {
  const body = one(lp, n => n.tagName === 'body');
  const out = [norm(body), norm(one(lp, n => n.tagName === 'title'))];
  for (const n of all(lp, x => x.attrs)) {
    for (const key of ['alt', 'title', 'aria-label', 'aria-description', 'placeholder']) if (attr(n, key)) out.push(attr(n, key).replace(/\s+/g, ''));
    if (n.tagName === 'meta' && attr(n, 'content')) out.push(attr(n, 'content').replace(/\s+/g, ''));
  }
  for (const s of data()) out.push(...jsonStrings(s).map(x => x.replace(/\s+/g, '')));
  return out;
}
test('U2: 公開される文字列（本文・title・meta・alt・aria-label・構造化データ）に禁止表現を持ち込まない', () => {
  const approvedShortest = [compareDurationCell, compareDurationNote, flowLead, flowPreview, flowNote, durationAnswer];
  for (const s of publicStrings()) {
    // 承認された条件付きの日数を含む文だけを除外し、それ以外の「最短」を検出する。
    const remaining = approvedShortest.reduce((str, approved) => str.replaceAll(approved, approved.replaceAll('最短', '')), s);
    // 料金の「くわしい条件」の別料金の項は、旧LP・ホームと同じ承認済みの文（Webアプリ・自動化は「別料金」として挙げるだけ）。
    const checked = remaining.replace(/制作費(?:用|は)?0円/g, '').replace('Webアプリや業務システム、自動化も内容をうかがってお見積もりします。', '');
    assert.doesNotMatch(checked, FORBIDDEN, s.slice(0, 60));
  }
});

test('U3: 無料は相談・見積もり・提案・トップページのたたき台1案まで', () => {
  const body = one(lp, n => n.tagName === 'body');
  for (const node of all(body, n => n.nodeName === '#text' && n.value.includes('無料'))) {
    if (['script', 'style'].includes(node.parentNode.tagName) || attr(node.parentNode, 'aria-hidden') === 'true') continue;
    let scope = node.parentNode;
    while (scope && !['li', 'p', 'dd', 'h2', 'h3', 'details', 'article', 'a', 'button'].includes(scope.tagName)) scope = scope.parentNode;
    assert.ok(scope, `無料の範囲がない: ${node.value}`);
    if (has(scope, 'header-cta')) {
      assert.deepEqual([norm(scope), attr(scope, 'href')], ['無料で案を作る', '#draft']);
      continue;
    }
    assert.match(norm(scope), /相談|見積もり|ご提案|ホームページ案を無料(?:作成|で作る)|無料のホームページ案/);
  }
  assert.ok(norm(byId('flow')).includes('案はトップページのたたき台1案です。'));
  assert.ok(norm(byId('flow')).includes('申し込みだけでは契約になりません。'));
  assert.ok(norm(byId('faq')).includes('ご相談・お見積もり・簡単なご提案と、ホームページ案の作成までは無料です。制作費は0円で、ご契約の月から月額が始まります。'));
});

function data() { return all(lp, n => n.tagName === 'script' && attr(n, 'type') === 'application/ld+json').map(n => JSON.parse(n.childNodes.map(c => c.value || '').join(''))); }
test('U4: FAQ・価格・パンくずが構造化データと一致', () => {
  const schemas = data(); assert.equal(schemas.length, 4);
  const faq = schemas.find(s => s['@type'] === 'FAQPage'); assert.equal(faq.mainEntity.length, 11);
  const items = byClass(lp, 'lp-faq__item');
  assert.equal(items.length, 11);
  assert.equal(attr(items[0], 'open'), '');
  assert.ok(items.slice(1).every(n => attr(n, 'open') === undefined));
  const more = one(byId('faq'), n => has(n, 'lpa-faq__more'));
  assert.equal(attr(more, 'open'), undefined);
  assert.equal(byClass(more, 'lp-faq__item').length, 5);
  const screen = items.map(n => [text(one(n, x => x.tagName === 'summary')), text(byClass(n, 'lp-faq__a')[0])]);
  assert.deepEqual(faq.mainEntity.map(q => [q.name, q.acceptedAnswer.text]), screen);
  assert.deepEqual(screen.map(([q]) => q), [
    '見積もりやご相談は、本当に無料ですか？', '費用の総額は、どう決まりますか？',
    'お支払いは、いつ・どうやってですか？', '公開したあとにも、費用はかかりますか？',
    '作ったサイトは、誰のものになりますか？', '制作期間は、どれくらいですか？',
    '連絡が取れなくなることはありませんか？', '文章や写真が、まだ用意できていなくても大丈夫ですか？',
    '秋田県内なら、会って相談できますか？', '秋田県外でも頼めますか？',
    '他社で作ったホームページから、乗り換えられますか？',
  ]);
  const claims = [norm(byId('flow')), ...[5, 8, 10].map(i => screen[i].join(''))];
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

test('U5: メタデータ・言語・見出し・画像寸法（R9・R10）', () => {
  const meta = key => attr(one(lp, n => n.tagName === 'meta' && (attr(n, 'property') === key || attr(n, 'name') === key)), 'content');
  // 地域名は先頭に出さない（最初の画面と同じ考え方）。末尾には、今の公開版と同じく「秋田・由利本荘」を残して、検索結果の見え方を変えない。
  const title = 'ホームページ制作｜Lilac（ライラック）秋田・由利本荘';
  assert.equal(text(one(lp, n => n.tagName === 'title')), title);
  for (const key of ['og:title', 'twitter:title']) assert.equal(meta(key), title);
  const description = '制作費0円・月額6,000円（税込）からのホームページ制作 Lilac（ライラック）。文章・写真・デザインの直しは回数無制限、ドメイン代は別。最低契約期間なし。ホームページ案の無料作成を受け付けています。全国オンライン・秋田県内は対面対応。';
  for (const key of ['description', 'og:description', 'twitter:description']) assert.equal(meta(key), description);
  assert.doesNotMatch(title, /^秋田/);
  assert.doesNotMatch(description, /^秋田/);
  assert.equal(attr(one(lp, n => attr(n, 'rel') === 'canonical'), 'href'), 'https://rairakku.com/lp');
  assert.equal(data().find(s => s['@type'] === 'Service').description, description);
  assert.equal(meta('og:url'), 'https://rairakku.com/lp');
  for (const key of ['og:image', 'twitter:image']) assert.equal(meta(key), 'https://rairakku.com/assets/og-lp.png');
  assert.equal(meta('og:image:width'), '1200'); assert.equal(meta('og:image:height'), '630');
  assert.equal(attr(one(lp, n => n.tagName === 'html'), 'lang'), 'ja'); assert.equal(all(lp, n => n.tagName === 'h1').length, 1);
  for (const img of all(lp, n => n.tagName === 'img')) {
    assert.notEqual(attr(img, 'alt'), undefined);
    for (const key of ['width', 'height']) assert.ok(Number(attr(img, key)) > 0);
  }
  // 最初の画面より下の画像は遅延読み込みにする（R9）。
  const fvImgs = new Set(all(byId('top'), n => n.tagName === 'img'));
  for (const img of all(byId('main'), n => n.tagName === 'img')) {
    if (!fvImgs.has(img)) assert.equal(attr(img, 'loading'), 'lazy', attr(img, 'src'));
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
    assert.equal(attr(a, 'href'), '#contact');
  }
});

test('U7: ビルド・ローカル配信・計測・サイトマップ・容量上限（R9）', () => {
  assert.match(read('scripts/build-dist.sh'), /cp lp\.css lp-b\.css lp-draft\.js dist\//);
  const server = read('scripts/local-server.mjs');
  assert.match(server, /\['lp\.html', 'lp\.css', 'lp-draft\.js', 'lp-b\.html', 'lp-b\.css'\]\.forEach\(f => files\.add\(f\)\);\nconst pages/);
  const scripts = elements(lp, 'script').map(n => attr(n, 'src')).filter(Boolean);
  assert.ok(scripts.includes('contact-quick.js?v=6'));
  assert.ok(scripts.indexOf('lp-draft.js?v=6') > scripts.indexOf('contact-quick.js?v=6'));
  assert.match(read('sitemap.xml'), /<loc>https:\/\/rairakku\.com\/lp<\/loc>/);
  assert.match(read('site-events.js'), /var pages = \[[^\]]*'lp'/);
  assert.match(read('scripts/phrase-wrap.mjs'), /DEFAULT_FILES = \['index.html', 'lp.html', 'start.html', 'lp-b.html'\]/);
  assert.ok(statSync(path.join(root, 'lp.css')).size <= 60 * 1024, 'lp.css は60KB以内（R9）');
  const lpImages = readdirSync(path.join(root, 'assets/lp')).filter(f => /\.(?:webp|png|jpe?g)$/i.test(f));
  const totalImgBytes = lpImages.reduce((sum, f) => sum + statSync(path.join(root, 'assets/lp', f)).size, 0);
  assert.ok(totalImgBytes <= 400 * 1024, `assets/lp 画像合計が400KB超: ${totalImgBytes}`);
});

test('U9: ホームのID付き規則と衝突するIDを使わない／LPのCSSに !important を使わない', () => {
  const ids = new Set(all(lp, n => attr(n, 'id')).map(n => attr(n, 'id')));
  for (const id of ['process', 'works', 'rail', 'scene', 'services']) assert.ok(!ids.has(id), `#${id} はホームのID付き規則に当たる`);
  assert.doesNotMatch(read('lp.css').replace(/\/\*[\s\S]*?\*\//g, ''), /!important/, 'lp.css に !important がある');
});

test('U8: 必須の主張と特商法へのリンクが残る', () => {
  const copy = norm(one(lp, n => n.tagName === 'body'));
  for (const term of ['お見積もり', 'ご契約の月から', '独自ドメインの取得・更新料', '最低契約期間なし', '解約すると公開は停止します', 'サイトのデータはLilacが管理するもので', 'データのお渡しはありません', '2営業日以内', '個人事業']) {
    assert.ok(copy.includes(term), term);
  }
  assert.ok(all(lp, n => n.tagName === 'a' && attr(n, 'href') === 'legal.html' && /特定商取引法/.test(text(n))).length);
});

test('U10: LPのかんたん相談フォームはcontact-quick.js・contact-data.jsの契約と同意文を満たす', () => {
  const form = byId('contact-quick');
  for (const id of [
    'quick-status', 'quick-fields', 'quick-title', 'quick-name', 'quick-email', 'quick-industry',
    'quick-notes', 'quick-notes-count', 'quick-company', 'quick-deliverable', 'quick-links',
    'quick-consent', 'quick-policy-cloud', 'quick-policy-local', 'quick-security', 'quick-challenge',
    'quick-challenge-status', 'quick-challenge-retry', 'quick-offline', 'quick-stopped', 'quick-unreachable', 'quick-reconnect',
    'quick-error', 'quick-hint', 'quick-submit', 'quick-done', 'quick-done-title',
    'quick-done-mail', 'quick-done-nomail', 'quick-done-local', 'quick-receipt', 'quick-reset',
  ]) {
    assert.ok(one(form, n => attr(n, 'id') === id), id);
  }
  // 必須項目（お名前・メール・業種・同意）とハニーポット
  for (const id of ['quick-name', 'quick-email', 'quick-industry', 'quick-consent']) {
    assert.notEqual(attr(byId(id), 'required'), undefined, id);
  }
  assert.ok(one(form, n => n.tagName === 'input' && attr(n, 'name') === 'website' && attr(n, 'hidden') !== undefined));
  // 業種は contact-data.js の8件と一致
  assert.deepEqual(
    elements(byId('quick-industry'), 'option').map(o => [attr(o, 'value'), text(o)]),
    [['', '選択してください'], ...contactData.questions.industry.options.map((label, i) => [String(i), label])],
  );
  // ご希望は「Webアプリ」「自動化」を外し、会社名・ご希望・お店のリンクは畳んだ details の中
  const extra = one(form, n => has(n, 'lpa-form-extra'));
  for (const id of ['quick-company', 'quick-deliverable', 'quick-links']) {
    assert.ok(one(extra, n => attr(n, 'id') === id), `details内に${id}`);
  }
  const deliverableLabels = elements(byId('quick-deliverable'), 'option').map(text);
  for (const omitted of ['Webアプリ・業務システム', '自動化・データ集計']) assert.ok(!deliverableLabels.includes(omitted), omitted);
  assert.equal(deliverableLabels.filter(l => l === '相談して決めたい（未定でOK）').length, 1);
  // 項目ごとの契約（name・type・maxlength・autocomplete など）は、ホームの同じ項目と一致する。片方だけ直すとサーバーの検査（contact-data.js）とずれる。
  const homeField = fieldId => one(home, n => attr(n, 'id') === fieldId);
  const contract = el => ['name', 'type', 'maxlength', 'minlength', 'autocomplete', 'inputmode', 'required', 'pattern', 'aria-describedby'].map(k => [k, attr(el, k) ?? null]);
  for (const fieldId of ['quick-name', 'quick-email', 'quick-industry', 'quick-notes', 'quick-company', 'quick-deliverable', 'quick-links', 'quick-consent']) {
    assert.deepEqual(contract(byId(fieldId)), contract(homeField(fieldId)), fieldId);
  }
  // 同意文の法的コピーはホームと一致
  const consentSmall = doc => elements(one(doc, n => n.tagName === 'label' && attr(n, 'for') === 'quick-consent'), 'small')[0];
  assert.equal(norm(consentSmall(lp)), norm(consentSmall(home)));
  // 連絡先3チャネルが固定値と一致
  const channels = elements(one(byId('contact'), n => has(n, 'lp-channels')), 'a');
  assert.deepEqual(channels.map(a => attr(a, 'href')), [
    'mailto:lilac.webstudio00@gmail.com?subject=Web%E5%88%B6%E4%BD%9C%E3%81%AE%E3%81%94%E7%9B%B8%E8%AB%87%EF%BC%88Lilac%EF%BC%89',
    'tel:08084777876',
    'https://instagram.com/haranishi.lk',
  ]);
});
