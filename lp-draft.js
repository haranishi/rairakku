(() => {
  'use strict';
  const draft = document.getElementById('draft-form');
  const quick = document.getElementById('contact-quick');
  const data = window.LilacContactData;
  if (!quick || !data) return;

  const MARKER = '【無料のホームページ案の申し込み】';
  const status = document.getElementById('quick-draft-note');
  const done = document.getElementById('quick-done');
  const noteText = status ? status.textContent : '';

  // /lp-b 互換（4ステップの無料作成フォームがあるページ）
  if (draft) {
    const steps = Array.from(draft.querySelectorAll('fieldset'));
    const fields = draft.elements;
    const lengthError = document.getElementById('draft-length-error');
    document.getElementById('draft-notes-max').textContent = data.contactFields.notes.max.toLocaleString('ja-JP');
    const radios = Array.from(draft.querySelectorAll('[name="site"]'));

    for (const [index, label] of data.questions.industry.options.entries()) {
      fields.industry.add(new Option(label, String(index)));
    }

    const resumeRow = document.getElementById('draft-resume-row');
    function showStep(index) {
      steps.forEach((step, i) => { step.hidden = i !== index; });
      resumeRow.hidden = !radios.some(radio => radio.checked);
      steps[index].querySelector('legend').focus();
    }
    document.getElementById('draft-resume').addEventListener('click', () => showStep(1));

    radios.forEach((radio, index) => {
      radio.addEventListener('click', () => showStep(1));
      radio.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          radio.click();
          return;
        }
        const offset = { ArrowUp: -1, ArrowLeft: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (!offset) return;
        event.preventDefault();
        const next = radios[(index + offset + radios.length) % radios.length];
        next.checked = true;
        next.focus();
        resumeRow.hidden = false;
      });
    });
    document.getElementById('draft-next').addEventListener('click', () => showStep(2));
    steps.forEach((step, index) => {
      step.querySelector('[data-back]')?.addEventListener('click', () => showStep(index - 1));
    });

    const messages = { industry: '業種を選んでください。', service: '商品・サービスを入力してください。' };
    function link() {
      const raw = fields.links.value.trim();
      const value = raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw) && /^[^\s@/]+\.[^\s]+$/.test(raw) ? 'https://' + raw : raw;
      const check = data.validateContactFields({ name: '', email: '', company: '', links: value, notes: '', url: '', phone: '', area: '', referral: '' }, true, 'quick');
      return { value: check.value.links, error: check.errors.links ? 'URLは https:// から始まる形で、1つだけ入力してください。' : '' };
    }
    function validate(field) {
      const message = field.name === 'links' ? link().error : field.value.trim() ? '' : messages[field.name];
      document.getElementById(field.id + '-error').textContent = message;
      if (message) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
      return !message;
    }
    draft.addEventListener('input', event => {
      if (event.target.hasAttribute('aria-invalid')) validate(event.target);
    });

    function prefill(name, value) {
      const field = quick.elements[name];
      field.value = value;
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
    }

    draft.addEventListener('submit', event => {
      event.preventDefault();
      if (steps[2].hidden || quick.hasAttribute('aria-busy')) return;
      const invalid = [fields.industry, fields.service, fields.links].filter(field => !validate(field));
      if (invalid.length) {
        invalid[0].focus();
        return;
      }
      const site = radios.find(radio => radio.checked);
      if (!site) { showStep(0); return; }
      const goals = new FormData(draft).getAll('goal');
      const block = [
        '【無料のホームページ案の申し込み】',
        '作りたいもの：' + site.labels[0].textContent.trim(),
        '実現したいこと：' + (goals.join('、') || '未選択'),
        '商品・サービス：' + fields.service.value.trim(),
      ].join('\n');
      const remaining = quick.elements.notes.value.replace(
        /^【無料のホームページ案の申し込み】\n作りたいもの：[^\n]*\n実現したいこと：[^\n]*\n商品・サービス：[^\n]*(?:\n\n)?/m, '');
      const notes = remaining ? block + '\n\n' + remaining : block;
      lengthError.hidden = notes.length <= data.contactFields.notes.max;
      if (!lengthError.hidden) {
        lengthError.querySelector('a').focus();
        return;
      }
      if (done && !done.hidden) {
        status.textContent = 'すでに受け付けています。別の内容を送るときは「新しい相談を入力する」を押してから、もう一度お進みください。';
        status.classList.add('is-sent');
        status.hidden = false;
        status.scrollIntoView({ behavior: 'instant', block: 'start' });
        document.getElementById('quick-reset').focus({ preventScroll: true });
        return;
      }
      document.getElementById('wizard-exit')?.click();
      status.textContent = noteText;
      status.classList.remove('is-sent');
      prefill('industry', fields.industry.value);
      prefill('deliverable', site.value);
      if (fields.company.value.trim()) prefill('company', fields.company.value.trim());
      const url = link().value;
      if (url) {
        const lines = quick.elements.links.value.split('\n').map(line => line.trim()).filter(Boolean);
        if (!lines.includes(url)) lines.push(url);
        prefill('links', lines.join('\n'));
      }
      prefill('notes', notes);
      status.hidden = false;
      status.scrollIntoView({ behavior: 'instant', block: 'start' });
      quick.elements.name.focus({ preventScroll: true });
    });

    quick.addEventListener('reset', () => { status.hidden = true; status.classList.remove('is-sent'); });
    document.getElementById('draft-fallback').hidden = true;
    draft.hidden = false;
    return;
  }

  // 新LP（/lp）: 「ホームページ案を無料で作る」(#draft) と「相談だけする」(#contact) をご相談内容の先頭行で区別する（R5）。
  const MARKER_RE = /^【無料のホームページ案の申し込み】(?:\r?\n)?/;
  const notes = quick.elements.notes;
  const count = document.getElementById('quick-notes-count');
  const contact = document.getElementById('contact');
  const extra = quick.querySelector('.lpa-form-extra');
  const maxNotes = data.contactFields.notes.max;

  function syncCount() {
    if (!count || !notes) return;
    count.textContent = notes.value.length + ' / ' + maxNotes + '文字';
    count.classList.toggle('is-over-limit', notes.value.length > maxNotes);
  }

  function focusContact(scroll) {
    if (scroll && contact) contact.scrollIntoView({ behavior: 'instant', block: 'start' });
    if (done && !done.hidden) {
      const reset = document.getElementById('quick-reset');
      if (reset) reset.focus({ preventScroll: true });
      return;
    }
    // タッチ端末は、入力欄へ移すと画面キーボードがすぐ開いて画面の半分を隠す。見出しへ移し、入力は本人が欄を押したときに始める
    // （Turnstile の読み込みもそのとき始まる）。マウス・キーボードの端末は、お名前の欄へ移す。
    const title = document.getElementById('contact-title');
    if (window.matchMedia('(pointer: coarse)').matches && title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      return;
    }
    if (quick.elements.name) quick.elements.name.focus({ preventScroll: true });
  }

  function activateDraft(scroll) {
    if (done && !done.hidden) {
      if (status) {
        status.textContent = 'すでに受け付けています。別の内容を送るときは「新しい相談を入力する」を押してから、もう一度お進みください。';
        status.classList.add('is-sent');
        status.hidden = false;
      }
      focusContact(scroll);
      return;
    }
    if (notes && !MARKER_RE.test(notes.value)) {
      // 先に書いた文章は残したまま、先頭に見出し行を足す（空欄なら見出し行だけ）。この行で「案の申し込み」と判定される。
      notes.value = MARKER + '\n' + notes.value.replace(/^\s+/, '');
      syncCount();
    }
    if (status) {
      status.textContent = noteText;
      status.classList.remove('is-sent');
      status.hidden = false;
    }
    if (scroll) focusContact(true);
  }

  function activateConsult(scroll) {
    if (notes && MARKER_RE.test(notes.value)) {
      notes.value = notes.value.replace(MARKER_RE, '');
      syncCount();
    }
    if (status) {
      status.hidden = true;
      status.classList.remove('is-sent');
    }
    if (scroll) focusContact(true);
  }

  document.addEventListener('click', event => {
    // Cmd/Ctrl/Shift/Alt・中ボタンのクリックは、ブラウザ本来の動き（別タブで開くなど）に任せる
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[data-lead], a[href="#draft"], a[href="#contact"]');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    const lead = link.dataset.lead || (href === '#draft' ? 'draft' : href === '#contact' ? 'consult' : '');
    if (lead !== 'draft' && lead !== 'consult') return;
    event.preventDefault();
    const targetHash = lead === 'draft' ? '#draft' : '#contact';
    if (location.hash !== targetHash) history.replaceState(null, '', targetHash);
    if (lead === 'draft') activateDraft(true);
    else activateConsult(true);
  });

  window.addEventListener('hashchange', () => {
    if (location.hash === '#draft') activateDraft(true);
    else if (location.hash === '#contact') activateConsult(false);
  });

  quick.addEventListener('reset', () => {
    if (status) {
      status.hidden = true;
      status.classList.remove('is-sent');
    }
  });

  // 畳んだ任意欄の中に検証エラーがあれば自動で開いてフォーカスを移す。
  quick.addEventListener('submit', () => {
    if (!extra || extra.open) return;
    const invalid = extra.querySelector('[aria-invalid="true"]');
    if (invalid) {
      extra.open = true;
      invalid.focus();
    }
  });

  if (location.hash === '#draft') activateDraft(false);
})();
