#!/usr/bin/env node
// 個人サイト（/lab/）の取り込み物が、書き出したときの MOUNT-MANIFEST.json と一致しているかを確かめる。
//
//   node scripts/check-ikki-manifest.mjs ikki
//
// 手で1ファイルだけ直した・書き出しが途中で止まった・古い版が混ざった、を公開の前に止めるための検査。
// lab/ はビルド済みの成果物（別プロジェクトで作る）なので、ここで直接編集しない。直すなら元のプロジェクトで直して書き出し直す。
// scripts/build-dist.sh が呼ぶ。要件・設計: requirements/REQ-ikki-mount-2026-11*.md
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function listFiles(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

// ハッシュは16進（hex）で書く決めだが、base64 で書かれていても同じ値なら受け入れる（書き出し側の表記の差で止めない）。
const sameHash = (bytes, expected) => {
  const hash = createHash('sha256').update(bytes);
  const hex = hash.copy().digest('hex');
  return expected === hex || expected === hash.digest('base64');
};

export function verifyManifest(dir) {
  const problems = [];
  const manifestPath = path.join(dir, 'MOUNT-MANIFEST.json');
  if (!existsSync(manifestPath)) return { problems: ['MOUNT-MANIFEST.json がありません'], count: 0 };
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.source !== 'ikki-nishihara-portfolio') problems.push(`source が想定外です: ${manifest.source}`);
  const listed = new Map((manifest.files ?? []).map(file => [file.path, file]));
  const actual = listFiles(dir).filter(file => file !== 'MOUNT-MANIFEST.json' && !file.endsWith('.DS_Store'));
  for (const file of actual) {
    if (!listed.has(file)) problems.push(`manifest に無いファイル: ${file}`);
    // _headers は取り込まない（ヘッダーはライラック側が持つ。ここにあっても使われず、混乱のもと）。
    // 404.html は取り込む：Cloudflare Pages は、見つからないパスに「いちばん近い 404.html」を返す。
    // 無いと /lab/… にライラックの 404.html が返り、その相対パスの CSS・画像が崩れる（2026-11-03 プレビュー配信で確認）。
    if (file === '_headers') problems.push(`取り込んではいけないファイル: ${file}`);
  }
  for (const [file, meta] of listed) {
    const full = path.join(dir, file);
    if (!existsSync(full)) { problems.push(`manifest にあるのにファイルが無い: ${file}`); continue; }
    const bytes = readFileSync(full);
    if (bytes.length !== meta.bytes) problems.push(`サイズが違う: ${file}`);
    else if (!sameHash(bytes, meta.sha256)) problems.push(`内容が違う: ${file}`);
  }
  return { problems, count: listed.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? 'lab');
  const { problems, count } = verifyManifest(dir);
  if (problems.length) {
    console.error(`${path.basename(dir)}/ が manifest と一致しません（${problems.length}件）:\n- ${problems.slice(0, 20).join('\n- ')}`);
    process.exit(1);
  }
  console.log(`${path.basename(dir)}/: manifest と一致（${count}ファイル）`);
}
