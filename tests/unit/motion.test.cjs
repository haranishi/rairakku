const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

// REQ-motion-2026-10: motion.js の純粋な関数と、ブラウザなしで確かめられる約束（読み込み順・公開物・motion.css の門）。
// 動きの挙動そのものは tests/motion-engine.spec.mjs が実ブラウザで見る。
const root = path.resolve(__dirname, '../..');
const motion = require('../../motion.js');
const { decideTier, splitUnits, graphemes, progressOf, mergeZones, within, damp, quantize, formatCount } = motion;
const read = name => readFileSync(path.join(root, name), 'utf8');
const join = units => units.map(u => typeof u === 'string' ? u : u.join('')).join('');

// ---- 段階の判定 -----------------------------------------------------------------------------------------

test('段階: 何も無ければ full', () => {
  assert.equal(decideTier({}), 'full');
  assert.equal(decideTier(), 'full');
  assert.equal(decideTier({ io: true, memory: 8, cores: 8, saveData: false }), 'full');
});

test('段階: ?mo= の強制がいちばん強い（OS の設定・?static・停止・軽い端末より上）', () => {
  const worst = { isStatic: true, io: false, reduced: true, stopped: true, saveData: true, memory: 1, cores: 1, lite: true };
  for (const forced of ['full', 'lite', 'reduced', 'off']) assert.equal(decideTier({ ...worst, forced }), forced);
  assert.equal(decideTier({ forced: 'fast' }), 'full', '知らない値は無視する');
  assert.equal(decideTier({ forced: 'fast', reduced: true }), 'reduced');
});

test('段階: ?static と IntersectionObserver 無しは off（OS の設定・停止より上）', () => {
  assert.equal(decideTier({ isStatic: true }), 'off');
  assert.equal(decideTier({ io: false }), 'off');
  assert.equal(decideTier({ isStatic: true, reduced: true, stopped: true }), 'off');
  assert.equal(decideTier({ io: false, reduced: true }), 'off');
});

test('段階: OS の「視差効果を減らす」と、利用者の停止は reduced（軽い端末より上）', () => {
  assert.equal(decideTier({ reduced: true }), 'reduced');
  assert.equal(decideTier({ stopped: true }), 'reduced');
  assert.equal(decideTier({ reduced: true, saveData: true, memory: 1 }), 'reduced');
  assert.equal(decideTier({ stopped: true, lite: true }), 'reduced');
});

test('段階: データ節約・メモリ2GB以下・2コア以下・?lite は lite', () => {
  assert.equal(decideTier({ saveData: true }), 'lite');
  for (const memory of [0.25, 0.5, 1, 2]) assert.equal(decideTier({ memory }), 'lite', `memory ${memory}`);
  for (const memory of [4, 8]) assert.equal(decideTier({ memory }), 'full', `memory ${memory}`);
  for (const cores of [1, 2]) assert.equal(decideTier({ cores }), 'lite', `cores ${cores}`);
  for (const cores of [3, 4, 14]) assert.equal(decideTier({ cores }), 'full', `cores ${cores}`);
  assert.equal(decideTier({ lite: true }), 'lite');
  assert.equal(decideTier({ memory: undefined, cores: undefined }), 'full', '分からない端末は full');
  assert.equal(decideTier({ memory: 0, cores: 0 }), 'full', '0 は「分からない」と同じ扱い');
});

// ---- 文字の分割 -----------------------------------------------------------------------------------------

test('分割: 和文は、閉じの句読点の後ろで単位が切れる（keep-all でも元から折れる所）', () => {
  assert.deepEqual(splitUnits('届くWebを、作品で語る。', 'chars'), [['届', 'く', 'W', 'e', 'b', 'を', '、'], ['作', '品', 'で', '語', 'る', '。']]);
  assert.deepEqual(splitUnits('届くWebを、作品で語る。', 'phrases'), [['届くWebを、'], ['作品で語る。']]);
  assert.deepEqual(splitUnits('アプリ「ザリダス」を', 'phrases'), [['アプリ'], ['「ザリダス」'], ['を']], '開きの前・閉じの後ろ');
  assert.deepEqual(splitUnits('いい。」と', 'phrases'), [['いい。」'], ['と']], '閉じが続くときは、その間では切らない');
  assert.deepEqual(splitUnits('ソース・ドメイン', 'phrases'), [['ソース・'], ['ドメイン']], '中黒の後ろは keep-all でも折れる');
});

