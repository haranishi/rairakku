/* ============ Loading screen controller (self-contained; runs first, must not break the rest) ============ */
(function () {
  'use strict';

  var loader = document.getElementById('loader');
  if (!loader) return;

  var doc = document.documentElement;
  var body = document.body;
  var params = (location.search || '') + ' ' + (location.hash || '');
  var ua = navigator.userAgent || '';

  var FORCE_SHOW = /show-loader/.test(params);          // ignore revisit/session skip
  var HOLD       = /loader-hold/.test(params);          // show + never auto-close (preview/screenshot)
  var STATIC     = /static/.test(params);               // existing ?static full-page screenshot workflow
  var SKIP_PARAM = /skip-loader|skip-loading=1/.test(params);
  var BOT        = /bot|crawler|spider|crawling/i.test(ua);

  var STORE_KEY = 'lilac-loader-shown';
  var SESS_KEY  = 'lilac-loader-seen';
  var WEEK_MS   = 7 * 24 * 60 * 60 * 1000;
  var MIN_MS = 3200, MAX_MS = 3400, SAFETY_MS = 4000;   // MIN: 動画の開花(1.35-2.35s)とLilacの立ち上がりが終わるまで保持（初回のみ表示）

  var now = (window.performance && performance.now)
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  function recentlyShown() {
    try {
      if (sessionStorage.getItem(SESS_KEY)) return true;
      var t = parseInt(localStorage.getItem(STORE_KEY) || '0', 10);
      return !!t && (Date.now() - t) < WEEK_MS;
    } catch (e) { return false; }
  }

  function removeLoader() {
    if (loader && loader.parentNode) loader.parentNode.removeChild(loader);
  }

  // Immediate skip: never lock scroll, drop the node.
  function skipNow() {
    body.classList.add('is-loaded');
    doc.classList.remove('loading');
    body.classList.remove('loading');
    removeLoader();
  }

  // Hard skips (always bypass) — unless ?loader-hold explicitly forces a preview.
  if (!HOLD && (STATIC || SKIP_PARAM || BOT)) { skipNow(); return; }
  // Revisit / same-session skips — overridable by ?show-loader or ?loader-hold.
  if (!FORCE_SHOW && !HOLD && recentlyShown()) { skipNow(); return; }

  // --- Showing the loader: lock scroll ---
  doc.classList.add('loading');
  body.classList.add('loading');

  var reduced = false;
  try {
    reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {}

  // Background video (Bloom loader). The src lives in data-src, never in src, so
  // save-data / 2G visitors never fetch the mp4 — they get the poster on black.
  // No autoplay attribute either: we call play() ourselves and swallow the reject.
  (function startBackgroundVideo() {
    var video = loader.querySelector('.loader__video');
    if (!video || reduced) return;
    var src = video.getAttribute('data-src');
    if (!src) return;
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && (conn.saveData === true || /^(slow-2g|2g)$/.test(conn.effectiveType || ''))) return;
    video.setAttribute('src', src);
    try {
      var played = video.play();
      if (played && typeof played.catch === 'function') played.catch(function () {});
    } catch (e) {}
  })();

  // Progress targets
  var ring  = loader.querySelector('.loader__ring-fill');
  var bar   = loader.querySelector('.loader__bar-fill');
  var pctEl = loader.querySelector('.loader__pct-num');
  var RING_LEN = 100;
  if (ring) {
    var pl = ring.getAttribute('pathLength');
    if (pl) { RING_LEN = parseFloat(pl); }
    else { var rr = parseFloat(ring.getAttribute('r')) || 54; RING_LEN = 2 * Math.PI * rr; }
    ring.style.strokeDasharray = RING_LEN;
    ring.style.strokeDashoffset = RING_LEN;
  }

  function paint(p) {
    p = p < 0 ? 0 : (p > 100 ? 100 : p);
    if (ring)  ring.style.strokeDashoffset = (RING_LEN * (1 - p / 100)).toFixed(2);
    if (bar)   bar.style.width = p.toFixed(1) + '%';
    if (pctEl) pctEl.textContent = Math.round(p);
  }

  var closed = false;
  var DWELL_MS = 300;   // 100% を見せてから幕を上げるまでの間（自然完了のみ。スキップ／Esc は 0）
  function close(immediate) {
    if (closed) return;
    closed = true;
    // 100% は即座に閉じ切る（線とリングの transition を外す）。数字だけ先に 100 になって線が遅れるのを防ぐ。
    if (bar)  bar.style.transition  = 'none';
    if (ring) ring.style.transition = 'none';
    paint(100);
    try {
      localStorage.setItem(STORE_KEY, String(Date.now()));
      sessionStorage.setItem(SESS_KEY, '1');
    } catch (e) {}
    var dwell = immediate === true ? 0 : DWELL_MS;
    setTimeout(function () {
      body.classList.add('is-loaded');
      doc.classList.remove('loading');
      body.classList.remove('loading');
      setTimeout(removeLoader, 700);   // = 幕上げ transition の 0.7s
    }, dwell);
  }
  function closeNow() { close(true); }

  // Skip button + Escape — always available, same close path.
  var skipBtn = loader.querySelector('#loader-skip');
  if (skipBtn) skipBtn.addEventListener('click', closeNow);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.keyCode === 27) closeNow();
  });

  // ?loader-hold → show a partially-filled state and never auto-close.
  if (HOLD) {
    loader.style.animation = 'none';   // cancel the CSS-only safety fade so it truly holds
    var hStart = now();
    (function holdRAF() {
      var t = (now() - hStart) / 1400;
      paint(Math.min(0.68, (t < 0 ? 0 : t) * 0.68) * 100);
      if (t < 1) requestAnimationFrame(holdRAF);
    })();
    return;
  }

  // reduced-motion → show briefly, no progress animation, quick close.
  if (reduced) {
    paint(100);
    setTimeout(closeNow, 400);
    setTimeout(closeNow, SAFETY_MS);   // safety net
    return;
  }

  // --- Normal: smooth 0→100 driven by real load milestones ---
  var START = now();
  var loaded = false;
  var target = 12;       // baseline trickle
  var displayed = 0;

  function bump(to) { if (to > target) target = to; }

  if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    document.fonts.ready.then(function () { bump(72); });
  } else {
    bump(72);
  }
  if (document.readyState === 'complete') { loaded = true; bump(100); }
  document.addEventListener('readystatechange', function () {
    if (document.readyState === 'interactive') bump(55);
    if (document.readyState === 'complete') { loaded = true; bump(100); }
  });
  window.addEventListener('load', function () { loaded = true; bump(100); });

  function tick() {
    if (closed) return;
    var elapsed = now() - START;
    var ready = loaded && elapsed >= MIN_MS;
    // never show 100 until truly loaded. 未完了のうちは時間比例の上限にして、
    // 最短表示（MIN_MS）の間は数字が止まらず一定に上がるようにする（99%で長く固まらない）。
    var cap = ready ? 100 : Math.min(99, (elapsed / MIN_MS) * 100);
    var aim = Math.min(target, cap);
    displayed += (aim - displayed) * 0.08 + 0.18;   // ease toward aim + gentle creep
    if (displayed > cap) displayed = cap;
    var floor = (elapsed / MAX_MS) * 100;            // time-based floor → always advances
    if (floor > cap) floor = cap;
    if (floor > displayed) displayed = floor;
    paint(displayed);

    if (ready || elapsed >= MAX_MS) { close(); return; }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // Belt-and-suspenders: multiple independent close paths so it never gets stuck.
  setTimeout(function () { close(); }, MAX_MS + 60);
  setTimeout(function () { close(); }, SAFETY_MS);
})();

