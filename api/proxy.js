// api/proxy.js
export const config = { runtime: 'edge' };

const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_REDIRECTS = 3;
const ALLOWED_HEADERS = new Set([
  'accept',
  'content-type',
  'origin',
  'referer',
  'user-agent',
]);

const DEFAULT_ALLOWED_HOSTS = [
  'hianime.nz',
  'zenime.site',
  'megaplay.buzz',
  'archive.org',
];

function cors(extra = {}) {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'Content-Type',
    'access-control-max-age': '86400',
    ...extra,
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: cors({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }),
  });
}

function getAllowedHosts() {
  const configured = (process.env.MEDIA_PROXY_ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return [...new Set([...DEFAULT_ALLOWED_HOSTS, ...configured])];
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) {
    return false;
  }

  const octets = parts.map(Number);
  if (octets.some((part) => part > 255)) return true;

  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function validateTarget(value, allowedHosts) {
  let target;

  try {
    target = new URL(value);
  } catch {
    throw new Error('Invalid target URL');
  }

  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isAllowedHost = allowedHosts.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`)
  );

  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS targets are supported');
  }

  if (
    !isAllowedHost ||
    target.username ||
    target.password ||
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal' ||
    hostname.includes(':') ||
    isPrivateIpv4(hostname)
  ) {
    throw new Error('Target host is not in the media proxy allowlist');
  }

  if (target.port && target.port !== '80' && target.port !== '443') {
    throw new Error('Non-standard target ports are not supported');
  }

  target.hash = '';
  return target;
}

function buildHeaders(input) {
  if (input === undefined) return new Headers({ Accept: '*/*' });
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid upstream headers');
  }

  const headers = new Headers({ Accept: '*/*' });

  for (const [name, value] of Object.entries(input)) {
    const key = name.toLowerCase();
    if (!ALLOWED_HEADERS.has(key) || typeof value !== 'string' || value.length > 2048) {
      throw new Error('Unsupported upstream header');
    }
    headers.set(key, value);
  }

  if (!headers.has('user-agent')) headers.set('user-agent', 'Mozilla/5.0');
  return headers;
}

async function fetchAllowedTarget(initialTarget, headers) {
  let target = initialTarget;
  const allowedHosts = getAllowedHosts();

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const upstream = await fetch(target.href, {
      method: 'GET',
      headers,
      redirect: 'manual',
    });

    if (![301, 302, 303, 307, 308].includes(upstream.status)) {
      return upstream;
    }

    const location = upstream.headers.get('location');
    if (!location || redirectCount === MAX_REDIRECTS) {
      return upstream;
    }

    target = validateTarget(new URL(location, target).href, allowedHosts);
  }

  throw new Error('Too many upstream redirects');
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors() });
  }

  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const contentLength = Number(req.headers.get('content-length') || 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return json({ error: 'request_too_large' }, 413);
  }

  let payload;
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return json({ error: 'request_too_large' }, 413);
    }
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return json({ error: 'invalid_request' }, 400);
  }

  if (payload.method !== undefined && (typeof payload.method !== 'string' || payload.method.toUpperCase() !== 'GET')) {
    return json({ error: 'upstream_method_not_allowed' }, 400);
  }

  if (payload.cf) {
    return json({ error: 'cloudflare_scraping_mode_not_supported' }, 400);
  }

  let target;
  let headers;

  try {
    if (typeof payload.url !== 'string' || !payload.url.trim()) {
      throw new Error('A target URL is required');
    }
    target = validateTarget(payload.url, getAllowedHosts());
    headers = buildHeaders(payload.headers);
  } catch (error) {
    return json({ error: error.message || 'invalid_request' }, 400);
  }

  try {
    const upstream = await fetchAllowedTarget(target, headers);
    const responseHeaders = cors({
      'cache-control': 'no-store',
      'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
    });

    for (const name of ['content-length', 'content-range', 'accept-ranges', 'last-modified']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders[name] = value;
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    return json({ error: 'upstream_request_failed' }, 502);
  }
}
