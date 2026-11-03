#!/usr/bin/env node
// Cloudflare Pages の _headers を組み立てる（scripts/build-dist.sh から呼ばれる）。
//
//   node scripts/build-headers.mjs dist
//
// cloudflare/_headers は雛形。CSP の script-src にあるハッシュの差し込み口を、
// 公開する HTML のインライン <script> の SHA-256 に置き換えて dist/_headers に書く。
//
// なぜハッシュか: script-src に 'unsafe-inline' を入れると、XSS で差し込まれたスクリプトも
// 動いてしまう。製品ページ（sonomama-code / mozaiker）にはインラインスクリプトがあるので、
// 「この中身だけ許可」にする。ビルドのたびに計算するので、HTMLを直してもハッシュを手で
// 更新する必要がなく、更新漏れでページが壊れることもない。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLACEHOLDER = '{{INLINE_SCRIPT_HASHES}}';
// Pages の _headers は1行2,000文字まで。超えた行が黙って無視されると CSP が消えるので、ビルドを止める。
export const MAX_LINE = 2000;

// 開始タグは、引用符で囲んだ属性値の中の ">" で終わらない（<script data-x=">"> が正しく読める）。
const START = /<script(?=[\s\/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const END = /<\/script(?=[\s\/>])/gi;
const ATTRIBUTE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
// type が無い・module・JavaScript の MIME だけが実行される。ld+json などはデータで、CSP の対象外。
const EXECUTABLE = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

// ブラウザが実行するインラインスクリプトの本文を返す。
// 正規表現1本で拾うと、属性名の部分一致（data-src を src と読む）、属性値の ">"、コメント内の <script>
// で、ブラウザの解釈とずれる。HTML を前から順に読み、コメントは飛ばし、属性は名前で完全一致させる。
// それでも完全ではないので、tests/security-headers.spec.mjs がブラウザ自身の解釈と突き合わせる。
export function inlineScripts(html) {
  const found = [];
  let at = 0;
  for (;;) {
    START.lastIndex = at;
    const start = START.exec(html);
    const comment = html.indexOf('<!--', at);
    if (comment !== -1 && (!start || comment < start.index)) {
      const close = html.indexOf('-->', comment + 4);
      if (close === -1) break; // 閉じないコメントは、ブラウザも残りをすべてコメントとして読む
      at = close + 3;
      continue;
    }
    if (!start) break;
    const bodyStart = start.index + start[0].length;
    END.lastIndex = bodyStart;
    const end = END.exec(html);
    if (!end) throw new Error('</script> で閉じられていない <script> があります');
    at = end.index + '</script'.length;
    const attributes = new Map([...start[1].matchAll(ATTRIBUTE)].map(match => [match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '']));
    if (attributes.has('src')) continue;
    if (!EXECUTABLE.test((attributes.get('type') ?? '').trim())) continue;
    const body = html.slice(bodyStart, end.index);
    if (body.trim()) found.push(body);
  }
  return found;
}

// ブラウザは HTML の改行を LF にそろえてからハッシュを取る。
export const sourceFor = text => `'sha256-${createHash('sha256').update(text.replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`;

export function hashesFor(htmls) {
  return [...new Set(htmls.flatMap(inlineScripts).map(sourceFor))].sort();
}

export function renderHeaders(template, hashes) {
  let replaced = 0;
  const lines = template.split('\n').map(line => {
    if (line.trimStart().startsWith('#') || !line.includes(PLACEHOLDER)) return line;
    replaced++;
    return line.replace(new RegExp(`[ \\t]*${PLACEHOLDER.replace(/[{}]/g, '\\$&')}`, 'g'), hashes.length ? ' ' + hashes.join(' ') : '');
  });
  if (!replaced) throw new Error(`雛形に ${PLACEHOLDER} がありません。CSP にハッシュを入れられません。`);
  for (const line of lines) {
    if (line.length > MAX_LINE) throw new Error(`_headers の1行が${line.length}文字で、上限${MAX_LINE}を超えています: ${line.slice(0, 60)}…`);
  }
  return lines.join('\n');
}

// "/*" のようなパターンごとに、付けるヘッダー(set)と外すヘッダー(unset)を返す。
export function parseRules(text) {
  const rules = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trimStart().startsWith('#') && !/^\s/.test(raw)) continue;
    if (!/^\s/.test(raw)) { rules.push({ pattern: raw.trim(), set: {}, unset: [] }); continue; }
    const line = raw.trim();
    if (line.startsWith('!')) { rules.at(-1).unset.push(line.slice(1).trim()); continue; }
    const colon = line.indexOf(':');
    rules.at(-1).set[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return rules;
}

// トップ階層のHTMLに加えて、サブフォルダ（既定は個人サイトの lab/）の下のHTMLも、インラインスクリプトの拾い先にする。
// 全フォルダを再帰しないのは、テストが htmlDir にリポジトリ直下を渡すため（node_modules まで読んでしまう）。
export const NESTED = ['lab'];
function htmlFilesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => entry.isDirectory() ? htmlFilesUnder(path.join(dir, entry.name)) : entry.name.endsWith('.html') ? [path.join(dir, entry.name)] : []);
}
export function render(htmlDir, templatePath, nested = NESTED) {
  const top = readdirSync(htmlDir).filter(name => name.endsWith('.html')).sort().map(name => path.join(htmlDir, name));
  const below = nested.flatMap(name => existsSync(path.join(htmlDir, name)) ? htmlFilesUnder(path.join(htmlDir, name)) : []);
  const htmls = [...top, ...below].map(file => readFileSync(file, 'utf8'));
  return renderHeaders(readFileSync(templatePath, 'utf8'), hashesFor(htmls));
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TEMPLATE = path.join(root, 'cloudflare', '_headers');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] || 'dist');
  const text = render(dist, TEMPLATE);
  writeFileSync(path.join(dist, '_headers'), text);
  console.log(`_headers: インラインスクリプト ${text.match(/'sha256-/g)?.length ?? 0} 件をCSPに登録`);
}
