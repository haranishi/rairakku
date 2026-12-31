(function () {
  'use strict';
  var form = document.getElementById('contact-quick'), data = window.LilacContactData;
  if (!form || !data) return;
  var hasPurpose = !!form.elements.purpose;
  var keys = hasPurpose
    ? ['company', 'industry', 'deliverable', 'name', 'email', 'slots', 'links', 'notes', 'consent']
    : ['company', 'industry', 'deliverable', 'name', 'email', 'links', 'notes', 'consent'];
  var labels = { company: 'お店・会社の名前', industry: '業種', deliverable: 'ご希望', name: 'お名前', email: 'メールアドレス', slots: 'ご希望の日時', links: 'お店のリンク', notes: 'ご相談内容', consent: '同意' };
  var salesLabels = { company: '会社名', links: 'サービス資料・サイトのURL', notes: 'ご提案の内容' };
  var leadEl = form.querySelector('.quick-lead');
  var assureEl = form.querySelector('.quick-assure');
  var companyLabel = form.querySelector('label[for="quick-company"]');
  var linksLabel = form.querySelector('label[for="quick-links"]');
  var notesLabel = form.querySelector('label[for="quick-notes"]');
  var consentSmall = form.querySelector('.wizard-consent small');
  var consentPrefix = null;
  var defaults = {
    lead: leadEl ? leadEl.innerHTML : '',
    companyLabel: companyLabel ? companyLabel.innerHTML : '',
    companyPlaceholder: form.elements.company ? form.elements.company.placeholder : '',
    linksLabel: linksLabel ? linksLabel.innerHTML : '',
    notesLabel: notesLabel ? notesLabel.innerHTML : '',
    notesPlaceholder: form.elements.notes ? form.elements.notes.placeholder : '',
    linksPlaceholder: form.elements.links ? form.elements.links.placeholder : '',
    doneTitle: node('done-title') ? node('done-title').innerHTML : 'ご相談を受け付けました。',
  };
  if (hasPurpose && consentSmall) {
    var privacyLink = consentSmall.querySelector('a');
    if (privacyLink) {
      consentPrefix = document.createElement('span');
      while (consentSmall.firstChild && consentSmall.firstChild !== privacyLink) {
        consentPrefix.appendChild(consentSmall.firstChild);
      }
      consentSmall.insertBefore(consentPrefix, privacyLink);
      defaults.consentPrefix = consentPrefix.innerHTML;
    }
  }
  function currentPurpose() {
    if (!hasPurpose) return null;
    var value = form.elements.purpose.value;
    var index = value === '' ? 0 : Number(value);
    return data.purposes && data.purposes[index] ? { index: index, key: data.purposes[index] } : { index: 0, key: 'consult' };
  }
  function submitText(retry) {
    var purpose = currentPurpose();
    var key = purpose ? purpose.key : 'consult';
    if (localReady) return retry ? 'もう一度、このPCに保存' : 'このPCに確認用として保存';
    if (!cloudReady) return waitingLabels[connection];
    if (retry) {
      return key === 'consult' ? 'もう一度、相談を送信する' : key === 'estimate' ? 'もう一度、見積もりを依頼する' : key === 'online' ? 'もう一度、申し込む' : 'もう一度、営業のご連絡を送る';
    }
    return key === 'estimate' ? '無料で見積もりを依頼する' : key === 'online' ? 'オンライン相談を申し込む' : key === 'sales' ? '営業のご連絡を送る' : '無料で相談する';
  }
  function applyPurpose() {
    if (!hasPurpose) return;
    var key = currentPurpose().key;
    var isSales = key === 'sales';
    var isOnline = key === 'online';
    node('fields').querySelectorAll('[data-purpose-only]').forEach(function (el) {
      el.hidden = el.getAttribute('data-purpose-only') !== key;
    });
    var industryWrap = node('industry').closest('.wizard-field');
    var deliverableWrap = node('deliverable').closest('.wizard-field');
    if (industryWrap) industryWrap.hidden = isSales;
    if (deliverableWrap) deliverableWrap.hidden = isSales;
    node('industry').required = !isSales;
    if (node('slots')) node('slots').required = isOnline;
    node('company').required = isSales;
    node('notes').required = isSales;
    if (leadEl) {
      if (key === 'consult') leadEl.innerHTML = defaults.lead;
      else if (key === 'estimate') leadEl.innerHTML = '必須は、<strong>業種</strong>・<strong>お名前</strong>・<strong>メールアドレス</strong>の3つだけ。<wbr>分かる範囲で<wbr>大丈夫です。<wbr>ご予算や<wbr>時期が<wbr>未定でも、<wbr>そのまま<wbr>お送りください。';
      else if (key === 'online') leadEl.innerHTML = '必須は、<strong>業種</strong>・<strong>お名前</strong>・<strong>メールアドレス</strong>・<strong>ご希望の日時</strong>の4つです。<wbr>30分ほどの<wbr>ビデオ通話<span class="nb">（Google Meet など）</span>で<wbr>お話しします。';
      else leadEl.innerHTML = '必須は、<strong>会社名</strong>・<strong>お名前</strong>・<strong>メールアドレス</strong>・<strong>ご提案の内容</strong>の4つです。';
    }
    if (companyLabel) companyLabel.innerHTML = isSales ? '会社名（必須）' : defaults.companyLabel;
    form.elements.company.placeholder = isSales ? '例）株式会社○○' : defaults.companyPlaceholder;
    if (linksLabel) linksLabel.innerHTML = isSales ? 'サービス資料・サイトのURL<span class="quick-opt">（任意）</span>' : defaults.linksLabel;
    if (notesLabel) notesLabel.innerHTML = isSales ? 'ご提案の内容（必須）' : defaults.notesLabel;
    form.elements.links.placeholder = isSales ? '資料やサービス紹介ページのURL。複数あれば1行に1つずつ。' : defaults.linksPlaceholder;
    form.elements.notes.placeholder = key === 'estimate'
      ? '作りたいもの・ページ数・希望の時期・ご予算の目安など。未定でも大丈夫です。'
      : isSales ? 'ご提案の内容と、資料のURLなど。' : defaults.notesPlaceholder;
    if (assureEl) assureEl.hidden = isSales;
    if (consentPrefix) {
      consentPrefix.innerHTML = isSales ? 'ご提案の確認と<wbr>お返事の判断のために<wbr>情報を<wbr>利用することと、' : defaults.consentPrefix;
    }
    if (!sending) submit.textContent = submitText(false);
  }
  // 送れないあいだのボタンの文。「停止」と書くのは、サーバーが受け付けていないと答えたとき（stopped）だけ。
  var waitingLabels = { checking: '準備しています…', slow: '通信に時間がかかっています…', stopped: '現在、フォームの送信を停止しています', unreachable: '受付に接続できませんでした' };
  var connection = 'checking', localReady = false, cloudReady = false, cloudConfig = {}, checking = false, sending = false, finished = false;
  var started = false, validationShown = false, focused = false, requestId = null, previousPayload = null;
  var challengeToken = '', challengeId = null, challengeLoading = null, challengeGeneration = 0, mounting = false;
  var loopback = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  function node(id) { return document.getElementById('quick-' + id); }
  var submit = node('submit'), status = node('status'), error = node('error');
  function track(name, details) { if (window.LilacMetrics) window.LilacMetrics.track(name, details); }
  function ready() { return localReady || cloudReady; }
  function updateButton() {
    var waiting = cloudReady && !challengeToken;
    submit.disabled = checking || sending || !ready() || waiting;
    // 無効の理由を、ボタンの直前の一文で伝える（読み上げにも結ぶ）。確認が済んだら消す。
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
    node('challenge-status').textContent = '安全確認を読み込んでいます…';
    try {
      await loadChallenge();
      if (generation !== challengeGeneration || !cloudReady || finished) return;
      function update(token, text) {
        if (generation !== challengeGeneration || finished) return;
        challengeToken = token; node('challenge-status').textContent = text; updateButton();
        // 成功の表示はウィジェット自身が出す。文は読み上げ用に残し、やり直しは失敗・期限切れのときだけ見せる。
        node('challenge-status').classList.toggle('sr-only', !!token); node('challenge-retry').hidden = !!token;
      }
      challengeId = window.turnstile.render(node('challenge'), {
        sitekey: cloudConfig.turnstileSiteKey, action: 'contact', theme: 'light', size: 'compact', 'response-field': false,
        callback: function (token) { update(token, '安全確認が完了しました。'); },
        'expired-callback': function () { update('', '安全確認の有効期限が切れました。もう一度確認してください。'); },
        'error-callback': function () { update('', '安全確認に接続できません。下の「安全確認をやり直す」をお試しください。'); },
      });
    } catch (e) {
      if (generation === challengeGeneration) { node('challenge-status').textContent = '安全確認を読み込めませんでした。通信環境をご確認のうえ、やり直してください。'; node('challenge-retry').hidden = false; }
    } finally { if (generation === challengeGeneration) mounting = false; }
  }
  function read() {
    var purpose = currentPurpose();
    var purposeKey = purpose ? purpose.key : 'consult';
    var values = { url: '', phone: '', area: '', referral: '' };
    ['company', 'name', 'email', 'links', 'notes'].forEach(function (key) { values[key] = form.elements[key].value; });
    if (hasPurpose && purposeKey === 'online' && form.elements.slots) values.slots = form.elements.slots.value;
    var result = data.validateContactFields(values, form.elements.consent.checked, 'quick', purposeKey);
    if (hasPurpose && purposeKey === 'sales') {
      result.answers = { purpose: purpose.index };
    } else {
      var industry = form.elements.industry.value, deliverable = form.elements.deliverable.value;
      result.answers = { industry: industry === '' ? -1 : Number(industry), deliverable: deliverable === '' ? -1 : Number(deliverable) };
      if (hasPurpose) result.answers.purpose = purpose.index;
      if (!Number.isInteger(result.answers.industry) || result.answers.industry < 0 || result.answers.industry > 7) result.errors.industry = '業種を選んでください。';
      if (!Number.isInteger(result.answers.deliverable) || result.answers.deliverable < 0 || result.answers.deliverable > 6) result.errors.deliverable = 'ご希望を選んでください。';
    }
    return result;
  }
  function showErrors(result) {
    var purpose = currentPurpose();
    var isSales = purpose && purpose.key === 'sales';
    keys.forEach(function (key) {
      var target = node(key), msgEl = node(key + '-error');
      if (!target || !msgEl) return;
      var message = result.errors[key];
      msgEl.textContent = message || '';
      if (message) target.setAttribute('aria-invalid', 'true'); else target.removeAttribute('aria-invalid');
    });
    var invalid = keys.filter(function (key) { return result.errors[key]; });
    error.textContent = invalid.length ? '入力内容を確認してください（' + invalid.map(function (key) { return (isSales && salesLabels[key]) || labels[key]; }).join('・') + '）。' : '';
    return invalid;
  }
  function updateNotesCount() {
    var length = form.elements.notes.value.length, max = data.contactFields.notes.max;
    var count = node('notes-count');
    count.textContent = length + ' / ' + max + '文字';
    count.classList.toggle('is-over-limit', length > max);
  }
  // 営業のご連絡は「入力の開始」に数えない。数えると、完了（quick_success）に営業が入らないぶん、相談の完了率が実際より低く見える。
  function trackStart() {
    if (started) return;
    var purpose = currentPurpose();
    if (purpose && purpose.key === 'sales') return;
    started = true; track('quick_start');
  }
  function changed(event) {
    if (sending || finished) return;
    if (hasPurpose && event.target.name === 'purpose') {
      applyPurpose();
      // ラジオを押しただけでは「入力の開始」に数えない（開始は、入力欄を触った最初の1回。今までと同じ基準）。
      if (validationShown) showErrors(read());
      return;
    }
    if (!keys.includes(event.target.name)) return;
    if (event.target.name === 'notes') updateNotesCount();
    trackStart();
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
    form.reset(); finished = false; started = false; validationShown = false; requestId = null; previousPayload = null;
    applyPurpose();
    updateNotesCount();
    error.textContent = ''; status.textContent = '';
    keys.forEach(function (key) {
      if (node(key)) node(key).removeAttribute('aria-invalid');
      if (node(key + '-error')) node(key + '-error').textContent = '';
    });
    node('done-title').innerHTML = defaults.doneTitle;
    if (node('done-online')) node('done-online').hidden = true;
    if (node('done-sales')) node('done-sales').hidden = true;
    node('done').hidden = true; node('fields').hidden = false;
    form.setAttribute('aria-labelledby', 'quick-title');
    checkConnection(); node('name').focus();
  });
  async function checkConnection() {
    if (checking || sending) return;
    checking = true; connection = 'checking'; removeChallenge(); localReady = false; cloudReady = false;
    submit.textContent = submitText(false); updateButton();
    node('reconnect').disabled = true; node('reconnect').textContent = '接続を確認しています…';
    var result = await data.checkReceiver(loopback, function () { connection = 'slow'; submit.textContent = submitText(false); });
    checking = false; connection = result.state;
    localReady = connection === 'local'; cloudReady = connection === 'cloud'; cloudConfig = cloudReady ? result.runtime : {};
    node('reconnect').disabled = false; node('reconnect').textContent = '送信先の接続を確認する';
    node('stopped').hidden = connection !== 'stopped'; node('unreachable').hidden = connection !== 'unreachable'; node('offline').hidden = ready();
    node('security').hidden = !cloudReady || !focused;
    form.querySelector('.quick-badge').textContent = localReady ? 'LOCAL PREVIEW · このPCだけに保存' : 'QUICK CONTACT · かんたん相談';
    node('policy-cloud').hidden = localReady; node('policy-local').hidden = !localReady;
    submit.textContent = submitText(false);
    updateButton(); if (focused) mountChallenge();
  }
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (sending || finished || !ready() || (cloudReady && !challengeToken)) return;
    updateNotesCount();
    var result = read(); validationShown = true;
    var invalid = showErrors(result);
    if (invalid.length) { node(invalid[0]).focus(); return; }
    sending = true; form.setAttribute('aria-busy', 'true');
    status.textContent = localReady ? 'このPCに確認用データを保存しています。' : 'ご相談内容を送信しています。';
    var controls = Array.from(node('fields').querySelectorAll('input,select,textarea,button'));
    controls.forEach(function (control) { control.disabled = true; });
    submit.textContent = '送信しています…';
    // 同意の入れ直しや安全確認の更新では番号を変えない。検査後の送信内容だけを比較する。
    var payload = { form: 'quick', website: form.elements.website.value, consent: form.elements.consent.checked,
      answers: result.answers, contact: result.value, policyVersion: cloudConfig.policyVersion };
    var content = JSON.stringify(payload);
    if (content !== previousPayload) { requestId = crypto.randomUUID(); previousPayload = content; }
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 15000);
    try {
      var response = await fetch('/api/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ id: requestId, ...payload, ...(cloudReady ? { turnstileToken: challengeToken } : {}) }),
      });
      if (!response.ok) { var failure = new Error('not accepted'); failure.status = response.status; throw failure; }
      var receipt = await response.json();
      if (receipt.received !== true || receipt.mode !== (localReady ? 'local' : 'cloud') || receipt.id !== requestId) throw new Error('invalid receipt');
      finished = true; previousPayload = null; removeChallenge();
      var purpose = currentPurpose();
      var purposeKey = purpose ? purpose.key : 'consult';
      if (hasPurpose && purposeKey === 'sales') {
        track('vendor_pitch_success');
      } else {
        var lead = result.value.notes.includes('【無料のホームページ案の申し込み】') ? 'draft' : purposeKey;
        track('quick_success', { lead: lead });
      }
      node('fields').hidden = true; node('done').hidden = false;
      form.setAttribute('aria-labelledby', 'quick-done-title');
      var doneTitles = {
        consult: 'ご相談を受け付けました。',
        estimate: '見積もりのご依頼を受け付けました。',
        online: 'オンライン相談のお申し込みを受け付けました。',
        sales: 'ご連絡を受け付けました。',
      };
      if (hasPurpose) node('done-title').textContent = doneTitles[purposeKey] || doneTitles.consult;
      var variant = localReady ? 'local' : cloudConfig.mail === true ? 'mail' : 'nomail';
      var showSales = hasPurpose && purposeKey === 'sales' && !localReady;
      ['mail', 'nomail', 'local'].forEach(function (name) { node('done-' + name).hidden = showSales || name !== variant; });
      if (node('done-online')) node('done-online').hidden = !(hasPurpose && purposeKey === 'online');
      if (node('done-sales')) node('done-sales').hidden = !showSales;
      node('receipt').textContent = '受付番号：' + requestId;
      status.textContent = localReady ? 'このPCへの保存が完了しました。メールは送信していません。' : doneTitles[purposeKey] || 'ご相談を受け付けました。';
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
      submit.textContent = submitText(true);
      if (cloudReady) removeChallenge();
    } finally {
      clearTimeout(timeout); sending = false; form.removeAttribute('aria-busy');
      controls.forEach(function (control) { control.disabled = false; });
      updateButton(); if (cloudReady && !finished) mountChallenge();
    }
  });
  applyPurpose();
  updateNotesCount();
  // Firefox などは、再読み込みや戻る操作のあとで、入力欄の中身を遅れて復元する。そのときも字数を数え直す。
  window.addEventListener('pageshow', function () { applyPurpose(); updateNotesCount(); });
  checkConnection();
})();
