// =========================================================
// ライラック — minimal interactions
// =========================================================

// ---------------------------------------------------------
// 0. 3D Loader (canvas flipbook + CSS3D sway)
//    - public/frame/frame_0001.jpg 〜 frame_0096.jpg を 12fps で再生
//    - <canvas> に毎フレーム描画 + CSS で perspective + rotateY/X 揺れ
//    - reduced-motion / 読込失敗 / タイムアウト時は静止画フォールバック
//    - スキップボタン / Esc で即終了、保険タイマーあり
// ---------------------------------------------------------
(() => {
  const loader = document.getElementById('loader');
  if (!loader) return;

  const canvas = document.getElementById('loader-canvas');
  const skipBtn = document.getElementById('loader-skip');

  const FRAME_COUNT       = 96;
  const FRAME_RATE        = 12;
  const FRAME_PATH        = './public/frame/frame_';
  const PRELOAD_TIMEOUT_MS = 4000;   // この秒数で読み終わらなければ fallback
  const PLAYBACK_MS       = (FRAME_COUNT / FRAME_RATE) * 1000;
  const FAILSAFE_MS       = PLAYBACK_MS + 4000;
  const FALLBACK_HOLD_MS  = 1200;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    document.body.classList.add('is-loaded');
    setTimeout(() => loader.remove(), 900);
  };

  const useFallback = (holdMs = FALLBACK_HOLD_MS) => {
    loader.classList.add('is-fallback');
    setTimeout(finish, holdMs);
  };

  if (!canvas || prefersReduced) {
    useFallback(prefersReduced ? 400 : FALLBACK_HOLD_MS);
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
      img.src = `${FRAME_PATH}${pad(i + 1)}.jpg`;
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

      // Minimal validation (HTML5 will also handle required fields)
      if (!name || !email || !message) {
        form.reportValidity();
        return;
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
    });
  }
})();