/* Lilac light-luxury mock — minimal interactions */
(function () {
  'use strict';

  // Header scroll state
  var header = document.getElementById('header');
  var onScroll = function () {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  // Mobile menu
  var burger = document.getElementById('hamburger');
  var menu = document.getElementById('menu');
  var setMenu = function (open) {
    if (!burger || !menu) return;
    burger.classList.toggle('is-open', open);
    menu.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.style.overflow = open ? 'hidden' : '';
  };
  if (burger) burger.addEventListener('click', function () {
    setMenu(!menu.classList.contains('is-open'));
  });
  if (menu) menu.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () { setMenu(false); });
  });

  // Reveal on scroll (skip entirely in ?static mode → everything stays visible)
  var STATIC = location.search.indexOf('static') > -1 || location.hash.indexOf('static') > -1;
  if (STATIC) document.documentElement.classList.add('cap'); // collapse 100svh hero for full-page capture
  var reveals = document.querySelectorAll('.reveal');
  if (!STATIC && 'IntersectionObserver' in window && reveals.length) {
    document.documentElement.classList.add('js');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    reveals.forEach(function (el) { io.observe(el); });
  }

  // Floating CTA: hide it while the Contact section is on screen.
  // It points at #contact, so once you are there it is only noise — and this is
  // also what structurally removes the "follower overlaps the contact cards" bug.
  var fab = document.querySelector('.floating-cta');
  var contact = document.getElementById('contact');
  if (fab && contact && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { fab.classList.toggle('is-hidden', e.isIntersecting); });
    }, { threshold: 0 }).observe(contact);
  }

  // Year (if any placeholder)
  document.querySelectorAll('[data-year]').forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });
})();

/* Work demo videos: play only while visible, respecting motion/data preferences. */
(function () {
  'use strict';

  var videos = document.querySelectorAll('video.work-demo');
  if (!videos.length) return;

  var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var connection = navigator.connection;
  var allowed = !motion.matches && !(connection && connection.saveData);

  if (!allowed || !('IntersectionObserver' in window)) return;

  var pauseAll = function () {
    videos.forEach(function (video) { video.pause(); });
  };

  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.play().catch(function () {});
      } else {
        entry.target.pause();
      }
    });
  });

  videos.forEach(function (video) { observer.observe(video); });
  motion.addEventListener('change', function (event) {
    if (event.matches) {
      observer.disconnect();
      pauseAll();
    }
  });
})();
