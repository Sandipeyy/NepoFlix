const DEFAULT_BRANCH = 'main';

function parseHttpsUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a valid provider repository URL.');
  }

  const host = url.hostname.toLowerCase();
  const ipLiteral = host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    ipLiteral ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Provider repositories must use a public HTTPS URL.');
  }

  url.hash = '';
  return url;
}

function githubSource(url) {
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repository = parts[1].replace(/\.git$/i, '');
  let branch = DEFAULT_BRANCH;

  if (parts[2] === 'tree' && parts.length > 3) {
    branch = parts.slice(3).map(decodeURIComponent).join('/');
  }

  if (!owner || !repository || !branch) {
    throw new Error('The GitHub repository URL is incomplete.');
  }

  return {
    author: `${owner}/${repository}@${branch}`,
    url: `https://raw.githubusercontent.com/${owner}/${repository}/refs/heads/${branch}`,
    manifestUrl: null,
  };
}

export function createProviderSource(input) {
  const value = String(input || '').trim();
  if (!value) throw new Error('Provider repository URL is required.');

  const url = parseHttpsUrl(value);
  if (url.hostname.toLowerCase() === 'github.com') {
    const source = githubSource(url);
    if (!source) throw new Error('Use a GitHub repository URL such as https://github.com/owner/vega-providers.');
    return source;
  }

  if (url.hostname.toLowerCase() === 'raw.githubusercontent.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 4) throw new Error('The raw GitHub URL must include owner, repository and branch.');
    const owner = parts[0];
    const repository = parts[1];
    let branch = DEFAULT_BRANCH;
    if (parts[2] === 'refs' && parts[3] === 'heads' && parts.length > 4) {
      branch = parts.slice(4).map(decodeURIComponent).join('/');
    }
    return {
      author: `${owner}/${repository}@${branch}`,
      url: `https://raw.githubusercontent.com/${owner}/${repository}/refs/heads/${branch}`,
      manifestUrl: null,
    };
  }

  const manifestFile = /\.json$/i.test(url.pathname.split('/').pop() || '');
  const basePath = manifestFile
    ? url.pathname.slice(0, url.pathname.lastIndexOf('/'))
    : url.pathname.replace(/\/$/, '');
  const baseUrl = `${url.origin}${basePath}`.replace(/\/$/, '');
  return {
    author: `${url.host.toLowerCase()}${basePath || ''}`,
    url: baseUrl,
    manifestUrl: manifestFile ? url.href : `${baseUrl}/manifest.json`,
  };
}

export function getProviderFilesUrl(sourceUrl, providerValue, path) {
  const base = sourceUrl.replace(/\/+$/, '');
  if (path === undefined || path === '') {
    return `${base}/dist/${encodeURIComponent(providerValue)}`;
  }

  if (
    typeof path !== 'string' ||
    /[\\?#]|%2e/i.test(path) ||
    path.split('/').some(part => !part || part === '.' || part === '..')
  ) {
    throw new Error('Provider manifest contains an unsafe path.');
  }

  return `${base}/${path.split('/').map(encodeURIComponent).join('/')}`;
}
