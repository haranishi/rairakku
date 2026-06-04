// =========================================================
// ライラック — interactions v6 (REQ-dark-immersive-v6)
//   GSAP / Lenis 依存なし。IntersectionObserver + rAF のみ。
// =========================================================

// ---------------------------------------------------------
// 0. Loader (軽量テキスト演出 / 1.2s)
//    - 再訪(7日) / ?skip-loader / bot は即終了
//    - スキップボタン / Esc で即終了、保険タイマーあり
// ---------------------------------------------------------
(() => {
  const loader = document.getElementById('loader');
  if (!loader) return;

  const skipBtn = document.getElementById('loader-skip');

  const DURATION_MS   = 1200;
  const FAILSAFE_MS   = 4000;
  const STORAGE_KEY   = 'lilac-loader-shown';
  const REVISIT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const url = new URL(window.location.href);
  const forceSkip = url.searchParams.has('skip-loader') || /bot|crawler|spider|crawling/i.test(navigator.userAgent || '');

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    document.body.classList.add('is-loaded');
    try { localStorage.setItem(STORAGE_KEY, String(Date.now())); } catch (_) {}
    setTimeout(() => loader.remove(), 700);
  };

  // 再訪 / 強制スキップ / reduced-motion は即終了
  try {
    const last = parseInt(localStorage.getItem(STORAGE_KEY) || '0', 10);
    if (forceSkip || prefersReduced || (last && (Date.now() - last < REVISIT_TTL_MS))) {
      finish();
      return;
    }
  } catch (_) {
    if (forceSkip || prefersReduced) { finish(); return; }
  }

  const failsafe = setTimeout(finish, FAILSAFE_MS);

  if (skipBtn) {
    skipBtn.addEventListener('click', () => { clearTimeout(failsafe); finish(); });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !finished) { clearTimeout(failsafe); finish(); }
  }, { once: true });

  setTimeout(() => { clearTimeout(failsafe); finish(); }, DURATION_MS);
})();

// ---------------------------------------------------------
// 1. Smooth scroll offset / Reveal / Contact form
// ---------------------------------------------------------
(() => {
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
      target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    });
  });

  // Reveal-on-scroll for sections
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

  // Contact form: mailto (FR-007)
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

      const to = 'owner@example.com';
      const href = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.location.href = href;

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

// ---------------------------------------------------------
// 2. Hamburger / Menu Overlay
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

  overlay.querySelectorAll('[data-menu-link]').forEach((a) => {
    a.addEventListener('click', () => close(false));
  });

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
// 3. Floating CTA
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
// 4. Modal close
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
// 5. Motion toggle + Perf guard
// ---------------------------------------------------------
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia('(pointer: fine)').matches;
  const isMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;

  const lilacMotion = {
    state: { motion: 'on', perf: 'default', reduced, fine, isMobile },
    isOff() { return reduced || document.body.getAttribute('data-motion') === 'off'; },
  };
  window.__lilacMotion = lilacMotion;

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

  // Perf guard: 低スペック端末は lite モード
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
// 6. Stagger reveal (.reveal-3d — v6はフェードのみ)
// ---------------------------------------------------------
(() => {
  if (window.__lilacMotion?.state?.reduced) return;
  if (!('IntersectionObserver' in window)) return;

  const targets = document.querySelectorAll('.reveal-3d');
  if (!targets.length) return;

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
// 7. Scroll progress + Section dots
// ---------------------------------------------------------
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

// ---------------------------------------------------------
// 8. Section background transition (data-bg / FR-004)
//    GSAP不要: ビューポート中央を跨いだセクションの色を body に反映
// ---------------------------------------------------------
(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const sections = document.querySelectorAll('[data-bg]');
  if (!sections.length) return;

  const root = document.documentElement;
  const set = (key) => {
    const color = getComputedStyle(root).getPropertyValue(`--bg-${key}`).trim();
    if (color) document.body.style.setProperty('--bg-current', color);
  };

  let pending = false;
  const update = () => {
    const mid = window.scrollY + window.innerHeight * 0.45;
    let current = sections[0];
    sections.forEach((sec) => {
      if (sec.offsetTop <= mid) current = sec;
    });
    set(current.getAttribute('data-bg'));
    pending = false;
  };

  window.addEventListener('scroll', () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(update);
  }, { passive: true });
  window.addEventListener('load', update);
  update();
})();

// ---------------------------------------------------------
// 9. Magnetic buttons ([data-magnetic])
// ---------------------------------------------------------
(() => {
  const m = window.__lilacMotion;
  if (m?.state?.reduced || !m?.state?.fine) return;

  const magnets = document.querySelectorAll('[data-magnetic]');
  magnets.forEach((el) => {
    let raf = null;
    let cx = 0, cy = 0, max = 0; // hover開始時の中心/範囲をキャッシュ(リフロー排除)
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

// ---------------------------------------------------------
// 10. Reveal 安全ネット
//     リビールが発火しなくても、画面内要素が透明のまま固まらないよう保証
// ---------------------------------------------------------
(() => {
  const VISIBLE = [
    ['.reveal', 'is-visible'],
    ['.reveal-3d', 'is-3d-visible'],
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
// 11. Hero WebGL boot (v6 — ダーク背景上の主役)
//   - body.is-loaded 後に webgl/hero.js を動的 import (LCP保護)
//   - reduced-motion / WebGL非対応 / モーションオフ は静的グラデのまま
//   - モーショントグルと連動して pause/resume
// =========================================================
(() => {
  const canvas = document.getElementById('hero-webgl');
  if (!canvas) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return;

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
        handle = initHeroWebGL({
          canvas,
          reducedMotion: false,
          colors: {
            lilac400: cssVar('--c-lilac-400', '#b987c8'),
            lilac600: cssVar('--lilac-glow', '#c79ad6'),
            cream: cssVar('--c-lilac-700', '#e6d2ee'),
          },
        });
        window.__lilacWebGL = handle;
      })
      .catch(() => {
        canvas.classList.add('is-webgl-failed');
        document.body.setAttribute('data-webgl', 'fallback');
      });
  };

  // body.is-loaded を待ってから起動 (ローダー終了 → Hero へ接続)
  const waitForLoaded = () => {
    if (document.body.classList.contains('is-loaded')) {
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
    // 保険: 最大5秒で強制起動
    setTimeout(() => { mo.disconnect(); boot(); }, 5000);
  };
  waitForLoaded();

  // モーショントグルと連動
  const motionObserver = new MutationObserver(() => {
    const off = document.body.getAttribute('data-motion') === 'off';
    if (off) {
      handle && handle.pause();
    } else if (handle) {
      handle.resume();
    } else {
      boot();
    }
  });
  motionObserver.observe(document.body, { attributes: true, attributeFilter: ['data-motion'] });
})();