test('分割: 英字は空白で切れ、空白はそのまま文字列で残る', () => {
  assert.deepEqual(splitUnits('Bloom your  connection.', 'phrases'), [['Bloom'], ' ', ['your'], '  ', ['connection.']]);
  assert.deepEqual(splitUnits(' Plan ', 'chars'), [' ', ['P', 'l', 'a', 'n'], ' ']);
  assert.deepEqual(splitUnits('Akita\u00a0Est.', 'phrases'), [['Akita\u00a0Est.']], 'ノーブレークスペースでは切らない');
  assert.deepEqual(splitUnits('聞く\u3000描く', 'phrases'), [['聞く'], '\u3000', ['描く']], '全角の空白では切れる');
  assert.deepEqual(splitUnits('e.g. 1,000', 'phrases'), [['e.g.'], ' ', ['1,000']], '半角の句読点では切らない');
});

test('分割: 絵文字の連結・旗・結合文字（濁点・アクセント）は1文字のまま', () => {
  const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}', flag = '\u{1F1EF}\u{1F1F5}', ga = 'か\u3099', e = 'e\u0301';
  assert.deepEqual(graphemes(`${family}と${flag}`), [family, 'と', flag]);
  assert.deepEqual(splitUnits(`${family}と${flag}`, 'chars'), [[family, 'と', flag]]);
  assert.deepEqual(splitUnits(`${ga}き caf${e}`, 'chars'), [[ga, 'き'], ' ', ['c', 'a', 'f', e]]);
});

test('分割: どの文字列でも、つなぎ直すと元に戻る（chars・phrases）', () => {
  const samples = ['', ' ', '届くWebを、作品で語る。Bloom your connection.', '「何を達成したいか」を\n  一緒に、言葉に。', 'a\u00a0b\u3000c\t\td', '\u{1F1EF}\u{1F1F5}！？」）（「x'];
  for (const s of samples) for (const mode of ['chars', 'phrases']) assert.equal(join(splitUnits(s, mode)), s, `${mode}: ${JSON.stringify(s)}`);
  assert.deepEqual(splitUnits('', 'chars'), []);
});

// ---- 進行度・減衰・丸め ---------------------------------------------------------------------------------

test('進行度 pin: 上端が画面の上端に着いてから、下端が画面の下端に着くまで。範囲の外は 0 か 1', () => {
  const p = y => progressOf(1000, 3000, 900, y);
  assert.equal(p(-500), 0); assert.equal(p(0), 0); assert.equal(p(1000), 0);
  assert.equal(p(2050), 0.5); assert.equal(p(3100), 1); assert.equal(p(99999), 1);
  assert.equal(progressOf(1000, 3000, 900, 2050, 'pin'), 0.5, 'mode を書いても同じ');
});

test('進行度 pin: 高さが画面以下なら、0 か 1 を安全に返す（割り算をしない）', () => {
  for (const height of [900, 600, 0]) {
    assert.equal(progressOf(1000, height, 900, 999), 0, `高さ ${height}: 手前`);
    assert.equal(progressOf(1000, height, 900, 1000), 1, `高さ ${height}: 上端に着いた`);
  }
});

test('進行度 view: 上端が画面の下端に入ってから、下端が画面の上端を抜けるまで', () => {
  const v = y => progressOf(1000, 300, 900, y, 'view');
  assert.equal(v(0), 0); assert.equal(v(100), 0);
  assert.equal(v(700), 0.5); assert.equal(v(1300), 1); assert.equal(v(5000), 1);
  assert.equal(progressOf(1000, 0, 0, 999, 'view'), 0, '高さも画面も0: 手前は 0');
  assert.equal(progressOf(1000, 0, 0, 1000, 'view'), 1, '高さも画面も0: 着いたら 1');
  for (let y = 0, last = -1; y <= 1500; y += 50) { const now = v(y); assert.ok(now >= last, `y=${y} で戻った`); last = now; }
});

test('暗い場面: 重なる・接する帯は1つにつながり、帯が丸ごと入っている間だけ「暗い」', () => {
  assert.deepEqual(mergeZones([[200, 300], [0, 100], [100, 200], [500, 600]]), [[0, 300], [500, 600]], '接する帯（ヒーロー・導入帯・夜明けの帯の上半分）は1つにつながる');
  assert.deepEqual(mergeZones([[0, 100], [50, 80]]), [[0, 100]], '中に入る帯で広げない');
  assert.deepEqual(mergeZones([null, [10, 10], [20, 5], [0, 40]]), [[0, 40]], '空・逆さの帯と、CSS が消した帯（null）は捨てる');
  assert.deepEqual(mergeZones([]), []);
  const zones = mergeZones([[0, 1000], [1400, 2000]]);
  assert.equal(within(zones, 0, 76), true, '上端が帯の上端に着いている');
  assert.equal(within(zones, 924, 1000), true, '下端が帯の下端に着くまで');
  assert.equal(within(zones, 925, 1001), false, '下端が帯を出たら、暗くない');
  assert.equal(within(zones, -10, 66), false, '上端が帯を出ていても、暗くない');
  assert.equal(within(zones, 1100, 1176), false, '帯と帯の間');
  assert.equal(within(zones, 1400, 1476), true, '2つ目の帯');
  assert.equal(within([], 0, 10), false);
});

