/* Allowlisted events only (local log + production GA4 via analytics.js). Never send form values, URLs, IDs or referrers. */
(function () {
  'use strict';
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var names = ['page_view', 'contact_click', 'wizard_start', 'wizard_step', 'wizard_exit', 'wizard_success', 'wizard_error', 'quick_start', 'quick_success', 'quick_error', 'vendor_pitch_success', 'need_select'];
  var steps = ['intent', 'industry', 'role', 'current', 'pain', 'deliverable', 'goal', 'theme', 'timing', 'budget', 'summary', 'contact'];
  var places = ['header', 'footer', 'floating', 'body', 'email', 'phone', 'instagram'];
  var pages = ['start', 'lp', 'lp-b', 'index', 'works', 'services', 'about', 'blog', 'news', 'legal', 'privacy', '404', 'privacy-mozaiker', 'privacy-sonomama-code'];
  var page = location.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
  if (!pages.includes(page)) page = '404';
  var enabled = local && navigator.doNotTrack !== '1' && navigator.globalPrivacyControl !== true;
  function track(event, details) {
    if (!names.includes(event)) return;
    var payload = { event: event, page: page };
    if (details && steps.includes(details.step)) payload.step = details.step;
    if (details && places.includes(details.placement)) payload.placement = details.placement;
    var kinds = { n01: 'latent', n02: 'latent', n03: 'explicit', n04: 'latent', n05: 'explicit' };
    if (event === 'need_select') {
      if (!details || !Object.prototype.hasOwnProperty.call(kinds, details.need_id) || kinds[details.need_id] !== details.need_kind) return;
      payload.need_id = details.need_id; payload.need_kind = details.need_kind;
    }
    // 本番のGA4（analytics.js が、送ってよいときだけ用意する）。page_view は GA4 が自分で送る。入力内容・URL・IDは含めない。
    if (window.LilacAnalytics && event !== 'page_view') {
      var params = { site_page: page };
      if (page === 'start') params.page = page;
      if (payload.need_id) { params.need_id = payload.need_id; params.need_kind = payload.need_kind; }
      if (payload.step) params.step = payload.step;
      if (payload.placement) params.placement = payload.placement;
      if (event === 'quick_success' && details && ['draft', 'consult', 'estimate', 'online'].includes(details.lead)) params.lead_kind = details.lead;
      window.LilacAnalytics.event(event, params);
      if (typeof window.LilacAnalytics.conversion === 'function') {
        if (event === 'quick_success') window.LilacAnalytics.conversion(params.lead_kind === 'draft' ? 'draft' : 'consult');
        if (event === 'wizard_success') window.LilacAnalytics.conversion('consult');
      }
    }
    if (!enabled) return;
    fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), keepalive: true }).catch(function () {});
  }
  window.LilacMetrics = { track: track };
  track('page_view');
  document.addEventListener('click', function (event) {
    var link = event.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href');
    var placement;
    if (/^mailto:/.test(href)) placement = 'email';
    else if (/^tel:/.test(href)) placement = 'phone';
    else if (/^https:\/\/instagram\.com\//.test(href)) placement = 'instagram';
    // 固定ボタンの主ボタンが #draft（lp-b）でも、現行LPの #contact と同じく floating として数える。ほかの #draft は今までどおり数えない。
    else if (/#contact$/.test(href) || (/#draft$/.test(href) && link.closest('.floating-cta'))) placement = link.closest('header') ? 'header' : link.closest('footer') ? 'footer' : link.closest('.floating-cta') ? 'floating' : 'body';
    if (placement) track('contact_click', { placement: placement });
  });
})();
