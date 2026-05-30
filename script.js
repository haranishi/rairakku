// =========================================================
// ライラック — minimal interactions
// =========================================================

// ---------------------------------------------------------
// 0. 3D Loader (canvas flipbook + CSS3D sway)
//    - public/frame/frame_0001.jpg 〜 frame_0096.jpg から1枚おきに読み込み、16fpsで短く再生
//    - <canvas> に毎フレーム描画 + CSS で perspective + rotateY/X 揺れ
//    - reduced-motion / 読込失敗 / タイムアウト時は静止画フォールバック
//    - スキップボタン / Esc で即終了、保険タイマーあり
// ---------------------------------------------------------
(() => {
  const loader = document.getElementById('loader');
  if (!loader) return;

  const canvas = document.getElementById('loader-canvas');
  const skipBtn = document.getElementById('loader-skip');

  const FRAME_TOTAL       = 96;
  const FRAME_STEP        = 2;
  const FRAME_COUNT       = Math.ceil(FRAME_TOTAL / FRAME_STEP);
  const FRAME_RATE        = 20;
  const FRAME_PATH        = './public/frame/frame_';
  const PRELOAD_TIMEOUT_MS = 2000;
  const PLAYBACK_MS       = (FRAME_COUNT / FRAME_RATE) * 1000;
  const FAILSAFE_MS       = PLAYBACK_MS + 1500;
  const FALLBACK_HOLD_MS  = 800;
  const REVISIT_TTL_MS    = 7 * 24 * 60 * 60 * 1000;
  const STORAGE_KEY       = 'lilac-loader-shown';

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const url = new URL(window.location.href);
  const forceSkip = url.searchParams.has('skip-loader') || /bot|crawler|spider|crawling/i.test(navigator.userAgent || '');

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    document.body.classList.add('is-loaded');
    try {
      localStorage.setItem(STORAGE_KEY, String(Date.now()));
    } catch (_) {}
    setTimeout(() => loader.remove(), 600);
  };

  const useFallback = (holdMs = FALLBACK_HOLD_MS) => {
    loader.classList.add('is-fallback');
    setTimeout(finish, holdMs);
  };

  // 2回目以降の訪問 / ?skip-loader=1 / クローラーは即終了
  try {
    const last = parseInt(localStorage.getItem(STORAGE_KEY) || '0', 10);
    if (forceSkip || (last && (Date.now() - last < REVISIT_TTL_MS))) {
      finish();
      return;
    }
  } catch (_) {
    if (forceSkip) { finish(); return; }
  }

  if (!canvas || prefersReduced) {
    useFallback(prefersReduced ? 300 : FALLBACK_HOLD_MS);
    return;
  }

  // ---- preload ----
  const pad = (n) => String(n).padStart(4, '0');
  const frames = new Array(FRAME_COUNT);
  let loaded = 0;
  let preloadFailed = false;

  const preloadDone = new Promise((resolve) => {
    const onOne = () => {
      loaded += 1;
      if (loaded >= FRAME_COUNT) resolve(true);
    };
    for (let i = 0; i < FRAME_COUNT; i += 1) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = onOne;
      img.onerror = () => { preloadFailed = true; onOne(); };
      img.src = `${FRAME_PATH}${pad((i * FRAME_STEP) + 1)}.jpg`;
      frames[i] = img;
    }
    setTimeout(() => resolve(false), PRELOAD_TIMEOUT_MS);
  });

  // 保険: 何があっても閉じる
  const failsafe = setTimeout(finish, FAILSAFE_MS + PRELOAD_TIMEOUT_MS);

  // スキップ系
  if (skipBtn) {
    skipBtn.addEventListener('click', () => { clearTimeout(failsafe); finish(); });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !finished) { clearTimeout(failsafe); finish(); }
  }, { once: true });

  // ---- playback ----
  preloadDone.then((ok) => {
    if (finished) return;
    if (!ok || preloadFailed || !frames[0]?.complete) {
      useFallback();
      return;
    }
    const ctx = canvas.getContext('2d');
    loader.classList.add('is-playing');

    const start = performance.now();
    const draw = (t) => {
      if (finished) return;
      const elapsed = t - start;
      const idx = Math.min(FRAME_COUNT - 1, Math.floor((elapsed / 1000) * FRAME_RATE));
      const img = frames[idx];
      if (img && img.complete) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      if (elapsed < PLAYBACK_MS) {
        requestAnimationFrame(draw);
      } else {
        clearTimeout(failsafe);
        finish();
      }
    };
    requestAnimationFrame(draw);
  });
})();

