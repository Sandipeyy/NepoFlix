// api/tmdb.js
export const config = { runtime: 'edge' };

const TMDB_API_BASE = 'https://api.themoviedb.org/3/';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export default async function handler(req) {
  if (req.method !== 'GET') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  if (!token) {
    return json({ error: 'tmdb_not_configured' }, 503);
  }

  const requestUrl = new URL(req.url);
  const route = requestUrl.searchParams.get('path');

  if (!route || !route.startsWith('/') || route.startsWith('//')) {
    return json({ error: 'invalid_tmdb_path' }, 400);
  }

  let upstreamUrl;
  try {
    upstreamUrl = new URL(route.slice(1), TMDB_API_BASE);
  } catch {
    return json({ error: 'invalid_tmdb_path' }, 400);
  }

  if (
    upstreamUrl.origin !== 'https://api.themoviedb.org' ||
    !upstreamUrl.pathname.startsWith('/3/')
  ) {
    return json({ error: 'invalid_tmdb_path' }, 400);
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    const body = await upstream.text();
    return new Response(body, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'application/json',
        'cache-control': 'public, max-age=60, s-maxage=300',
      },
    });
  } catch {
    return json({ error: 'tmdb_request_failed' }, 502);
  }
}
