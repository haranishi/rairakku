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

## 7. 3Dローディング動画用 4シーン ストーリーボード

**用途:** サイト初回読み込み時に再生する3〜4秒のローディング動画。
**フロー:**
1. Nano Banana Pro で **4枚の静止画**（シーン1〜4）を生成
2. Kling AI / Runway / Sora で **画像 → 動画化**（各シーン1〜2秒、計4〜8秒）
3. 4本を結合し WebM/MP4 で書き出し → サイト側で `<video autoplay muted playsinline>` として再生、最後のフレームでサイト本体にフェードイン

**共通仕様**
- **アスペクト比:** 16:9（PC優先。モバイルは `object-fit: cover` で対応）
- **カラーパレット（厳守）:** ライラック `#b987c8` / 淡藤 `#c9a8d8` / 影 `#8e6aa3` / クリーム `#fff8ec` / 苔緑 `#7a8b6a`
- **共通スタイル:** ソフトな映画的ライティング、3Dクレイ × 写実のハイブリッド、Spline / Apple Bento の質感、文字・人物・ロゴなし
- **物語:** 「秋田の朝に、一輪のライラックが芽吹き、つながりが世界に広がり、ブランドが現れる」

**ファイル名（推奨）**
```
assets/loader/scene_01.png   ← 蕾（つぼみ）
assets/loader/scene_02.png   ← 開花
assets/loader/scene_03.png   ← つながり
assets/loader/scene_04.png   ← ブランド収束
assets/loader/loader.mp4     ← 結合後の最終動画
```

---

### 画像プロンプト（4枚）

> 4枚はすべて **16:9 / 1920×1080**、共通カラーパレット・共通スタイル・文字や人物なし。
> Nano Banana Pro でシーン1を作ったら、それを参照画像にしてシーン2〜4を生成すると一貫性が高まります。

#### シーン1 — 蕾（つぼみ）／Awaken
**意図:** サイトが「目覚める」瞬間。静寂と期待感。
```
Cinematic close-up of a single closed lilac flower bud on a slender green
stem, centered slightly left of frame, floating in soft morning mist,
deep cream-to-pale-lavender gradient background (#fff8ec to #e8d8ee),
dawn light from upper right, ultra-soft focus, painterly 3D clay-meets-
photoreal hybrid, dewdrops on petals catching light, calm and quiet
atmosphere, shallow depth of field, no text, no people, no logo
--ar 16:9 --style raw --v 6
```

#### シーン2 — 開花／Bloom
**意図:** 「届けたい想い」が花開く瞬間。サイトの主役登場。
```
A single lilac flower in full bloom at the center of the frame, four-petaled
florets clustered into a soft sphere shape, pale lavender (#c9a8d8) petals
with deeper lilac (#8e6aa3) shadows and cream (#fff8ec) highlights, rendered
as a hybrid of soft 3D clay and photoreal botanical, gentle subsurface
scattering, blurred soft cream-and-pale-lavender background suggesting
Akita rice fields at dawn, soft studio lighting from upper left, dreamy
bokeh particles floating around, no text, no people, no logo
--ar 16:9 --style raw --v 6
```

#### シーン3 — つながり／Connect
**意図:** サイト・アプリ・SNSがつながる象徴。中盤のクライマックス。
```
A central lilac flower sphere with delicate glowing thread-like light
trails radiating outward in elegant arcs, connecting to several smaller
lilac florets floating around it like a constellation, set against a
soft cream-to-lavender gradient background (#fff8ec to #c9a8d8),
Spline 3D aesthetic with soft clay materials, gentle volumetric lighting,
dreamy depth of field, abstract and uplifting, suggesting digital
connection and growth, no text, no people, no logo, no UI elements
--ar 16:9 --style raw --v 6
```