(() => {
  // 1. Smooth scroll offset for sticky header (browsers handle smooth, this just adjusts hash jumps)
  const header = document.querySelector('.site-header');
  const headerH = () => (header ? header.offsetHeight : 0);

  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('href');
      if (!id || id === '#') return;
      const target = document.querySelector(id);
      if (!target) return;
      e.preventDefault();
      const y = target.getBoundingClientRect().top + window.scrollY - headerH() + 1;
      window.scrollTo({ top: y, behavior: 'smooth' });
      // Move keyboard focus to the section for a11y
      target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    });
  });

  // 2. Reveal-on-scroll for sections (lightweight)
  const reveal = (el) => el.classList.add('is-visible');
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            reveal(entry.target);
            io.unobserve(entry.target);
          }
        });
      }, { rootMargin: '-10% 0px -10% 0px', threshold: 0.05 })
    : null;

  document.querySelectorAll('.section, .hero').forEach((el) => {
    el.classList.add('reveal');
    if (io) io.observe(el);
    else reveal(el);
  });

  // 3. Contact form: open mail client as a fallback (mail backend pending)
  const form = document.getElementById('contact-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const data = new FormData(form);
      const name = (data.get('name') || '').toString().trim();
      const email = (data.get('email') || '').toString().trim();
      const category = (data.get('category') || 'other').toString();
      const message = (data.get('message') || '').toString().trim();

      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const submitButton = form.querySelector('button[type="submit"]');
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.classList.add('is-loading');
      }

      const categoryLabel = ({
        site: 'Webサイトについて',
        app: 'アプリについて',
        sns: 'SNS運用について',
        other: 'その他',
      })[category] || 'その他';

      const subject = `【お問い合わせ】${categoryLabel}（${name}様）`;
      const body =
`お名前: ${name}
メール: ${email}
ご相談内容: ${categoryLabel}

${message}

---
このメールはライラック Webサイトのお問い合わせフォームから送信されました。`;

      // 送信先メールアドレスは別途差し替え（現状は未設定のため、本人宛 or 仮の placeholder）
      const to = ''; // ← 後で差し替え
      const href = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.location.href = href;

      // 送信完了モーダルを開く
      const modal = document.getElementById('contact-modal');
      if (modal) {
        modal.setAttribute('aria-hidden', 'false');
        const focusable = modal.querySelector('button, [href]');
        focusable && focusable.focus({ preventScroll: true });
      }

      if (submitButton) {
        setTimeout(() => {
          submitButton.disabled = false;
          submitButton.classList.remove('is-loading');
        }, 1600);
      }
    });
  }
})();

// =========================================================
// v2 Redesign Interactions
// =========================================================

const __prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const __pointerFine = window.matchMedia('(pointer: fine)').matches;

// ---------------------------------------------------------
// 4. Hamburger / Menu Overlay (FR-007)
// ---------------------------------------------------------
(() => {
  const btn = document.getElementById('hamburger');
  const overlay = document.getElementById('menu-overlay');
  if (!btn || !overlay) return;

  const open = () => {
    document.body.setAttribute('data-menu', 'open');
    btn.setAttribute('aria-expanded', 'true');
    overlay.setAttribute('aria-hidden', 'false');
    const firstLink = overlay.querySelector('a');
    firstLink && firstLink.focus({ preventScroll: true });
  };

  const close = (returnFocus = true) => {
    document.body.removeAttribute('data-menu');
    btn.setAttribute('aria-expanded', 'false');
    overlay.setAttribute('aria-hidden', 'true');
    if (returnFocus) btn.focus({ preventScroll: true });
  };

  btn.addEventListener('click', () => {
    const isOpen = document.body.getAttribute('data-menu') === 'open';
    isOpen ? close() : open();
  });

  // メニュー内リンククリックで閉じる
  overlay.querySelectorAll('[data-menu-link]').forEach((a) => {
    a.addEventListener('click', () => close(false));
  });

  // Esc で閉じる
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.getAttribute('data-menu') === 'open') {
      e.stopPropagation();
      close();
    }
  });

  // 簡易フォーカストラップ
  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusables = overlay.querySelectorAll('a, button');
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
})();

// ---------------------------------------------------------
// 5. Floating CTA (FR-006)
// ---------------------------------------------------------
(() => {
  const cta = document.getElementById('floating-cta');
  if (!cta) return;

  const contact = document.getElementById('contact');
  let contactVisible = false;
  let ticking = false;

  if (contact && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(([entry]) => {
      contactVisible = entry.isIntersecting;
      update();
    }, { threshold: 0.05 });
    io.observe(contact);
  }

  const update = () => {
    const scrolled = window.scrollY;
    const total = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = total > 0 ? scrolled / total : 0;
    const shouldShow = ratio > 0.18 && !contactVisible;
    cta.classList.toggle('is-visible', shouldShow);
    cta.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
  };

  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { update(); ticking = false; });
  }, { passive: true });

  update();
})();

// ---------------------------------------------------------
// 6. Modal close (FR-010 complement)
// ---------------------------------------------------------
(() => {
  const modal = document.getElementById('contact-modal');
  if (!modal) return;

  const close = () => modal.setAttribute('aria-hidden', 'true');

  modal.querySelectorAll('[data-modal-close]').forEach((el) => {
    el.addEventListener('click', close);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.getAttribute('aria-hidden') === 'false') close();
  });
})();

