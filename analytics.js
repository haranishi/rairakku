/* Google アナリティクス 4（GA4）。本番（rairakku.com）だけで動き、Do Not Track・Global Privacy Control のときは読み込まない。
   入力内容・個人識別用のID・URLのクエリ（広告やSNSの流入元を示す utm_* を除く）は送らない。広告向けの機能（Google シグナル・広告のパーソナライズ）は切る。
   送るイベントは site-events.js が決める（許可された名前と値だけ）。要件・設計: requirements/REQ-analytics-2026-10*.md */
(function () {
  'use strict';
  var ID = 'G-8HNY6JM9BG';
  // 本番のホスト名だけ。ローカル・プレビュー・pages.dev・www では送らない（データを混ぜない）。
  if (location.hostname !== 'rairakku.com') return;
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  var keep = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'], query = [];
  new URLSearchParams(location.search).forEach(function (value, key) { if (keep.indexOf(key) >= 0) query.push(encodeURIComponent(key) + '=' + encodeURIComponent(value)); });
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
  gtag('js', new Date());
  gtag('config', ID, { page_location: location.origin + location.pathname + (query.length ? '?' + query.join('&') : ''), allow_google_signals: false, allow_ad_personalization_signals: false });
  var script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  document.head.appendChild(script);
  window.LilacAnalytics = { event: function (name, params) { gtag('event', name, params || {}); } };
})();
