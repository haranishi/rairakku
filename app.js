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
  /* v11: 初回訪問の体感を優先し 2500→1400ms に短縮（REQ-v11 FR-4） */
  var MIN_MS = 600, MAX_MS = 1400, SAFETY_MS = 2600;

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
  function close() {
    if (closed) return;
    closed = true;
    paint(100);
    body.classList.add('is-loaded');
    doc.classList.remove('loading');
    body.classList.remove('loading');
    try {
      localStorage.setItem(STORE_KEY, String(Date.now()));
      sessionStorage.setItem(SESS_KEY, '1');
    } catch (e) {}
    setTimeout(removeLoader, 700);
  }

  // Skip button + Escape — always available, same close path.
  var skipBtn = loader.querySelector('#loader-skip');
  if (skipBtn) skipBtn.addEventListener('click', close);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.keyCode === 27) close();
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
    setTimeout(close, 400);
    setTimeout(close, SAFETY_MS);   // safety net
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
    var cap = ready ? 100 : 99;          // never show 100 until truly loaded
    var aim = Math.min(target, cap);
    displayed += (aim - displayed) * 0.1 + 0.3;     // ease toward aim + gentle creep (v11: faster)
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

/* ============ Lilac v11 — interactions ============ */
(function () {
  'use strict';

  // Header scroll state
  var header = document.getElementById('header');
  var onScroll = function () {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  // Scroll progress hairline
  var prog = document.querySelector('.scroll-progress');
  if (prog) {
    var progTick = false;
    var onProg = function () {
      if (progTick) return;
      progTick = true;
      requestAnimationFrame(function () {
        var d = document.documentElement;
        var max = d.scrollHeight - window.innerHeight;
        prog.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, window.scrollY / max) : 0) + ')';
        progTick = false;
      });
    };
    onProg();
    window.addEventListener('scroll', onProg, { passive: true });
    window.addEventListener('resize', onProg, { passive: true });
  }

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

  // Reveal on scroll: .reveal / .reveal-title / [data-stagger]（?static では全表示のまま）
  var STATIC = location.search.indexOf('static') > -1 || location.hash.indexOf('static') > -1;
  if (STATIC) document.documentElement.classList.add('cap'); // collapse 100svh hero for full-page capture
  document.querySelectorAll('[data-stagger]').forEach(function (el) {
    Array.prototype.forEach.call(el.children, function (c, i) { c.style.setProperty('--si', i); });
  });
  var reveals = document.querySelectorAll('.reveal, .reveal-title, [data-stagger]');
  if (!STATIC && 'IntersectionObserver' in window && reveals.length) {
    document.documentElement.classList.add('js');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    reveals.forEach(function (el) { io.observe(el); });
  }

  /* ---- Hero petals — 超軽量Canvas演出（ライブラリなし / REQ-v11 FR-3）
     ガード: reduced-motion無効・画面外/非表示タブで完全停止・DPR上限2・約30fps ---- */
  (function () {
    var canvas = document.getElementById('petals');
    if (!canvas || !canvas.getContext) return;
    var mq = null;
    try { mq = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (e) {}
    if (mq && mq.matches) { canvas.parentNode && canvas.parentNode.removeChild(canvas); return; }

    var ctx = canvas.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var W = 0, H = 0, petals = [], raf = 0;
    var running = false, inView = true;
    var COUNT = 14, FRAME = 1000 / 30;

    function size() {
      var r = canvas.getBoundingClientRect();
      W = r.width; H = r.height;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function mk(seed) {
      return {
        x: Math.random() * W,
        y: seed ? Math.random() * H : -24,
        s: 6 + Math.random() * 9,
        vy: 0.22 + Math.random() * 0.5,
        drift: 0.5 + Math.random() * 1.1,
        ph: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.012,
        lilac: Math.random() < 0.74,
        a: 0.16 + Math.random() * 0.26
      };
    }
    function draw(p) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.beginPath();
      ctx.moveTo(0, -p.s);
      ctx.quadraticCurveTo(p.s * 0.82, -p.s * 0.25, 0, p.s);
      ctx.quadraticCurveTo(-p.s * 0.82, -p.s * 0.25, 0, -p.s);
      ctx.fillStyle = p.lilac
        ? 'rgba(173,143,198,' + p.a + ')'
        : 'rgba(200,169,106,' + (p.a * 0.85) + ')';
      ctx.fill();
      ctx.restore();
    }
    var last = 0;
    function tick(t) {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      if (t - last < FRAME) return;
      last = t;
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < petals.length; i++) {
        var p = petals[i];
        p.ph += 0.008; p.rot += p.vr;
        p.y += p.vy; p.x += Math.sin(p.ph) * p.drift * 0.4;
        if (p.y > H + 26) { petals[i] = mk(false); continue; }
        if (p.x < -30) p.x = W + 24;
        if (p.x > W + 30) p.x = -24;
        draw(p);
      }
    }
    function start() { if (running || !inView || document.hidden) return; running = true; last = 0; raf = requestAnimationFrame(tick); }
    function stop() { running = false; if (raf) cancelAnimationFrame(raf); }

    size();
    for (var i = 0; i < COUNT; i++) petals.push(mk(true));
    window.addEventListener('resize', function () { size(); }, { passive: true });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (en) {
        inView = en[0].isIntersecting;
        inView ? start() : stop();
      }, { threshold: 0 }).observe(canvas);
    } else { start(); }
    document.addEventListener('visibilitychange', function () {
      document.hidden ? stop() : start();
    });
    if (mq && mq.addEventListener) mq.addEventListener('change', function (ev) {
      if (ev.matches) { stop(); canvas.parentNode && canvas.parentNode.removeChild(canvas); }
    });
  })();

  /* ---- Contact form — 実送信（REQ-v11 FR-1.1）
     GFORM設定済み → Googleフォームへ送信（no-cors）
     未設定      → mailto フォールバック（メーラー起動）。モック動作は廃止 ---- */
  var GFORM = {
    action: '',   // 例: 'https://docs.google.com/forms/d/e/XXXXXXXX/formResponse'
    fields: { name: '', email: '', category: '', message: '' }  // 例: 'entry.1234567890'
  };
  var MAIL_TO = 'lilac.webstudio00@gmail.com';

  var form = document.getElementById('contact-form');
  if (form) form.addEventListener('submit', function (e) {
    e.preventDefault();
    var hp = form.querySelector('.hp-field');
    if (hp && hp.value) return;                       // honeypot: silently drop bots
    if (!form.checkValidity()) { form.reportValidity(); return; }

    var v = function (sel) { var el = form.querySelector(sel); return el ? el.value.trim() : ''; };
    var data = { name: v('#f-name'), email: v('#f-email'), category: v('#f-cat'), message: v('#f-msg') };
    var btn = form.querySelector('button[type="submit"]');

    function showSuccess() {
      form.innerHTML =
        '<div class="form-success" role="status">' +
        '<div class="mark"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div>' +
        '<h3>ありがとうございます。</h3>' +
        '<p>内容を確認のうえ、順次ご返信します。<br>お急ぎの場合はお電話（<a href="tel:000-0000-0000">000-0000-0000</a>）でどうぞ。</p>' +
        '</div>';
    }
    function mailtoFallback() {
      var subject = '【ご相談】' + (data.name || 'お名前未入力') + ' 様より（Webサイト）';
      var bodyText = 'お名前: ' + data.name + '\nメールアドレス: ' + data.email +
        '\nご相談内容: ' + data.category + '\n\n' + data.message + '\n';
      location.href = 'mailto:' + MAIL_TO +
        '?subject=' + encodeURIComponent(subject) +
        '&body=' + encodeURIComponent(bodyText);
      var note = form.querySelector('.form-note');
      if (note) note.innerHTML = 'メールソフトが開きます。開かない場合は <b>' + MAIL_TO + '</b> へ直接お送りください。';
    }

    if (GFORM.action && GFORM.fields.name) {
      if (btn) { btn.disabled = true; btn.textContent = '送信しています…'; }
      var fd = new FormData();
      fd.append(GFORM.fields.name, data.name);
      fd.append(GFORM.fields.email, data.email);
      if (GFORM.fields.category) fd.append(GFORM.fields.category, data.category);
      fd.append(GFORM.fields.message, data.message);
      fetch(GFORM.action, { method: 'POST', mode: 'no-cors', body: fd })
        .then(showSuccess)
        .catch(function () {
          if (btn) { btn.disabled = false; btn.textContent = '送信して相談する'; }
          mailtoFallback();
        });
    } else {
      mailtoFallback();
    }
  });

  // Year (if any placeholder)
  document.querySelectorAll('[data-year]').forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });
})();