// ---------------------------------------------------------
// 7. Hero ornaments parallax (FR-002 / FR-003)
// ---------------------------------------------------------
(() => {
  if (__prefersReducedMotion || !__pointerFine) return;

  const hero = document.querySelector('.hero');
  const ornaments = document.querySelectorAll('.hero__ornaments .ornament[data-parallax]');
  if (!hero || !ornaments.length) return;

  let inView = true;
  let pending = false;
  let mx = 0, my = 0;

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; });
    io.observe(hero);
  }

  // v5.1 FR-002: rect は hover開始/リサイズ時のみ取得し、pointermove毎のリフローを排除
  let rect = hero.getBoundingClientRect();
  const refreshRect = () => { rect = hero.getBoundingClientRect(); };
  hero.addEventListener('pointerenter', refreshRect);
  window.addEventListener('resize', refreshRect, { passive: true });

  hero.addEventListener('pointermove', (e) => {
    mx = (e.clientX - rect.left) / rect.width - 0.5;
    my = (e.clientY - rect.top) / rect.height - 0.5;
    if (pending || !inView) return;
    pending = true;
    requestAnimationFrame(() => {
      ornaments.forEach((el) => {
        const k = parseFloat(el.getAttribute('data-parallax')) || 0.4;
        const tx = -mx * 24 * k;
        const ty = -my * 24 * k;
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      });
      pending = false;
    });
  }, { passive: true });

  hero.addEventListener('pointerleave', () => {
    ornaments.forEach((el) => { el.style.transform = ''; });
  });
})();

// =========================================================
// v3 — 3D Animation Layer (REQ-3d-animations.md)
// =========================================================

(() => {
  // ---- shared state ----
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia('(pointer: fine)').matches;
  const isMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;

  const lilacMotion = {
    state: { motion: 'on', perf: 'default', reduced, fine, isMobile },
    isOff() { return reduced || document.body.getAttribute('data-motion') === 'off'; },
  };
  window.__lilacMotion = lilacMotion;

  // ---- Motion toggle (FR-010) ----
  const toggle = document.getElementById('motion-toggle');
  const STORAGE_KEY = 'lilac-motion';

  const applyMotionState = (off) => {
    if (off) {
      document.body.setAttribute('data-motion', 'off');
      toggle && toggle.setAttribute('aria-pressed', 'true');
      toggle && toggle.setAttribute('aria-label', '動きを再開する');
      toggle && toggle.setAttribute('title', '動きをオンにする');
    } else {
      document.body.removeAttribute('data-motion');
      toggle && toggle.setAttribute('aria-pressed', 'false');
      toggle && toggle.setAttribute('aria-label', '動きを停止する');
      toggle && toggle.setAttribute('title', '動きをオフにする');
    }
    lilacMotion.state.motion = off ? 'off' : 'on';
  };

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'off') applyMotionState(true);
  } catch (_) {}

  if (toggle) {
    toggle.addEventListener('click', () => {
      const off = document.body.getAttribute('data-motion') !== 'off';
      applyMotionState(off);
      try { localStorage.setItem(STORAGE_KEY, off ? 'off' : 'on'); } catch (_) {}
    });
  }

  // ---- Perf guard (FR-011) ----
  const lowCore = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency < 4;
  const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory < 4;
  if (lowCore || lowMem) {
    document.body.setAttribute('data-perf', 'lite');
    lilacMotion.state.perf = 'lite';
  }

  // Auto FPS sample (first 30 frames)
  if (!reduced && lilacMotion.state.perf !== 'lite') {
    let frames = 0, samples = 0, last = performance.now();
    const tick = (t) => {
      const dt = t - last;
      last = t;
      if (dt > 0) { samples += 1000 / dt; frames++; }
      if (frames < 30) requestAnimationFrame(tick);
      else {
        const avg = samples / frames;
        if (avg < 40) {
          document.body.setAttribute('data-perf', 'lite');
          lilacMotion.state.perf = 'lite';
        }
      }
    };
    requestAnimationFrame(tick);
  }
})();

// ---------------------------------------------------------
// 8. 3D Scroll Reveal (FR-003)
// ---------------------------------------------------------
(() => {
  if (window.__lilacMotion?.state?.reduced) return;
  if (!('IntersectionObserver' in window)) return;

  const targets = document.querySelectorAll('.reveal-3d');
  if (!targets.length) return;

  // group stagger by parent
  const groupCounter = new WeakMap();

  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      const parent = el.parentElement;
      let idx = 0;
      if (parent) {
        idx = Array.prototype.indexOf.call(parent.children, el);
      }
      el.style.transitionDelay = `${Math.min(idx * 80, 400)}ms`;
      el.classList.add('is-3d-visible');
      io.unobserve(el);
    });
  }, { rootMargin: '-8% 0px -10% 0px', threshold: 0.08 });

  targets.forEach((el) => io.observe(el));
})();

