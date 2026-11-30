# Lilac（ライラック）公式サイト

秋田・由利本荘のWeb制作事業「ライラック」の公式サイト（https://rairakku.com）のソースです。

## 構成
- 静的な HTML・CSS・JavaScript（フレームワークは使っていません）
- 問い合わせフォームは Cloudflare Pages Functions（`server/`・`functions/`）。受付の保存は Turso、メール通知は Brevo、不正な送信の確認は Cloudflare Turnstile
- `lab/` は、別のプロジェクトでビルドした個人サイトをそのまま置いています

## 手元で確かめる
```
npm ci
npm run test:unit
npx playwright test
npm run build
```
本番の受付とメールは、環境変数がないと動きません。項目は `.dev.vars.example` を参照してください。秘密の値はコミットしません。

## 気をつけること
- 日本語の改行位置は `npm run phrase` で整えます。`npm run phrase:check` で確かめます
- 画像に焼き込んだ文字は、文章の検索では見つかりません。連絡先や掲げる言葉を変えたら、画像も目で確かめます

## 権利
© 2026 Lilac（西原一輝）。コード・デザイン・画像・文章の著作権は留保します。無断の転載・再利用はご遠慮ください。同梱の書体と一部のコードは、それぞれのライセンスに従います（`sonomama-code.html` 内のMIT表示、`lab/fonts/` の書体ライセンスなど）。
