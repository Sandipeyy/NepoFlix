const PROVIDER_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_PROVIDERS = 200;
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

function validateHostPermission(value, providerId) {
  if (typeof value !== 'string' || value.length > 253) {
    throw new Error(`Provider ${providerId} has an invalid network permission.`);
  }
  const host = value.toLowerCase().replace(/^\*\./, '');
  if (
    !HOSTNAME.test(host) ||
    IPV4.test(host) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error(`Provider ${providerId} has an invalid network host: ${value}.`);
  }
  return value.toLowerCase();
}

export function validateProviderManifest(payload, source) {
  if (!Array.isArray(payload)) {
    throw new Error('Invalid provider manifest: expected a JSON array.');
  }
  if (payload.length > MAX_PROVIDERS) {
    throw new Error(`Provider manifest exceeds the ${MAX_PROVIDERS} provider limit.`);
  }

  const seen = new Set();
  return payload.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid provider entry at position ${index + 1}.`);
    }

    const value = typeof item.value === 'string' ? item.value.trim() : '';
    const displayName = typeof item.display_name === 'string' ? item.display_name.trim() : '';
    const version = typeof item.version === 'string' || typeof item.version === 'number'
      ? String(item.version).trim()
      : '';

    if (!PROVIDER_ID.test(value)) {
      throw new Error(`Provider entry ${index + 1} has an invalid value identifier.`);
    }
    if (!displayName || displayName.length > 100) {
      throw new Error(`Provider ${value} has an invalid display name.`);
    }
    if (!version || version.length > 40) {
      throw new Error(`Provider ${value} has an invalid version.`);
    }
    if (seen.has(value)) {
      throw new Error(`Provider manifest contains duplicate identifier: ${value}.`);
    }
    seen.add(value);

    const path = item.path == null || item.path === '' ? undefined : item.path;
    if (path !== undefined) {
      if (
        typeof path !== 'string' ||
        path.startsWith('/') ||
        /[\\?#]|%2e/i.test(path) ||
        path.split('/').some(part => !part || part === '.' || part === '..')
      ) {
        throw new Error(`Provider ${value} contains an unsafe module path.`);
      }
    }

    const rawHosts = Array.isArray(item.permissions?.hosts) ? item.permissions.hosts : [];
    if (rawHosts.length > 30) {
      throw new Error(`Provider ${value} declares too many network permissions.`);
    }
    const hosts = [...new Set(rawHosts.map(host => validateHostPermission(host, value)))];

    let icon = '';
    if (typeof item.icon === 'string' && item.icon.trim()) {
      try {
        const iconUrl = new URL(item.icon, source.url);
        if (iconUrl.protocol === 'https:') icon = iconUrl.href;
      } catch {
        icon = '';
      }
    }

    return {
      value,
      display_name: displayName,
      version,
      icon,
      type: item.type === 'global' ? 'global' : String(item.type || 'global'),
      hasSettings: item.hasSettings === true,
      disabled: item.disabled === true,
      adult: item.adult === true,
      permissions: { hosts },
      ...(path ? { path } : {}),
      source: { author: source.author, url: source.url },
      installed: false,
    };
  });
}