// ---------------------------------------------------------
// 9. Section 3D Flip-in (FR-005)
// ---------------------------------------------------------
(() => {
  if (window.__lilacMotion?.state?.reduced) return;
  if (!('IntersectionObserver' in window)) return;

  const sections = document.querySelectorAll('.section--3d-flip');
  if (!sections.length) return;

  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-flipped-in');
        io.unobserve(entry.target);
      }
    });
  }, { rootMargin: '-10% 0px -8% 0px', threshold: 0.12 });

  sections.forEach((s) => io.observe(s));
})();

// ---------------------------------------------------------
// 10. Hero 3D layered parallax + depth camera (FR-002 / FR-009)
// ---------------------------------------------------------
(() => {
  const m = window.__lilacMotion;
  if (m?.state?.reduced) return;

  const hero = document.querySelector('.hero--3d');
  if (!hero) return;

  const layers = hero.querySelectorAll('.layer-3d[data-depth], .ornament[data-depth]');
  if (!layers.length) return;

  let mx = 0, my = 0, scrollY = 0;
  let pending = false;
  let inView = true;
  const isMobile = m?.state?.isMobile;

  const apply = () => {
    layers.forEach((el) => {
      const depth = parseFloat(el.getAttribute('data-depth')) || 0;
      const k = depth / 100;
      // pointer parallax (skip on mobile/touch)
      const px = isMobile ? 0 : -mx * 28 * k;
      const py = isMobile ? 0 : -my * 28 * k;
      // depth camera scroll
      const sy = -scrollY * (0.15 + Math.abs(k) * 0.25);
      el.style.transform = `translate3d(${px}px, ${py + sy}px, ${depth}px)`;
    });
    pending = false;
  };

  const schedule = () => {
    if (pending || !inView) return;
    pending = true;
    requestAnimationFrame(apply);
  };

  if (!isMobile) {
    // v5.1 FR-002: rect は hover開始/リサイズ時のみ取得(pointermove毎のリフロー排除)
    let rect = hero.getBoundingClientRect();
    const refreshRect = () => { rect = hero.getBoundingClientRect(); };
    hero.addEventListener('pointerenter', refreshRect);
    window.addEventListener('resize', refreshRect, { passive: true });

    hero.addEventListener('pointermove', (e) => {
      mx = (e.clientX - rect.left) / rect.width - 0.5;
      my = (e.clientY - rect.top) / rect.height - 0.5;
      schedule();
    }, { passive: true });

    hero.addEventListener('pointerleave', () => {
      mx = 0; my = 0; schedule();
    });
  }

  window.addEventListener('scroll', () => {
    scrollY = window.scrollY;
    schedule();
  }, { passive: true });

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; });
    io.observe(hero);
  }

  apply();
})();

// ---------------------------------------------------------
// 11. 3D Card Tilt + Glare (FR-004)
// ---------------------------------------------------------
(() => {
  const m = window.__lilacMotion;
  if (m?.state?.reduced || !m?.state?.fine) return;

  const cards = document.querySelectorAll('.card-3d');
  if (!cards.length) return;

  const MAX = 8;

  cards.forEach((card) => {
    // inject glare layer
    let glare = card.querySelector('.card-glare');
    if (!glare) {
      glare = document.createElement('span');
      glare.className = 'card-glare';
      glare.setAttribute('aria-hidden', 'true');
      card.appendChild(glare);
    }

    let rafId = null;
    let rect = null; // v5.1 FR-002: hover開始時にキャッシュ(pointermove毎のリフロー排除)

    const onMove = (e) => {
      if (!rect) return;
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        card.style.transform = `perspective(900px) rotateX(${-y * MAX}deg) rotateY(${x * MAX}deg) translateZ(8px)`;
        card.style.boxShadow = `${-x * 24}px ${-y * 24 + 16}px 36px rgba(90, 56, 104, .18)`;
        glare.style.setProperty('--mx', `${(x + 0.5) * 100}%`);
        glare.style.setProperty('--my', `${(y + 0.5) * 100}%`);
      });
    };

    const enter = () => {
      rect = card.getBoundingClientRect();
      card.style.willChange = 'transform';
      card.classList.add('is-tilting');
    };

    const reset = () => {
      if (rafId) cancelAnimationFrame(rafId);
      card.style.transform = '';
      card.style.boxShadow = '';
      card.style.willChange = ''; // v5.1: 合成レイヤを溜め込まない
      card.classList.remove('is-tilting');
    };

    card.addEventListener('pointerenter', enter);
    card.addEventListener('pointermove', onMove);
    card.addEventListener('pointerleave', reset);
  });
})();

