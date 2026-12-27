#!/usr/bin/env bash
# 公開するファイルだけを dist/ に集める（Cloudflare Pages にはこの dist/ を上げる）。
# リポジトリ直下には tests/ requirements/ scripts/ など公開したくないものが同居しているので、
# 「載せるもの」を明示列挙する方式にしている（Vercel は直下をそのまま配信していて、
# requirements/*.md や tests/ も公開URLで読めていた）。
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist
cp -R assets dist/assets
cp ./*.html app.js motion.js hero-gl.js fonts.js styles.css motion.css contact-data.js contact.js contact-quick.js contact.css site-events.js ads-config.js analytics.js favicon.svg robots.txt sitemap.xml llms.txt site.webmanifest dist/
node scripts/build-ads-config.mjs dist
# 個人サイト（/lab/）は、別のプロジェクトでビルドした静的ファイルをそのまま置く（requirements/REQ-ikki-mount-2026-11*.md）。
# 中身が MOUNT-MANIFEST.json と食い違っていたら止める。manifest 自体は公開しない。
# _headers の CSP に /lab/ のインラインスクリプトのハッシュを入れるため、_headers を作る前に置く。
if [ -d lab ]; then
  node scripts/check-ikki-manifest.mjs lab
  cp -R lab dist/lab
  rm -f dist/lab/MOUNT-MANIFEST.json
fi
# _headers は雛形のコピーではなく、CSP にインラインスクリプトのハッシュを差し込んで作る。
node scripts/build-headers.mjs dist
node scripts/build-ai-files.mjs dist
cp cloudflare/_routes.json dist/_routes.json
cp cloudflare/_redirects dist/_redirects
cp lp.css lp-b.css lp-draft.js dist/
cp start.css start.js dist/
find dist -name '.DS_Store' -delete
echo "dist/ に $(find dist -type f | wc -l | tr -d ' ') ファイル"