test('減衰: フレームの間隔が違っても、同じ時間で同じ所へ着き、目標へ収束する', () => {
  const run = (fps, seconds) => { let x = 0; for (let i = 0; i < fps * seconds; i++) x = damp(x, 100, 8, 1 / fps); return x; };
  const at30 = run(30, 0.5), at60 = run(60, 0.5), at144 = run(144, 0.5);
  assert.ok(Math.abs(at30 - at60) < 1e-9 && Math.abs(at60 - at144) < 1e-9, `${at30} / ${at60} / ${at144}`);
  assert.ok(Math.abs(run(60, 5) - 100) < 1e-6, '5秒で目標に着く');
  assert.equal(damp(3, 100, 0, 1 / 60), 3, 'lambda 0 は動かない');
  assert.equal(damp(3, 100, 8, 0), 3, 'dt 0 は動かない');
});

test('丸め: step の倍数へ。浮動小数の端数と -0 を出さない', () => {
  assert.equal(quantize(1.37, 0.25), 1.25);
  assert.equal(quantize(0.36, 0.1), 0.4);
  assert.equal(quantize(2.26, 0.5), 2.5);
  assert.equal(quantize(-1.8, 0.5), -2);
  assert.ok(Object.is(quantize(-0.1, 0.25), 0), '-0 ではなく 0');
});

// ---- 数字の整形 -----------------------------------------------------------------------------------------

test('数字: 最終の文字列と同じ形式で、数字の部分だけが途中の値になる', () => {
  assert.equal(formatCount('¥50,000', 0), '¥0');
  assert.equal(formatCount('¥50,000', 0.5), '¥25,000');
  assert.equal(formatCount('¥50,000', 0.123), '¥6,150');
  assert.equal(formatCount('4件', 0.5), '2件');
  assert.equal(formatCount('4件', 0), '0件');
  assert.equal(formatCount('2026', 0.5), '1013', '桁区切りの無い数には付けない');
  assert.equal(formatCount('1.5倍', 0.5), '0.8倍', '小数の桁数を保つ');
  assert.equal(formatCount('¥3,000.50 / 月', 0.5), '¥1,500.25 / 月');
  assert.equal(formatCount('¥50,000〜¥80,000', 0.5), '¥25,000〜¥40,000', '数がいくつあってもよい');
  assert.equal(formatCount('07', 0.5), '04', 'ゼロ埋めを保つ');
  assert.equal(formatCount('数字なし', 0.5), '数字なし');
});

test('数字: 最後は元の文字列そのもの（t ≥ 1）、0 未満は 0', () => {
  for (const s of ['¥50,000', '4件', '2026', '1.5倍', '¥300,000 〜']) {
    assert.equal(formatCount(s, 1), s);
    assert.equal(formatCount(s, 1.4), s);
  }
  assert.equal(formatCount('¥50,000', -1), '¥0');
});

// ---- 読み込み・公開物・CSS の門 ------------------------------------------------------------------------

const pages = readdirSync(root).filter(name => name.endsWith('.html')).sort();

test('styles.css を使う13ページは、motion.css を styles.css の直後に、motion.js を app.js の直後（defer なし）に読む', () => {
  // /start skips the motion engine and loader for immediate ad landing content.
  const users = pages.filter(page => page !== 'start.html' && /href="\/?styles\.css\?v=\d+"/.test(read(page)));
  assert.equal(users.length, 13);
  for (const page of users) {
    const html = read(page), dir = page === '404.html' ? '/' : ''; // 404 は、深いURL（/a/b など）でも表示されるので、先頭に / を付けて読む
    assert.match(html, new RegExp(`<link rel="stylesheet" href="${dir}styles\\.css\\?v=\\d+" />\\n<link rel="stylesheet" href="${dir}motion\\.css\\?v=\\d+" />\\n`), `${page}: motion.css が styles.css の直後に無い`);
    assert.match(html, new RegExp(`<script src="${dir}app\\.js\\?v=\\d+"></script>\\n<script src="${dir}motion\\.js\\?v=\\d+"></script>\\n`), `${page}: motion.js が app.js の直後に無い（defer も付けない）`);
  }
  for (const page of ['mozaiker.html', 'sonomama-code.html']) assert.doesNotMatch(read(page), /motion\.(js|css)/, `${page} は触らない`);
});

test('motion.js・motion.css は、公開物（build-dist.sh）とローカルサーバーの両方に載っている', () => {
  const build = read('scripts/build-dist.sh'), server = read('scripts/local-server.mjs');
  for (const file of ['motion.js', 'motion.css']) {
    assert.match(build, new RegExp(`\\b${file.replace('.', '\\.')}\\b`), `build-dist.sh に ${file} が無い`);
    assert.ok(server.includes(`'${file}'`), `local-server.mjs に ${file} が無い`);
  }
});

