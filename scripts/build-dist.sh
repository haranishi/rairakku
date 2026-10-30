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
cp ./*.html app.js motion.js hero-gl.js fonts.js styles.css motion.css contact-data.js contact.js contact-quick.js contact.css site-events.js analytics.js favicon.svg robots.txt sitemap.xml site.webmanifest dist/
# _headers は雛形のコピーではなく、CSP にインラインスクリプトのハッシュを差し込んで作る。
node scripts/build-headers.mjs dist
cp cloudflare/_routes.json dist/_routes.json
cp lp.css dist/
find dist -name '.DS_Store' -delete
echo "dist/ に $(find dist -type f | wc -l | tr -d ' ') ファイル"
