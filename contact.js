(function () {
  'use strict';
  var host = document.getElementById('contact-wizard');
  var data = window.LilacContactData;
  if (!host || !data) return;
  var answers = {}, values = { name: '', email: '', company: '', url: '', phone: '', notes: '', area: '', referral: '' };
  var current = 'intent', started = false, editing = false, consent = false, sending = false, finished = false;
  var requestId = null, localReady = false, canStart = false, checking = false, validationShown = false;
  var cloudReady = false, cloudConfig = {}, challengeToken = '', challengeId = null, challengeLoading = null, challengeGeneration = 0;
  var loopback = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  var form = document.createElement('form');
  form.id = 'contact-form'; form.noValidate = true;
  form.setAttribute('aria-label', 'ご相談メモ作成フォーム');
  var status = document.createElement('p');
  status.id = 'wizard-status'; status.className = 'sr-only'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  host.replaceChildren(status, form);

  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, action, className, value) {
    var node = el('button', text, className || 'wizard-link');
    node.type = 'button'; node.dataset.action = action;
    node.id = 'wizard-' + action + (value ? '-' + value : '');
    if (value) node.dataset.value = value;
    return node;
  }
  function track(name, step) { if (window.LilacMetrics) window.LilacMetrics.track(name, { step: step || current }); }
  function title(text) { var node = el('h3', text, 'wizard-title'); node.id = 'wizard-title'; node.tabIndex = -1; return node; }
  function move(step) { current = step; render(true); track('wizard_step'); }
  function chosen(key) {
    return data.questions[key].multiple ? Array.isArray(answers[key]) && answers[key].length > 0 : Number.isInteger(answers[key]);
  }
  function note(text) { return el('p', text, 'wizard-note'); }
  function ready() { return localReady || cloudReady; }
  // 送れないあいだの文。「停止」と書くのは、サーバーが受け付けていないと答えたとき（stopped）だけ。
  var connection = 'checking', waiting = {
    checking: { send: '受付の状態を確認しています…', idle: '受付の状態を確認しています…', contact: '受付の状態を確認しています。入力はそのまま続けられます。' },
    stopped: { send: '現在、フォームの送信を停止しています', idle: '現在、フォームの送信は停止中です。お急ぎの場合はメール・電話・Instagramをご利用ください。', contact: '現在、送信は停止中です。再読み込みすると入力内容は失われます。' },
    unreachable: { send: loopback ? 'ローカルサーバーで送信を確認' : '受付に接続できませんでした', idle: '受付に接続できませんでした。最後の画面で、もう一度確認できます。お急ぎの場合はメール・電話・Instagramをご利用ください。', contact: '受付に接続できていません。再読み込みすると入力内容は失われます。' },
  };
  // 受付の状態で変わる所だけを書き換える。入力欄は作り直さないので、確認を待つ間に書いた文字もカーソルも、そのまま残る。
  function showConnection() {
    form.querySelector('.wizard-badge').textContent = localReady ? 'LOCAL PREVIEW · このPCだけに保存' : 'CONSULTATION · ご相談メモ';
    if (finished) return;
    if (!started) {
      form.querySelector('#wizard-start').disabled = !canStart;
      form.querySelector('#wizard-availability').textContent = localReady ? 'これはローカル確認用です。実際の連絡にはメール・電話・Instagramをご利用ください。' : cloudReady ? '最後にご連絡先を入力し、内容を確認して送信できます。' : 'メモはこの画面で作れます。' + waiting[connection].idle;
      return;
    }
    if (current !== 'contact') return;
    form.querySelector('#wizard-contact-note').textContent = localReady ? 'このフォームはローカル確認用です。保存しても相手には届きません。テストには架空の連絡先をご利用ください。' : cloudReady ? '送信した内容は、相談への回答・見積もりのためにお預かりします。' + (cloudConfig.mail === true ? '通常は、ご入力のアドレスに受付の確認メールをお送りします。' : '') + '送信前の入力はブラウザの保存領域には記録しません。' : waiting[connection].contact;
    form.querySelector('#wizard-storage-note').textContent = localReady ? 'この確認では、このPC内にのみ保存します。' : '送信内容はCloudflare経由でTursoのデータベースに保存します。';
    var security = form.querySelector('#wizard-security'), box = form.querySelector('#wizard-connection'), next = form.querySelector('#wizard-next');
    removeChallenge(); security.replaceChildren(); box.replaceChildren();
    next.textContent = localReady ? 'このPCに確認用として保存' : cloudReady ? 'この内容で相談を送信する' : waiting[connection].send;
    next.disabled = !localReady; // 本番は、安全確認が済むまで押せない
    if (cloudReady) {
      var challenge = el('div'), message = note('安全確認を読み込んでいます…');
      challenge.id = 'contact-challenge'; message.id = 'contact-challenge-status'; message.setAttribute('role', 'status');
      security.append(note('不正な送信を防ぐため、Cloudflare Turnstileによる安全確認を行います。'), challenge, message, button('安全確認をやり直す', 'challenge-retry'));
      mountChallenge();
    } else if (!localReady && connection !== 'checking') {
      var notice = note(loopback ? 'ローカルサーバーが見つかりません。起動後に、入力を消さず接続を確認できます。' : '現在、送信できません。入力内容を残したまま、接続を再確認できます。');
      var reconnect = button(checking ? '接続を確認しています…' : loopback ? 'ローカルサーバーの接続を確認する' : '送信先の接続を確認する', 'reconnect');
      notice.id = 'wizard-connection-note'; reconnect.disabled = checking;
      box.append(notice, reconnect);
    }
  }
  function connectedMessage() {
    return localReady || challengeToken ? '接続できました。入力内容はそのまま保存できます。' : '受付に接続できました。';
  }
  function setChallengeToken(token) {
    challengeToken = token;
    if (!cloudReady) return;
    var next = form.querySelector('#wizard-next'), notice = form.querySelector('#wizard-connection-note');
    if (next) next.disabled = sending || !token;
    // 再接続後の案内も、送信ボタンと一緒に切り替える。送信結果の読み上げは残す。
    if (notice) {
      notice.textContent = connectedMessage();
      if (!sending) status.textContent = notice.textContent;
    }
  }
  function removeChallenge() {
    challengeGeneration++;
    if (challengeId !== null && window.turnstile) window.turnstile.remove(challengeId);
    challengeId = null; setChallengeToken('');
  }
  function loadChallenge() {
    if (window.turnstile) return Promise.resolve();
    if (challengeLoading) return challengeLoading;
    challengeLoading = new Promise(function (resolve, reject) {
      var script = el('script'); script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; script.async = true;
      var timeout = setTimeout(failed, 10000);
      function failed() { clearTimeout(timeout); script.remove(); challengeLoading = null; reject(new Error('challenge unavailable')); }
      script.onerror = failed;
      script.onload = function () { clearTimeout(timeout); if (window.turnstile) resolve(); else failed(); };
      document.head.append(script);
    });
    return challengeLoading;
  }
  async function mountChallenge() {
    var target = form.querySelector('#contact-challenge');
    var generation = challengeGeneration;
    if (!target || !cloudReady) return;
    var message = form.querySelector('#contact-challenge-status');
    message.textContent = '安全確認を読み込んでいます…';
    try {
      await loadChallenge();
      if (!target.isConnected || generation !== challengeGeneration) return;
      function update(token, text) {
        if (!target.isConnected || generation !== challengeGeneration) return;
        setChallengeToken(token); message.textContent = text;
      }
      challengeId = window.turnstile.render(target, {
        sitekey: cloudConfig.turnstileSiteKey, action: 'contact', theme: 'light', size: 'compact', 'response-field': false,
        callback: function (token) { update(token, '安全確認が完了しました。'); },
        'expired-callback': function () { update('', '安全確認の有効期限が切れました。もう一度確認してください。'); },
        'error-callback': function () { update('', '安全確認に接続できません。下の「安全確認をやり直す」をお試しください。'); },
      });
    } catch (e) {
      if (target.isConnected && generation === challengeGeneration) message.textContent = '安全確認を読み込めませんでした。通信環境をご確認のうえ、やり直してください。';
    }
  }
  function nextButton(label) {
    var next = button(label || '次へ', 'next', 'btn btn--primary wizard-next');
    next.type = 'submit';
    next.disabled = !!data.questions[current] && !chosen(current);
    return next;
  }
  function render(focus) {
    removeChallenge();
    form.replaceChildren();
    form.append(el('p', '', 'wizard-badge'));
    if (finished) {
      if (localReady) form.append(title('ご相談メモを、ローカルで受け付けました。'), el('p', 'メールは送信していません。予約も行われません。このPC内の確認用データとして保存しています。'), note('確認後は .local/inbox 内のデータを削除できます。'));
      else form.append(title('ご相談を受け付けました。'), el('p', cloudConfig.mail === true ? 'ご相談内容を保存しました。確認メールが見当たらない場合は、迷惑メールフォルダもご確認ください。再送は不要です。この時点では予約・契約は確定しません。' : 'ご相談内容を保存しました。自動返信メールは送信していません。この時点では予約・契約は確定しません。'), note('受付番号：' + requestId));
      form.append(button('もう一度確認する', 'restart', 'btn btn--primary'));
    } else if (!started) {
      form.append(title('話す前に、少しだけ整理。'), el('p', '何を頼めばいいか分からなくても大丈夫。選ぶだけで、あなたの「相談メモ」ができあがります。'), note('目安 2〜3分 ／ 途中で戻って変更できます'));
      var availability = note(''); availability.id = 'wizard-availability';
      form.append(button(Object.keys(answers).length ? '相談メモの作成を再開する' : '相談メモをつくる', 'start', 'btn btn--primary'), availability);
    } else {
      var route = data.route(answers), counted = route.filter(function (key) { return key !== 'theme'; });
      var count = counted.indexOf(current === 'theme' ? 'goal' : current) + 1;
      var top = el('div', undefined, 'wizard-top');
      top.append(el('span', String(count).padStart(2, '0') + ' / ' + counted.length), button('いったん閉じる', 'exit'));
      var progress = el('progress'); progress.max = counted.length; progress.value = count; progress.setAttribute('aria-label', '相談メモの進み具合');
      form.append(top, progress);
      if (data.questions[current]) renderQuestion(data.questions[current]);
      else if (current === 'theme') {
        form.append(title('まずは、こんなテーマで。'), el('p', data.theme(answers), 'wizard-theme'), note('ここからは、進め方と目安をまとめるための2問です。相談しながらテーマを変えていくこともできます。'), button('テーマを変える', 'change-theme'));
      } else if (current === 'summary') renderSummary();
      else if (current === 'contact') renderContact();
      var error = el('p', '', 'wizard-error'); error.id = 'wizard-error'; error.setAttribute('role', 'alert'); form.append(error);
      var actions = el('div', undefined, 'wizard-actions');
      if (current !== 'intent') actions.append(button('戻る', 'back'));
      actions.append(nextButton(current === 'summary' ? 'この内容で相談する' : current === 'theme' ? 'このテーマで進む' : '次へ'));
      form.append(actions);
      if (current === 'contact') { var box = el('div'); box.id = 'wizard-connection'; form.append(box); }
    }
    showConnection();
    if (focus) {
      var heading = form.querySelector('#wizard-title');
      heading.focus({ preventScroll: true });
      if (host.getBoundingClientRect().top < 70) host.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
    host.dataset.state = finished ? 'done' : started ? 'active' : 'idle';
  }
  function renderQuestion(question) {
    form.append(title(question.title));
    var description = note(question.description); description.id = 'wizard-description'; form.append(description);
    if (question.multiple) form.append(note('複数選べます。「特にない・まだ分からない」は単独で選択してください。'));
    var group = el('fieldset', undefined, 'wizard-options');
    group.setAttribute('aria-describedby', 'wizard-description');
    group.append(el('legend', question.title, 'sr-only'));
    question.options.forEach(function (label, i) {
      var choice = el('label', undefined, 'wizard-option');
      var input = el('input'); input.type = question.multiple ? 'checkbox' : 'radio'; input.name = current; input.value = i;
      input.checked = question.multiple ? (answers[current] || []).includes(i) : answers[current] === i;
      choice.append(input, el('span', label)); group.append(choice);
    });
    form.append(group);
  }
  function renderSummary() {
    form.append(title('相談メモができました。'), el('p', data.theme(answers), 'wizard-theme'));
    var rec = data.recommendation(answers);
    var box = el('div', undefined, 'wizard-recommendation');
    box.append(el('p', rec.plan, 'wizard-badge'), el('h4', rec.name), el('p', rec.description), el('p', rec.price + ' ／ ' + rec.period), note(rec.minPrice === null ? '内容をうかがったうえで、範囲と金額を事前にお見積もりします。' : '月額プランの制作費は0円です。プランに含まれる範囲を確認し、別料金の作業は事前にお見積もりします。'));
    rec.notes.forEach(function (text) { box.append(note(text)); });
    form.append(box);
    var list = el('dl', undefined, 'wizard-summary');
    data.route(answers).filter(function (key) { return data.questions[key]; }).forEach(function (key) {
      var q = data.questions[key], row = el('div');
      var dt = el('dt', q.label), dd = el('dd');
      var indices = q.multiple ? answers[key] : [answers[key]];
      dd.append(el('span', (indices || []).map(function (i) { return q.options[i]; }).join('、')), button(q.label + 'を変更', 'edit', 'wizard-link', key));
      row.append(dt, dd); list.append(row);
    });
    form.append(list);
  }
  function updateNotesCount(count) {
    var length = values.notes.length, max = data.contactFields.notes.max;
    count.textContent = length + ' / ' + max + '文字';
    count.classList.toggle('is-over-limit', length > max);
  }
  function field(key, label, type, required) {
    var wrap = el('div', undefined, 'wizard-field');
    var text = el('label', label + (required ? '（必須）' : '（任意）')); text.htmlFor = 'contact-' + key;
    var input = el(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') input.type = type;
    else input.rows = 4;
    input.id = 'contact-' + key; input.name = key; input.value = values[key]; input.required = !!required;
    if (key !== 'notes') input.maxLength = data.contactFields[key].max;
    var auto = { name: 'name', email: 'email', company: 'organization', phone: 'tel', url: 'url' };
    if (auto[key]) input.autocomplete = auto[key];
    if (key === 'phone') input.pattern = '[0-9+\\(\\)\\-\\s]{6,30}';
    wrap.append(text, input); addFieldError(wrap, input, key);
    if (key === 'notes') {
      var count = el('p', '', 'wizard-count'); count.id = 'contact-notes-count';
      updateNotesCount(count);
      input.setAttribute('aria-describedby', input.getAttribute('aria-describedby') + ' ' + count.id); wrap.append(count);
    }
    form.append(wrap);
  }
  function select(key, label, options, required) {
    var wrap = el('div', undefined, 'wizard-field'), labelNode = el('label', label + (required ? '（必須）' : '（任意）'));
    labelNode.htmlFor = 'contact-' + key;
    var input = el('select'); input.name = key; input.id = 'contact-' + key; input.required = !!required;
    [el('option', '選択してください')].concat(options.map(function (text) { var option = el('option', text); option.value = text; return option; })).forEach(function (option, i) { if (!i) option.value = ''; input.append(option); });
    input.value = values[key]; wrap.append(labelNode, input); addFieldError(wrap, input, key); form.append(wrap);
  }
  function addFieldError(wrap, input, key) {
    var message = el('p', '', 'wizard-field-error'); message.id = 'contact-' + key + '-error';
    input.setAttribute('aria-describedby', message.id); wrap.append(message);
  }
  function readContact() {
    // Read the controls at submission as well: browser autofill need not dispatch
    // input/change consistently. Nothing is persisted in browser storage.
    Object.keys(values).forEach(function (key) { values[key] = form.elements[key].value; });
    consent = form.elements.consent.checked;
    return data.validateContactFields(values, consent);
  }
  function showFieldError(key, message) {
    var input = form.elements[key], error = document.getElementById('contact-' + key + '-error');
    if (!input || !error) return;
    error.textContent = message || '';
    if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }
  function validateContact() {
    var result = readContact();
    updateNotesCount(document.getElementById('contact-notes-count'));
    Object.keys(data.contactFields).concat('consent').forEach(function (key) { showFieldError(key, result.errors[key]); });
    var invalid = Object.keys(result.errors);
    validationShown = true;
    if (invalid.length) {
      form.querySelector('#wizard-error').textContent = '入力内容を確認してください（' + invalid.length + '項目）。';
      form.elements[invalid[0]].focus();
      return null;
    }
    return result.value;
  }
  function validateChangedField(key) {
    if (current !== 'contact' || !validationShown) return;
    var errors = readContact().errors;
    showFieldError(key, errors[key]);
    var summary = form.querySelector('#wizard-error'), count = Object.keys(errors).length;
    if (summary.textContent.indexOf('入力内容を確認してください') === 0) summary.textContent = count ? '入力内容を確認してください（' + count + '項目）。' : '';
  }
  function renderContact() {
    // 空の note・span・div は、受付の状態に合わせて showConnection が書く。
    var intro = note(''), storage = el('span'), security = el('div');
    intro.id = 'wizard-contact-note'; storage.id = 'wizard-storage-note'; security.id = 'wizard-security';
    form.append(title('最後に、ご連絡先を。'), intro);
    field('name', 'お名前', 'text', true);
    field('email', 'メールアドレス', 'email', true);
    select('area', 'ご相談の地域', data.contactFields.area.options, true);
    field('company', '会社・お店の名前', 'text', false);
    field('url', '現在のサイトURL', 'url', false);
    form.append(note('公開しているサイトのURLだけを入力してください。管理画面・認証用URL・APIキーは入力しないでください。URLの ? 以降と # 以降は保存しません。'));
    field('phone', '電話番号', 'tel', false);
    field('notes', '補足したいこと', 'textarea', false);
    select('referral', 'Lilacを知ったきっかけ', data.contactFields.referral.options, false);
    var trap = el('input'); trap.type = 'text'; trap.name = 'website'; trap.tabIndex = -1; trap.autocomplete = 'off'; trap.hidden = true; form.append(trap);
    var privacy = el('label', undefined, 'wizard-consent'), check = el('input'); check.type = 'checkbox'; check.name = 'consent'; check.required = true; check.checked = consent;
    var copy = el('span', '相談への回答・見積もりのために情報を利用することと、');
    var link = el('a', 'プライバシーポリシー'); link.href = 'privacy.html?skip-loader'; link.target = '_blank'; link.rel = 'noopener';
    copy.append(link, document.createTextNode('（別タブ）に同意します。'), storage);
    privacy.append(check, copy); form.append(privacy); addFieldError(form, check, 'consent');
    form.append(security);
  }
  form.addEventListener('change', function (event) {
    var input = event.target;
    requestId = null;
    if (data.questions[current] && input.name === current) {
      if (data.questions[current].multiple) {
        var checked = Array.from(form.querySelectorAll('input[name="' + current + '"]:checked'));
        if (input.checked) checked.forEach(function (item) { if ((Number(input.value) === 6 || Number(item.value) === 6) && item !== input) item.checked = false; });
        answers[current] = Array.from(form.querySelectorAll('input[name="' + current + '"]:checked')).map(function (item) { return Number(item.value); });
      } else {
        var previous = answers[current]; answers[current] = Number(input.value);
        if (current === 'intent' && previous !== answers.intent) { delete answers.current; delete answers.pain; delete answers.deliverable; editing = false; }
      }
      form.querySelector('#wizard-next').disabled = !chosen(current);
    }
    if (input.name === 'consent') consent = input.checked;
    if (Object.hasOwn(values, input.name)) values[input.name] = input.value;
    validateChangedField(input.name);
  });
  form.addEventListener('input', function (event) {
    requestId = null;
    if (Object.hasOwn(values, event.target.name)) values[event.target.name] = event.target.value;
    if (event.target.name === 'notes') updateNotesCount(document.getElementById('contact-notes-count'));
    validateChangedField(event.target.name);
  });
  form.addEventListener('click', function (event) {
    var control = event.target.closest('[data-action]');
    if (!control || sending) return;
    var action = control.dataset.action, route = data.route(answers);
    if (action === 'start') { started = true; track('wizard_start'); move(current); }
    if (action === 'exit') { started = false; editing = false; track('wizard_exit'); render(true); }
    if (action === 'back') { editing = false; move(route[route.indexOf(current) - 1]); }
    if (action === 'edit') { editing = true; move(control.dataset.value); }
    if (action === 'change-theme') { editing = false; move('goal'); }
    if (action === 'reconnect') checkConnection(true);
    if (action === 'challenge-retry') { removeChallenge(); mountChallenge(); }
    if (action === 'restart') { answers = {}; Object.keys(values).forEach(function (key) { values[key] = ''; }); consent = false; requestId = null; finished = false; started = false; current = 'intent'; validationShown = false; status.textContent = ''; render(true); }
  });
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (sending || !started || finished) return;
    if (data.questions[current] && !chosen(current)) return;
    if (current !== 'contact') {
      if (editing) { editing = false; move('summary'); }
      else { var route = data.route(answers); move(route[route.indexOf(current) + 1]); }
      return;
    }
    if (!ready() || (cloudReady && !challengeToken)) return;
    var error = form.querySelector('#wizard-error');
    var validated = validateContact();
    if (!validated) return;
    if (!data.validAnswers(answers)) { error.textContent = '未回答の質問があります。戻ってご確認ください。'; return; }
    values = validated;
    error.textContent = ''; sending = true; form.setAttribute('aria-busy', 'true');
    status.textContent = localReady ? 'このPCに確認用データを保存しています。' : 'ご相談内容を送信しています。';
    var controls = Array.from(form.querySelectorAll('input,select,textarea,button')); controls.forEach(function (item) { item.disabled = true; });
    var submit = form.querySelector('#wizard-next'); submit.textContent = localReady ? 'このPCに保存しています…' : '送信しています…';
    requestId = requestId || crypto.randomUUID();
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 15000);
    try {
      var response = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal, body: JSON.stringify({ id: requestId, answers: answers, contact: values, consent: consent, website: form.elements.website.value, ...(cloudReady ? { turnstileToken: challengeToken, policyVersion: cloudConfig.policyVersion } : {}) }) });
      if (!response.ok) { var failure = new Error('not accepted'); failure.status = response.status; throw failure; }
      var receipt = await response.json();
      if (receipt.received !== true || receipt.mode !== (localReady ? 'local' : 'cloud') || receipt.id !== requestId) throw new Error('invalid receipt');
      finished = true; track('wizard_success'); status.textContent = localReady ? 'このPCへの保存が完了しました。メールは送信していません。' : 'ご相談を受け付けました。'; render(true);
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
      error.tabIndex = -1; error.focus(); track('wizard_error');
      controls.forEach(function (item) { item.disabled = false; }); submit.textContent = localReady ? 'もう一度、このPCに保存' : 'もう一度、相談を送信する';
      if (cloudReady) { removeChallenge(); mountChallenge(); }
    } finally { clearTimeout(timeout); sending = false; form.removeAttribute('aria-busy'); }
  });
  window.addEventListener('pagehide', function () { if (started && !finished) track('wizard_exit'); });
  async function checkConnection(retry) {
    if (checking) return;
    checking = true;
    var control = form.querySelector('#wizard-reconnect');
    if (control) { control.disabled = true; control.textContent = '接続を確認しています…'; }
    var result = await data.checkReceiver(loopback, function () { canStart = true; showConnection(); });
    checking = false; canStart = true; connection = result.state;
    localReady = connection === 'local'; cloudReady = connection === 'cloud'; cloudConfig = cloudReady ? result.runtime : {};
    showConnection();
    if (!retry) return;
    status.textContent = ready() ? connectedMessage() : connection === 'stopped' ? '現在、フォームの送信は停止中です。時間をおいて再度お試しいただくか、メールをご利用ください。' : loopback ? '接続できませんでした。npm run dev でローカルサーバーを起動してから、もう一度お試しください。' : '接続できませんでした。時間をおいて再度お試しいただくか、メールをご利用ください。';
    var box = form.querySelector('#wizard-connection');
    if (!box) return; // 待つ間に、ほかの画面へ移っていた
    var notice = form.querySelector('#wizard-connection-note') || note('');
    notice.id = 'wizard-connection-note'; notice.tabIndex = -1; notice.textContent = status.textContent; box.prepend(notice);
    // 押した再確認のボタンは作り直すので、行き場の無くなったフォーカスを次の操作へ移す。ほかの欄に書いている間は動かさない。
    if (!form.contains(document.activeElement)) (form.querySelector(localReady ? '#wizard-next' : '#wizard-reconnect') || notice).focus({ preventScroll: true });
  }
  render();
  checkConnection(false);
})();
