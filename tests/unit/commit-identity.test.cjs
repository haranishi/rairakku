const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const script = resolve(__dirname, '../../scripts/check-commit-identity.mjs');
const anonymous = '100+fixture@users.noreply.github.com';
const fixtureMail = 'fixture@private.example';

function fixture(t) {
  const root = resolve(__dirname, '../../.cache');
  mkdirSync(root, { recursive: true });
  const cwd = mkdtempSync(join(root, 'identity-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (args, extra = {}) => execFileSync('git', args, { cwd, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '--template=', '--initial-branch=main']);
  git(['config', 'user.name', 'Fixture']);
  git(['config', 'user.email', anonymous]);
  git(['config', 'commit.gpgsign', 'false']);
  const commit = (author = anonymous, committer = anonymous) => {
    git(['commit', '--allow-empty', '-m', 'fixture'], { GIT_AUTHOR_EMAIL: author, GIT_COMMITTER_EMAIL: committer });
    return git(['rev-parse', 'HEAD']);
  };
  const run = (args, extra = {}) => spawnSync(process.execPath, [script, ...args], {
    cwd, env: { ...env, ...extra }, encoding: 'utf8',
  });
  return { cwd, git, commit, run };
}
test('new anonymous commits pass even when older public history uses another address', t => {
  const f = fixture(t), base = f.commit(fixtureMail), head = f.commit();
  const result = f.run(['--base', base, '--head', head]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /1 checked/);
});
for (const kind of ['author', 'committer']) {
  test('rejects a new non-anonymous ' + kind + ' without printing its address', t => {
    const f = fixture(t), base = f.commit();
    const head = kind === 'author' ? f.commit(fixtureMail) : f.commit(anonymous, fixtureMail);
    const result = f.run(['--base', base, '--head', head]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(kind));
    assert.ok(!(result.stdout + result.stderr).includes(fixtureMail));
  });
}
test('accepts the GitHub merge service noreply identity', t => {
  const f = fixture(t), base = f.commit(), head = f.commit(anonymous, 'noreply@github.com');
  assert.equal(f.run(['--base', base, '--head', head]).status, 0);
});
test('checks future local author and committer settings before committing', t => {
  const f = fixture(t); f.commit();
  assert.equal(f.run(['--check-config']).status, 0);
  f.git(['config', 'user.email', fixtureMail]);
  const result = f.run(['--check-config']);
  assert.equal(result.status, 1);
  assert.ok(!(result.stdout + result.stderr).includes(fixtureMail));
});
test('pull_request and push use their exact new commit ranges', t => {
  const f = fixture(t), base = f.commit(fixtureMail), head = f.commit();
  const path = join(f.cwd, 'event.json');
  for (const [name, data] of [['pull_request', { pull_request: { base: { sha: base }, head: { sha: head } } }],
    ['push', { before: base, after: head }]]) {
    writeFileSync(path, JSON.stringify(data));
    assert.equal(f.run([], { GITHUB_EVENT_PATH: path, GITHUB_EVENT_NAME: name }).status, 0);
  }
});
test('missing history, malformed ranges and unsupported events fail with redacted output', t => {
  const f = fixture(t), base = f.commit();
  for (const args of [[], ['--base', 'main', '--head', base], ['--base', '0'.repeat(40), '--head', base],
    ['--base', 'f'.repeat(40), '--head', base], ['--head', base, '--base', base]]) {
    const result = f.run(args, { GITHUB_EVENT_PATH: '', GITHUB_EVENT_NAME: '' });
    assert.equal(result.status, 1);
    assert.ok(!(result.stdout + result.stderr).includes(fixtureMail));
  }
});

test('checks every new commit, including a private author before an anonymous tip', t => {
  const f = fixture(t), base = f.commit();
  const bad = f.commit(fixtureMail);
  const head = f.commit();
  const result = f.run(['--base', base, '--head', head]);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(bad.slice(0, 12)));
  assert.ok(!(result.stdout + result.stderr).includes(fixtureMail));
});
