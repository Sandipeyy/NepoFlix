import { corsHeaders, fetchWithValidatedRedirects, getAllowedHosts, jsonResponse, validateMediaTarget } from '../_shared/http.js';

const MAX_REQUEST_BYTES = 64 * 1024;
const ALLOWED_HEADERS = new Set(['accept', 'content-type', 'origin', 'referer', 'user-agent']);

function buildHeaders(input) {
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('Invalid upstream headers');
  const headers = new Headers({ Accept: '*/*' });
  for (const [name, value] of Object.entries(input || {})) {
    const key = name.toLowerCase();
    if (!ALLOWED_HEADERS.has(key) || typeof value !== 'string' || value.length > 2048) throw new Error('Unsupported upstream header');
    headers.set(key, value);
  }
  if (!headers.has('user-agent')) headers.set('user-agent', 'Mozilla/5.0');
  return headers;
}

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders({
    'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'Content-Type',
  }) });
  if (request.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, {
    'access-control-allow-methods': 'POST, OPTIONS',
  });

  if (Number(request.headers.get('content-length') || 0) > MAX_REQUEST_BYTES) return jsonResponse({ error: 'request_too_large' }, 413);
  let payload;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) return jsonResponse({ error: 'request_too_large' }, 413);
    payload = JSON.parse(raw);
  } catch { return jsonResponse({ error: 'invalid_json' }, 400); }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return jsonResponse({ error: 'invalid_request' }, 400);
  if (payload.method !== undefined && (typeof payload.method !== 'string' || payload.method.toUpperCase() !== 'GET')) {
    return jsonResponse({ error: 'upstream_method_not_allowed' }, 400);
  }
  if (payload.cf) return jsonResponse({ error: 'cloudflare_scraping_mode_not_supported' }, 400);

  let target, headers;
  try {
    if (typeof payload.url !== 'string' || !payload.url.trim()) throw new Error('A target URL is required');
    target = validateMediaTarget(payload.url, getAllowedHosts(env));
    headers = buildHeaders(payload.headers);
  } catch (error) { return jsonResponse({ error: error.message || 'invalid_request' }, 400); }

  try {
    const { upstream } = await fetchWithValidatedRedirects(target, headers, getAllowedHosts(env));
    const responseHeaders = corsHeaders({
      'cache-control': 'no-store',
      'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'Content-Type',
    });
    for (const name of ['content-length', 'content-range', 'accept-ranges', 'last-modified']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch { return jsonResponse({ error: 'upstream_request_failed' }, 502); }
}
