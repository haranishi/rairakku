/* /start form: same runtime, challenge, consent and receipt contract as contact-quick.js. */
(function () {
  'use strict';
  var form = document.getElementById('contact-quick'), data = window.LilacContactData;
  if (!form || !data) return;
  var keys = ['industry', 'name', 'email', 'notes', 'consent'];
  var labels = { industry: '業種', name: 'お名前', email: 'メールアドレス', notes: 'ひとこと', consent: '同意' };
  var localReady = false, cloudReady = false, cloudConfig = {}, checking = false, sending = false, finished = false;
  var started = false, validationShown = false, focused = false, requestId = null;
  var challengeToken = '', challengeId = null, challengeLoading = null, challengeGeneration = 0, mounting = false;
  var loopback = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  function node(id) { return document.getElementById('quick-' + id); }
  var submit = node('submit'), status = node('status'), error = node('error');
  var idleLabel = submit.textContent;
  var needs = Array.from(document.querySelectorAll('[data-need-id]'));
  function needLabel(button) { return button.querySelector('span:last-child').textContent; }
  function renderNeeds() {
    var selected = needs.filter(function (button) { return button.getAttribute('aria-pressed') === 'true'; });
    var chips = document.getElementById('start-selected-chips');
    chips.replaceChildren();
    selected.forEach(function (button) { var chip = document.createElement('li'); chip.textContent = needLabel(button); chips.append(chip); });
    document.getElementById('start-selected').hidden = selected.length === 0;
  }
  needs.forEach(function (button) {
    button.addEventListener('click', function () {
      if (sending || finished) return;
      var selected = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(selected)); requestId = null; renderNeeds();
      if (selected && window.LilacMetrics) window.LilacMetrics.track('need_select', { need_id: button.dataset.needId, need_kind: button.dataset.needKind });
      if (validationShown) showErrors(read());
    });
  });
  function track(name) { if (window.LilacMetrics) window.LilacMetrics.track(name); }
  function ready() { return localReady || cloudReady; }
  function updateButton() {
    var waiting = cloudReady && !challengeToken;
    submit.disabled = checking || sending || !ready() || waiting;
    // 待機理由はボタンで伝え、補足は読み上げ用に結ぶ。
    if (!sending && !finished) {
      submit.textContent = waiting
        ? !node('challenge-retry').hidden ? '安全確認をやり直してください' : focused ? '安全確認中…' : '入力を始めると押せます'
        : idleLabel;
    }
    node('hint').hidden = !waiting;
    if (waiting) submit.setAttribute('aria-describedby', 'quick-hint'); else submit.removeAttribute('aria-describedby');
  }
  function removeChallenge() {
    challengeGeneration++;
    if (challengeId !== null && window.turnstile) window.turnstile.remove(challengeId);
    challengeId = null; challengeToken = ''; mounting = false;
    node('challenge-status').classList.remove('sr-only'); node('challenge-retry').hidden = true;
  }
  function loadChallenge() {
    if (window.turnstile) return Promise.resolve();
    if (challengeLoading) return challengeLoading;
    challengeLoading = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; script.async = true;
      var timeout = setTimeout(failed, 10000);
      function failed() { clearTimeout(timeout); script.remove(); challengeLoading = null; reject(new Error('challenge unavailable')); }
      script.onerror = failed;
      script.onload = function () { clearTimeout(timeout); if (window.turnstile) resolve(); else failed(); };
      document.head.append(script);
    });
    return challengeLoading;
  }
  async function mountChallenge() {
    if (!cloudReady || sending || finished || mounting || challengeId !== null) return;
    mounting = true;
    var generation = challengeGeneration;
    node('security').hidden = false; node('challenge-retry').hidden = true;
    node('challenge-status').textContent = '安全確認を読み込んでいます…'; updateButton();
    try {
      await loadChallenge();
      if (generation !== challengeGeneration || !cloudReady || finished) return;
      function update(token, text) {
        if (generation !== challengeGeneration || finished) return;
        challengeToken = token; node('challenge-status').textContent = text;
        // 成功の表示はウィジェット自身が出す。文は読み上げ用に残し、やり直しは失敗・期限切れのときだけ見せる。
        node('challenge-status').classList.toggle('sr-only', !!token); node('challenge-retry').hidden = !!token; updateButton();
      }
      challengeId = window.turnstile.render(node('challenge'), {
        sitekey: cloudConfig.turnstileSiteKey, action: 'contact', theme: 'light', size: 'compact', 'response-field': false,
        callback: function (token) { update(token, '安全確認が完了しました。'); },
        'expired-callback': function () { update('', '安全確認の有効期限が切れました。もう一度確認してください。'); },
        'error-callback': function () { update('', '安全確認に接続できません。下の「安全確認をやり直す」をお試しください。'); },
      });
    } catch (e) {
      if (generation === challengeGeneration) { node('challenge-status').textContent = '安全確認を読み込めませんでした。通信環境をご確認のうえ、やり直してください。'; node('challenge-retry').hidden = false; updateButton(); }
    } finally { if (generation === challengeGeneration) mounting = false; }
  }
  function read() {
    var notes = [];
    var selected = needs.filter(function (button) { return button.getAttribute('aria-pressed') === 'true'; });
    if (selected.length) notes.push('選んだ悩み：' + selected.map(needLabel).join('／'));
    if (form.elements.timing.value) notes.push('希望の時期：' + form.elements.timing.value);
    if (form.elements.notes.value.trim()) notes.push('ひとこと：' + form.elements.notes.value.trim());
    var values = { company: '', url: '', phone: '', area: '', referral: '', links: '',
      name: form.elements.name.value, email: form.elements.email.value, notes: notes.join('\n') };
    var result = data.validateContactFields(values, form.elements.consent.checked, 'quick');
    // The eight chip values map directly to contact-data.js questions.industry.options (0–7).
    var industry = form.elements.industry.value;
    result.answers = { industry: industry === '' ? -1 : Number(industry), deliverable: 6 };
    if (!Number.isInteger(result.answers.industry) || result.answers.industry < 0 || result.answers.industry > 7) result.errors.industry = '業種を選んでください。';
    return result;
  }
  function showErrors(result) {
    keys.forEach(function (key) {
      var message = result.errors[key];
      node(key + '-error').textContent = message || '';
      if (message) node(key).setAttribute('aria-invalid', 'true'); else node(key).removeAttribute('aria-invalid');
    });
    var invalid = keys.filter(function (key) { return result.errors[key]; });
    error.textContent = invalid.length ? '入力内容を確認してください（' + invalid.map(function (key) { return labels[key]; }).join('・') + '）。' : '';
    return invalid;
  }
  function changed(event) {
    if (sending || finished || !keys.concat(['timing']).includes(event.target.name)) return;
    requestId = null;
    if (!started) { started = true; track('quick_start'); }
    if (validationShown) showErrors(read());
  }
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  form.addEventListener('focusin', function () { focused = true; mountChallenge(); });
  node('challenge-retry').addEventListener('click', function () {
    removeChallenge(); updateButton(); mountChallenge();
  });
  node('reconnect').addEventListener('click', function () { checkConnection(); });
  node('reset').addEventListener('click', function () {
    form.reset(); needs.forEach(function (button) { button.setAttribute('aria-pressed', 'false'); }); renderNeeds(); form.querySelector('details').open = false; finished = false; started = false; validationShown = false; requestId = null;
    error.textContent = ''; status.textContent = '';
    keys.forEach(function (key) { node(key).removeAttribute('aria-invalid'); node(key + '-error').textContent = ''; });
    node('done').hidden = true; node('fields').hidden = false;
    form.setAttribute('aria-labelledby', 'quick-title');
    checkConnection(); node('name').focus();
  });
  async function checkConnection() {
    if (checking || sending) return;
    checking = true; removeChallenge(); localReady = false; cloudReady = false;
    idleLabel = '準備しています…'; updateButton(); node('reconnect').disabled = true;
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 2500);
    try {
      var response = await fetch('/api/runtime', { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error('unavailable');
      var runtime = await response.json();
      localReady = loopback && runtime.mode === 'local' && runtime.mail === false;
      cloudReady = runtime.mode === 'cloud' && runtime.ready === true && /^0x[A-Za-z0-9_-]{10,100}$/.test(runtime.turnstileSiteKey || '') && runtime.policyVersion === '2026-09-17-cloud';
      cloudConfig = cloudReady ? runtime : {};
    } catch (e) { localReady = false; cloudReady = false; cloudConfig = {}; }
    finally {
      clearTimeout(timeout); checking = false;
      node('reconnect').disabled = false; node('offline').hidden = ready();
      node('security').hidden = !cloudReady || !focused;
      form.querySelector('.quick-badge').textContent = localReady ? 'LOCAL PREVIEW · このPCだけに保存' : 'QUICK CONTACT · かんたん相談';
      node('policy-cloud').hidden = localReady; node('policy-local').hidden = !localReady;
      idleLabel = localReady ? 'このPCに確認用として保存' : cloudReady ? '無料で相談する' : '現在、フォームの送信を停止しています';
      updateButton(); if (focused) mountChallenge();
    }
  }
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (sending || finished || !ready() || (cloudReady && !challengeToken)) return;
    var result = read(); validationShown = true;
    var invalid = showErrors(result);
    if (invalid.length) { if (invalid[0] === 'notes') form.querySelector('details').open = true; node(invalid[0]).focus(); return; }
    sending = true; form.setAttribute('aria-busy', 'true');
    status.textContent = localReady ? 'このPCに確認用データを保存しています。' : 'ご相談内容を送信しています。';
    var controls = Array.from(node('fields').querySelectorAll('input,select,textarea,button'));
    controls.forEach(function (control) { control.disabled = true; });
    submit.textContent = '送信しています…';
    requestId = requestId || crypto.randomUUID();
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 15000);
    try {
      var response = await fetch('/api/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ id: requestId, form: 'quick', website: form.elements.website.value, consent: form.elements.consent.checked, answers: result.answers, contact: result.value, ...(cloudReady ? { turnstileToken: challengeToken, policyVersion: cloudConfig.policyVersion } : {}) }),
      });
      if (!response.ok) { var failure = new Error('not accepted'); failure.status = response.status; throw failure; }
      var receipt = await response.json();
      if (receipt.received !== true || receipt.mode !== (localReady ? 'local' : 'cloud') || receipt.id !== requestId) throw new Error('invalid receipt');
      finished = true; removeChallenge(); track('quick_success');
      node('fields').hidden = true; node('done').hidden = false;
      form.setAttribute('aria-labelledby', 'quick-done-title');
      var variant = localReady ? 'local' : cloudConfig.mail === true ? 'mail' : 'nomail';
      ['mail', 'nomail', 'local'].forEach(function (name) { node('done-' + name).hidden = name !== variant; });
      node('receipt').textContent = '受付番号：' + requestId;
      status.textContent = localReady ? 'このPCへの保存が完了しました。メールは送信していません。' : 'ご相談を受け付けました。';
      node('done-title').focus();
    } catch (e) {
      error.textContent = localReady ? '保存を確認できませんでした。入力内容は残っています。ローカルサーバーの起動を確認して、もう一度お試しください。' : '受付を確認できませんでした。入力内容は残っています。安全確認の後、同じ内容でもう一度お試しください。';
      if (e.status === 429) {
        var limit = await response.json().catch(function () { return null; });
        var guidance = limit && typeof limit.message === 'string' ? limit.message : '保存が続いているため、1分ほど待ってからお試しください。';
        error.textContent = guidance + '入力内容は残っています。';
      }
      if (e.status === 422) error.textContent = '入力内容を受け付けられませんでした。各項目を確認してください。入力内容は残っています。';
      if (e.status === 409) error.textContent = '同じ受付番号で異なる内容が保存されています。重複を避けるため、受付番号 ' + requestId + ' を添えてメールでお問い合わせください。';
      if (e.status === 403 && cloudReady) error.textContent = '安全確認ができませんでした。確認をやり直してから送信してください。入力内容は残っています。';
      status.textContent = '保存が完了しませんでした。入力内容は残っています。';
      error.tabIndex = -1; error.focus(); track('quick_error');
      idleLabel = localReady ? 'もう一度、このPCに保存' : 'もう一度、相談を送信する';
      if (cloudReady) removeChallenge();
    } finally {
      clearTimeout(timeout); sending = false; form.removeAttribute('aria-busy');
      controls.forEach(function (control) { control.disabled = false; });
      updateButton(); if (cloudReady && !finished) mountChallenge();
    }
  });
  checkConnection();
})();
