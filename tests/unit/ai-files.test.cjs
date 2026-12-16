const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => readFileSync(path.resolve(root, file), 'utf8');
const origin = 'https://rairakku.com';
const top = ['/', '/lp', '/services', '/works', '/about', '/mozaiker', '/sonomama-code'];
const lab = ['/lab/', '/lab/about/', '/lab/links/', '/lab/projects/', '/lab/projects/zaridasu/'];
const attr = (n, key) => n.attrs?.find(a => a.name === key)?.value;
const all = (n, tag) => [...(n.tagName === tag ? [n] : []), ...(n.childNodes || []).flatMap(c => all(c, tag))];
const text = n => n.nodeName === '#text' ? n.value : (n.childNodes || []).map(text).join('');
const squash = str => str.replace(/\s+/g, '');
const schemas = doc => all(doc, 'script').filter(n => attr(n, 'type') === 'application/ld+json').map(n => JSON.parse(text(n)));
const canonical = '<link rel="canonical" href="https://rairakku.com/lp">';
let ai, parse, pages;
const page = name => pages.find(p => p.canonical === origin + name);
const documentFor = name => parse(read(page(name).htmlFile));

before(async () => {
  ai = await import('../../scripts/build-ai-files.mjs');
  ({ parse } = await import('parse5'));
  pages = ai.collectPages(root);
});

