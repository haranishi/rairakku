// 受付の確認（contact-data.js の checkReceiver）。3つのフォームが共通で使う。通信と時計は代役で、外へは出ない。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const data = require('../../contact-data.js');
const root = path.resolve(__dirname, '../..');

const cloud = { mode: 'cloud', ready: true, mail: true, turnstileSiteKey: '0xFixtureNotARealSiteKey', policyVersion: '2026-09-17-cloud' };
const local = { mode: 'local', mail: false };
const says = (body, after = 0) => ({ after, reply: () => Response.json(body) });
const status = code => ({ after: 0, reply: () => new Response('', { status: code }) });
const flush = () => new Promise(resolve => setImmediate(resolve));

// 台本の順に答える受付の代役。'hang' は、打ち切られるまで返事をしない。台本が尽きたら最後の答えを繰り返す。
function check(t, script, loopback = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = { now: 0, calls: [], slow: [], result: null };
  t.mock.method(globalThis, 'fetch', (url, { signal, cache }) => {
    const step = script[Math.min(run.calls.length, script.length - 1)];
    run.calls.push({ url, cache, at: run.now });
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      if (step instanceof Error) reject(step);
      else if (step !== 'hang') setTimeout(() => resolve(step.reply()), step.after);
    });
  });
  data.checkReceiver(loopback, () => run.slow.push(run.now)).then(result => { run.result = { ...result, at: run.now }; });
  run.until = async ms => {
    for (; run.now < ms; run.now += 100) { await flush(); t.mock.timers.tick(100); }
    await flush();
  };
  return run;
}

test('受付が答えたら1回で決める。「停止」は、サーバーが受け付けていないと答えたときだけ', async t => {
  for (const [body, loopback, state] of [
    [cloud, false, 'cloud'], [local, true, 'local'],
    [{ mode: 'cloud', ready: false, mail: false }, false, 'stopped'], [{ ready: false }, true, 'stopped'],
  ]) {
    await t.test(state, async t => {
      const run = check(t, [says(body)], loopback);
      await run.until(500);
      assert.equal(run.result?.state, state);
      assert.deepEqual(run.result.runtime, body);
      assert.deepEqual(run.calls.map(call => [call.url, call.cache]), [['/api/runtime', 'no-store']]);
      await run.until(20000);
      assert.equal(run.calls.length, 1, '決まったあとは聞き直さない');
      assert.deepEqual(run.slow, [], '早く決まれば「時間がかかっている」と出さない');
    });
  }
});

test('6秒かかる返事も待つ。時間がかかっていることは、2.5秒で1度だけ知らせる', async t => {
  const run = check(t, [says(cloud, 6000)]);
  await run.until(5900);
  assert.equal(run.result, null);
  assert.equal(run.slow.length, 1);
  assert.ok(run.slow[0] >= 2400 && run.slow[0] <= 2600, String(run.slow));
  await run.until(6200);
  assert.equal(run.result?.state, 'cloud');
  assert.equal(run.calls.length, 1);
  assert.equal(run.slow.length, 1);
});

test('返事がなければ10秒で打ち切って自動でやり直し、つながれば送れる', async t => {
  const run = check(t, ['hang', says(cloud)]);
  await run.until(9900);
  assert.equal(run.calls.length, 1);
  assert.equal(run.result, null);
  await run.until(12000);
  assert.equal(run.calls.length, 2);
  assert.equal(run.result?.state, 'cloud');
});

test('やり直しの途中で「受け付けていない」と答えたら、停止にする', async t => {
  const run = check(t, [status(503), says({ mode: 'cloud', ready: false })]);
  await run.until(3000);
  assert.equal(run.calls.length, 2);
  assert.equal(run.result?.state, 'stopped');
});

test('確かめられないときは3回で終え、「停止」とは決めつけない', async t => {
  for (const [name, step, limit] of [
    ['つながらない', new TypeError('Failed to fetch'), 4000], ['404', status(404), 4000], ['500', status(500), 4000],
    ['JSON でない', { after: 0, reply: () => new Response('<!doctype html>') }, 4000], ['null', says(null), 4000], ['空', says({}), 4000],
    ['同意文の版が違う', says({ ...cloud, policyVersion: '2026-01-01-cloud' }), 4000], ['鍵の形が違う', says({ ...cloud, turnstileSiteKey: '' }), 4000],
    ['手元の確認用サーバーなのに、手元ではない', says(local), 4000], ['ずっと返事がない', 'hang', 34000],
  ]) {
    await t.test(name, async t => {
      const run = check(t, [step]);
      await run.until(limit);
      assert.equal(run.result?.state, 'unreachable');
      assert.equal(run.calls.length, 3);
      const gaps = run.calls.slice(1).map((call, i) => call.at - run.calls[i].at);
      assert.ok(gaps[0] >= 700 && gaps[1] >= 1900, '間を置いてやり直す: ' + gaps);
      assert.ok(run.slow.length <= 1);
      await run.until(limit + 20000);
      assert.equal(run.calls.length, 3, '際限なく聞き続けない');
    });
  }
});

test('3つのフォームは同じ確認を使い、それぞれで打ち切りや判定を持たない', () => {
  for (const file of ['contact.js', 'contact-quick.js', 'start.js']) {
    const source = readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /await data\.checkReceiver\(loopback, /, file);
    assert.doesNotMatch(source, /\/api\/runtime|turnstileSiteKey \|\|/, file);
  }
});

test('「停止中」の文と「つながらない」の文は別々に置き、どちらにも代わりの連絡先を書く', async () => {
  const { parse } = await import('parse5');
  const attr = (node, key) => node?.attrs?.find(item => item.name === key)?.value;
  const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');
  for (const file of ['index.html', 'lp.html', 'lp-b.html', 'start.html']) {
    const nodes = [];
    (function walk(node) { nodes.push(node); (node.childNodes || []).forEach(walk); })(parse(readFileSync(path.join(root, file), 'utf8')));
    const byId = id => nodes.find(node => attr(node, 'id') === id);
    for (const id of ['quick-offline', 'quick-stopped', 'quick-unreachable']) assert.equal(attr(byId(id), 'hidden'), '', `${file} #${id} は、確認が終わるまで出さない`);
    assert.match(text(byId('quick-stopped')), /停止中です。.*メール・電話・Instagram/, file);
    assert.match(text(byId('quick-unreachable')), /接続できませんでした。.*メール・電話・Instagram/, file);
    assert.doesNotMatch(text(byId('quick-unreachable')), /停止/, file);
  }
});