// ---------------------------------------------------------
// 12. Ambient 3D particles (FR-006)
// ---------------------------------------------------------
(() => {
  const m = window.__lilacMotion;
  if (m?.state?.reduced) return;

  const field = document.getElementById('ambient-3d');
  if (!field) return;

  const isMobile = m?.state?.isMobile;
  const isLite = () => document.body.getAttribute('data-perf') === 'lite';
  const MAX_ACTIVE = () => (isMobile || isLite()) ? 4 : 8;

  const TYPES = [
    { cls: 'petal', svg: '<svg width="22" height="22" viewBox="0 0 60 60"><g fill="currentColor"><circle cx="30" cy="14" r="9"/><circle cx="30" cy="46" r="9"/><circle cx="14" cy="30" r="9"/><circle cx="46" cy="30" r="9"/><circle cx="30" cy="30" r="6" fill="#fff"/></g></svg>' },
    { cls: 'leaf',  svg: '<svg width="20" height="20" viewBox="0 0 50 50"><path fill="currentColor" d="M25 4C10 10 4 28 12 44 28 38 42 22 38 6 32 4 28 4 25 4Z"/></svg>' },
    { cls: 'dot',   svg: '<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="currentColor"/></svg>' },
    { cls: 'ring',  svg: '<svg width="18" height="18" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/></svg>' },
  ];

  let active = 0;

  const spawn = () => {
    if (document.body.getAttribute('data-motion') === 'off') return;
    if (active >= MAX_ACTIVE()) return;

    const type = TYPES[Math.floor(Math.random() * TYPES.length)];
    const el = document.createElement('div');
    el.className = `ambient-3d__particle ambient-3d__particle--${type.cls}`;
    el.innerHTML = type.svg;

    const fromLeft = Math.random() < 0.5;
    const startY = Math.random() * 90 + 5;
    const endY = startY + (Math.random() * 30 - 15);
    const depth = Math.random() * 450 - 300;
    const duration = 8000 + Math.random() * 6000;
    const scale = 1 + (depth / 300);
    const blur = isLite() || isMobile ? 0 : Math.max(0, -depth / 60);

    el.style.top = `${startY}vh`;
    el.style.left = fromLeft ? '-10vw' : '110vw';
    el.style.transform = `translate3d(0, 0, ${depth}px) scale(${Math.max(0.4, scale)}) rotate(0deg)`;
    el.style.filter = blur ? `blur(${blur}px)` : '';
    el.style.transition = `transform ${duration}ms linear, opacity 1.2s ease`;

    field.appendChild(el);
    active++;

    requestAnimationFrame(() => {
      el.classList.add('is-on');
      const dx = (fromLeft ? 120 : -120) * (window.innerWidth / 100);
      const dy = (endY - startY) * (window.innerHeight / 100);
      el.style.transform = `translate3d(${dx}px, ${dy}px, ${depth}px) scale(${Math.max(0.4, scale)}) rotate(${Math.random() * 720 - 360}deg)`;
    });

    setTimeout(() => {
      el.classList.remove('is-on');
      setTimeout(() => { el.remove(); active--; }, 1400);
    }, duration - 1200);
  };

  // initial pop
  setTimeout(spawn, 800);
  setTimeout(spawn, 2400);

  // interval
  setInterval(spawn, isMobile ? 4500 : 2800);
})();

// ---------------------------------------------------------
// 13. Cursor 3D Glow (FR-008)
// ---------------------------------------------------------
(() => {
  const m = window.__lilacMotion;
  if (m?.state?.reduced || !m?.state?.fine) return;

  const glow = document.getElementById('cursor-glow');
  if (!glow) return;

  let x = -9999, y = -9999, pending = false;

  const apply = () => {
    glow.style.transform = `translate3d(${x - 160}px, ${y - 160}px, 0)`;
    pending = false;
  };

  document.addEventListener('mousemove', (e) => {
    x = e.clientX; y = e.clientY;
    if (!glow.classList.contains('is-active')) glow.classList.add('is-active');
    if (pending) return;
    pending = true;
    requestAnimationFrame(apply);
  }, { passive: true });

  document.addEventListener('mouseleave', () => glow.classList.remove('is-active'));
})();

// =========================================================
// v4 — Pro-grade redesign (REQ-pro-grade-redesign.md)
// =========================================================

