// Loopback-only preview. No mail, Google APIs, analytics provider or deployment.
import http from 'node:http';
import { readFile, stat, mkdir, writeFile, appendFile, link, unlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { canonicalLink, collectPages, llmsFull, markdownType } from './build-ai-files.mjs';

const brotliCache = new Map();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = createRequire(import.meta.url)('../contact-data.js');
const port = Number(process.env.RAIRAKKU_PORT || 4267);
const storage = path.resolve(process.env.RAIRAKKU_LOCAL_DATA || path.join(root, '.local'));
const origin = `http://127.0.0.1:${port}`;
const origins = new Set([origin, `http://localhost:${port}`]);
const files = new Set(['index.html', 'works.html', 'services.html', 'about.html', 'blog.html', 'news.html', 'legal.html', 'privacy.html', '404.html', 'privacy-mozaiker.html', 'privacy-sonomama-code.html', 'mozaiker.html', 'sonomama-code.html', 'app.js', 'motion.js', 'hero-gl.js', 'fonts.js', 'styles.css', 'motion.css', 'contact-data.js', 'contact.js', 'contact-quick.js', 'contact.css', 'site-events.js', 'ads-config.js', 'analytics.js', 'favicon.svg', 'robots.txt', 'sitemap.xml', 'llms.txt', 'site.webmanifest']);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const rates = new Map();
const events = new Set(['page_view', 'contact_click', 'wizard_start', 'wizard_step', 'wizard_exit', 'wizard_success', 'wizard_error', 'quick_start', 'quick_success', 'quick_error', 'vendor_pitch_success', 'need_select']);
const steps = new Set([...Object.keys(data.questions), 'theme', 'summary', 'contact']);
['start.html', 'start.css', 'start.js'].forEach(f => files.add(f));
['lp.html', 'lp.css', 'lp-draft.js', 'lp-b.html', 'lp-b.css'].forEach(f => files.add(f));
const pages = new Set([...files].filter(f => f.endsWith('.html')).map(f => f.slice(0, -5)));
const placements = new Set(['header', 'footer', 'floating', 'body', 'email', 'phone', 'instagram']);

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function fail(status) { const e = new Error('request rejected'); e.status = status; throw e; }
async function json(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) fail(415);
  let size = 0, chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 32768) fail(413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400); }
}
function validateContact(body) {
  if (!body || typeof body !== 'object' || !uuid.test(body.id || '') || body.website || body.consent !== true ||
      (body.form !== undefined && body.form !== 'quick') ||
      !(body.form === 'quick' ? data.validQuickAnswers(body.answers) : data.validAnswers(body.answers))) fail(422);
  const quick = body.form === 'quick';
  if (quick && (Array.isArray(body) || typeof body.id !== 'string' || body.website !== '')) fail(422);
  const hasPurpose = quick && body.answers.purpose !== undefined;
  const purpose = hasPurpose ? data.purposes[body.answers.purpose] : 'consult';
  const validated = data.validateContactFields(body.contact, body.consent, quick ? 'quick' : undefined, purpose);
  if (Object.keys(validated.errors).length) fail(422);
  const contact = validated.value;
  const keys = quick ? (hasPurpose ? data.quickRouteFor(purpose) : data.quickRoute) : data.route(body.answers);
  const answers = Object.fromEntries(keys.filter(k => data.questions[k]).map(k => [k, body.answers[k]]));
  const memo = Object.fromEntries(Object.entries(answers).map(([key, value]) => [data.questions[key].label, (Array.isArray(value) ? value : [value]).map(i => data.questions[key].options[i]).join('、')]));
  return { id: quick ? body.id.toLowerCase() : body.id, receivedAt: new Date().toISOString(), mode: 'local', consent: true, policyVersion: '2026-09-17-local', answers, contact, memo, theme: quick ? data.quickTheme(answers) : data.theme(answers), recommendation: quick ? data.quickRecommendation(answers) : data.recommendation(answers), ...(quick ? { form: 'quick' } : {}) };
}
async function existingReceipt(target, receipt) {
  try {
    const existing = JSON.parse(await readFile(target, 'utf8'));
    return existing.form === receipt.form && JSON.stringify(existing.contact) === JSON.stringify(receipt.contact) && JSON.stringify(existing.answers) === JSON.stringify(receipt.answers) ? 200 : 409;
  } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

// /lab/ の下は、リポジトリの lab/ に置いたファイルだけを配る。manifest・隠しファイル・上の階層への参照は404。
async function resolveMounted(pathname) {
  if (pathname === '/lab') return { redirect: '/lab/' };
  const parts = pathname.slice(1).split('/');
  if (parts.some(part => part === '..' || (part.startsWith('.') && part !== '')) || ['MOUNT-MANIFEST.json', '_headers'].includes(parts.at(-1))) return null;
  let relative = parts.join('/');
  if (pathname.endsWith('/')) relative += 'index.html';
  else if (!path.extname(relative)) {
    // ディレクトリなら末尾にスラッシュを付けて308（Cloudflare Pages と同じ）。
    try { if ((await stat(path.resolve(root, relative))).isDirectory()) return { redirect: `${pathname}/` }; } catch { /* 無ければ404 */ }
    return null;
  }
  return types[path.extname(relative)] ? { relative } : null;
}

async function replyMountedNotFound(req, res) {
  let page;
  try { page = await readFile(path.resolve(root, 'lab/404.html')); } catch { return reply(res, 404, { error: 'not_found' }); }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Length', page.length);
  res.writeHead(404);
  return req.method === 'HEAD' ? res.end() : res.end(page);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!origins.has(`http://${req.headers.host}`)) return reply(res, 403, { error: 'invalid_host' });
    const url = new URL(req.url, origin);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/runtime' && req.method === 'GET') return reply(res, 200, { mode: 'local', mail: false });
      if (req.method !== 'POST') return reply(res, 405, { error: 'method_not_allowed' });
      if (!origins.has(req.headers.origin)) return reply(res, 403, { error: 'same_origin_required' });
      if (!['/api/contact', '/api/events'].includes(pathname)) return reply(res, 404, { error: 'not_found' });
      const body = await json(req);
      if (pathname === '/api/events') {
        const kinds = { n01: 'latent', n02: 'latent', n03: 'explicit', n04: 'latent', n05: 'explicit' };
        if (body?.event === 'need_select' && (!Object.hasOwn(kinds, body.need_id) || kinds[body.need_id] !== body.need_kind)) return reply(res, 422, { error: 'invalid_event' });
        if (body?.event !== 'need_select' && (body?.need_id !== undefined || body?.need_kind !== undefined)) return reply(res, 422, { error: 'invalid_event' });
        if (!body || !events.has(body.event) || !pages.has(body.page) || (body.step !== undefined && !steps.has(body.step)) || (body.placement !== undefined && !placements.has(body.placement)) || Object.keys(body).some(k => !['event', 'page', 'step', 'placement', 'need_id', 'need_kind'].includes(k))) return reply(res, 422, { error: 'invalid_event' });
        await mkdir(storage, { recursive: true, mode: 0o700 });
        await appendFile(path.join(storage, 'events.ndjson'), JSON.stringify({ at: new Date().toISOString(), ...body }) + '\n', { mode: 0o600 });
        return reply(res, 200, { recorded: true, mode: 'local' });
      }
      const receipt = validateContact(body);
      // Retrying the same valid request is safe, including after a server restart.
      const inbox = path.join(storage, 'inbox');
      const target = path.join(inbox, receipt.id + '.json');
      const existing = await existingReceipt(target, receipt);
      if (existing) return reply(res, existing, existing === 409 ? { error: 'id_conflict' } : { received: true, mode: 'local', id: receipt.id });
      const key = req.socket.remoteAddress;
      const recent = (rates.get(key) || []).filter(t => Date.now() - t < 60000);
      if (recent.length >= 20) return reply(res, 429, { error: 'please_wait' });
      recent.push(Date.now()); rates.set(key, recent);
      await mkdir(inbox, { recursive: true, mode: 0o700 });
      // Publish a fully-written receipt atomically, without overwriting another
      // concurrent submission. Only this request's temporary file is removed.
      const temporary = path.join(inbox, `.${receipt.id}.${randomUUID()}.tmp`);
      await writeFile(temporary, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      try {
        try { await link(temporary, target); }
        catch (e) {
          if (e.code !== 'EEXIST') throw e;
          const status = await existingReceipt(target, receipt);
          return reply(res, status || 500, status === 200 ? { received: true, mode: 'local', id: receipt.id } : { error: 'id_conflict' });
        }
      } finally { await unlink(temporary); }
      return reply(res, 201, { received: true, mode: 'local', id: receipt.id });
    }
    if (!['GET', 'HEAD'].includes(req.method)) return reply(res, 405, { error: 'method_not_allowed' });
    if (pathname === '/llms-full.txt' || pathname.endsWith('.md')) {
      const publicPages = collectPages(root);
      const page = publicPages.find(p => p.mdPath === pathname);
      if (!page && pathname !== '/llms-full.txt') return reply(res, 404, { error: 'not_found' });
      const text = page ? page.markdown : llmsFull(publicPages);
      res.setHeader('Content-Type', page ? markdownType : 'text/plain; charset=utf-8');
      if (page) res.setHeader('Link', canonicalLink(page));
      res.setHeader('Content-Length', Buffer.byteLength(text));
      return req.method === 'HEAD' ? res.end() : res.end(text);
    }
    let relative = pathname === '/' ? 'index.html' : pathname.slice(1);
    const mounted = pathname === '/lab' || pathname.startsWith('/lab/');
    if (mounted) {
      // 個人サイト（/lab/）。ビルド済みの静的ファイルを、Cloudflare Pages と同じ挙動（/lab → 308 /lab/）で配る。
      const hit = await resolveMounted(pathname);
      if (hit?.redirect) { res.writeHead(308, { Location: hit.redirect }); return res.end(); }
      // 見つからないとき（manifest・隠しファイルなど配らないものを含む）は、Cloudflare Pages と同じく、いちばん近い 404.html（lab/404.html）を 404 で返す。
      if (!hit || !(await stat(path.resolve(root, hit.relative)).then(info => info.isFile(), () => false))) return replyMountedNotFound(req, res);
      relative = hit.relative;
    } else if (!path.extname(relative)) relative += '.html';
    if (!mounted && !files.has(relative) && !(relative.startsWith('assets/') && relative.split('/').every(p => p && !p.startsWith('.')) && types[path.extname(relative)])) return reply(res, 404, { error: 'not_found' });
    const target = path.resolve(root, relative);
    if (!target.startsWith(root + path.sep)) return reply(res, 404, { error: 'not_found' });
    let info;
    try { info = await stat(target); } catch { return reply(res, 404, { error: 'not_found' }); }
    if (!info.isFile()) return reply(res, 404, { error: 'not_found' });
    res.setHeader('Content-Type', types[path.extname(relative)] || 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    let start = 0, end = info.size - 1, code = 200;
    if (req.headers.range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (!match) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); return res.end(); }
      start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), end) : end;
      if (start > end || start >= info.size) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); return res.end(); }
      code = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
    }
    // 本番（Cloudflare Pages）は文字のファイルを brotli で配る。手元の測定（LCP・転送量）を本番に近づけるため、同じにする。
    const type = types[path.extname(relative)] || '';
    if (code === 200 && /^(text\/|application\/json|image\/svg\+xml)/.test(type) && /\bbr\b/.test(req.headers['accept-encoding'] || '')) {
      const key = `${target}:${info.mtimeMs}`;
      let packed = brotliCache.get(key);
      if (!packed) { packed = brotliCompressSync(await readFile(target), { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }); brotliCache.set(key, packed); }
      res.setHeader('Content-Encoding', 'br');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', packed.length);
      res.writeHead(200);
      return req.method === 'HEAD' ? res.end() : res.end(packed);
    }
    res.setHeader('Content-Length', Math.max(0, end - start + 1));
    res.writeHead(code);
    if (req.method === 'HEAD' || !info.size) return res.end();
    const stream = createReadStream(target, { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch (e) {
    // Never log request bodies, query strings, contact details or exception stacks.
    if (!res.headersSent) reply(res, e.status || 500, { error: 'request_failed' });
    else res.end();
  }
});
server.requestTimeout = 15000;
server.on('error', () => { console.error('Local preview could not start. Choose another RAIRAKKU_PORT.'); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log(`Local preview: ${origin} — inbox stays on this computer; no email is sent.`));
