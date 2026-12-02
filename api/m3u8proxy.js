// api/m3u8proxy.js
export const config = { runtime: 'edge' };

const MAX_REDIRECTS = 3;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const ALLOWED_HEADERS = new Set([
  'accept',
  'origin',
  'referer',
  'user-agent',
  'range',
]);

function cors(extra = {}) {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,HEAD,OPTIONS',
    'access-control-allow-headers': 'Range, Content-Type',
    'access-control-expose-headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type',
    'access-control-max-age': '86400',
    ...extra,
  };
}

function response(body, status, extra = {}) {
  return new Response(body, {
    status,
    headers: cors({
      'cache-control': 'no-store',
      ...extra,
    }),
  });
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
    (a >= 224)
  );
}

function validateTarget(value) {
  let target;

  try {
    target = value instanceof URL ? new URL(value.href) : new URL(value);
  } catch {
    throw new Error('Invalid media URL');
  }

  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS media URLs are supported');
  }

  if (
    target.username ||
    target.password ||
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost.') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata.google'
  ) {
    throw new Error('Media host is not allowed');
  }

  // IP literals are rejected. Providers should use their public DNS hostname.
  if (hostname.includes(':') || isPrivateIpv4(hostname)) {
    throw new Error('IP-address media URLs are not allowed');
  }

  if (target.port && target.port !== '80' && target.port !== '443') {
    throw new Error('Non-standard media ports are not allowed');
  }

  target.hash = '';
  return target;
}

function buildForwardHeaders(req, headerJson) {
  const headers = new Headers();
  const incomingRange = req.headers.get('range');
  const incomingAccept = req.headers.get('accept');

  if (incomingRange) headers.set('range', incomingRange);
  if (incomingAccept) headers.set('accept', incomingAccept);

  if (headerJson) {
    let overrides;
    try {
      overrides = JSON.parse(headerJson);
    } catch {
      throw new Error('Invalid headers parameter');
    }

    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      throw new Error('Invalid headers parameter');
    }

    for (const [name, value] of Object.entries(overrides)) {
      const key = name.toLowerCase();
      if (!ALLOWED_HEADERS.has(key) || typeof value !== 'string' || value.length > 2048) {
        throw new Error('Unsupported upstream header');
      }
      headers.set(key, value);
    }
  }

  if (!headers.has('accept')) headers.set('accept', '*/*');
  if (!headers.has('user-agent')) headers.set('user-agent', 'Mozilla/5.0');
  return headers;
}

function decodeBlobLike(line) {
  try {
    const value = new URL(line).searchParams.get('v');
    if (!value) return null;

    const decoded = decodeURIComponent(value);
    if (/^https?:\/\//i.test(decoded)) return decoded;

    let base64 = decoded.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) base64 += '=';
    const result = atob(base64);
    return /^https?:\/\//i.test(result) ? result : null;
  } catch {
    return null;
  }
}

function proxiedUrl(value, baseUrl, proxyOrigin, headersParam) {
  let absolute;
  try {
    absolute = validateTarget(new URL(value, baseUrl));
  } catch {
    return null;
  }

  const proxy = new URL('/m3u8proxy/m3u8-proxy', proxyOrigin);
  proxy.searchParams.set('url', absolute.href);
  if (headersParam) proxy.searchParams.set('headers', headersParam);
  return proxy.href;
}

function rewritePlaylist(playlist, baseUrl, proxyOrigin, headersParam) {
  const lines = playlist.split(/\r?\n/);

  return lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    // HLS tags such as EXT-X-KEY and EXT-X-MAP carry media URLs in URI attributes.
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (match, uri) => {
        const rewritten = proxiedUrl(uri, baseUrl, proxyOrigin, headersParam);
        return rewritten ? `URI="${rewritten}"` : match;
      });
    }

    let source = trimmed;
    if (/^blob:https?:/i.test(source)) {
      source = decodeBlobLike(source);
      if (!source) return line;
    }

    const rewritten = proxiedUrl(source, baseUrl, proxyOrigin, headersParam);
    return rewritten || line;
  }).join('\n');
}

async function fetchPublicTarget(initialTarget, headers) {
  let target = validateTarget(initialTarget);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const upstream = await fetch(target.href, {
      method: 'GET',
      headers,
      redirect: 'manual',
    });

    if (![301, 302, 303, 307, 308].includes(upstream.status)) {
      return { upstream, target };
    }

    const location = upstream.headers.get('location');
    if (!location || redirects === MAX_REDIRECTS) {
      return { upstream, target };
    }

    target = validateTarget(new URL(location, target));
  }

  throw new Error('Too many upstream redirects');
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors() });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return response('Method not allowed', 405, { allow: 'GET, HEAD, OPTIONS' });
  }

  const requestUrl = new URL(req.url);
  const rawTarget = requestUrl.searchParams.get('url');
  const headersParam = requestUrl.searchParams.get('headers');

  if (!rawTarget) return response('Missing url', 400);

  let target;
  let forwardHeaders;

  try {
    let decodedTarget = rawTarget;
    try {
      target = validateTarget(decodedTarget);
    } catch {
      decodedTarget = decodeURIComponent(rawTarget);
      target = validateTarget(decodedTarget);
    }
    forwardHeaders = buildForwardHeaders(req, headersParam);
  } catch (error) {
    return response(error.message || 'Invalid request', 400);
  }

  try {
    const { upstream, target: finalTarget } = await fetchPublicTarget(target, forwardHeaders);
    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist =
      /mpegurl/i.test(contentType) ||
      finalTarget.pathname.toLowerCase().endsWith('.m3u8');

    const headers = new Headers();
    for (const name of [
      'accept-ranges',
      'content-length',
      'content-range',
      'content-type',
      'etag',
      'last-modified',
    ]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }

    if (req.method === 'HEAD') {
      return new Response(null, {
        status: upstream.status,
        headers: cors(Object.fromEntries(headers.entries())),
      });
    }

    if (isPlaylist && upstream.ok) {
      const declaredLength = Number(upstream.headers.get('content-length') || 0);
      if (declaredLength > MAX_PLAYLIST_BYTES) {
        return response('Playlist is too large', 413);
      }

      const playlist = await upstream.text();
      if (new TextEncoder().encode(playlist).byteLength > MAX_PLAYLIST_BYTES) {
        return response('Playlist is too large', 413);
      }

      const rewritten = rewritePlaylist(
        playlist,
        finalTarget.href,
        requestUrl.origin,
        headersParam
      );

      headers.set('content-type', 'application/vnd.apple.mpegurl; charset=utf-8');
      headers.set('cache-control', 'no-store');
      return new Response(rewritten, {
        status: upstream.status,
        headers: cors(Object.fromEntries(headers.entries())),
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: cors(Object.fromEntries(headers.entries())),
    });
  } catch {
    return response('Unable to fetch the requested media source', 502);
  }
}
