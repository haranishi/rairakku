(() => {
  'use strict';
  const draft = document.getElementById('draft-form');
  const quick = document.getElementById('contact-quick');
  const data = window.LilacContactData;
  if (!draft || !quick || !data) return;

  const steps = Array.from(draft.querySelectorAll('fieldset'));
  const fields = draft.elements;
  const status = document.getElementById('quick-draft-note');
  const lengthError = document.getElementById('draft-length-error');
  document.getElementById('draft-notes-max').textContent = data.contactFields.notes.max.toLocaleString('ja-JP');
  const radios = Array.from(draft.querySelectorAll('[name="site"]'));

  for (const [index, label] of data.questions.industry.options.entries()) {
    fields.industry.add(new Option(label, String(index)));
  }

  const resumeRow = document.getElementById('draft-resume-row');
  const noteText = status.textContent;
  function showStep(index) {
    steps.forEach((step, i) => { step.hidden = i !== index; });
    // 1画面目に戻ったとき、選び済みなら「次へ」を出す(同じ選択肢をもう一度押さなくてよい)。
    resumeRow.hidden = !radios.some(radio => radio.checked);
    steps[index].querySelector('legend').focus();
  }
  document.getElementById('draft-resume').addEventListener('click', () => showStep(1));

  // Arrow keys explore the radio group. Space, Enter or a tap confirms the choice.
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
      // 矢印キーで選んだだけでも「次へ」で進めるようにする。
      resumeRow.hidden = false;
    });
  });
  document.getElementById('draft-next').addEventListener('click', () => showStep(2));
  steps.forEach((step, index) => {
    step.querySelector('[data-back]')?.addEventListener('click', () => showStep(index - 1));
  });

  const messages = { industry: '業種を選んでください。', service: '商品・サービスを入力してください。' };
  // 「example.com」のように https:// を省いた入力は補う。相談フォームと同じ決まりで確かめる。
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
    // 商品・サービスは1行入力。自動で入れた4行と区切りだけを取り除く。
    const remaining = quick.elements.notes.value.replace(
      /^【無料のホームページ案の申し込み】\n作りたいもの：[^\n]*\n実現したいこと：[^\n]*\n商品・サービス：[^\n]*(?:\n\n)?/m, '');
    const notes = remaining ? block + '\n\n' + remaining : block;
    lengthError.hidden = notes.length <= data.contactFields.notes.max;
    if (!lengthError.hidden) {
      lengthError.querySelector('a').focus();
      return;
    }

    // 受け付け済みの画面は消さない(受付番号が残り、二重の申し込みを防ぐ)。送り直しは本人がボタンを押してから。
    if (!document.getElementById('quick-done').hidden) {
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
    // 相談フォームに先に書いた内容は、空欄で上書きしない。URLは行を足す。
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
  // 質問欄が使えるときだけ、代わりのリンクを隠す(JavaScript が無い・読み込めないときはリンクが残る)。
  document.getElementById('draft-fallback').hidden = true;
  draft.hidden = false;
})();
