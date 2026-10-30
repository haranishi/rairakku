/* Local, allowlisted events only. Never send form values, URLs, IDs or referrers. */
(function () {
  'use strict';
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var names = ['page_view', 'contact_click', 'wizard_start', 'wizard_step', 'wizard_exit', 'wizard_success', 'wizard_error', 'quick_start', 'quick_success', 'quick_error'];
  var steps = ['intent', 'industry', 'role', 'current', 'pain', 'deliverable', 'goal', 'theme', 'timing', 'budget', 'summary', 'contact'];
  var places = ['header', 'footer', 'floating', 'body', 'email', 'phone', 'instagram'];
  var pages = ['lp', 'index', 'works', 'services', 'about', 'blog', 'news', 'legal', 'privacy', '404', 'privacy-mozaiker', 'privacy-sonomama-code'];
  var page = location.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
  if (!pages.includes(page)) page = '404';
  var enabled = local && navigator.doNotTrack !== '1' && navigator.globalPrivacyControl !== true;
  function track(event, details) {
    if (!enabled || !names.includes(event)) return;
    var payload = { event: event, page: page };
    if (details && steps.includes(details.step)) payload.step = details.step;
    if (details && places.includes(details.placement)) payload.placement = details.placement;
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
    else if (/#contact$/.test(href)) placement = link.closest('header') ? 'header' : link.closest('footer') ? 'footer' : link.closest('.floating-cta') ? 'floating' : 'body';
    if (placement) track('contact_click', { placement: placement });
  });
})();