/** CSS を「セレクタ・宣言」の組に分ける（@keyframes の中身は除く。@media の中の規則も拾う）。 */
function cssRules(text) {
  let css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let at; (at = css.search(/@keyframes\b/)) > -1;) {
    let i = css.indexOf('{', at), depth = 0;
    for (; i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) break; }
    css = css.slice(0, at) + css.slice(i + 1);
  }
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
}
const MOVES = /(^|;)\s*(opacity\s*:\s*0(\.0*)?\s*(;|$|!)|visibility\s*:\s*hidden|will-change\s*:|(animation|animation-name|transition|transform|translate|scale|rotate|clip-path)\s*:(?!\s*none\b))/;
/** セレクタの並びを、括弧（:is() など）の外のカンマだけで分ける。 */
const selectors = list => list.split(/,(?![^(]*\))/).map(s => s.trim());

// Exact class token: a hyphen is part of the class name, not a boundary.
function gated(part) {
  const token = /^html\.([\w-]+)(?=[\s.#[:]|$)/.exec(part);
  if (!token) return false;
  const states = ['mo', 'mo-lite', 'mo-pre', 'mo-hero-go', 'mo-hero-done', 'mo-now', 'mo-in'];
  if ([...part.split(/\s/)[0].matchAll(/\.(mo[\w-]*)/g)].some(m => !states.includes(m[1]))) return false;
  if (['mo', 'mo-lite'].includes(token[1])) return true;
  // The head's explicit pre-engine hero safety exception (4.8s).
  return token[1] === 'mo-pre' && /^html\.mo-pre \.hero(?=[\s_:]|$)/.test(part);
}

test('CSSの門番: ハイフン付きの偽の状態クラスと、mo無しの補助クラスを拒否する', () => {
  for (const name of ['mo-broken', 'mo-lite-broken', 'mo-pre-broken', 'mo-now', 'mo-in', 'mo-hero-go', 'mo-hero-done']) {
    const [rule] = cssRules(`html.${name} .x { opacity: 0 }`);
    assert.ok(MOVES.test(rule.body));
    assert.equal(gated(rule.selector), false, name);
  }
  for (const selector of ['html.mo .x', 'html.mo-lite .x', 'html.mo.mo-in .x', 'html.mo:not(.mo-lite) .x', 'html.mo-pre .hero__emblem']) assert.equal(gated(selector), true, selector);
  assert.equal(gated('html.mo-pre .x'), false);
  assert.equal(gated('html.mo-broken.mo .x'), false);
  assert.equal(gated('html.mo.mo-lite-broken .x'), false);
});

test('motion.css: 動かす・隠す規則は、すべて html.mo の下にある（mo が無ければ何も隠れず、何も動かない）', () => {
  const rules = cssRules(read('motion.css'));
  assert.ok(rules.length > 30, `規則を読めていない（${rules.length}件）`);
  const outside = [];
  for (const { selector, body } of rules) {
    if (selector === ':root' || !MOVES.test(body)) continue;
    for (const part of selectors(selector)) if (!gated(part)) outside.push(`${part} { ${body.trim().slice(0, 60)} }`);
  }
  assert.deepEqual(outside, []);
  // 門番が働く証拠: 外に書いた隠しを見つける。
  assert.equal(cssRules('.x { opacity: 0 }').filter(r => MOVES.test(r.body)).length, 1);
  assert.equal(cssRules('.x { animation: none; opacity: .5; transition: none !important }').filter(r => MOVES.test(r.body)).length, 0);
  assert.deepEqual(selectors('html.mo :is(.a, .b .c), .d'), ['html.mo :is(.a, .b .c)', '.d']);
});

test('styles.css: .js を前提にした出現の規則は残っていない（motion.css の html.mo へ移した）', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /(^|[\s,}])\.js[\s.#[:]/m);
  assert.doesNotMatch(css, /\.reveal\s*\{[^}]*opacity\s*:\s*0/);
});


test('T5: サブページはAUTOを使い、読み物は専用のフェード指定（製品は対象外）', () => {
  for (const page of pages.filter(p => p !== 'start.html' && p !== 'index.html' && /href="styles\.css/.test(read(p)))) {
    // 固定の相談ボタンを持つページ（lp.html）は、body に class="has-floating-cta" が付く。
    assert.match(read(page), /^<body(?: class="[^"]*")? data-mo-auto(?:="reading")?>/m, page);
    if (/^(legal|privacy)/.test(page)) assert.match(read(page), /<body data-mo-auto="reading">/, page);
  }
});
