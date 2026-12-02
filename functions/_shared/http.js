const DEFAULT_ALLOWED_HOSTS = ['hianime.nz', 'zenime.site', 'megaplay.buzz', 'archive.org'];

export function getAllowedHosts(env) {
  const configured = String(env?.MEDIA_PROXY_ALLOWED_HOSTS || '').split(',')
    .map(host => host.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...DEFAULT_ALLOWED_HOSTS, ...configured])];
}

export function corsHeaders(extra = {}) {
  const headers = new Headers(extra);
  headers.set('access-control-allow-origin', '*');
  headers.set('access-control-max-age', '86400');
  return headers;
}

export function jsonResponse(body, status = 200, extra = {}) {
  const headers = corsHeaders(extra);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers });
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split('.');
  if (parts.length !== 4 || !parts.every(part => /^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some(part => part > 255)) return true;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export function validateMediaTarget(value, allowedHosts) {
  let target;
  try { target = value instanceof URL ? new URL(value.href) : new URL(value); }
  catch { throw new Error('Invalid media URL'); }

  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowed = allowedHosts.some(host => hostname === host || hostname.endsWith('.' + host));
  if ((target.protocol !== 'https:' && target.protocol !== 'http:') ||
      !allowed || target.username || target.password || !hostname ||
      hostname === 'localhost' || hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') || hostname.endsWith('.internal') ||
      hostname === 'metadata.google.internal' || hostname.includes(':') ||
      isPrivateIpv4(hostname)) {
    throw new Error('Media host is not in the configured allowlist');
  }
  if (target.port && target.port !== '80' && target.port !== '443') {
    throw new Error('Non-standard media ports are not supported');
  }
  target.hash = '';
  return target;
}

export async function fetchWithValidatedRedirects(initialTarget, headers, allowedHosts, maxRedirects = 3) {
  let target = validateMediaTarget(initialTarget, allowedHosts);
  for (let count = 0; count <= maxRedirects; count += 1) {
    const upstream = await fetch(target.href, { method: 'GET', headers, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(upstream.status)) return { upstream, target };
    const location = upstream.headers.get('location');
    if (!location || count === maxRedirects) return { upstream, target };
    target = validateMediaTarget(new URL(location, target), allowedHosts);
  }
  throw new Error('Too many upstream redirects');
}

export function errorResponse(message, status = 400) {
  return new Response(message, {
    status,
    headers: corsHeaders({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }),
  });
}
