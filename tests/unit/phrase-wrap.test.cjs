const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const rules = require('../../scripts/phrase-rules.cjs');
const root = path.resolve(__dirname, '../..');
const script = path.join(root, 'scripts/phrase-wrap.mjs');
function fixture(html, verify) {
  const dir = mkdtempSync(path.join(tmpdir(), 'lilac-phrase-'));
  try {
    const file = path.join(dir, 'fixture.html');
    writeFileSync(file, html);
    const run = () => { execFileSync(process.execPath, [script, file], { cwd: root }); return readFileSync(file, 'utf8'); };
    verify(run(), run, file);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
test('ホームはphrase:checkに合格する', () => {
  const r = spawnSync(process.execPath, [script, '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
test('再実行しても変化せず、既存wbrを再生成する', () => {
  fixture('<main><p class="lead">問い<wbr>合わせが増える。連絡方法からでも、ご相談ください。</p></main>', (first, run) => {
    assert.equal(first, run()); assert.equal(first, run());
    assert.match(first, /class="lead bx"/); assert.doesNotMatch(first, /問い<wbr>/);
  });
});
test('保護句・助詞・行頭禁則・ASCII隣接に切れ目を作らない', () => {
  const sentences = ['連絡方法からでも', '完全非公開にはしません', 'できること・できないことを、正直に', '問い合わせが増える', '人がやらなくていいこと', '解析・改善', '資産として', '（月額3,000円が目安）', 'ドメイン・サーバー', '問い合わせ', 'できること／できないことと', '無理な営業はしません', '何を達成したいか', '使うことを考えるために準備します', 'Web制作とSEO・計測は3,000円です'];
  fixture('<main>' + sentences.map(t => `<p>${t}</p>`).join('') + '</main>', (out) => {
    const paragraphs = [...out.matchAll(/<p class="bx">(.*?)<\/p>/g)];
    assert.equal(paragraphs.length, sentences.length);
    paragraphs.forEach((m, n) => {
      const text = sentences[n]; let at = 0;
      const bare = m[1].replace(/<span class="nb">|<\/span>/g, ''); // 折らない箱（span.nb）の目印は文字数に数えない
      assert.equal(bare.replaceAll('<wbr>', ''), text);
      for (const part of bare.split('<wbr>').slice(0, -1)) {
        at += part.length;
        for (const word of rules.PROTECTED) for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) assert.ok(!(i < at && at < i + word.length), `${word}: ${m[1]}`);
        assert.ok(!rules.NO_START.some(w => text.slice(at).startsWith(w)), m[1]);
        assert.ok(!rules.BANNED_PAIRS.test(text.slice(at - 1, at + 1)), m[1]);
        assert.ok(!/[A-Za-z0-9,.%]/.test(text.slice(at - 1, at + 1)), m[1]);
        assert.ok(!rules.NO_BREAK_BEFORE_CHARS.includes(text[at]), m[1]);
        assert.ok(!rules.NO_BREAK_AFTER_CHARS.includes(text[at - 1]), m[1]);
      }
    });
  });
});
test('除外要素・属性・英語・範囲外を保持し、日本語のブロックだけbxにする', () => {
  const untouched = '<script>const text = "お問い合わせの連絡方法";</script><svg><text>お問い合わせの連絡方法</text></svg><style>/* ご相談ください */</style><noscript><p>ご相談ください</p></noscript><template><p>ご相談ください</p></template><textarea>ご相談ください</textarea><code>ご相談ください</code><pre>ご相談ください</pre><button>ご相談ください</button><span aria-hidden="true">ご相談ください</span>';
  fixture(`<p>範囲外です</p><main><p title="お問い合わせの連絡方法">${untouched}</p><p>Only English words here.</p><p data-label="ご相談ください">小さく始めて、長く育てる。 &middot; ご相談ください。</p></main>`, (out) => {
    assert.ok(out.includes(untouched));
    assert.ok(out.includes('<p title="お問い合わせの連絡方法">'));
    assert.ok(out.includes('<p>Only English words here.</p>'));
    assert.ok(out.includes('<p>範囲外です</p>'));
    assert.match(out, /<p data-label="ご相談ください" class="bx">/);
    assert.ok(out.includes('&middot;')); assert.match(out, /<wbr>/);
  });
});
test('--checkは変更せず未生成を検出する', () => {
  fixture('<main><p>小さく始めて、長く育てる。</p></main>', (_, run, file) => {
    const raw = '<main><p>小さく始めて、長く育てる。</p></main>';
    writeFileSync(file, raw);
    const r = spawnSync(process.execPath, [script, '--check', file], { encoding: 'utf8' });
    assert.equal(r.status, 1); assert.match(r.stderr, /npm run phrase/); assert.equal(readFileSync(file, 'utf8'), raw);
  });
});

test('インライン要素と実体参照の後でも保護句を分断しない・元の表記を保つ', () => {
  const raw = '<!-- 保持 -->\r\n<main data-x="a > b"><h1>届くWebを、<span class=accent>作品</span>で語る。</h1><p>&middot; <b>完全</b>非公開にはしません。</p></main><footer><p>小さく始めて、長く育てる。</p></footer>';
  fixture(raw, (out, run) => {
    assert.ok(out.includes('<!-- 保持 -->\r\n<main data-x="a > b">'));
    assert.ok(out.includes('<span class=accent>作品</span>で語る。'));
    assert.ok(out.includes('&middot; <b>完全</b>非公開にはしません。'));
    assert.match(out, /<footer><p class="bx">/);
    assert.equal(out, run());
  });
});
