/* Google アナリティクス 4（GA4）。本番（rairakku.com）だけで動き、Do Not Track・Global Privacy Control のときは読み込まない。
   GA4 のページURLには utm_* だけを残す。広告経由の申し込み完了は設定された広告ラベルで計測する。入力内容は送らない。
   送るイベントは site-events.js が決める（許可された名前と値だけ）。要件・設計: requirements/REQ-analytics-2026-10*.md */
(function () {
  'use strict';
  var ID = 'G-8HNY6JM9BG';
  // 本番のホスト名だけ。ローカル・プレビュー・pages.dev・www では送らない（データを混ぜない）。
  if (location.hostname !== 'rairakku.com') return;
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  var keep = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'], query = [];
  var search = new URLSearchParams(location.search);
  search.forEach(function (value, key) { if (keep.indexOf(key) >= 0) query.push(encodeURIComponent(key) + '=' + encodeURIComponent(value)); });
  function adsConfig(config) {
    if (!config || typeof config.id !== 'string' || !/^AW-\d{9,12}$/.test(config.id) || !config.labels) return null;
    var labels = {};
    ['draft', 'consult'].forEach(function (kind) {
      var label = config.labels[kind];
      if (typeof label === 'string' && /^[A-Za-z0-9_-]{10,30}$/.test(label)) labels[kind] = label;
    });
    return labels.draft || labels.consult ? { id: config.id, labels: labels } : null;
  }
  function hasAdCookie() {
    try {
      var cookie = document.cookie;
      return typeof cookie === 'string' && /(?:^|;\s*)_gcl_(?:aw|gb|dc)=[^;\s]/.test(cookie); // 値が空のCookieは広告経由とみなさない
    } catch (e) { return false; } // ブラウザが Cookie の読み取りを拒否した場合
  }
  var ads = adsConfig(window.LilacAdsConfig);
  var fromAd = ads && (['gclid', 'gbraid', 'wbraid'].some(function (key) { return search.getAll(key).some(Boolean); }) || hasAdCookie());
  var storage = fromAd ? 'granted' : 'denied';
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag('consent', 'default', { ad_storage: storage, ad_user_data: storage, ad_personalization: 'denied', analytics_storage: 'granted' });
  gtag('js', new Date());
  gtag('config', ID, { page_location: location.origin + location.pathname + (query.length ? '?' + query.join('&') : ''), allow_google_signals: false, allow_ad_personalization_signals: false });
  if (fromAd) gtag('config', ads.id, { allow_ad_personalization_signals: false });
  var script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  document.head.appendChild(script);
  var sent = fromAd ? new Set() : null;
  window.LilacAnalytics = {
    event: function (name, params) {
      // 広告タグを併用する場合も、通常のサイト内イベントの宛先は GA4 のみ。
      gtag('event', name, fromAd ? Object.assign({}, params, { send_to: ID }) : params || {});
    },
    conversion: function (kind) {
      if (!fromAd || (kind !== 'draft' && kind !== 'consult') || !ads.labels[kind] || sent.has(kind)) return;
      sent.add(kind);
      gtag('event', 'conversion', { send_to: ads.id + '/' + ads.labels[kind] });
    },
  };
})();
