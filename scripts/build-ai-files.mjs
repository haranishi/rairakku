import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { MAX_LINE, parseRules } from './build-headers.mjs';

export const ORIGIN = 'https://rairakku.com';
const order = ['/', '/lp', '/services', '/works', '/about', '/mozaiker', '/sonomama-code'];
const attr = (node, key) => node?.attrs?.find(a => a.name === key)?.value;
const compact = text => text.replace(/\s+/g, ' ').trim();
// URL.parse は Node 22.1 から。engines は 22.0.0 以上なので使わない。
const parseUrl = (href, base) => URL.canParse(href, base) ? new URL(href, base) : null;

function readPage(html) {
  const doc = parse(html).childNodes.find(n => n.tagName === 'html');
  const head = doc.childNodes.find(n => n.tagName === 'head').childNodes;
  const body = doc.childNodes.find(n => n.tagName === 'body');
  const meta = name => head.filter(n => n.tagName === 'meta' && attr(n, 'name')?.toLowerCase() === name)
    .map(n => attr(n, 'content') || '');
  const link = head.find(n => n.tagName === 'link' && attr(n, 'rel')?.toLowerCase().split(/\s+/).includes('canonical'));
  const url = parseUrl(attr(link, 'href'));
  const indexable = url?.origin === ORIGIN && url.protocol === 'https:' && !url.username && !url.password
    && !meta('robots').some(value => /(?:^|[\s,])noindex(?:$|[\s,])/i.test(value));
  const title = head.find(n => n.tagName === 'title')?.childNodes[0]?.value || '';
  return { indexable, canonical: url?.href, title: compact(title), description: compact(meta('description')[0] || ''), body };
}

export function isIndexable(html) {
  return readPage(html).indexable;
}

export function mdPathFor(canonicalUrl) {
  const { pathname } = new URL(canonicalUrl);
  return pathname + (pathname.endsWith('/') ? 'index.md' : '.md');
}

const excluded = new Set('script style noscript template svg canvas video audio iframe img input select textarea button form label wbr'.split(' '));
const blockTags = new Set('address article aside blockquote details div dl fieldset figcaption figure footer h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section summary table ul'.split(' '));
const block = node => blockTags.has(node.tagName);
const textOf = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(textOf).join('');
// 案内だけの部品（パンくず・共有ボタン）は本文ではない。
const chrome = ['loader-ring', 'loader-skip', 'menu-overlay', 'floating-cta', 'breadcrumb', 'share-tools', 'share'];
function visible(node) {
  if (!node.tagName) return node.nodeName === '#text';
  const tag = node.tagName;
  if (excluded.has(tag) || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true'
    || attr(node, 'data-ai') === 'skip' || attr(node, 'id') === 'loader' || attr(node, 'role') === 'status') return false;
  const classes = (attr(node, 'class') || '').split(/\s+/);
  if (classes.some(c => chrome.includes(c))) return false;
  // 読み上げ向けの補足（「（外部サイト・新しいタブ）」など）と、スクロールを促すリンクは除く。
  if (classes.includes('sr-only') && /^\s*（[^（）]*）\s*$/.test(textOf(node))) return false;
  if (tag === 'a' && attr(node, 'href')?.startsWith('#') && attr(node, 'aria-label')?.includes('スクロール')) return false;
  if (tag === 'footer' || tag === 'header' && classes.includes('site-header') || tag === 'nav' && classes.includes('rail')
    || tag === 'a' && classes.includes('skip-link')) return false;
  return node.parentNode.tagName !== 'body' || !classes.some(c => ['site-footer', 'topbar', 'bar'].includes(c));
}
const children = node => node.childNodes.filter(visible);

function linkText(label, href, canonical) {
  if (!label || !href || href.startsWith('#')) return label;
  const url = parseUrl(href, canonical || ORIGIN);
  if (!url || !['http:', 'https:'].includes(url.protocol)) return label;
  if (url.origin === ORIGIN) url.pathname = url.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  return '[' + label + '](' + url.href.replaceAll('(', '%28').replaceAll(')', '%29') + ')';
}

const isList = n => n.tagName === 'ul' || n.tagName === 'ol';

const noSpaceAfter = /[、。，．！？・／「『（【〔(\[¥￥]$/;
const noSpaceBefore = /^[、。，．！？・／（」』）】〕)\]]/;
const nounEnd = /[\p{sc=Han}\p{sc=Katakana}ー]$/u;
const japaneseStart = /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}「『]/u;
// 文を折り返し用の span で区切った所は、助詞で終わる（「電話は｜下の欄に」）。そこは離さない。
const particleEnd = /[はがをにのでとへもや]$/;
// 「0｜円」のような単位は数字から離さない。ひらがな始まり（助詞）も離さない。
const nounStart = /^(?![円万億％%件回名年月日分秒])[A-Za-z\p{sc=Han}\p{sc=Katakana}]/u;

