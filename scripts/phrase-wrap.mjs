import { readFile, writeFile } from 'node:fs/promises';
import { parse, parseFragment } from 'parse5';
import { loadDefaultJapaneseParser } from 'budoux';
import rules from './phrase-rules.cjs';

const DEFAULT_FILES = ['index.html', 'lp.html', 'start.html', 'lp-b.html'];
const BLOCKS = new Set(['p', 'li', 'dd', 'dt', 'h1', 'h2', 'h3', 'h4', 'small', 'figcaption', 'summary']);
const SKIP = new Set(['svg', 'script', 'style', 'noscript', 'template', 'textarea', 'code', 'pre', 'button']);
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const parser = loadDefaultJapaneseParser();
// 「・」を含む保護語は、span.nb（white-space: nowrap）で包む。長い語を先に照合する。
const nowrapRe = rules.NOWRAP_TERMS.length
  ? new RegExp([...rules.NOWRAP_TERMS].sort((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  : null;
// ブラウザは、閉じかっこ（」）の後ろと「×」の前後に、keep-all でも折れる位置を元から持つ。
// 「…したいか」を／地域×環境 を割らないよう、この組も span.nb で包む（<wbr> を書かないだけでは防げない）。
const NATIVE_BREAKS = /[」』）][をがはにでとものへ]|[^\s<>]×[^\s<>]/g;
const wrapNowrap = text => {
  let out = nowrapRe ? text.replace(nowrapRe, '<span class="nb">$&</span>') : text;
  // すでに span.nb の中にある文字は、二重に包まない（タグの外のテキストだけを対象にする）。
  return out.split(/(<[^>]*>)/).map((part, i, all) => {
    if (i % 2) return part;
    const inside = all.slice(0, i).reduce((n, p, k) => (k % 2 ? n + (p.startsWith('<span class="nb"') ? 1 : p === '</span>' ? -1 : 0) : n), 0) > 0;
    return inside ? part : part.replace(NATIVE_BREAKS, '<span class="nb">$&</span>');
  }).join('');
};
const args = process.argv.slice(2);
const unknown = args.find(a => a.startsWith('--') && !['--check', '--report'].includes(a));
if (unknown) throw new Error(`不明なオプション: ${unknown}`);
const files = args.filter(a => !a.startsWith('--'));
const check = args.includes('--check');
const report = args.includes('--report');

function visit(source, callback) {
  function walk(node, inside = false, blocks = [], excluded = false) {
    inside ||= node.tagName === 'main' || node.tagName === 'footer';
    excluded ||= SKIP.has(node.tagName) || node.attrs?.some(a => a.name === 'aria-hidden' && a.value === 'true');
    if (!inside || excluded) {
      for (const child of node.childNodes || []) walk(child, inside, blocks, excluded);
      return;
    }
    if (BLOCKS.has(node.tagName)) blocks = [...blocks, node];
    callback(node, blocks);
    for (const child of node.childNodes || []) walk(child, inside, blocks, excluded);
  }
  walk(parse(source, { sourceCodeLocationInfo: true }));
}
function edit(source, edits) {
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start)) source = source.slice(0, start) + value + source.slice(end);
  return source;
}
// インライン要素をまたぐ保護句（「<span>作品</span>で語る」など）も守る。
function contextFor(block, target) {
  let text = '', offset = 0;
  function collect(node) {
    if (SKIP.has(node.tagName) || node.attrs?.some(a => a.name === 'aria-hidden' && a.value === 'true')) return;
    if (node === target) offset = text.length;
    if (node.nodeName === '#text') text += node.value;
    for (const child of node.childNodes || []) collect(child);
  }
  collect(block);
  return { text, offset };
}
let fileProtected = [];
function phrase(text, context, base) {
  let offset = 0;
  return parser.parse(text).map((part, i) => {
    const pos = offset;
    offset += part.length;
    if (!i) return part;
    const before = text[pos - 1], after = text[pos];
    const protectedWord = [...rules.PROTECTED, ...fileProtected].some(word => {
      for (let at = context.indexOf(word); at !== -1; at = context.indexOf(word, at + 1)) {
        if (at < base + pos && base + pos < at + word.length) return true;
      }
      return false;
    });
    const asciiSpace = /[A-Za-z0-9,.%][ \t]+$/.test(text.slice(0, pos)) && /^[A-Za-z0-9,.%]/.test(text.slice(pos)) ||
      /[A-Za-z0-9,.%]$/.test(text.slice(0, pos)) && /^[ \t]+[A-Za-z0-9,.%]/.test(text.slice(pos));
    const forbidden = protectedWord || rules.NO_START.some(word => text.slice(pos).startsWith(word)) ||
      rules.NO_BREAK_BEFORE_CHARS.includes(after) || rules.NO_BREAK_AFTER_CHARS.includes(before) ||
      rules.BANNED_PAIRS.test(before + after) || (!asciiSpace && /[A-Za-z0-9,.%]/.test(before + after));
    return (forbidden ? '' : '<wbr>') + part;
  }).join('');
}
for (const file of files.length ? files : DEFAULT_FILES) {
  const original = await readFile(file, 'utf8');
  fileProtected = rules.PROTECTED_BY_FILE?.[file] || [];
  const removals = [];
  visit(original, (node, blocks) => {
    if (node.tagName === 'wbr' && blocks.length && node.sourceCodeLocation) {
      removals.push({ start: node.sourceCodeLocation.startOffset, end: node.sourceCodeLocation.endOffset, value: '' });
    }
    // 前回の実行で足した span.nb は、再実行の前に外す（冪等にする）。
    if (node.tagName === 'span' && blocks.length && node.sourceCodeLocation?.startTag && node.attrs.some(a => a.name === 'class' && a.value === 'nb')) {
      const loc = node.sourceCodeLocation;
      removals.push({ start: loc.startTag.startOffset, end: loc.startTag.endOffset, value: '' });
      if (loc.endTag) removals.push({ start: loc.endTag.startOffset, end: loc.endTag.endOffset, value: '' });
    }
  });
  let source = edit(original, removals);
  const edits = [], processed = new Set();
  visit(source, (node, blocks) => {
    if (node.nodeName !== '#text' || !blocks.length || !node.sourceCodeLocation) return;
    const { startOffset: start, endOffset: end } = node.sourceCodeLocation;
    const raw = source.slice(start, end);
    if (!japanese.test(raw)) return;
    // 生の実体参照を保持し、その前後を独立に処理する。
    const context = contextFor(blocks.at(-1), node);
    let decodedOffset = context.offset;
    const value = raw.split(/(&(?:#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);?)/g)
      .map((part, i) => {
        if (i % 2) {
          decodedOffset += parseFragment(part).childNodes.reduce((len, child) => len + (child.value?.length || 0), 0);
          return part;
        }
        const value = japanese.test(part) ? wrapNowrap(phrase(part, context.text, decodedOffset)) : part;
        decodedOffset += part.length;
        return value;
      }).join('');
    edits.push({ start, end, value });
    for (const block of blocks) processed.add(block);
  });
  for (const block of processed) {
    const loc = block.sourceCodeLocation;
    const cls = block.attrs.find(a => a.name === 'class');
    if (cls?.value.split(/\s+/).includes('bx')) continue;
    if (cls) {
      const attr = loc.attrs.class;
      const raw = source.slice(attr.startOffset, attr.endOffset);
      const match = raw.match(/^(class\s*=\s*)(["'])([\s\S]*)\2$/i);
      const value = match ? `${match[1]}${match[2]}${match[3]} bx${match[2]}` : `class="${cls.value} bx"`;
      edits.push({ start: attr.startOffset, end: attr.endOffset, value });
    } else edits.push({ start: loc.startTag.endOffset - 1, end: loc.startTag.endOffset - 1, value: ' class="bx"' });
  }
  source = edit(source, edits);
  if (report) visit(source, (node) => {
    if (node.attrs?.some(a => a.name === 'class' && a.value.split(/\s+/).includes('bx'))) {
      const loc = node.sourceCodeLocation;
      const body = source.slice(loc.startTag.endOffset, loc.endTag?.startOffset ?? loc.endOffset);
      console.log(`${file}:${loc.startLine} <${node.tagName}> ${body.replace(/<wbr\s*\/?\s*>/gi, '|').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()}`);
    }
  });
  if (source !== original) {
    if (check) { console.error(`${file}: npm run phrase を実行してください`); process.exitCode = 1; }
    else await writeFile(file, source);
  }
}
