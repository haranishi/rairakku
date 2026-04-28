// =========================================================
// ライラック — minimal interactions
// =========================================================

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
