/* Motion engine (REQ-motion-2026-10). html.mo only in full/lite; looks in motion.css. One rAF and one scroll listener;
   a tick reads only scrollY, positions are cached outside it (v5.1 causes 3 and 5). */
(function () {
  'use strict';

  // ==== pure (tests/unit/motion.test.cjs)
  function decideTier(e) {
    e = e || {};
    if (['full', 'lite', 'reduced', 'off'].indexOf(e.forced) > -1) return e.forced;
    if (e.isStatic || e.io === false) return 'off';
    if (e.reduced || e.stopped) return 'reduced';
    if (e.saveData || e.lite || (e.memory > 0 && e.memory <= 2) || (e.cores > 0 && e.cores <= 2)) return 'lite';
    return 'full';
  }
  var seg = typeof Intl === 'object' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
  function graphemes(s) { return seg ? Array.from(seg.segment(s), function (x) { return x.segment; }) : Array.from(s); }
  // keep-all still breaks after these closing marks and before opening ones: units end there too.
  var CLOSE = '、。，．・：；！？）」』】〕〉》｝', OPEN = '（「『【〔〈《｛', SPACE = /^[ \t\n\r\f\u3000]+$/;
  function splitUnits(text, mode) {
    var g = graphemes(text), out = [], cur = [], i, c;
    function flush() { if (cur.length) out.push(mode === 'phrases' ? [cur.join('')] : cur); cur = []; }
    for (i = 0; i < g.length; i++) {
      c = g[i];
      if (SPACE.test(c)) { flush(); if (typeof out[out.length - 1] === 'string') out[out.length - 1] += c; else out.push(c); continue; }
      if (OPEN.indexOf(c) > -1 && cur.length && OPEN.indexOf(cur[cur.length - 1]) < 0) flush();
      cur.push(c);
      if (CLOSE.indexOf(c) > -1 && g[i + 1] && CLOSE.indexOf(g[i + 1]) < 0) flush();
    }
    flush();
    return out;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function progressOf(top, height, vh, y, mode) {
    var view = mode === 'view', from = view ? top - vh : top, span = view ? height + vh : height - vh;
    return span > 0 ? clamp((y - from) / span, 0, 1) : (y >= from ? 1 : 0);
  }
  // dark scenes: [top, bottom] pairs, touching ones joined; a band is "in the dark" when it lies wholly inside one
  function mergeZones(list) {
    var out = [];
    list.filter(function (z) { return z && z[1] > z[0]; }).sort(function (p, q) { return p[0] - q[0]; }).forEach(function (z) {
      var last = out[out.length - 1];
      if (last && z[0] <= last[1] + 1) last[1] = Math.max(last[1], z[1]); else out.push([z[0], z[1]]);
    });
    return out;
  }
  function within(zones, a, b) {
    for (var i = 0; i < zones.length; i++) if (a >= zones[i][0] - 0.5 && b <= zones[i][1] + 0.5) return true;
    return false;
  }
  function damp(cur, target, lambda, dt) { return target + (cur - target) * Math.exp(-lambda * dt); }
  function quantize(v, step) { return Math.round(Math.round(v / step) * step * 1e6) / 1e6 || 0; }
  function formatCount(text, t) {
    return t >= 1 ? text : text.replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g, function (m) {
      var dot = m.indexOf('.'), s = (parseFloat(m.replace(/,/g, '')) * Math.max(0, t)).toFixed(dot < 0 ? 0 : m.length - dot - 1);
      if (m.indexOf(',') > -1) s = s.replace(/^\d+/, function (n) { return n.replace(/\B(?=(\d{3})+$)/g, ','); });
      return /^0\d+$/.test(m) ? ('000000000' + s).slice(-m.length) : s;
    });
  }
  if (typeof module === 'object' && module.exports) module.exports = { decideTier: decideTier, graphemes: graphemes, splitUnits: splitUnits, progressOf: progressOf, mergeZones: mergeZones, within: within, damp: damp, quantize: quantize, formatCount: formatCount };
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ==== browser
  var win = window, doc = document, root = doc.documentElement, nav = navigator, query = location.search + location.hash, KEY = 'lilac-motion';
  function each(sel, fn) { Array.prototype.forEach.call(doc.querySelectorAll(sel), fn); }
  function css(el, k, v) { if (v === '') el.style.removeProperty(k); else el.style.setProperty(k, v); }
  function cls(el, c, v) { el.classList.toggle(c, v); }
  function mk(tag, c, parent) { var el = parent.appendChild(doc.createElement(tag)); el.className = c; return el; }
  function near(v, t) { return Math.abs(v - t) < 0.01 ? t : v; }
  var reduceQ = win.matchMedia('(prefers-reduced-motion: reduce)'), fineQ = win.matchMedia('(hover: hover) and (pointer: fine)');
  var stopped = false, tier = null, on = false, full = false, halted = false, subs = [], last = {};
  try { stopped = localStorage.getItem(KEY) === 'stopped'; } catch (e) { /* works without storage */ }
  // vh/vw are read only in measure(), after html.mo: an earlier read forces a style pass without .mo (reveals would fade out).
  var S = { y: 0, vy: 0, dir: 0, vh: 0, vw: 0, dt: 0, t: 0, max: 0 };
  function put(k, v, fn) { if (last[k] !== v) { last[k] = v; fn(v); } }
  function flag(el, c, v) { put(c, v, function () { cls(el, c, v); }); }

  // ---- frame loop: all reads, then all writes; rests when no task returns true and nothing moves
  var R = [], W = [], raf = 0, lastT = 0, lastY = null, poked = false, ring = [], frames = 0;
  function task(list, fn) { list.push(fn); wake(); return function () { var i = list.indexOf(fn); if (i > -1) list.splice(i, 1); }; }
  function wake() { if (!raf) raf = requestAnimationFrame(tick); }
  function tick(t) {
    raf = 0;
    var t0 = performance.now(), y = win.pageYOffset || 0, dt = lastT ? Math.min((t - lastT) / 1000, 0.1) : 1 / 60, i;
    var moved = lastY !== null && y !== lastY, more = moved || poked;
    S.vy = damp(S.vy, moved ? clamp((y - lastY) / dt, -6000, 6000) : 0, 12, dt);
    if (Math.abs(S.vy) < 4) S.vy = 0; else more = true;
    S.dir = S.vy > 0 ? 1 : S.vy < 0 ? -1 : 0;
    S.y = lastY = y; S.dt = dt; S.t = lastT = t; poked = false;
    for (i = 0; i < R.length; i++) if (R[i](S) === true) more = true;
    for (i = 0; i < W.length; i++) if (W[i](S) === true) more = true;
    ring[frames++ % 300] = performance.now() - t0;
    if (more) wake(); else lastT = 0;
  }
  function stats() {
    var n = Math.min(frames, 300), a = ring.slice(0, n).sort(function (p, q) { return p - q; }), sum = 0, i;
    for (i = 0; i < n; i++) sum += a[i];
    function r(v) { return n ? Math.round(v * 10) / 10 : 0; }
    return { frames: frames, avg: r(sum / n), p95: r(a[Math.ceil(n * 0.95) - 1]), max: r(a[n - 1]) };
  }

  // ---- page positions (offsetTop chain: no transforms)
  var boxes = [], darks = [], zones = [], railEl = null, railH = 0;
  function box(el, fx) { var b = { el: el, top: 0, left: 0, w: 0, h: 0, fx: fx }; boxes.push(b); return b; }
  function measure() {
    S.vh = win.innerHeight; S.vw = win.innerWidth; S.max = root.scrollHeight - S.vh;
    boxes.forEach(function (b) {
      b.top = b.left = 0;
      for (var n = b.el; n; n = n.offsetParent) { b.top += n.offsetTop; b.left += n.offsetLeft; }
      b.w = b.el.offsetWidth; b.h = b.el.offsetHeight;
    });
    // data-dark: the whole element, or its top N% (data-dark="50"). CSS may switch one off with --dark: 0 (the process stage when it is not pinned).
    zones = mergeZones(darks.map(function (b) {
      var part = parseFloat(b.el.getAttribute('data-dark'));
      return getComputedStyle(b.el).getPropertyValue('--dark').trim() === '0' ? null : [b.top, b.top + b.h * (part > 0 && part < 100 ? part / 100 : 1)];
    }));
    railH = railEl ? railEl.offsetHeight : 0;
    if (splits.some(function (el) { return el.offsetWidth !== el.__moSplit.w; })) resplit();
    wake();
  }

  // ---- header, floating CTA, home scene (every tier)
  function core() {
    var $ = function (s) { return doc.querySelector(s); }, header = $('#header'), menu = $('#menu'), hero = $('.hero'), rail = railEl = $('.rail'), fab = $('.floating-cta');
    var links = rail ? [].slice.call(rail.querySelectorAll('a[href^="#"]')) : [], hB = hero && box(hero);
    var headB = header && box(header), ctaB = $('.hero__cta') && box($('.hero__cta')), cB = $('#contact') && box($('#contact'));
    darks = [].map.call(doc.querySelectorAll('[data-dark]'), function (el) { return box(el); });
    var chB = links.map(function (a) { var el = doc.getElementById(a.getAttribute('href').slice(1)); return el && box(el); });
    // The form creates/replaces its start button later; leave contact.js and the form layout alone.
    var wizard = $('#contact-wizard');
    if (wizard && win.MutationObserver) new MutationObserver(function () {
      var start = wizard.querySelector('#wizard-start');
      if (!start || start.hasAttribute('data-mo-magnet')) return;
      start.setAttribute('data-mo-magnet', '');
      if (full && fineQ.matches) { pointerOn(); measure(); }
    }).observe(wizard, { childList: true, subtree: true });
    if (menu && win.MutationObserver) new MutationObserver(wake).observe(menu, { attributes: true, attributeFilter: ['class'] });
    var pivot = 0, previousY = 0, direction = 0, hidden = false, anchorUntil = 0;
    if (header) {
      var line = mk('span', 'mo-progress', header);
      line.setAttribute('aria-hidden', 'true');
      ['focusin', 'focusout'].forEach(function (type) { header.addEventListener(type, wake); });
      var anchor = function (ms) { anchorUntil = performance.now() + ms; hidden = false; wake(); };
      win.addEventListener('hashchange', function () { anchor(2500); });
      win.addEventListener('pageshow', function () { anchor(800); });
      doc.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[href]');
        if (a && a.hash && a.origin === location.origin && a.pathname === location.pathname && a.search === location.search) anchor(2500);
      });
    }
    task(W, function (s) {
      var y = s.y, i, cur = -1, hh = hB ? hB.h || 1 : 1;
      if (header) {
        flag(header, 'is-scrolled', y > 24);
        var keep = !on || y < 120 || (menu && menu.classList.contains('is-open')) || header.contains(doc.activeElement) || s.t < anchorUntil;
        if (s.t < anchorUntil && s.dir) anchorUntil = Math.max(anchorUntil, s.t + 400); // 滑らかなスクロールが続くあいだは、止まって0.4秒たつまで出し続ける
        if (keep) { hidden = false; pivot = y; direction = 0; }
        else {
          // 向きは、平滑化した速度（s.dir）ではなく、このコマの移動量で決める（急に向きが変わった最初のコマで、前の向きを引きずらない）。
          var dy = y - previousY, d = dy > 0 ? 1 : dy < 0 ? -1 : 0;
          if (d && d !== direction) { direction = d; pivot = previousY; }
          if (direction && Math.abs(y - pivot) >= 8) { hidden = direction > 0; pivot = y; }
        }
        previousY = y;
        flag(header, 'mo-hidden', hidden);
        put('prog', on ? (s.max > 0 ? clamp(y / s.max, 0, 1) : 0).toFixed(4) : '', function (v) { css(header, '--prog', v); });
      }
      // 固定ボタンは位置で毎コマ決める（IntersectionObserver の通知では、320×568 で飛び越すと古い状態が残った）。
      if (fab) flag(fab, 'is-hidden', !!(ctaB && ctaB.top + ctaB.h > y) || !!(cB && cB.top - y < s.vh && cB.top + cB.h > y));
      // 暗い場面（ヒーロー・導入帯・夜明けの帯の上半分・進め方の舞台・フッター）の中にいる間だけ、ヘッダーと章の目印は明るい色になる。
      if (header) flag(header, 'is-on-dark', !(menu && menu.classList.contains('is-open')) && within(zones, y, y + headB.h));
      if (rail) put('railDark', within(zones, y + (s.vh - railH) / 2, y + (s.vh + railH) / 2), function (v) { cls(rail, 'is-on-dark', v); });
      if (!hero) return s.t < anchorUntil;
      put('p', on ? clamp(y / hh, 0, 1).toFixed(3) : '', function (v) { css(hero, '--hero-p', v); });
      if (!rail) return s.t < anchorUntil;
      for (i = 0; i < chB.length; i++) if (chB[i] && chB[i].top - y < s.vh * 0.4) cur = i;
      flag(rail, 'is-visible', y > hh * 0.6 && cur >= 0);
      put('cur', cur, function (v) { links.forEach(function (a, n) { cls(a, 'is-current', n === v); }); });
      put('bloom', (s.max > 0 ? clamp(y / s.max, 0, 1) : 0).toFixed(3), function (v) { css(rail, '--bloom', v); });
      return s.t < anchorUntil;
    });
  }

  // ---- reveal
  var REVEAL = '[data-mo-reveal],.reveal,[data-mo-split],[data-mo-count]', io = null, clipped = [];
  // Known subpage components; prose stays quiet and nested containers do not reveal twice.
  var AUTO = '.section__head,.card,.work-card,.service-row,.price-card,.why-card,.profile > div,.prose > *,tbody > tr,.news-row,.frame';
  function autoOn() {
    if (!doc.body.hasAttribute('data-mo-auto')) return;
    var reading = doc.body.dataset.moAuto === 'reading';
    if (reading) each('main .prose.reveal', function (el) { el.classList.remove('reveal'); });
    each('main .reveal,main h1,main h2,main ' + AUTO.split(',').join(',main '), function (el) {
      if (el.hasAttribute('data-mo-reveal')) return;
      if (!/^H[12]$/.test(el.tagName) && el.parentElement.closest(REVEAL)) return;
      el.setAttribute('data-mo-reveal', reading ? 'fade' : 'rise');
    });
    if (reading) each('main .reveal,main [data-mo-reveal]', function (el) {
      el.setAttribute('data-mo-reveal', 'fade'); el.removeAttribute('data-d'); el.removeAttribute('data-mo-delay');
    });
    else each('main h1,main h2', function (el) { el.setAttribute('data-mo-split', 'phrases'); });
  }
  function show(el) { el.classList.add('mo-in', 'is-in'); if (el.__moCount) countGo(el.__moCount); }
  function revealOn() {
    if (!win.IntersectionObserver) return each(REVEAL, show);
    io = io || new IntersectionObserver(function (list) {
      list.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); show(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    each(REVEAL, function (el) {
      if (el.classList.contains('mo-in') || el.__moClip) return;
      if (/^(clip|petal)$/.test(el.dataset.moReveal)) clipped.push(el.__moClip = box(el, 1)); else io.observe(el);
    });
  }
  // IntersectionObserver counts the element's own clip-path (never visible when fully clipped): same rule on the cached box.
  task(W, function (s) {
    clipped = clipped.filter(function (b) {
      if (b.top + b.h * 0.12 > s.y + s.vh * 0.92 || b.top + b.h < s.y) return true;
      b.el.__moClip = null;
      show(b.el);
    });
  });
  doc.addEventListener('focusin', function (e) {
    for (var el = e.target; on && el && el.matches; el = el.parentElement) {
      if (el.matches(REVEAL)) { el.classList.add('mo-now'); show(el); }
    }
  });

  // ---- split text nodes (child elements and <wbr> stay). Lines stay where the unsplit text broke (br.mo-br, nowrap
  // elsewhere): boxed characters add break points at element edges ("</em>。") that text-wrap: balance takes.
  var splits = [], again = 0;
  function split(el, mode) {
    if (!el || el.__moSplit) return;
    var made = [], marks = [], us = [], jobs = [], label = el.textContent.replace(/\s+/g, ' ').trim();
    mode = mode === 'phrases' ? mode : 'chars';
    el.__moSplit = { label: el.getAttribute('aria-label'), made: made, mode: mode, w: el.offsetWidth };
    // Spans are built while the text is still unsplit, so every part is measured where it really sits; then swapped in.
    (function walk(node) {
      for (var c = node.firstChild, at, frag; c; c = c.nextSibling) {
        if (c.nodeType === 1 && !/^(wbr|br|svg|img|script|style)$/i.test(c.tagName) && !c.__moSplit) walk(c);
        if (c.nodeType !== 3 || !c.nodeValue.trim()) continue;
        at = 0;
        jobs.push([frag = doc.createDocumentFragment(), c]);
        splitUnits(c.nodeValue, 'chars').forEach(function (u) {
          if (typeof u === 'string') { at += u.length; return frag.appendChild(doc.createTextNode(u)); }
          var w = mk('span', 'mo-w', frag), s = null, last = null;
          w.setAttribute('aria-hidden', 'true');
          made.push(w);
          u.forEach(function (g) {
            var r = doc.createRange();
            r.setStart(c, at); r.setEnd(c, at += g.length);
            r = r.getClientRects()[0];
            r = r && [r.top + r.height / 2, r.height];
            // phrases: one part per unit, cut where the text itself breaks inside it (so that break can be kept)
            if (!s || mode === 'chars' || (r && last && r[0] - last[0] > last[1] / 2)) {
              css(s = mk('span', 'mo-u', w), '--i', String(us.length));
              us.push(s);
              marks.push(r);
            }
            s.textContent += g;
            last = r || last;
          });
        });
      }
    })(el);
    jobs.forEach(function (j) { j[1].parentNode.replaceChild(j[0], j[1]); });
    us.forEach(function (u, i) {
      var a = marks[i - 1], b = marks[i], gap = doc.createRange(), at = u.previousSibling ? u : u.parentNode, br;
      if (!a || !b || b[0] - a[0] < a[1] / 2) return;
      gap.setStartAfter(us[i - 1]); gap.setEndBefore(u);
      if (gap.cloneContents().querySelector('br') || blockOf(us[i - 1]) !== blockOf(u)) return;
      // at a unit's start, before its box (a box split over two lines cannot be masked)
      made.push(br = at.parentNode.insertBefore(doc.createElement('br'), at));
      br.className = 'mo-br';
    });
    cls(el, 'mo-lines', !!el.__moSplit.w);
    if (label) el.setAttribute('aria-label', label);
    splits.push(el);
    if (el === title) heroSync(el);
  }
  function blockOf(n) { do n = n.parentNode; while (!n.__moSplit && /^inline/.test(getComputedStyle(n).display)); return n; }
  function unsplit(el) {
    var st = el && el.__moSplit;
    if (!st) return;
    st.made.forEach(function (w) { if (w.parentNode) w.parentNode.replaceChild(doc.createTextNode(w.textContent), w); });
    el.normalize();
    cls(el, 'mo-lines', false);
    if (st.label === null) el.removeAttribute('aria-label'); else el.setAttribute('aria-label', st.label);
    el.__moSplit = null;
    splits = splits.filter(function (x) { return x !== el; });
  }
  function resplit() {
    clearTimeout(again);
    again = setTimeout(function () { splits.slice().forEach(function (el) { var mode = el.__moSplit.mode; unsplit(el); split(el, mode); }); }, 80);
  }

  // ---- progress: --p for a pinned chapter, --v for passing through the screen
  var progs = [];
  function progOn() {
    ['scrub', 'view'].forEach(function (kind) {
      each('[data-mo-' + kind + ']', function (el) {
        var key = '__mo_' + kind;
        if (!el[key]) progs.push(el[key] = { el: el, b: box(el, 1), key: key, v: kind === 'view' ? '--v' : '--p', last: -1 });
      });
    });
  }
  task(W, function (s) {
    progs.forEach(function (p) {
      var b = p.b, view = p.v === '--v', from = view ? b.top - s.vh : b.top, to = view ? b.top + b.h : b.top + b.h - s.vh;
      var v = s.y < from - s.vh ? 0 : s.y > to + s.vh ? 1 : progressOf(b.top, b.h, s.vh, s.y, view ? 'view' : 'pin');
      if (Math.abs(v - p.last) >= 0.001 || (v !== p.last && v % 1 === 0)) { p.last = v; css(p.el, p.v, v.toFixed(4)); }
    });
  });

  // ---- marquee: CSS moves it; in full, scroll speed sets the playback rate (backwards going up)
  var bands = [], rate = 1;
  function marqueeOn() {
    each('[data-mo-marquee]', function (el) {
      var track = el.querySelector('.mo-marquee__track'), copies = [], k, c;
      if (el.__moBand || !track) return;
      css(el, '--mo-mq', (parseFloat(el.dataset.moMarquee) || 30) + 's');
      for (k = Math.min(4, Math.ceil(el.clientWidth / Math.max(1, track.offsetWidth))) || 1; copies.length < k;) {
        c = copies[copies.length] = el.appendChild(track.cloneNode(true));
        [c].concat([].slice.call(c.querySelectorAll('[id]'))).forEach(function (x) { x.removeAttribute('id'); });
        c.setAttribute('aria-hidden', 'true');
        c.inert = true;
      }
      el.__moBand = { copies: copies };
      bands.push(el);
    });
  }
  task(W, function (s) {
    var r = Math.abs(s.vy) < 40 ? 1 : quantize((s.vy < 0 ? -1 : 1) * Math.min(4, 1 + Math.abs(s.vy) / 900), 0.5);
    if (!full || r === rate) return;
    rate = r;
    bands.forEach(function (el) {
      var st = el.__moBand;
      st.anims = st.anims || el.getAnimations({ subtree: true }).filter(function (a) { return a.animationName === 'mo-marquee'; });
      st.anims.forEach(function (a) { if (a.updatePlaybackRate) a.updatePlaybackRate(r); else a.playbackRate = r; });
    });
  });

  // ---- counting numbers (full only)
  var counts = [], running = [];
  function countOn() {
    each('[data-mo-count]', function (el) {
      var nodes = [], walker = doc.createTreeWalker(el, 4), n;
      while ((n = walker.nextNode())) if (/\d/.test(n.nodeValue)) nodes.push([n, n.nodeValue]);
      if (el.__moCount || !nodes.length) return;
      el.__moCount = { nodes: nodes, t0: 0, last: 0 };
      nodes.forEach(function (x) { x[0].nodeValue = formatCount(x[1], 0); });
      counts.push(el);
      if (el.classList.contains('mo-in')) countGo(el.__moCount);
    });
  }
  function countGo(c) { if (!c.t0) { c.t0 = -1; running.push(c); wake(); } }
  task(W, function (s) {
    running = running.filter(function (c) {
      if (c.t0 < 0) c.t0 = s.t;
      var k = Math.min(1, (s.t - c.t0) / 1400), e = 1 - Math.pow(1 - k, 3);
      if (k < 1 && s.t - c.last < 100) return true;
      c.last = s.t;
      c.nodes.forEach(function (x) { var v = formatCount(x[1], e); if (x[0].nodeValue !== v) x[0].nodeValue = v; });
      return k < 1;
    });
    return running.length > 0;
  });

  // ---- pointer effects (fine pointer, full only); pointermove only stores
  var P = { x: 0, y: 0, seen: false }, hovers = [], mags = [], cursor = null, C = {}, listening = false;
  function onMove(e) { if (e.pointerType !== 'touch') { P.x = e.clientX; P.y = e.clientY; P.over = e.target; P.seen = poked = true; wake(); } }
  function onOut(e) { if (!e.relatedTarget) { P.seen = false; poked = true; wake(); } }
  function listen(add) {
    var m = add ? 'addEventListener' : 'removeEventListener';
    win[m]('pointermove', onMove, { passive: true });
    doc[m]('pointerout', onOut, { passive: true });
    listening = add;
  }
  function pointerOn() {
    if (!listening) listen(true);
    mags = mags.filter(function (m) {
      if (m.el.isConnected) return true;
      boxes = boxes.filter(function (b) { return b !== m.b; });
      return false;
    });
    each('[data-mo-spot],[data-mo-tilt]', function (el) {
      if (el.__moHover) return;
      var h = el.__moHover = { el: el, spot: 'moSpot' in el.dataset, tilt: 'moTilt' in el.dataset && { el: el, x: 0, y: 0 } };
      h.enter = function () { var r = el.getBoundingClientRect(); h.l = r.left; h.t = r.top + win.pageYOffset; h.w = r.width || 1; h.h = r.height || 1; h.on = true; wake(); };
      h.leave = function () { h.on = false; wake(); };
      el.addEventListener('pointerenter', h.enter);
      el.addEventListener('pointerleave', h.leave);
      hovers.push(h);
    });
    each('[data-mo-magnet]', function (el) { if (!el.__moMag) mags.push(el.__moMag = { el: el, b: box(el, 1), x: 0, y: 0 }); });
    if (!cursor && doc.querySelector('[data-mo-cursor]')) {
      cursor = mk('div', 'mo-cursor', doc.body);
      cursor.setAttribute('aria-hidden', 'true');
      mk('span', 'mo-cursor__ring', cursor);
      mk('span', 'mo-cursor__label', cursor);
      C = {};
    }
  }
  function pointerOff() {
    if (listening) listen(false);
    if (cursor) cursor.remove();
    hovers.concat(mags).forEach(function (h) {
      if (h.enter) { h.el.removeEventListener('pointerenter', h.enter); h.el.removeEventListener('pointerleave', h.leave); }
      ['--mx', '--my', '--rx', '--ry', '--tx', '--ty'].forEach(function (k) { css(h.el, k, ''); });
      h.el.__moHover = h.el.__moMag = null;
    });
    boxes = boxes.filter(function (b) { return !mags.some(function (m) { return m.b === b; }); });
    cursor = null; hovers = []; mags = []; P.seen = false; C = {};
  }
  function capabilities() {
    if (full && fineQ.matches) pointerOn(); else pointerOff();
    measure();
    heroTier();
    wake();
  }
  function ease(o, gx, gy, lambda, dt, kx, ky, unit) {
    if (o.x === gx && o.y === gy) return false;
    o.x = near(damp(o.x, gx, lambda, dt), gx); o.y = near(damp(o.y, gy, lambda, dt), gy);
    css(o.el, kx, o.x.toFixed(2) + unit); css(o.el, ky, o.y.toFixed(2) + unit);
    return true;
  }
  task(W, function (s) {
    if (!listening) return;
    var more = false, t, label;
    hovers.forEach(function (h) {
      var mx = P.x - h.l, my = P.y + s.y - h.t;
      if (h.on && h.spot) { css(h.el, '--mx', mx.toFixed(1) + 'px'); css(h.el, '--my', my.toFixed(1) + 'px'); }
      if (h.tilt && ease(h.tilt, h.on ? -6 * clamp(my / h.h * 2 - 1, -1, 1) : 0, h.on ? 6 * clamp(mx / h.w * 2 - 1, -1, 1) : 0, 14, s.dt, '--rx', '--ry', 'deg')) more = true;
    });
    mags.forEach(function (m) {
      var b = m.b, dx = P.x - b.left - b.w / 2, dy = P.y + s.y - b.top - b.h / 2;
      var k = P.seen ? clamp(1 - Math.max(Math.abs(dx) - b.w / 2, Math.abs(dy) - b.h / 2) / 80, 0, 1) : 0;
      if (ease(m, clamp(dx * 0.3, -12, 12) * k, clamp(dy * 0.3, -12, 12) * k, 12, s.dt, '--tx', '--ty', 'px')) more = true;
    });
    if (!cursor) return more;
    cls(cursor, 'is-on', P.seen);
    if (!P.seen) return more;
    t = P.over.closest ? P.over.closest('a[href],button,[data-mo-cursor]') : null;
    label = t && t.closest('[data-mo-cursor]') ? t.closest('[data-mo-cursor]').dataset.moCursor : '';
    cls(cursor, 'is-link', !!t);
    cls(cursor, 'is-label', !!label);
    if (cursor.lastChild.textContent !== label) cursor.lastChild.textContent = label;
    if (!C.el) { C = { el: cursor, x: P.x, y: P.y }; css(cursor, '--x', P.x + 'px'); css(cursor, '--y', P.y + 'px'); }
    return ease(C, P.x, P.y, 18, s.dt, '--x', '--y', 'px') || more;
  });

  // ---- dawn motto: aria-hidden glyphs (attr()) move; the text stays, transparent (a <strong> may not take aria-label)
  function glyphs(el) {
    if (el.querySelector('.mo-g')) return;
    var g = graphemes(el.textContent), t = mk('span', 'mo-gt', el), o = mk('span', 'mo-g', el);
    while (el.firstChild !== t) t.appendChild(el.firstChild);
    o.setAttribute('aria-hidden', 'true');
    g.forEach(function (c, i) { var s = mk('i', '', o); s.setAttribute('data-c', c); css(s, '--i', '' + i); });
    css(el, '--n', '' + g.length);
    cls(el, 'mo-gx', true);
  }

  // ---- hero: intro cue, aurora pause, shader (R6, R7)
  var hero = doc.querySelector('.hero'), title = doc.getElementById('hero-title'), hb = hero && box(hero), goT = 0, done = 0, away = 0;
  var gl = null, cv, glOn, glDead, glReady, glAsked, gW, gH;
  function loaded() { return doc.body.classList.contains('is-loaded'); }
  function heroGo() {
    if (goT) return;
    goT = performance.now();
    cls(root, 'mo-hero-go', true);
    setTimeout(function () { done = 1; cls(root, 'mo-hero-done', true); wake(); }, 1800);
  }
  // re-split mid-intro: new glyphs go on where the old ones were (--mo-t); --mo-c = centre of the English line
  function heroSync(el) {
    var en = el.querySelector('.en'), us = en ? en.querySelectorAll('.mo-u') : [];
    if (us.length) css(en, '--mo-c', '' + (+us[0].style.getPropertyValue('--i') + (us.length - 1) / 2));
    if (goT) css(el, '--mo-t', Math.round(performance.now() - goT) + 'ms');
  }
  function glMode(v) { if (hero.getAttribute('data-gl') !== v) hero.setAttribute('data-gl', v); }
  function glKill(keep) {  // no keep (lost, failed, slow): CSS for this view
    if (gl) gl.destroy();
    if (cv) cv.remove();
    gl = cv = null;
    glOn = 0;
    glDead = glDead || !keep;
    glMode(on ? 'css' : 'off');
  }
  // after load + idle; full, fine pointer, 900px+; draws once the intro is done
  function glLoad() {
    glReady = 1;
    if (gl || glDead || !hero || !full || !fineQ.matches || S.vw < 900 || !win.WebGLRenderingContext) return;
    if (!win.LilacHeroGL) {
      if (!glAsked) { glAsked = doc.createElement('script'); glAsked.src = 'hero-gl.js?v=1'; glAsked.onload = glLoad; doc.head.appendChild(glAsked); }
      return;
    }
    if (!LilacHeroGL.supported()) return glKill();
    cv = hero.insertBefore(doc.createElement('canvas'), hero.firstChild);
    cv.className = 'hero__gl';
    cv.setAttribute('aria-hidden', 'true');
    gl = LilacHeroGL.start(cv, { onLost: glKill, onDegrade: function (q) { if (q === 'none') glKill(); } });
    if (gl.mode !== 'webgl') return glKill();
    gl.resize(gW = hb.w, gH = hb.h);
    wake();
  }
  task(W, function (s) {
    if (!gl) return;
    if (!done || away || doc.hidden) return gl.stop();
    gl.resume();
    if (hb.w !== gW || hb.h !== gH) gl.resize(gW = hb.w, gH = hb.h);
    gl.setPointer(P.seen ? (P.x - hb.left) / hb.w : 0.5, P.seen ? (P.y + s.y - hb.top) / hb.h : 0.5);
    gl.render(s.t / 1000, s.dt);
    if (gl && !glOn) { glOn = 1; glMode('on'); }  // fades in after its first picture
    return true;
  });
  function heroTier() {
    if (!hero) return;
    if (gl && (!full || !fineQ.matches || S.vw < 900)) glKill(1);
    if (!gl) glMode(on ? 'css' : 'off');
    if (full && glReady) glLoad();
  }

  // ---- effects on/off
  function fxOn() {
    revealOn();
    if (full) each('[data-mo-split]', function (el) { split(el, el.dataset.moSplit); });
    if (full) each('.dawn__word [data-mo-view]', glyphs);
    progOn();
    marqueeOn();
    if (full) countOn();
    if (full && fineQ.matches) pointerOn();
  }
  function fxOff() {
    if (io) io.disconnect();
    pointerOff();
    splits.slice().forEach(unsplit);
    clipped.forEach(function (b) { b.el.__moClip = null; });
    progs.forEach(function (p) { p.el[p.key] = null; css(p.el, p.v, ''); });
    bands.forEach(function (el) { el.__moBand.copies.forEach(function (c) { c.remove(); }); el.__moBand = null; css(el, '--mo-mq', ''); });
    counts.forEach(function (el) { el.__moCount.nodes.forEach(function (x) { x[0].nodeValue = x[1]; }); el.__moCount = null; });
    io = null; clipped = []; progs = []; bands = []; counts = []; running = []; rate = 1;
    boxes = boxes.filter(function (b) { return !b.fx; });
  }

  // ---- stop button (not when the OS asks for less motion, nor in off)
  var btn = null;
  function syncButton() {
    if (tier === 'off' || reduceQ.matches) return btn && btn.remove();
    if (!btn) {
      btn = doc.createElement('button');
      btn.type = 'button';
      btn.id = 'mo-toggle';
      btn.className = 'mo-toggle';
      btn.textContent = '動きを止める';
      btn.addEventListener('click', function () {
        stopped = !stopped;
        try { if (stopped) localStorage.setItem(KEY, 'stopped'); else localStorage.removeItem(KEY); } catch (e) { /* this page still stops */ }
        retier();
      });
    }
    if (!btn.isConnected) (doc.querySelector('.site-footer .footer-bottom .links') || doc.querySelector('.site-footer .footer-bottom') || doc.querySelector('.site-footer') || doc.body).appendChild(btn);
    btn.setAttribute('aria-pressed', String(stopped));
  }

  // ---- tier (follows the OS setting and the button without a reload)
  function retier() {
    var c = nav.connection || {}, prev = tier, t = decideTier({
      forced: halted ? 'reduced' : (/[?&#]mo=(\w+)/.exec(query) || [])[1], isStatic: /static/.test(query), io: 'IntersectionObserver' in win,
      reduced: reduceQ.matches, stopped: stopped, saveData: c.saveData === true, memory: nav.deviceMemory, cores: nav.hardwareConcurrency, lite: /[?&#]lite\b/.test(query)
    });
    if (t !== tier) {
      if (on) fxOff();
      tier = M.tier = t;
      on = t === 'full' || t === 'lite';
      full = t === 'full';
      root.setAttribute('data-mo', t);
      cls(root, 'mo', on);
      cls(root, 'mo-lite', t === 'lite');
      if (on) fxOn();
      measure();
      heroTier();
      if (prev) subs.slice().forEach(function (fn) { fn(t, prev); });
    }
    cls(root, 'mo-pre', false);  // the <head> mark: hero text hidden until now
    syncButton();
  }

  var M = win.LilacMotion = {
    tier: null,
    state: S,
    frame: { read: function (fn) { return task(R, fn); }, write: function (fn) { return task(W, fn); }, add: function (fn) { return task(W, fn); }, wake: wake },
    onTier: function (fn) { subs.push(fn); return function () { subs = subs.filter(function (x) { return x !== fn; }); }; },
    stats: stats,
    refresh: function () { if (on) fxOn(); measure(); },
    stop: function () { halted = true; retier(); },
    start: function () { halted = false; retier(); M.refresh(); },
    split: split,
    unsplit: unsplit
  };

  // ---- start
  autoOn();
  core();
  retier();
  if (hero) {
    // the intro: as the curtain rises (is-loaded), at once without a loader, at 4.8s at the latest
    if (loaded() || !doc.getElementById('loader')) heroGo();
    else {
      var lo = new MutationObserver(function () { if (loaded()) { lo.disconnect(); heroGo(); } });
      lo.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
      setTimeout(heroGo, Math.max(0, 4800 - performance.now()));
    }
    if (win.IntersectionObserver) new IntersectionObserver(function (l) {
      away = !l[l.length - 1].isIntersecting;
      cls(hero, 'mo-away', away);  // pauses the CSS aurora
      if (gl) { if (away) gl.stop(); wake(); }
    }).observe(hero);
    doc.addEventListener('visibilitychange', function () { if (gl) { if (doc.hidden) gl.stop(); wake(); } });
    var idle = function () { (win.requestIdleCallback || function (f) { setTimeout(f, 200); })(glLoad, { timeout: 2000 }); };
    if (doc.readyState === 'complete') idle(); else win.addEventListener('load', idle);
  }
  win.addEventListener('scroll', wake, { passive: true });
  ['resize', 'load', 'pageshow'].forEach(function (type) { win.addEventListener(type, capabilities); });
  if (doc.fonts) { doc.fonts.ready.then(function () { measure(); resplit(); }); doc.fonts.addEventListener('loadingdone', resplit); }
  if (win.ResizeObserver) {
    var ro = new ResizeObserver(function () { measure(); });
    ro.observe(doc.body);
    if (doc.getElementById('header')) ro.observe(doc.getElementById('header'));
  }
  if (fineQ.addEventListener) fineQ.addEventListener('change', capabilities); else fineQ.addListener(capabilities);
  if (nav.connection && nav.connection.addEventListener) nav.connection.addEventListener('change', retier);
  if (reduceQ.addEventListener) reduceQ.addEventListener('change', retier); else reduceQ.addListener(retier);
})();
