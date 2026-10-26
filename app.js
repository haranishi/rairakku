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
  var bloom = loader.classList.contains('loader--bloom');
  var MIN_MS = bloom ? 3200 : 300, MAX_MS = bloom ? 3400 : 1200, SAFETY_MS = 4000;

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

  var lockedElements = [];
  function unlockPage() {
    lockedElements.forEach(function (entry) { entry.el.inert = entry.inert; });
    lockedElements = [];
  }
  function removeLoader() {
    var restoreFocus = loader.contains(document.activeElement);
    unlockPage();
    if (loader && loader.parentNode) loader.parentNode.removeChild(loader);
    if (restoreFocus) {
      var main = document.querySelector('main');
      if (main) { main.setAttribute('tabindex', '-1'); main.focus({ preventScroll: true }); }
    }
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
  Array.from(body.children).forEach(function (el) {
    if (el === loader || /^(SCRIPT|STYLE|LINK)$/.test(el.tagName)) return;
    lockedElements.push({ el: el, inert: el.inert });
    el.inert = true;
  });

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
  var DWELL_MS = bloom ? 300 : 0;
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
  if (skipBtn) {
    skipBtn.addEventListener('click', closeNow);
    skipBtn.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', function (e) {
    if (!loader.isConnected || closed) return;
    if (e.key === 'Tab') { e.preventDefault(); if (skipBtn) skipBtn.focus(); }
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
  var menuLocked = [];
  var setMenu = function (open) {
    if (!burger || !menu) return;
    if (open === menu.classList.contains('is-open')) return;
    burger.classList.toggle('is-open', open);
    menu.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'メニューを閉じる' : 'メニュー');
    menu.inert = !open;
    menu.setAttribute('aria-hidden', open ? 'false' : 'true');
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) {
      var targets = Array.from(document.body.children).filter(function (el) {
        return el !== header && el !== menu && !/^(SCRIPT|STYLE|LINK)$/.test(el.tagName);
      }).concat(Array.from(header.children).filter(function (el) { return el !== burger; }));
      menuLocked = targets.map(function (el) { var entry = { el: el, inert: el.inert }; el.inert = true; return entry; });
      menu.querySelector('a').focus({ preventScroll: true });
    } else {
      menuLocked.forEach(function (entry) { entry.el.inert = entry.inert; });
      menuLocked = [];
      // Safari does not necessarily focus a button when it is tapped. Return to
      // the actual menu trigger, not a stale body/previous-link activeElement.
      var target = burger.getClientRects().length ? burger : header.querySelector('.brand');
      if (target) target.focus({ preventScroll: true });
    }
  };
  if (menu) { menu.inert = true; menu.setAttribute('aria-hidden', 'true'); }
  if (burger) burger.setAttribute('aria-controls', 'menu');
  if (burger) burger.addEventListener('click', function () {
    setMenu(!menu.classList.contains('is-open'));
  });
  if (menu) menu.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () { setMenu(false); });
  });
  document.addEventListener('keydown', function (event) {
    if (!menu || !menu.classList.contains('is-open')) return;
    if (event.key === 'Escape') { event.preventDefault(); setMenu(false); }
    if (event.key === 'Tab') {
      var items = Array.from(menu.querySelectorAll('a[href]')).concat(burger);
      var index = items.indexOf(document.activeElement);
      event.preventDefault();
      items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    }
  });
  window.matchMedia('(min-width: 761px)').addEventListener('change', function (event) {
    if (event.matches) setMenu(false);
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

  // Floating CTA: it is a follow-up. It appears only once the hero's own CTA has been scrolled PAST.
  // - Hero CTA on screen, or still below the fold: the bar would repeat the same button and cover the hero
  //   text on the very first screen (found on iPhone 17 / Pixel 7 / a 320px phone, 2026-10-22).
  // - Contact section on screen: the bar points at #contact, so it is only noise there — and this is what
  //   structurally removes the "follower overlaps the contact cards" bug.
  // It decides from the real coordinates on every scroll frame, not from IntersectionObserver events: an observer
  // only reports when a target flips between visible and hidden, so on a short screen (320x568), where the hero
  // CTA starts below the fold, a jump past it (anchor link, scroll restoration after a reload) left the state
  // stale and the bar never appeared.
  // The bar starts hidden in the markup (no flash before the first measurement, and it is behind the loader anyway).
  var fab = document.querySelector('.floating-cta');
  if (fab) {
    var heroCta = document.querySelector('.hero__cta');
    var contactSection = document.getElementById('contact');
    var fabFrame = 0;
    var updateFab = function () {
      fabFrame = 0;
      // "bottom > 0": the hero CTA is on screen or still below it — only once it is fully above the top is it passed.
      var heroBlocks = !!heroCta && heroCta.getBoundingClientRect().bottom > 0;
      var contact = contactSection && contactSection.getBoundingClientRect();
      var contactBlocks = !!contact && contact.top < window.innerHeight && contact.bottom > 0;
      fab.classList.toggle('is-hidden', heroBlocks || contactBlocks);
    };
    var queueFab = function () { if (!fabFrame) fabFrame = window.requestAnimationFrame(updateFab); };
    window.addEventListener('scroll', queueFab, { passive: true });
    window.addEventListener('resize', queueFab);
    window.addEventListener('load', queueFab);       // images above settle and move the sections
    window.addEventListener('pageshow', queueFab);   // back/forward cache restores the scroll position
    updateFab();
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

/* Home scene (REQ-pilotz-reference-2026-10): hero progress (--hero-p), the header over the dark top,
   and the chapter rail. Only the home page has .hero; every other page leaves at once.
   One rAF per frame: read everything first, then write only what changed. */
(function () {
  'use strict';

  var hero = document.querySelector('.hero');
  if (!hero) return;
  var root = document.documentElement;
  var header = document.getElementById('header');
  var menu = document.getElementById('menu');
  var dawn = document.querySelector('.dawn');
  var rail = document.querySelector('.rail');
  var links = rail ? Array.prototype.slice.call(rail.querySelectorAll('a[href^="#"]')) : [];
  var chapters = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
  var motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var last = {};
  var frame = 0;

  function put(key, value, write) {
    if (last[key] === value) return;
    last[key] = value;
    write(value);
  }
  function clamp01(n) { return n < 0 ? 0 : (n > 1 ? 1 : n); }

  function update() {
    frame = 0;
    var y = window.pageYOffset || root.scrollTop || 0;
    var vh = window.innerHeight;
    var heroHeight = hero.offsetHeight || 1;
    var headerHeight = header ? header.offsetHeight : 0;
    // The dark top ends halfway down the dawn band (night -> paper).
    var darkEnd = dawn && dawn.offsetHeight ? dawn.offsetTop + dawn.offsetHeight * 0.5 : heroHeight;
    // The menu overlay is paper: while it is open the header must look as it does on paper.
    var menuOpen = !!(menu && menu.classList.contains('is-open'));
    var still = !!(motion && motion.matches);
    var current = -1;
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i] && chapters[i].getBoundingClientRect().top < vh * 0.4) current = i;
    }
    var range = root.scrollHeight - vh;

    put('p', still ? '' : clamp01(y / heroHeight).toFixed(3), function (v) {
      if (v) hero.style.setProperty('--hero-p', v); else hero.style.removeProperty('--hero-p');
    });
    if (header) put('dark', !menuOpen && y + headerHeight < darkEnd, function (v) { header.classList.toggle('is-on-dark', v); });
    if (!rail) return;
    // Shown once the first chapter has begun: over the intro there is no chapter yet, and its label slot would stand empty.
    put('visible', y > heroHeight * 0.6 && current >= 0, function (v) { rail.classList.toggle('is-visible', v); });
    put('current', current, function (v) { links.forEach(function (a, n) { a.classList.toggle('is-current', n === v); }); });
    put('bloom', (range > 0 ? clamp01(y / range) : 0).toFixed(3), function (v) { rail.style.setProperty('--bloom', v); });
  }

  function queue() { if (!frame) frame = window.requestAnimationFrame(update); }
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  window.addEventListener('load', queue);
  window.addEventListener('pageshow', queue);
  if (motion && motion.addEventListener) motion.addEventListener('change', queue);
  // Follow the menu opening and closing too (the menu code above is unchanged; the class is the signal).
  if (menu && window.MutationObserver) new MutationObserver(queue).observe(menu, { attributes: true, attributeFilter: ['class'] });
  update();
})();
