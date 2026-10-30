// 別ゾーン中継で失われる接続元IPの代わりに、署名付きのハッシュだけを送る。
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
let savedSecret, savedKey;

export async function createClientProof(request, env, targetUrl, now = Date.now()) {
  const secret = env?.HUNDRED_DAYS_API_PROXY_SECRET;
  // 旧版からの段階的な反映に対応。保護済みの行き先は署名なしのWorkerを拒否する。
  if (!secret) return null;
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('Proxy identity unavailable');
  const ip = request.headers.get('cf-connecting-ip')?.trim().toLowerCase();
  if (!ip || ip.length > 128 || ip === '2a06:98c0:3600::103') throw new Error('Proxy identity unavailable');
  const id = hex(await crypto.subtle.digest('SHA-256', encoder.encode(ip)));
  const stamp = String(Math.floor(now / 1000));
  const target = new URL(targetUrl);
  const message = JSON.stringify(['hundred-days-api-v1', stamp, id, request.method, target.pathname + target.search]);
  if (savedSecret !== secret) {
    savedKey = await crypto.subtle.importKey('raw', encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    savedSecret = secret;
  }
  const signature = hex(await crypto.subtle.sign('HMAC', savedKey, encoder.encode(message)));
  return { 'x-hundred-client': id, 'x-hundred-time': stamp, 'x-hundred-signature': signature };
}

export function apiBrowserAllowed(request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return false;
  const site = request.headers.get('sec-fetch-site');
  return !site || ['same-origin', 'none'].includes(site);
}