// 14. Theme toggle (FR-002)
(() => {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const root = document.documentElement;
  const STORE = 'lilac-theme';

  const apply = (pref) => {
    let theme = pref;
    if (pref === 'auto') {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-theme-pref', pref);
    btn.setAttribute('aria-pressed', String(theme === 'dark'));
    btn.setAttribute('aria-label', theme === 'dark' ? 'ライトモードに切替' : 'ダークモードに切替');
  };

  const stored = (() => { try { return localStorage.getItem(STORE) || 'auto'; } catch (_) { return 'auto'; } })();
  apply(stored);

  btn.addEventListener('click', () => {
    const cur = root.getAttribute('data-theme') || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    apply(next);
    try { localStorage.setItem(STORE, next); } catch (_) {}
  });

  // Follow OS changes only when pref is 'auto'
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener?.('change', () => {
    if ((root.getAttribute('data-theme-pref') || 'auto') === 'auto') apply('auto');
  });
})();

// 15. Lenis smooth scroll + GSAP ScrollTrigger boot (FR-011, FR-012)
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
  if (reduced) return;

  // v5.1 FR-004: スムーススクロール(Lenis)はホイール入力との間に遅延を生み
  // 「スクロールが遅い・もたつく」原因になるため既定でOFF=ネイティブスクロール。
  // なめらかな慣性を再度試したい場合は下を true に戻す。
  const ENABLE_SMOOTH_SCROLL = false;
  const lowCore = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency < 4;
  const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory < 4;
  const liteDevice = document.body.getAttribute('data-perf') === 'lite' || lowCore || lowMem;

  const boot = () => {
    if (typeof window.gsap === 'undefined' || typeof window.ScrollTrigger === 'undefined') return false;
    gsap.registerPlugin(ScrollTrigger);

    if (ENABLE_SMOOTH_SCROLL && typeof window.Lenis !== 'undefined' && !isMobile && !liteDevice) {
      const lenis = new Lenis({
        // v5.1 FR-004: "なめらか寄り"を保ちつつ追従を素直に (duration 1.1→1.0)
        duration: 1.0,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        smoothTouch: false,
        wheelMultiplier: 1.0,
      });
      window.__lilacLenis = lenis;

      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((time) => lenis.raf(time * 1000));
      gsap.ticker.lagSmoothing(0);
    }

    // Trigger v4 features after libs are ready
    document.dispatchEvent(new Event('lilac:v4-ready'));

    // v5.1 Fix1: レイアウト確定後にトリガ位置を再計算する。
    // Lenis除去で失われた再計算を復活させ、背景色ズレ/pin飛び/遅延出現を解消。
    const refreshST = () => { try { ScrollTrigger.refresh(); } catch (_) {} };
    window.__lilacRefreshST = refreshST;
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refreshST);
    window.addEventListener('load', refreshST);
    // 画像/split分解/WebGL初期化が落ち着いた頃にも一度
    setTimeout(refreshST, 1200);
    return true;
  };

  if (!boot()) {
    document.dispatchEvent(new Event('lilac:v4-ready'));
  }
})();

// 16. Scroll progress + Section dots (FR-009)
(() => {
  const bar = document.querySelector('#scroll-progress span');
  const dots = document.querySelectorAll('#section-dots a[data-dot]');
  if (!bar && !dots.length) return;

  const sections = ['main', 'services', 'works', 'process', 'about', 'contact']
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  let pending = false;
  const update = () => {
    const h = document.documentElement.scrollHeight - window.innerHeight;
    const p = h > 0 ? window.scrollY / h : 0;
    if (bar) bar.style.width = `${Math.max(0, Math.min(1, p)) * 100}%`;

    if (dots.length && sections.length) {
      const mid = window.scrollY + window.innerHeight * 0.4;
      let active = sections[0];
      for (const s of sections) {
        if (s.offsetTop <= mid) active = s;
      }
      const activeId = active?.id;
      dots.forEach((d) => {
        const target = d.getAttribute('href')?.replace('#', '');
        d.classList.toggle('is-active', target === activeId || (target === 'main' && activeId === 'main' && window.scrollY < window.innerHeight * 0.6));
      });
    }
    pending = false;
  };
  window.addEventListener('scroll', () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(update);
  }, { passive: true });
  update();
})();

// 17. Section background color transition (FR-003)
(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ready = () => {
    if (typeof window.gsap === 'undefined' || typeof window.ScrollTrigger === 'undefined') return false;
    const root = document.documentElement;
    const get = (n) => getComputedStyle(root).getPropertyValue(n).trim();

    const sections = document.querySelectorAll('[data-bg]');
    sections.forEach((sec) => {
      const key = sec.getAttribute('data-bg');
      ScrollTrigger.create({
        trigger: sec,
        start: 'top 40%',
        end: 'bottom 40%',
        onEnter: () => set(key),
        onEnterBack: () => set(key),
      });
    });

    function set(key) {
      const color = get(`--bg-${key}`) || get('--bg-cream');
      document.body.style.setProperty('--bg-current', color);
    }
    return true;
  };
  document.addEventListener('lilac:v4-ready', () => ready());
  ready();
})();

