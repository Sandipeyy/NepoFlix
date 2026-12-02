import { corsHeaders, errorResponse, fetchWithValidatedRedirects, getAllowedHosts, validateMediaTarget } from '../_shared/http.js';

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAX_HEADER_BYTES = 8 * 1024;
const ALLOWED_HEADERS = new Set(['accept', 'origin', 'referer', 'user-agent', 'range']);

function buildForwardHeaders(request, headerJson) {
  const headers = new Headers();
  const range = request.headers.get('range');
  const accept = request.headers.get('accept');
  if (range) headers.set('range', range);
  if (accept) headers.set('accept', accept);
  if (headerJson) {
    if (headerJson.length > MAX_HEADER_BYTES) throw new Error('Headers parameter is too large');
    let overrides;
    try { overrides = JSON.parse(headerJson); } catch { throw new Error('Invalid headers parameter'); }
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Invalid headers parameter');
    for (const [name, value] of Object.entries(overrides)) {
      const key = name.toLowerCase();
      if (!ALLOWED_HEADERS.has(key) || typeof value !== 'string' || value.length > 2048) throw new Error('Unsupported upstream header');
      headers.set(key, value);
    }
  }
  if (!headers.has('accept')) headers.set('accept', '*/*');
  if (!headers.has('user-agent')) headers.set('user-agent', 'Mozilla/5.0');
  return headers;
}

function proxiedUrl(value, baseUrl, proxyOrigin, headersParam, allowedHosts) {
  try {
    const absolute = validateMediaTarget(new URL(value, baseUrl), allowedHosts);
    const proxy = new URL('/m3u8proxy/m3u8-proxy', proxyOrigin);
    proxy.searchParams.set('url', absolute.href);
    if (headersParam) proxy.searchParams.set('headers', headersParam);
    return proxy.href;
  } catch { return null; }
}

function rewritePlaylist(playlist, baseUrl, proxyOrigin, headersParam, allowedHosts) {
  return playlist.split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (match, uri) => {
        const rewritten = proxiedUrl(uri, baseUrl, proxyOrigin, headersParam, allowedHosts);
        return rewritten ? 'URI="' + rewritten + '"' : match;
      });
    }
    const rewritten = proxiedUrl(trimmed, baseUrl, proxyOrigin, headersParam, allowedHosts);
    return rewritten || line;
  }).join('\n');
}

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders({
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'access-control-allow-headers': 'Range, Content-Type',
    'access-control-expose-headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type',
  }) });
  if (request.method !== 'GET' && request.method !== 'HEAD') return errorResponse('Method not allowed', 405);

  const requestUrl = new URL(request.url);
  const rawTarget = requestUrl.searchParams.get('url');
  if (!rawTarget) return errorResponse('Missing url', 400);
  const allowedHosts = getAllowedHosts(env);
  let target, headers;
  try {
    target = validateMediaTarget(rawTarget, allowedHosts);
    headers = buildForwardHeaders(request, requestUrl.searchParams.get('headers'));
  } catch (error) { return errorResponse(error.message || 'Invalid request', 400); }

  try {
    const { upstream, target: finalTarget } = await fetchWithValidatedRedirects(target, headers, allowedHosts);
    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist = /mpegurl/i.test(contentType) || finalTarget.pathname.toLowerCase().endsWith('.m3u8');
    const outputHeaders = corsHeaders({
      'cache-control': 'no-store',
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'access-control-allow-headers': 'Range, Content-Type',
      'access-control-expose-headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type',
    });
    for (const name of ['accept-ranges', 'content-length', 'content-range', 'content-type', 'etag', 'last-modified']) {
      const value = upstream.headers.get(name);
      if (value) outputHeaders.set(name, value);
    }
    if (request.method === 'HEAD') return new Response(null, { status: upstream.status, headers: outputHeaders });

    if (isPlaylist && upstream.ok) {
      const declaredLength = Number(upstream.headers.get('content-length') || 0);
      if (declaredLength > MAX_PLAYLIST_BYTES) return errorResponse('Playlist is too large', 413);
      const playlist = await upstream.text();
      if (new TextEncoder().encode(playlist).byteLength > MAX_PLAYLIST_BYTES) return errorResponse('Playlist is too large', 413);
      const rewritten = rewritePlaylist(playlist, finalTarget.href, requestUrl.origin,
        requestUrl.searchParams.get('headers'), allowedHosts);
      outputHeaders.set('content-type', 'application/vnd.apple.mpegurl; charset=utf-8');
      outputHeaders.delete('content-length');
      return new Response(rewritten, { status: upstream.status, headers: outputHeaders });
    }
    return new Response(upstream.body, { status: upstream.status, headers: outputHeaders });
  } catch { return errorResponse('Unable to fetch the requested media source', 502); }
}
