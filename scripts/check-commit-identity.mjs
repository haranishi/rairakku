import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const anonymousEmail = value => /^[^@\s]+@users\.noreply\.github\.com$/i.test(value)
  || value.toLowerCase() === 'noreply@github.com';
const validSha = value => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
const git = args => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export function checkIdentity(args = process.argv.slice(2), env = process.env) {
  if (args.length === 1 && args[0] === '--check-config') {
    const identities = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].map(key => git(['var', key]));
    return { checked: identities.length, invalid: identities.flatMap((value, index) => {
      const email = value.match(/<([^<>]*)>/)?.[1] || '';
      return anonymousEmail(email) ? [] : [index === 0 ? 'author configuration' : 'committer configuration'];
    }) };
  }
  let base, head;
  if (args.length) {
    if (args.length !== 4 || args[0] !== '--base' || args[2] !== '--head') throw new Error('Specify --base SHA --head SHA');
    [, base, , head] = args;
  } else {
    if (!env.GITHUB_EVENT_PATH) throw new Error('Specify a commit range or --check-config');
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (env.GITHUB_EVENT_NAME === 'pull_request') {
      base = event.pull_request?.base?.sha;
      head = event.pull_request?.head?.sha;
    } else if (env.GITHUB_EVENT_NAME === 'push') {
      base = event.before; head = event.after;
    } else throw new Error('Unsupported event');
  }
  if (!validSha(base || '') || !validSha(head || '') || /^0+$/.test(base) || /^0+$/.test(head)) {
    throw new Error('Invalid commit range');
  }
  const fields = git(['log', '-z', '--format=%H%x00%ae%x00%ce', base + '..' + head]).split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 3) throw new Error('Invalid commit metadata');
  const invalid = [];
  for (let i = 0; i < fields.length; i += 3) {
    if (!validSha(fields[i])) throw new Error('Invalid commit metadata');
    for (const [kind, email] of [['author', fields[i + 1]], ['committer', fields[i + 2]]]) {
      if (!anonymousEmail(email)) invalid.push(fields[i].slice(0, 12) + ' ' + kind);
    }
  }
  return { checked: fields.length / 3, invalid };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = checkIdentity();
    if (result.invalid.length) {
      console.error('Commit identity rejected: ' + result.invalid.join(', ') + '. Email values are hidden.');
      process.exitCode = 1;
    } else console.log('Anonymous commit identity: ' + result.checked + ' checked.');
  } catch {
    console.error('Commit identity check could not complete. Email values and Git output are hidden.');
    process.exitCode = 1;
  }
}