// 18. Custom cursor + Magnetic (FR-004, FR-013)
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia('(pointer: fine)').matches;
  if (reduced || !fine) return;

  const cursor = document.getElementById('cursor');
  if (!cursor) return;
  const dot = cursor.querySelector('.cursor__dot');
  const ring = cursor.querySelector('.cursor__ring');
  const label = cursor.querySelector('.cursor__label');

  document.documentElement.classList.add('has-cursor');

  let mx = -100, my = -100;
  let rx = -100, ry = -100;
  let dx = -100, dy = -100;
  const ease = 0.18;

  const move = (e) => {
    mx = e.clientX; my = e.clientY;
    cursor.classList.add('is-active');
  };
  window.addEventListener('mousemove', move, { passive: true });
  window.addEventListener('mousedown', () => cursor.classList.add('is-down'));
  window.addEventListener('mouseup', () => cursor.classList.remove('is-down'));
  window.addEventListener('mouseleave', () => cursor.classList.remove('is-active'));

  const tick = () => {
    dx = mx; dy = my;
    rx += (mx - rx) * ease;
    ry += (my - ry) * ease;
    if (dot) dot.style.transform = `translate(${dx}px, ${dy}px)`;
    if (ring) ring.style.transform = `translate(${rx}px, ${ry}px)`;
    requestAnimationFrame(tick);
  };
  tick();

  // Hover cursor for interactive elements
  const hoverSel = 'a, button, [data-magnetic], [data-cursor-label], input, textarea, select, summary';
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest(hoverSel);
    if (!t) return;
    cursor.classList.add('is-hover');
    const txt = t.getAttribute('data-cursor-label') || '';
    if (label) label.textContent = txt;
  });
  document.addEventListener('pointerout', (e) => {
    const t = e.target.closest(hoverSel);
    if (!t) return;
    cursor.classList.remove('is-hover');
    if (label) label.textContent = '';
  });

  // Magnetic effect for [data-magnetic]
  const magnets = document.querySelectorAll('[data-magnetic]');
  magnets.forEach((el) => {
    let raf = null;
    let cx = 0, cy = 0, max = 0; // v5.1 FR-002: hover開始時の中心/範囲をキャッシュ
    const onEnter = () => {
      const rect = el.getBoundingClientRect();
      cx = rect.left + rect.width / 2;
      cy = rect.top + rect.height / 2;
      max = Math.max(rect.width, rect.height) * 0.9;
    };
    const onMove = (e) => {
      if (!max) return;
      const dx = (e.clientX - cx);
      const dy = (e.clientY - cy);
      if (Math.hypot(dx, dy) > max) return;
      const k = 0.3;
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.transform = `translate3d(${dx * k}px, ${dy * k}px, 0)`;
      });
    };
    const onLeave = () => {
      if (raf) cancelAnimationFrame(raf);
      el.style.transform = '';
    };
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
  });
})();

// 19. Scroll story (char split + reveal) (FR-006)
(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // v5.1: 行<span>や<br>などの内部構造を保ったまま、テキストノードだけを
  // 1文字ずつ .split-char に分解する。見出しが「1文字ずつ縦積み」になる不具合を防ぐ。
  const split = (el) => {
    if (el.__split) return;
    el.__split = true;
    el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
    const counter = { n: 0 };
    const walk = (parent) => {
      [...parent.childNodes].forEach((node) => {
        if (node.nodeType === 3) {
          // HTMLインデント由来の改行/連続空白を畳んでトリム（先頭ズレ防止）
          const text = node.textContent.replace(/\s+/g, ' ').trim();
          if (!text) { parent.removeChild(node); return; }
          const frag = document.createDocumentFragment();
          [...text].forEach((ch) => {
            const span = document.createElement('span');
            span.className = 'split-char';
            span.textContent = ch;
            span.style.transitionDelay = `${Math.min(counter.n * 24, 600)}ms`;
            counter.n += 1;
            frag.appendChild(span);
          });
          parent.replaceChild(frag, node);
        } else if (node.nodeType === 1 && node.tagName !== 'BR') {
          walk(node);
        }
      });
    };
    walk(el);
  };

  const targets = document.querySelectorAll('.section__title--display, .section__lead');
  if (!targets.length) return;

  targets.forEach((t) => split(t));
  // v5.1 Fix1: 文字分解でレイアウトが変わるためトリガ位置を再計算
  if (window.__lilacRefreshST) requestAnimationFrame(() => window.__lilacRefreshST());

  const revealAll = (el) => el.querySelectorAll('.split-char').forEach((c) => c.classList.add('is-in'));

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((ent) => {
        if (!ent.isIntersecting) return;
        revealAll(ent.target);
        io.unobserve(ent.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.15 });
    targets.forEach((t) => io.observe(t));

    // v5.1 Fix4: リビールが何らかの理由で発火しなくても、文字が透明のまま
    // 固まって「見えない」状態を防ぐ安全策。一定時間後に未表示分を強制表示。
    setTimeout(() => {
      targets.forEach((t) => {
        const rect = t.getBoundingClientRect();
        // すでに画面内/上方にある要素は確実に表示
        if (rect.top < window.innerHeight * 1.2) { revealAll(t); io.unobserve(t); }
      });
    }, 2500);
  } else {
    targets.forEach((t) => revealAll(t));
  }
})();

