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

## メールの通知

新しい問い合わせは、Brevo で運営者へ知らせ、相談した人へ確認メールを送ります。時間切れ・429・5xx のときは、同じ `idempotencyKey` を付けて1回だけやり直します。送れなくても受付は成立し、Functions のログに `notify_failed` が残ります。設定が欠けているときは `mail_unconfigured` と、足りない設定の名前が残ります。

## チャットへの通知

新しい問い合わせは、`CHAT_WEBHOOK_URL` が `https://` として妥当なときだけチャットへ送ります。トークンがあるときは Rill、無いときは Slack です。本文の既定は概要だけです。名前・連絡先・補足は `CHAT_NOTIFY_DETAIL=full` のときだけ載ります。チャットのサーバーを委託先に加えるときは、先にプライバシーポリシーを更新します。メールが無くてもチャットは送れ、チャットが失敗しても受付は成立します。

## 件数だけの集計
`GET /api/digest-stats` は、32文字以上の `DIGEST_STATS_TOKEN` を Bearer で照合できた相手に、日本時間の件数だけを返します。個人情報は返しません。`since` は日本時間の日付です。

営業・ご提案のご連絡（フォームの「ご用件」で営業を選んだもの）は、相談の数字をゆがめないよう、`total`・`by_referral`・`by_form` に含めません。用件ごとの件数は `by_purpose`（`consult`・`estimate`・`online`・`sales`）で見ます。用件のない古い受付は `consult` に数えます。

## 気をつけること
- 日本語の改行位置は `npm run phrase` で整えます。`npm run phrase:check` で確かめます
- 画像に焼き込んだ文字は、文章の検索では見つかりません。連絡先や掲げる言葉を変えたら、画像も目で確かめます

## Google 広告の計測（任意）

広告の計測は、運営者本人が許可するまで本番で有効にしません。ID とラベルを先に設定しておいても、許可日が無ければ `ads-config.js` は `null` のままです。

広告経由の申し込み完了を計測するには、次の値を手元の `.env` または `export` で設定します。

- `GOOGLE_ADS_APPROVED_ON` は、本人が計測の開始を許可した日です（`YYYY-MM-DD`）。許可が出てから書きます。未来の日付は受け付けません。
- `GOOGLE_ADS_ID` は `AW-` に続く9〜12桁の数字です。
- `GOOGLE_ADS_LABEL_DRAFT`（ホームページ案）と `GOOGLE_ADS_LABEL_CONSULT`（相談）のうち、計測する方を設定します。各ラベルは英数字・ハイフン・アンダースコアの10〜30文字です。
- それぞれに `NEXT_PUBLIC_` を付けた名前も使えます。同じ設定元では上記の名前を優先します。

`npm run deploy`（手元での生成は `npm run build`）で設定を反映します。どれかが未設定なら広告計測は動かず、形式が不正ならビルドが止まります。計測をやめるときは `GOOGLE_ADS_APPROVED_ON` を消して公開し直します。
ID とラベルはブラウザへ配信する公開値です。

## 権利
© 2026 Lilac（西原一輝）。コード・デザイン・画像・文章の著作権は留保します。無断の転載・再利用はご遠慮ください。同梱の書体と一部のコードは、それぞれのライセンスに従います（`sonomama-code.html` 内のMIT表示、`lab/fonts/` の書体ライセンスなど）。