function wbrBetween(a, b) {
  const siblings = a.parentNode.childNodes;
  return siblings.slice(siblings.indexOf(a) + 1, siblings.indexOf(b)).some(n => n.tagName === 'wbr');
}

// 画面では CSS で離して見せている語は、タグを外すとくっつく（「System」と「Webアプリ」、「MAIL」とアドレス）。
// 1文字ずつ分けた飾り文字（制・作・費）と、<wbr> や span.nb でつないだ文の途中は離さない。
function needsGap(previous, node, piece, text) {
  if (!previous || /\s$/.test(previous.piece) || /^\s/.test(piece) || wbrBetween(previous.node, node)) return false;
  if (noSpaceAfter.test(previous.text) || noSpaceBefore.test(text)) return false;
  const pair = [previous.node, node];
  if (pair.some(n => ['br', 'sup', 'sub'].includes(n.tagName))) return false;
  const [before, after] = pair.map(n => attr(n, 'class'));
  if (pair.every(n => n.tagName)) {
    if (before === undefined && after === undefined && particleEnd.test(previous.text) && japaneseStart.test(text)) return false;
    return previous.text.length > 1 || text.length > 1 || before !== undefined && after !== undefined && before !== after;
  }
  if (!pair.some(n => n.tagName) || [before, after].some(c => c?.split(/\s+/).includes('nb'))) return false;
  // 見出しの英字ラベル（「App / System｜Webアプリ」）の後ろ。
  if (previous.node.tagName) return /[A-Za-z0-9]$/.test(previous.text) && nounStart.test(text);
  // 小見出し、ボタン型のリンク、和文に続く英字ラベル（「企画｜Plan」）の前。
  return node.tagName === 'small' || node.tagName === 'a' && after !== undefined
    || nounEnd.test(previous.text) && /^[A-Za-z]/.test(text);
}

// 連絡先は AI 向けのファイルには書かない（llms.txt と同じ決まり）。ページ本体と /legal には載っている。
const EMAIL = /[\w.+-]+@(?:[\w-]+\.)+[A-Za-z]{2,}/g;
const PHONE = /(?<![\d-])(?:\+81[- ]?|0)\d{1,4}[- ]?\d{1,4}[- ]?\d{3,4}(?![\d-])/g;
// 国内の番号は10〜11桁。それより短いもの（日付など）は残す。
const redact = text => text.replace(EMAIL, '（ページに記載）')
  .replace(PHONE, found => found.replace(/\D/g, '').length >= 10 ? '（ページに記載）' : found);

// 見出し・セル・リストの中は一行に収め、段落の明示的な改行だけを残す。
function bodyBlocks(body, canonical) {
  function inline(nodes, paragraph = false, nested) {
    let value = '', previous;
    for (const n of nodes) {
      if (nested && isList(n)) { nested.push(n); continue; }
      let text = '', piece = '';
      if (n.nodeName === '#text') piece = text = n.value.replace(/\s+/g, ' ');
      else if (n.tagName === 'br') {
        if (paragraph && attr(n, 'class') === undefined) value += '\n';
        continue;
      } else {
        text = inline(children(n), paragraph, nested);
        if (n.tagName === 'a') piece = linkText(compact(text), attr(n, 'href')?.trim(), canonical);
        else piece = block(n) ? ' ' + text + ' ' : text;
      }
      if (!piece) continue;
      if (needsGap(previous, n, piece, text.trim())) value += ' ';
      value += piece;
      previous = { node: n, piece, text: text.trim() };
    }
    return value;
  }
  const line = node => compact(inline(children(node)));

  function list(node, indent = '') {
    const lines = [];
    let number = Number(attr(node, 'start') ?? 1);
    for (const item of children(node).filter(n => n.tagName === 'li')) {
      const nested = [];
      const text = compact(inline(children(item), false, nested));
      const marker = node.tagName === 'ol' ? number++ + '. ' : '- ';
      if (text) lines.push(indent + marker + text);
      for (const sub of nested) lines.push(list(sub, indent + ' '.repeat(marker.length)));
    }
    return lines.filter(Boolean).join('\n');
  }

  function definitions(node) {
    const entries = children(node).flatMap(n => n.tagName === 'div' ? children(n) : [n]);
    const lines = [];
    let term = '';
    for (const entry of entries) {
      if (entry.tagName === 'dt') term = line(entry);
      if (entry.tagName === 'dd') lines.push('- **' + term + '**: ' + line(entry));
    }
    return lines.join('\n');
  }

  function table(node) {
    const parts = children(node);
    const caption = parts.find(n => n.tagName === 'caption');
    const rows = parts.flatMap(n => ['thead', 'tbody', 'tfoot'].includes(n.tagName) ? children(n) : [n])
      .filter(n => n.tagName === 'tr')
      .map(row => children(row).filter(n => ['th', 'td'].includes(n.tagName)).map(n => line(n).replaceAll('|', '\\|')));
    if (!rows.length) return caption ? line(caption) : '';
    rows.splice(1, 0, rows[0].map(() => '---'));
    return (caption ? line(caption) + '\n' : '') + rows.map(row => '| ' + row.join(' | ') + ' |').join('\n');
  }

  function* blocks(node, href) {
    const tag = node.tagName;
    // 制作事例のように、画像や見出しをまとめてリンクにしたカードもある。
    if (tag === 'a') href = attr(node, 'href')?.trim();
    const linked = text => linkText(text, href, canonical);
    if (/^h[1-6]$/.test(tag)) {
      const text = linked(line(node));
      if (text) yield '#'.repeat(Math.min(6, Number(tag[1]) + 1)) + ' ' + text;
    } else if (tag === 'pre') {
      const text = textOf(node).replace(/^\n+|\s+$/g, '');
      if (text) yield '```\n' + text + '\n```';
    } else if (tag === 'summary') {
      const text = line(node);
      if (text) yield '**' + text + '**';
    } else if (tag === 'p') {
      yield linked(inline(children(node), true).split('\n').map(compact).join('\n').trim());
    } else if (isList(node)) yield list(node);
    else if (tag === 'dl') yield definitions(node);
    else if (tag === 'table') yield table(node);
    else {
      let run = [];
      for (const child of children(node)) {
        const card = child.tagName === 'a' && children(child).some(block);
        if (!block(child) && !card) { run.push(child); continue; }
        if (run.length) yield linked(compact(inline(run)));
        run = [];
        yield* blocks(child, href);
      }
      if (run.length) yield linked(compact(inline(run)));
    }
  }
  return blocks(body);
}