#### シーン4 — ブランド収束／Reveal
**意図:** 全要素がブランドカラーの一面に収束し、サイト本体に滑らかに引き継ぐ。
```
The lilac elements gracefully merging into a single soft glowing orb of
warm lilac light at the center of the frame, surrounded by a clean
cream-colored background (#fff8ec) with very subtle radial gradient
toward pale lavender at the edges, minimalist negative space dominates
the composition, soft cinematic lighting, calm and elegant resolution,
ready for a brand logo to appear in the center, no text, no people,
no actual logo yet, no UI elements --ar 16:9 --style raw --v 6
```

---

### 動画プロンプト（統合・1本）

**用途:** 上記4枚をキーフレームとして渡し、**1本約7秒のローディング動画**を一気に生成する。
**推奨ツール:**
- **Sora**（複数キーフレーム対応・最も自然）
- **Kling AI 1.6 Multi-Image / Keyframe モード**（Start・Middle・End フレーム指定可）
- **Runway Gen-3 Alpha**（First/Last frame で2画像をブリッジ → 結合）
- **Pika 2.0**（Frames-to-Video モード）

**渡し方:**
- `Frame 1 (0.0s)` → `assets/loader/scene_01.png`
- `Frame 2 (約2.0s)` → `assets/loader/scene_02.png`
- `Frame 3 (約4.0s)` → `assets/loader/scene_03.png`
- `Frame 4 (約7.0s)` → `assets/loader/scene_04.png`

#### 統合動画プロンプト（英語・コピペ可）
```
A 7-second cinematic loading sequence rendered in a unified painterly
clay-meets-photoreal 3D aesthetic, shot in 16:9 at 1920x1080, 30fps,
following four seamless beats with smooth crossfades and continuous
camera language throughout.

Beat 1 (0.0s–2.0s) — Awaken: Open on a single closed lilac flower bud on
a slender stem floating in soft morning mist; the bud trembles softly and
slowly begins to unfurl as dawn light gradually brightens from the upper
right; mist drifts gently left to right; very subtle camera push-in.

Beat 2 (2.0s–4.0s) — Bloom: The bud transforms into a full spherical
bouquet of pale lavender florets at the center of frame; petals expand
outward in graceful slow motion; soft golden particles emit gently from
the core; the bouquet rotates very slowly clockwise about 15 degrees;
camera continues a slow, almost imperceptible push-in.

Beat 3 (4.0s–6.0s) — Connect: Delicate glowing thread-like light trails
emerge from the central bouquet and radiate outward in elegant arcs,
connecting to several smaller lilac florets that drift into frame like a
floating constellation; pulses of warm light travel along the threads;
camera performs a gentle 5-degree orbit to the right, ethereal and
weightless.

Beat 4 (6.0s–7.0s) — Reveal: All elements gracefully converge and merge
into a single soft glowing orb of warm lilac light at the center; the orb
softly expands and brightens; the entire frame gently washes to a clean
cream-and-lilac gradient ready to receive the brand logo; peaceful
resolution.

Style constants throughout: brand color palette strictly limited to lilac
#b987c8, pale lavender #c9a8d8, deep lilac #8e6aa3, warm cream #fff8ec,
muted moss green #7a8b6a; soft cinematic studio lighting from the upper
left with gentle rim light on the right; dreamy bokeh and floating
particles; subtle volumetric atmosphere; painterly 3D clay-meets-photoreal
botanical rendering; Spline / Apple Bento aesthetic; absolutely no text,
no people, no logos, no UI elements, no hard cuts; transitions between
beats are smooth dissolves with continuous lighting and consistent depth
of field.
```

#### 短縮版（Kling AI など512トークン制限ツール用）
```
7s cinematic loading sequence, 16:9, 30fps, painterly 3D clay-meets-
photoreal botanical style. Beat1 (0-2s): closed lilac bud in morning mist
slowly unfurls, dawn light brightens, subtle push-in. Beat2 (2-4s):
spherical lilac bouquet blooms, golden particles, slow clockwise rotation
15deg. Beat3 (4-6s): glowing light trails radiate to surrounding florets,
gentle 5deg orbit right. Beat4 (6-7s): all converges into a warm lilac orb,
washes to cream-lilac gradient. Palette: #b987c8 #c9a8d8 #8e6aa3 #fff8ec
#7a8b6a. Soft studio lighting upper-left, dreamy bokeh, smooth dissolves
between beats, no text, no people, no logos, no hard cuts.
```

