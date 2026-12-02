import { jsonResponse } from '../_shared/http.js';

const TMDB_API_BASE = 'https://api.themoviedb.org/3/';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS',
  } });
  if (request.method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405);

  const token = env.TMDB_READ_ACCESS_TOKEN;
  if (typeof token !== 'string' || !token.trim()) return jsonResponse({ error: 'tmdb_not_configured' }, 503);

  const route = new URL(request.url).searchParams.get('path');
  if (!route || !route.startsWith('/') || route.startsWith('//')) return jsonResponse({ error: 'invalid_tmdb_path' }, 400);

  let upstreamUrl;
  try { upstreamUrl = new URL(route.slice(1), TMDB_API_BASE); }
  catch { return jsonResponse({ error: 'invalid_tmdb_path' }, 400); }
  if (upstreamUrl.origin !== 'https://api.themoviedb.org' || !upstreamUrl.pathname.startsWith('/3/')) {
    return jsonResponse({ error: 'invalid_tmdb_path' }, 400);
  }

  try {
    const upstream = await fetch(upstreamUrl, { method: 'GET', headers: {
      Authorization: 'Bearer ' + token.trim().replace(/^Bearer\s+/i, ''),
      Accept: 'application/json',
    } });
    return new Response(await upstream.text(), { status: upstream.status, headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'public, max-age=60, s-maxage=300',
    } });
  } catch { return jsonResponse({ error: 'tmdb_request_failed' }, 502); }
}