// 20. Works horizontal scroll (FR-005)
//   v5.1: pin+横スクロールが不安定（カード欠け・空白・帯）だったため既定OFF。
//   通常の3カラムグリッド(.work-grid auto-fit)で安定表示する。
//   再度試す場合は下を true に。
(() => {
  const ENABLE_HORIZONTAL_WORKS = false;
  if (!ENABLE_HORIZONTAL_WORKS) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.matchMedia('(max-width: 900px)').matches) return;

  const apply = () => {
    if (typeof window.gsap === 'undefined' || typeof window.ScrollTrigger === 'undefined') return false;
    const works = document.querySelector('.section.works');
    const track = works?.querySelector('.work-grid--v2');
    if (!works || !track) return true;

    works.classList.add('is-horizontal');

    requestAnimationFrame(() => {
      const distance = () => track.scrollWidth - window.innerWidth + 80;
      if (distance() <= 0) return;

      gsap.to(track, {
        x: () => -distance(),
        ease: 'none',
        scrollTrigger: {
          trigger: works,
          start: 'top top',
          end: () => `+=${distance()}`,
          pin: true,
          scrub: 0.6,
          anticipatePin: 1,
          invalidateOnRefresh: true,
        },
      });
    });
    return true;
  };

  document.addEventListener('lilac:v4-ready', apply);
  apply();
})();

// ---------------------------------------------------------
// 21. v5.1 Fix4: リビール安全ネット
//   reveal / reveal-3d / section--3d-flip が万一発火しなくても、
//   画面内に入っている要素は隠れたまま(透明/ブラー)固まらないよう保証。
//   画面外(下方)の要素は通常どおりスクロールで演出させる。
// ---------------------------------------------------------
(() => {
  const VISIBLE = [
    ['.reveal', 'is-visible'],
    ['.reveal-3d', 'is-3d-visible'],
    ['.section--3d-flip', 'is-flipped-in'],
  ];
  const rescue = () => {
    VISIBLE.forEach(([sel, cls]) => {
      document.querySelectorAll(`${sel}:not(.${cls})`).forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < window.innerHeight * 1.1 && rect.bottom > 0) el.classList.add(cls);
      });
    });
  };
  window.addEventListener('load', () => setTimeout(rescue, 1500));
  setTimeout(rescue, 3000);
})();

// =========================================================
// v5 — Hero WebGL boot (REQ-webgl-immersive-v5.md)
//   - body.is-loaded 後に webgl/hero.js を動的 import (FR-007: LCP保護)
//   - reduced-motion / WebGL非対応 / モーションオフ は起動せず静止画 (FR-006)
//   - モーショントグルと連動して pause/resume
// =========================================================
(() => {
  const canvas = document.getElementById('hero-webgl');
  if (!canvas) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return; // FR-006: 静止画のまま

  let handle = null;
  let booted = false;

  const cssVar = (name, fallback) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  };

  const boot = () => {
    if (booted) return;
    if (document.body.getAttribute('data-motion') === 'off') return;
    booted = true;

    import('./webgl/hero.js')
      .then(({ default: initHeroWebGL }) => {
        // Lenis が立ち上がっていれば連携 (なければ window scroll)
        const lenis = window.__lilacLenis || null;
        handle = initHeroWebGL({
          canvas,
          lenis,
          reducedMotion: false,
          colors: {
            lilac400: cssVar('--c-lilac-400', '#b987c8'),
            lilac600: cssVar('--c-lilac-600', '#7d4f8e'),
            cream: cssVar('--c-cream', '#fff8ec'),
          },
        });
        window.__lilacWebGL = handle;
        // v5.1 Fix1: canvas サイズ確定後にトリガ位置を再計算
        if (window.__lilacRefreshST) window.__lilacRefreshST();
      })
      .catch(() => {
        // import 失敗 → 静止画フォールバック (FR-006 / FR-007)
        canvas.classList.add('is-webgl-failed');
        document.body.setAttribute('data-webgl', 'fallback');
      });
  };

  // body.is-loaded を待ってから起動 (ローダー終了 → Hero へ接続, FR-004)
  const waitForLoaded = () => {
    if (document.body.classList.contains('is-loaded')) {
      // ローダー fade-out(0.6s) とクロスさせるため軽く遅延
      setTimeout(boot, 200);
      return;
    }
    const mo = new MutationObserver(() => {
      if (document.body.classList.contains('is-loaded')) {
        mo.disconnect();
        setTimeout(boot, 200);
      }
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    // 保険: 最大8秒で強制起動
    setTimeout(() => { mo.disconnect(); boot(); }, 8000);
  };
  waitForLoaded();

  // モーショントグルと連動 (data-motion 属性の変化を監視)
  const motionObserver = new MutationObserver(() => {
    const off = document.body.getAttribute('data-motion') === 'off';
    if (off) {
      handle && handle.pause();
    } else if (handle) {
      handle.resume();
    } else {
      boot(); // オフのまま読み込んでいなければここで起動
    }
  });
  motionObserver.observe(document.body, { attributes: true, attributeFilter: ['data-motion'] });
})();