---

### 結合・実装メモ

**動画書き出し**
- フォーマット: MP4 (H.264) と WebM (VP9) の2種を用意（ブラウザ互換）
- 解像度: 1920×1080
- 長さ: 計 7〜8秒（長すぎるとUX悪化。スキップ可にするのが理想）
- 音声: なし（autoplay制約のため必ず muted）

**HTMLサンプル**
```html
<div class="loader" id="loader" aria-hidden="true">
  <video autoplay muted playsinline preload="auto">
    <source src="./assets/loader/loader.webm" type="video/webm">
    <source src="./assets/loader/loader.mp4" type="video/mp4">
  </video>
</div>
```

**JSサンプル（最終フレームでフェードアウト）**
```js
const loader = document.getElementById('loader');
const video = loader.querySelector('video');
video.addEventListener('ended', () => {
  loader.classList.add('is-hidden');
  setTimeout(() => loader.remove(), 600);
});
// 念のため最大3秒で強制終了（ロード遅延対策）
setTimeout(() => loader.classList.add('is-hidden'), 3500);
```

**CSSサンプル**
```css
.loader { position: fixed; inset: 0; z-index: 9999; background: #fff8ec;
  display: grid; place-items: center; transition: opacity .6s ease; }
.loader video { width: 100%; height: 100%; object-fit: cover; }
.loader.is-hidden { opacity: 0; pointer-events: none; }
```

**生成時のコツ**
- 4枚は **同一プロンプトの「世界観タグ」**（`Spline 3D aesthetic`, `painterly clay-meets-photoreal`, カラーコード）を必ず共通させる → 動画化したときの繋ぎが自然になる
- Nano Banana Pro なら シーン1の画像を「参照画像」に渡してシーン2〜4を生成すると一貫性が爆上がり
- Kling AI は image-to-video のとき「カメラの動き」「被写体の動き」を分けて指示すると安定

---

## 8. ［代替案］Spline 3D シーン用 プロンプト（4シーン分）

> ⚠️ **現在の実装は §7 の「統合動画1本を `<video>` で再生」方式**を採用しています。本セクションはより本格的な3D演出に発展させたい場合の**代替案**として残しています（採用時は `index.html` / `script.js` の差し替えが必要）。