function markdownFor({ title, description, canonical, body }) {
  const blocks = ['# ' + title, '> ' + description, '- このページ: ' + canonical + '\n- サイト: ' + ORIGIN + '/'];
  for (const text of bodyBlocks(body, canonical)) {
    if (text && text !== blocks.at(-1)) blocks.push(text);
  }
  // 画面では詰めて並ぶ数字と単位が、HTML の改行のせいで「0 円」「円 （税込）」と離れる。
  const text = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n')
    .replace(/(\d) +(?=[円%％])/g, '$1')
    .replace(/(?<=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\d円]) +(?=（)/gu, '');
  return redact(text) + '\n';
}

export function toMarkdown(html) {
  return markdownFor(readPage(html));
}

function* htmlFiles(dir, root = true) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory() && (!root || entry.name === 'lab')) yield* htmlFiles(file, false);
    if (entry.isFile() && entry.name.endsWith('.html')) yield file;
  }
}

function rank({ canonical }) {
  const pathname = new URL(canonical).pathname;
  const index = order.indexOf(pathname);
  return index >= 0 ? index : order.length + (pathname.startsWith('/lab/') ? 0 : 1);
}

export function collectPages(dir) {
  const pages = [];
  for (const htmlFile of htmlFiles(dir)) {
    const page = readPage(readFileSync(htmlFile, 'utf8'));
    if (!page.indexable) continue;
    const { canonical, title } = page;
    pages.push({ canonical, mdPath: mdPathFor(canonical), htmlFile, title, markdown: markdownFor(page) });
  }
  return pages.sort((a, b) => rank(a) - rank(b) || a.canonical.localeCompare(b.canonical));
}

export function llmsFull(pages) {
  return '# ライラック（Lilac）— 公開ページの全文\n\n' + pages.map(p => p.markdown.trim()).join('\n\n---\n\n') + '\n';
}

export const markdownType = 'text/markdown; charset=utf-8';
export const canonicalLink = page => '<' + page.canonical + '>; rel="canonical"';

export function headerRules(pages) {
  return pages.map(p => p.mdPath + '\n  Content-Type: ' + markdownType + '\n  Link: ' + canonicalLink(p) + '\n').join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] || 'dist');
  const pages = collectPages(dist);
  const file = path.join(dist, '_headers');
  const headers = readFileSync(file, 'utf8') + '\n' + headerRules(pages);
  if (parseRules(headers).length > 100) throw new Error('_headers のルールが100件を超えています');
  if (headers.split('\n').some(line => line.length > MAX_LINE)) throw new Error('_headers の1行が' + MAX_LINE + '文字を超えています');
  for (const page of pages) {
    const target = path.join(dist, page.mdPath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, page.markdown);
  }
  writeFileSync(path.join(dist, 'llms-full.txt'), llmsFull(pages));
  writeFileSync(file, headers);
  console.log('Markdown ' + pages.length + ' 件と llms-full.txt を生成しました');
}
