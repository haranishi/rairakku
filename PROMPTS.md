# 画像生成プロンプト集 — ライラック コーポレートサイト

> 用途: Midjourney / DALL·E / Nano Banana / Stable Diffusion 等で素材を生成するためのプロンプト案。
> 雰囲気: 秋田の自然・四季 × ライラック（薄紫）× 上品で温かみのあるモダン感。
> 推奨アスペクト比: 用途別に記載。

---

## 1. ヒーロー背景（Hero Background）

**用途:** トップページ最上部のメインビジュアル（PCで横長に表示）  
**サイズ:** 2560×1440（16:9）  
**ファイル名:** `assets/hero.jpg`

### Prompt (English / Midjourney 想定)
```
A serene, dreamy landscape of Akita Japan in early summer, soft morning light,
distant gentle mountains, lush green rice paddies in the foreground, scattered
delicate lilac flowers in soft purple gracefully blooming in the foreground bokeh,
pastel sky with hints of warm cream and pale lilac, light mist, photorealistic
soft focus, painterly atmosphere, very wide cinematic shot, depth of field,
elegant minimalist composition with negative space on the right side for text,
no people, no text, no logo --ar 16:9 --style raw --v 6
```

### 日本語要約
秋田の初夏の田園風景。遠景にやわらかな山並み、手前に水田と前ボケのライラックの花。朝のやわらかな光と霞。右側にコピー用の余白。文字・人物なし。

---

## 2. About セクション ビジュアル（縦型イメージ）

**用途:** 「私たちについて」横の縦長イメージ  
**サイズ:** 800×1000（4:5）  
**ファイル名:** `assets/about.jpg`

### Prompt
```
A close-up of a single delicate lilac flower cluster in soft focus,
pale purple petals catching gentle natural light, blurred green countryside
background suggesting Akita rice fields, painterly bokeh, warm cream highlights,
shallow depth of field, photorealistic with painterly mood, calm and peaceful,
elegant Japanese aesthetic, no text, no people --ar 4:5 --v 6
```

### 日本語要約
ライラックの花のクローズアップ。背景に田園のボケ、自然光、余白多め。

---

## 3. サービスカード アイコン素材（任意・装飾）

現在は SVG で代用中。差し替えたい場合：

### Prompt
```
A minimalistic flat icon set, three icons in a row representing:
1) a website browser window, 2) a smartphone with apps, 3) a heart-shaped social media bubble.
Soft lilac color (#b987c8) on cream background (#fff8ec),
hand-drawn rounded lines, gentle and friendly, transparent background, vector style
--ar 3:1 --v 6
```

---

## 4. ロゴ案（Logo Concept）

**用途:** ヘッダー・フッター・OGP・名刺等  
**サイズ:** 512×512（1:1）SVG / PNG 透過  
**ファイル名:** `assets/logo.svg`

### Prompt（記号のみ）
```
Minimalist logo for a creative agency named "Lilac" / "ライラック",
a stylized abstract lilac flower made of four soft rounded petals arranged
in a cross/plus shape, gentle lilac purple (#b987c8) gradient, single mark
on white background, modern Japanese aesthetic, balanced and elegant,
suitable for use in tiny sizes, vector flat design, no text --ar 1:1 --v 6
```

### Prompt（タイポロゴ）
```
Elegant Japanese-style wordmark logo "ライラック" in Mincho serif font,
slim modern strokes, deep lilac purple color (#7d4f8e), accompanied by a small
4-petal lilac flower symbol to the left, on transparent background,
minimalist refined design --ar 4:1 --v 6
```

---

## 5. OGP画像（SNSシェア用）

**用途:** X / Facebook 等でシェアされた時に表示される画像  
**サイズ:** 1200×630（1.91:1）  
**ファイル名:** `assets/og.png`

### Prompt
```
A wide horizontal banner background, soft gradient from pale lilac (#f6eef9)
to warm cream (#fff8ec), with abstract scattered tiny lilac flowers in
soft purple, bokeh light particles, room for centered Japanese text,
minimalist Japanese aesthetic, calm and inviting --ar 1200:630 --v 6
```
※ 生成後、Figma / Photoshop で「ライラック」「秋田のサイト・アプリ・SNS運用」のテキストを乗せる想定。

---

## 6. お問い合わせ装飾（任意）

### Prompt
```
A horizontal soft watercolor painting of a small lilac branch in bloom
diagonally crossing the frame, pale purple flowers, green leaves,
white-cream background, Japanese sumi-e influenced minimalism,
lots of negative space, elegant --ar 16:5 --v 6
```

---

## 取り扱いメモ

- 取得した画像は `assets/` フォルダに配置してください。
- ファイル名は本ドキュメント記載のものを推奨（HTML から参照しやすいため）。
- WebP/AVIF への変換を推奨（ファイルサイズ削減）。
- 著作権・商用利用可否は使用するサービスの規約で必ず確認してください。
- 人物が写る場合は肖像権にご注意ください（基本的に「人物なし」で生成しています）。

---

## 差し替え手順（実装側メモ）

1. `assets/hero.jpg` を配置 → `styles.css` の `.hero` の `background` に `url('./assets/hero.jpg')` を追加。
2. `assets/about.jpg` を配置 → `index.html` の `.about__visual` 内の CSS シーンを `<img src="./assets/about.jpg" alt="...">` に置き換え。
3. `assets/logo.svg` を配置 → ヘッダー・フッターの `<svg>` を `<img>` または直接 SVG コードに差し替え。
4. `assets/og.png` を配置 → そのまま `<meta property="og:image">` で参照される。
