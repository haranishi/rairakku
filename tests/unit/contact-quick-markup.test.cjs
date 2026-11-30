const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const data = require('../../contact-data.js');
const root = path.resolve(__dirname, '../..');
async function markup() {
  const { parse } = await import('parse5');
  const tree = parse(readFileSync(path.join(root, 'index.html'), 'utf8'));
  const nodes = [];
  function walk(node) { nodes.push(node); for (const child of node.childNodes || []) walk(child); }
  walk(tree);
  return { nodes, byId: id => nodes.find(node => attr(node, 'id') === id) };
}
const attr = (node, key) => node?.attrs?.find(item => item.name === key)?.value;
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');

test('業種とご希望の値・表示は共通データと一致する', async () => {
  const { byId } = await markup();
  for (const key of ['industry', 'deliverable']) {
    const options = byId('quick-' + key).childNodes.filter(node => node.tagName === 'option');
    const expected = key === 'industry'
      ? [['', '選択してください'], ...data.questions.industry.options.map((label, i) => [String(i), label])]
      : [['6', '相談して決めたい（未定でOK）'], ...data.questions.deliverable.options.slice(0, 6).map((label, i) => [String(i), label])];
    assert.deepEqual(options.map(node => [attr(node, 'value'), text(node)]), expected);
    if (key === 'deliverable') assert.equal(attr(options[0], 'selected'), '');
  }
});

test('必須・自動入力・文字数・種類は設計の表と一致する', async () => {
  const { byId, nodes } = await markup();
  const expected = {
    company: ['input', 'text', false, 'organization', '100'],
    industry: ['select', undefined, true, undefined, undefined],
    deliverable: ['select', undefined, false, undefined, undefined],
    name: ['input', 'text', true, 'name', '50'],
    email: ['input', 'email', true, 'email', '254'],
    links: ['textarea', undefined, false, 'off', '600'],
    notes: ['textarea', undefined, false, undefined, '1000'],
    consent: ['input', 'checkbox', true, undefined, undefined],
  };
  for (const [key, [tag, type, required, auto, max]] of Object.entries(expected)) {
    const node = byId('quick-' + key);
    assert.ok(node, key);
    assert.equal(node.tagName, tag, key);
    assert.equal(attr(node, 'name'), key);
    assert.equal(attr(node, 'type'), type, key);
    assert.equal(attr(node, 'required') !== undefined, required, key);
    assert.equal(attr(node, 'autocomplete'), auto, key);
    assert.equal(attr(node, 'maxlength'), max, key);
    assert.equal(attr(node, 'aria-describedby'), 'quick-' + key + '-error');
    assert.ok(byId('quick-' + key + '-error'));
  }
  assert.equal(attr(byId('quick-notes'), 'rows'), '4');
  assert.equal(attr(byId('quick-links'), 'rows'), '3');
  const trap = nodes.find(node => attr(node, 'name') === 'website');
  assert.equal(attr(trap, 'type'), 'text');
  assert.equal(attr(trap, 'hidden'), '');
  assert.equal(attr(trap, 'tabindex'), '-1');
  assert.equal(attr(trap, 'autocomplete'), 'off');
});

test('新しいスクリプトを公開一覧とページに含める', async () => {
  const { nodes } = await markup();
  const scripts = nodes.filter(node => node.tagName === 'script').map(node => attr(node, 'src'));
  const wizard = scripts.indexOf('contact.js?v=4');
  assert.ok(wizard >= 0 && scripts.indexOf('contact-quick.js?v=2') > wizard);
  assert.ok(scripts.includes('contact-data.js?v=3'));
  assert.match(readFileSync(path.join(root, 'scripts/build-dist.sh'), 'utf8'), /\bcontact-quick\.js\b/);
  assert.match(readFileSync(path.join(root, 'scripts/local-server.mjs'), 'utf8'), /'contact-quick\.js'/);
  for (const src of scripts.filter(src => src && !src.includes('://'))) assert.ok(existsSync(path.join(root, src.split('?')[0])), src);
});
