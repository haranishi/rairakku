/* Google Fonts の定義CSSを、描画を止めない形で読み込む。
 *
 * このCSSは、日本語フォントを細かく分けた断片が約760件あり、圧縮前で約700KB・圧縮後で約180KBある。
 * ふつうに <link rel="stylesheet"> と書くと、それが届くまでページ全体が真っ白のままになる。
 * 遅い回線（Slow 4G相当）では、最初の描画が4.4秒遅れ、ローディング画面さえ出なかった（2026-10-22 実測）。
 *
 * 各ページは <link rel="preload" as="style" data-async-css> で先に取りに行く（描画は止まらない）。
 * ここで、最初の描画が済んでから、スクリプトで作った <link rel="stylesheet"> を差し込んで適用する。
 * 文字は font-display: swap なので、届くまでは端末の標準フォントで表示され、届いたものから差し替わる。
 *
 * なぜ「最初の描画のあと」か（2026-10-22 に、本物の遅いサーバーで両エンジンを測った）:
 *   - 差し込みをDOMContentLoadedで行うと、Chromiumは止まらない（36ms）が、WebKit（Safari）は未着のあいだ
 *     最初の描画を止める（8秒遅れの応答で、描画は8.2秒後）。
 *   - 最初の描画のあとなら、WebKitでも止まらない（86ms）。届いたあとフォントも効く（762定義）。差し込み後も約62fpsで動く。
 *   - 代案の media="print" は、WebKitで load が来ず、フォントが一度も効かなかった（0定義）。不採用。
 * 描画の前にタイマーで差し込む保険は付けない。遅い回線で最初の描画より先に動くと、逆に描画を止めるため。
 *
 * JavaScript が使えない環境では、各ページの <noscript> の <link> が同じ役目をする。
 * 新しいページを足すときは、Google Fonts の <link> を同じ形（preload + noscript）で書くこと。
 */
(function () {
  'use strict';
  var hints = document.querySelectorAll('link[rel="preload"][as="style"][data-async-css]');
  var done = false;
  function apply() {
    if (done) return;
    done = true;
    for (var i = 0; i < hints.length; i++) {
      var sheet = document.createElement('link');
      sheet.rel = 'stylesheet';
      sheet.href = hints[i].href;
      document.head.appendChild(sheet);
    }
  }
  // アニメーションフレームを2回待つ = 最初のフレームが描かれたあと。
  if (window.requestAnimationFrame) window.requestAnimationFrame(function () { window.requestAnimationFrame(apply); });
  else apply();
})();