**用途:** §7 で作った動画素材を Spline の3D空間に貼り込み、Webサイトに `<spline-viewer>` で埋め込んで「3Dローディング」として再生する。
**ツール:** [Spline](https://spline.design/)（無料プランOK・ブラウザで完結）
**手順（共通）:**
1. Spline で **新規シーン** を作成（4シーン分繰り返し）
2. 「**Generate with AI**」（左サイドバーの ✨アイコン）に下記プロンプトを入力 → 3Dベースを生成
3. 生成後、§7 で作った各シーンの動画（`scene_0X.mp4`）を **Asset としてアップロード** → 平面メッシュにビデオテクスチャとして適用（任意・なくてもOK）
4. ライト・カメラ・マテリアルを下記の「手動調整」に沿って整える
5. **Export → Code Export → Web Component** で `.splinecode` URL を取得
6. 4本のURLを `script.js` の `SPLINE_SCENES` 配列に貼る

**共通設定（全シーン）**
- カメラ: `Perspective`、FOV 35°、被写体から距離 6〜8m
- 背景色: `#fff8ec`（クリーム）
- カラーパレット: `#b987c8` / `#c9a8d8` / `#8e6aa3` / `#fff8ec` / `#7a8b6a`
- マテリアル: `Matte` 中心、所々 `Glass` を混ぜる
- ライト: `Directional Light` を上方から1灯 + `Ambient Light` をやや強め
- 解像度: 1920×1080 想定（自動レスポンシブ）

**ファイル構成（推奨）**
```
assets/loader/
  scene_01.splinecode   ← Spline からエクスポート
  scene_02.splinecode
  scene_03.splinecode
  scene_04.splinecode
```
※ Splineの無料プランは公開ホスティングなので、`https://prod.spline.design/XXXXX/scene.splinecode` のURLをそのまま使うのが手軽です。

---

### シーン1 — Awaken（蕾）

#### Spline AI プロンプト
```
A single closed lilac flower bud on a slender green stem, low-poly soft
clay style, pale lavender petals (#c9a8d8), small leaves at the base,
floating gently in empty space, single soft directional light from upper
right, clean cream background (#fff8ec), minimal scene with one hero
object centered, calm and quiet mood
```

#### 手動調整
- バッドに **Floating Animation**（Spline右パネル → Events → States → `Idle` で Y軸 `+0.2 ↔ -0.2` を 3秒ループ）を追加
- 周囲に **Particle System** を薄く撒く（粒径 0.05、不透明度 30%）
- カメラ: わずかにズームイン（`Mouse Hover` で `Scale 1.05` の State）

---

### シーン2 — Bloom（開花）

#### Spline AI プロンプト
```
A spherical bouquet of small lilac florets fully bloomed, dozens of
four-petaled flowers clustered into a perfect ball shape, soft 3D clay
material, pale lavender (#c9a8d8) with deeper lilac (#8e6aa3) shadows
and cream highlights (#fff8ec), tiny green leaves peeking through,
floating in center of empty cream-colored scene (#fff8ec), soft studio
lighting from upper left, gentle rim light on right edge, dreamy bokeh
particles around the flower
```

#### 手動調整
- ブーケに **Y軸ゆっくり回転**（States → `Idle` で `Rotate Y +360°` を 12秒ループ）
- 花びらの開花アニメ（**Scale 0 → 1** を 1.5秒で easeOutBack）を `Start` イベントで実行
- パーティクル: `Emit Rate` 50/s、上方向に流れる

---

### シーン3 — Connect（つながり）

#### Spline AI プロンプト
```
A central lilac flower sphere with delicate glowing thread-like light
trails (Bezier curves) radiating outward in elegant arcs, connecting to
five smaller lilac florets floating around it like a constellation,
soft Spline 3D clay material in lilac (#b987c8), volumetric fog around
the scene, soft cream-to-lavender gradient background (#fff8ec to
#c9a8d8), dreamy depth of field, abstract and uplifting atmosphere
suggesting digital connection
```

#### 手動調整
- 中心の球から伸びる**5本の発光ライン**（`Emissive` マテリアル、色 `#b987c8`）
- 周囲5個の小ノードを **円軌道で公転**（States → Y軸回転 30秒ループ、各ノードに位相ずらし）
- ライン上を**パルスが流れる**（`Animation` で `Offset` を 0→1 ループ）

---

### シーン4 — Reveal（収束）

#### Spline AI プロンプト
```
A single soft glowing orb of warm lilac light at the center of an empty
scene, radial gradient from bright lilac (#b987c8) at center fading to
cream (#fff8ec) at edges, subtle volumetric god rays emanating from the
orb, minimalist Zen composition, ready for a brand logo to appear in
front of the orb, peaceful and resolved mood
```

#### 手動調整
- オーブに **拡大アニメ**（`Scale 0.8 → 1.2` を 1.5秒で easeOut）→ そのまま画面全体がクリーム色に近づく
- 終了時に **Camera を後退**（Z軸 `+2`）させ、サイト本体への切り替えを自然に
- 最後の0.3秒で全体が `#fff8ec` に近づくよう **Fog Density** を増加

---

### Spline → Web 公開時の注意

- 無料プランは **シーンが公開URL** になります（誰でもアクセス可）。非公開にしたい場合は Pro プラン必須
- **重さ対策:** 各シーンのポリゴン数は 50k 以下推奨。Texture は 1024px 以下に圧縮
- **モバイル対応:** Spline の Code Export時に `Quality: Low` も用意し、モバイルで切替
- **fallback:** WebGL 非対応端末向けに、§7 で作った静止画 (`scene_0X.png`) を `<img>` で表示する分岐を JS 側で実装済み（後述）

---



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