test('対象は直下7ページと lab の5ページだけ。noindex と他サイトの canonical を除く', () => {
  assert.equal(ai.ORIGIN, origin);
  assert.deepEqual(pages.map(p => p.canonical), [...top, ...lab].map(name => origin + name));
  assert.equal(ai.isIndexable(canonical), true);
  assert.equal(ai.isIndexable(''), false);
  assert.equal(ai.isIndexable(canonical.replace('.com', '.com.example')), false);
  assert.equal(ai.isIndexable(canonical + '<meta name="robots" content="follow"><meta content="NOINDEX,follow" name="Robots">'), false);
  for (const p of pages) {
    assert.doesNotMatch(read(p.htmlFile), /<meta name="robots" content="[^"]*noindex/i);
    assert.doesNotMatch(p.markdown, /<\/?[a-z][^>]*>|&(?:\w+|#\d+);|\n{3}/i);
    const url = new URL(p.canonical);
    assert.equal(p.mdPath, url.pathname + (url.pathname.endsWith('/') ? 'index.md' : '.md'));
  }
});

test('本文の見出し・改行・リンク・表・リストを残し、装飾と重複を除く', () => {
  const md = ai.toMarkdown(canonical + '<title>A &amp; B</title><meta name="description" content="概要">' +
    '<body><header class="site-header">除外</header><header><h1>制<wbr>作<br>費<span class="sr-only">0</span>円</h1></header>' +
    '<p>甲<br class="sp">乙<br>丙</p><p><span class="x">札</span><span class="y">札</span></p>' +
    '<div hidden>除外</div><div data-ai="skip">除外</div><span aria-hidden="true">除外</span>' +
    '<p><a href="index.html">家</a> <a href="lp.html#id">案</a> <a href="#id">項</a> <a href="tel:1">電</a></p>' +
    '<a href="empty"><img alt="除外"></a><a href="https://example.org/a.html"><h2>外</h2></a>' +
    '<ol><li><p>一<br>番</p><div>目</div><ul><li>中</li></ul></li></ol>' +
    '<dl><div><dt>名前</dt><dd>値</dd></div></dl><details><summary>問</summary><p>答</p></details>' +
    '<table><caption>表</caption><tr><td>A|B</td></tr><tr><td>C<br>D</td></tr></table>' +
    '<p>末尾</p><p>末尾</p><footer>除外</footer>');
  assert.equal(md, [
    '# A & B', '> 概要', '- このページ: https://rairakku.com/lp\n- サイト: https://rairakku.com/',
    '## 制作費0円', '甲乙\n丙', '札 札', '[家](https://rairakku.com/) [案](https://rairakku.com/lp#id) 項 電',
    '### [外](https://example.org/a.html)', '1. 一番 目\n   - 中', '- **名前**: 値', '**問**', '答',
    '表\n| A\\|B |\n| --- |\n| CD |', '末尾'
  ].join('\n\n') + '\n');
});

test('LP の料金とFAQ全11組が本文にあり、メニューとフォームの入力欄はない', () => {
  const faq = schemas(documentFor('/lp')).find(s => s['@type'] === 'FAQPage');
  assert.equal(faq.mainEntity.length, 11);
  const md = squash(page('/lp').markdown.split('- サイト:')[1]);
  for (const q of faq.mainEntity) assert.ok(md.includes(squash('**' + q.name + '**' + q.acceptedAnswer.text)), q.name);
  for (const phrase of ['6,000', '8,000', '19,800', '制作費0円']) assert.ok(md.includes(phrase), phrase);
  assert.doesNotMatch(md, /制作実績ライラックを選ぶ理由料金制作の流れよくある質問|お名前必須|山田花子|QUICKCONTACT/);
});

test('拡張機能のデモのコメントと入力例は引用用の本文に含めない', () => {
  assert.doesNotMatch(page('/mozaiker').markdown, /正直つまらなかった/);
  assert.doesNotMatch(page('/sonomama-code').markdown, /utm_source=flyer|このコードの中身（全文）/);
});

function checkAlternates(names) {
  const links = names.map(name => all(documentFor(name), 'link')
    .filter(n => attr(n, 'rel') === 'alternate' && attr(n, 'type') === 'text/markdown').map(n => attr(n, 'href')));
  assert.deepEqual(links, names.map(name => [origin + ai.mdPathFor(origin + name)]));
}
test('直下7ページの alternate は対応する Markdown の絶対URL', () => checkAlternates(top));
test('lab-alternate 5ページの alternate は対応する Markdown の絶対URL', () => checkAlternates(lab));

test('全ページの JSON-LD を読める。事業・代表・提供地域と参照先が一致する', () => {
  const business = { '@id': origin + '/#business' };
  for (const p of pages) schemas(parse(read(p.htmlFile)));
  for (const name of [...top.slice(0, 5), '/blog', '/news']) {
    const doc = name === '/' ? documentFor('/') : parse(read(name.slice(1) + '.html'));
    const data = schemas(doc);
    const orgs = data.filter(s => ['ProfessionalService', 'Organization'].includes(s['@type']));
    assert.equal(orgs.length, 1, name);
    const org = orgs[0];
    assert.equal(org['@type'], name === '/' ? 'ProfessionalService' : 'Organization');
    assert.equal(org['@id'], business['@id']);
    assert.deepEqual(org.founder, { '@type': 'Person', '@id': origin + '/lab/#person', name: '西原 一輝', url: origin + '/lab/' });
    assert.deepEqual(org.areaServed, [{ '@type': 'Country', name: '日本' }, { '@type': 'AdministrativeArea', name: '秋田県' }]);
    if (name === '/') {
      assert.ok(org.address.addressLocality);
      assert.equal(org.description, attr(all(doc, 'meta').find(n => attr(n, 'name') === 'description'), 'content'));
      const site = data.find(s => s['@type'] === 'WebSite');
      assert.equal(site['@id'], origin + '/#website');
      assert.equal(site.inLanguage, 'ja');
      assert.deepEqual(site.publisher, business);
    }
    if (name === '/about') assert.deepEqual(data.find(s => s['@type'] === 'AboutPage').about, business);
    if (name === '/lp') assert.deepEqual(data.find(s => s['@type'] === 'Service').provider, business);
  }
});

function bodyText(n) {
  if (['script', 'style', 'template', 'noscript'].includes(n.tagName) || attr(n, 'hidden') !== undefined
    || attr(n, 'aria-hidden') === 'true' || attr(n, 'data-ai') === 'skip') return '';
  return n.nodeName === '#text' ? n.value : (n.childNodes || []).map(bodyText).join('');
}
test('パンくずと一覧は掲載順に対応し、名前と説明は本文または meta にある', () => {
  for (const name of top.slice(1)) {
    const doc = documentFor(name);
    const data = schemas(doc);
    const get = type => data.find(s => s['@type'] === type);
    const crumbs = get('BreadcrumbList').itemListElement;
    assert.deepEqual(crumbs.map(c => c.item), [origin + '/', origin + name]);
    const body = squash(bodyText(all(doc, 'body')[0]));
    const description = attr(all(doc, 'meta').find(n => attr(n, 'name') === 'description'), 'content');
    const check = item => {
      for (const value of [item.name, item.description]) {
        if (value !== undefined) assert.ok(value && (body.includes(squash(value)) || description.includes(value)), value);
      }
    };
    if (name === '/lp') check(get('Service'));
    if (name === '/services' || name === '/works') {
      const list = get('ItemList');
      check(list);
      const items = list.itemListElement.map((entry, i) => {
        assert.equal(entry.position, i + 1);
        check(entry.item);
        return entry.item;
      });
      if (name === '/works') {
        const cards = all(doc, 'article').filter(n => attr(n, 'class')?.split(' ').includes('work-card'));
        assert.deepEqual(items.map(i => i.name), cards.map(n => text(all(n, 'h3')[0])));
      } else {
        assert.equal(items.length, 3);
        for (const [i, item] of items.entries()) {
          assert.equal(item['@type'], 'Service');
          assert.ok(text(all(doc, 'h2')[i]).endsWith(item.name));
          assert.ok(item.description);
          assert.deepEqual(item.provider, { '@id': origin + '/#business' });
        }
      }
    }
    if (name === '/mozaiker' || name === '/sonomama-code') {
      const app = get('SoftwareApplication');
      check(app);
      assert.equal(app.name, name === '/mozaiker' ? 'モザイカー' : 'そのままコード');
      assert.equal(app.description, description);
      assert.equal(app.url, origin + name);
      assert.equal(app.isAccessibleForFree, true);
      assert.equal(app.applicationCategory, 'BrowserApplication');
      assert.equal(app.operatingSystem, 'Chrome');
      assert.deepEqual(app.author, { '@id': origin + '/#business' });
      if (name === '/mozaiker') {
        for (const key of ['installUrl', 'downloadUrl', 'offers']) assert.ok(!(key in app));
      } else assert.equal(app.installUrl, 'https://chromewebstore.google.com/detail/lebhdoldgdkghblnkhkaeklogohoaajm');
    }
  }
});

function scratch(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ai-files-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('ビルドは12ページと全文を配信し、各 Markdown のヘッダーに元ページを載せる', async t => {
  // ikki-mount.test.cjs も dist/ を作り直すので、並列実行時に互いの出力を消さないよう分ける。
  const dir = scratch(t);
  for (const file of readdirSync(root).filter(f => /\.(html|js|css|svg|txt|xml|webmanifest)$/.test(f))
    .concat(['package.json', 'scripts', 'cloudflare', 'lab', 'assets'])) {
    cpSync(path.join(root, file), path.join(dir, file), { recursive: true });
  }
  symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  execFileSync('npm', ['run', 'build'], { cwd: dir, env: { ...process.env, npm_config_offline: 'true' }, stdio: 'pipe' });
  const dist = path.join(dir, 'dist');
  const files = readdirSync(dist, { recursive: true }).filter(f => f.endsWith('.md'));
  assert.deepEqual(files.sort(), pages.map(p => p.mdPath.slice(1)).sort());
  const { parseRules } = await import('../../scripts/build-headers.mjs');
  const rules = parseRules(read(path.join(dist, '_headers')));
  for (const p of pages) {
    assert.equal(read(path.join(dist, p.mdPath)), p.markdown);
    const rule = rules.find(r => r.pattern === p.mdPath);
    assert.equal(rule.set['content-type'], 'text/markdown; charset=utf-8');
    assert.equal(rule.set.link, '<' + p.canonical + '>; rel="canonical"');
  }
  const full = read(path.join(dist, 'llms-full.txt'));
  assert.equal(full, '# ライラック（Lilac）— 公開ページの全文\n\n' + pages.map(p => p.markdown.trim()).join('\n\n---\n\n') + '\n');
});

test('追記後のヘッダーが100件または1行2000文字を超えたら生成を止める', t => {
  const dir = scratch(t);
  writeFileSync(path.join(dir, 'lp.html'), canonical);
  for (const [header, reason] of [['/page\n'.repeat(100), /100/], ['/' + 'x'.repeat(2000), /2000/]]) {
    writeFileSync(path.join(dir, '_headers'), header);
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/build-ai-files.mjs'), dir], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, reason);
    assert.equal(read(path.join(dir, '_headers')), header);
  }
});

// 2026-12-16: タグを外すと「Web App / SystemWebアプリ」「MAILlilac…」のように語がくっついた。AIが別の語と読むので見張る。
test('画面で離れて見える語はくっつけず、飾り文字と文の途中は離さない', async () => {
  const { toMarkdown } = await import('../../scripts/build-ai-files.mjs');
  const html = body => '<!doctype html><html><head><title>t</title><link rel="canonical" href="https://rairakku.com/x"></head><body><main>' + body + '</main></body></html>';
  const out = toMarkdown(html('<h2><span class="en">Web App / System</span>Webアプリ</h2><p>企画<span>Plan</span></p>'
    + '<p><span>情報設計</span><span>デザイン</span></p><p><span>制</span><span>作</span><span>費</span></p>'
    + '<p>取得・<wbr><span class="nb">更新料</span>は<wbr>別です</p><p><strong>内蔵AI</strong>で完結</p>'));
  for (const line of ['### Web App / System Webアプリ', '企画 Plan', '情報設計 デザイン', '制作費', '取得・更新料は別です', '内蔵AIで完結'])
    assert.ok(out.split('\n').includes(line), line + '\n' + out);
});

test('AI向けのテキスト版に、連絡先・パンくず・共有用の長いURLを書かない', async () => {
  const { collectPages, llmsFull } = await import('../../scripts/build-ai-files.mjs');
  const full = llmsFull(collectPages(require('node:path').resolve(__dirname, '../..')));
  assert.doesNotMatch(full, /[\w.+-]+@[\w-]+\.[\w.-]+/);
  assert.doesNotMatch(full, /0\d{1,4}-\d{1,4}-\d{3,4}/);
  assert.doesNotMatch(full, /(?:twitter|x)\.com\/intent|social-plugins\.line\.me|（外部サイト・新しいタブ）|\[Home\]\(/);
  assert.doesNotMatch(full, /\d [円%％]|[円\d] （|プライバシーポリシー\]|\)メールで連絡/);
  assert.doesNotMatch(full, /件を表示しています|フォームの準備をしています|読み込み中|相談メモをつくる/);
  for (const joined of ['SystemWebアプリ', 'MAILlilac', '企画Plan', 'REPRESENTATIVE西原', '構成デザイン'])
    assert.ok(!full.includes(joined), joined);
});

// 2026-12-16 の別系統レビューの指摘。
test('入れ子のフッターを除き、pre の改行を残し、区切りの空白を画面の並びに合わせる', async () => {
  const { toMarkdown } = await import('../../scripts/build-ai-files.mjs');
  const html = body => '<!doctype html><html><head><title>t</title><link rel="canonical" href="https://rairakku.com/x"></head><body><main>' + body + '</main></body></html>';
  const out = toMarkdown(html('<div><footer>除外</footer></div>'
    + '<p><a href="/x">ポートフォリオを見る <svg></svg></a><a href="mailto:a@b.jp">メールで連絡</a></p>'
    + '<p><span>制作費</span>\n<span>0</span>\n<span>円</span> <span>6,000</span> 円\n（税込）</p>'
    + '<p><span>電話は</span><span>下の欄に</span></p><p><span>秋田市</span><span>（全国対応）</span></p>'
    + '<pre>$ node --test\nok 1</pre>'));
  assert.doesNotMatch(out, /除外/);
  for (const line of ['[ポートフォリオを見る](https://rairakku.com/x) メールで連絡', '制作費 0円 6,000円（税込）', '電話は下の欄に', '秋田市（全国対応）'])
    assert.ok(out.split('\n').includes(line), line + '\n' + out);
  assert.ok(out.includes('```\n$ node --test\nok 1\n```'), out);
});

test('連絡先はハイフンなしや +81 の形も書かず、日付と版番号は残す', async () => {
  const { toMarkdown } = await import('../../scripts/build-ai-files.mjs');
  const html = '<!doctype html><html><head><title>t</title><link rel="canonical" href="https://rairakku.com/x"></head><body><p>'
    + 'a.b@example.co.jp / 080-1234-5678 / 08012345678 / +81-80-1234-5678 / 2026-10-23 / 01-02-2026 / pkg@1.2.3</p></body></html>';
  const line = toMarkdown(html).trim().split('\n').at(-1);
  assert.equal(line, '（ページに記載） / （ページに記載） / （ページに記載） / （ページに記載） / 2026-10-23 / 01-02-2026 / pkg@1.2.3');
});

test('手元のサーバーはテキスト版を本番と同じヘッダーで返し、対象外は404にする', async t => {
  const port = 4300 + (process.pid % 500);
  const server = spawn(process.execPath, [path.join(root, 'scripts/local-server.mjs')], { env: { ...process.env, RAIRAKKU_PORT: String(port) } });
  t.after(() => server.kill());
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', code => reject(new Error('local-server が起動しない ' + code)));
  });
  const get = pathname => fetch('http://127.0.0.1:' + port + pathname);
  const lp = await get('/lp.md');
  assert.equal(lp.status, 200);
  assert.equal(lp.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(lp.headers.get('link'), '<https://rairakku.com/lp>; rel="canonical"');
  assert.equal(await lp.text(), page('/lp').markdown);
  assert.equal((await get('/llms-full.txt')).status, 200);
  for (const missing of ['/blog.md', '/README.md', '/../package.json.md', '/scripts/build-ai-files.md']) assert.equal((await get(missing)).status, 404, missing);
});
