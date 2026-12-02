import { createProviderSource, getProviderFilesUrl } from './source.js';
import { validateProviderManifest } from './manifest.js';
import { providerStorage } from './storage.js';

const REQUEST_TIMEOUT_MS = 10000;
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_MODULE_BYTES = 768 * 1024;
const MAX_TOTAL_MODULE_BYTES = 2 * 1024 * 1024;
const REQUIRED_MODULES = ['catalog', 'posts', 'meta', 'stream'];
const OPTIONAL_MODULES = ['episodes', 'settings'];

function providerKey(author, value) {
  return `${author}:${value}`;
}

function withTimeout(timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

async function fetchText(url, limit, allowMissing = false) {
  const timeout = withTimeout(REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Accept: 'application/json, text/javascript, */*' },
      signal: timeout.signal,
    });

    if (allowMissing && (response.status === 404 || response.status === 410)) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Request failed (${response.status}) while downloading provider files.`);
    }

    const requestedUrl = new URL(url);
    const finalUrl = new URL(response.url || url);
    if (finalUrl.protocol !== 'https:' || finalUrl.origin !== requestedUrl.origin) {
      throw new Error('Provider files must remain on their original HTTPS host.');
    }

    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > limit) {
      throw new Error('Provider file exceeds the allowed size.');
    }

    const body = await response.text();
    if (new TextEncoder().encode(body).byteLength > limit) {
      throw new Error('Provider file exceeds the allowed size.');
    }
    return body;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('Provider request timed out.');
    throw error;
  } finally {
    timeout.clear();
  }
}

async function fetchManifest(source) {
  const url = source.manifestUrl || `${source.url}/manifest.json`;
  const body = await fetchText(url, MAX_MANIFEST_BYTES);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error('Provider manifest is not valid JSON.');
  }
  return validateProviderManifest(payload, source);
}

async function downloadModules(provider) {
  const base = getProviderFilesUrl(provider.source.url, provider.value, provider.path);
  const names = [...REQUIRED_MODULES, ...OPTIONAL_MODULES];
  const results = await Promise.all(names.map(async name => {
    const code = await fetchText(`${base}/${name}.js?v=${encodeURIComponent(provider.version)}`, MAX_MODULE_BYTES, OPTIONAL_MODULES.includes(name));
    if (code === null) return [name, null];
    if (!code.trim()) throw new Error(`Provider module ${name}.js is empty.`);
    return [name, code];
  }));

  const modules = Object.fromEntries(results);
  const missing = REQUIRED_MODULES.filter(name => !modules[name]);
  if (missing.length) {
    throw new Error(`Provider is missing required modules: ${missing.join(', ')}.`);
  }

  const totalBytes = Object.values(modules).reduce(
    (total, code) => total + (code ? new TextEncoder().encode(code).byteLength : 0),
    0
  );
  if (totalBytes > MAX_TOTAL_MODULE_BYTES) {
    throw new Error('Provider exceeds the total installed module size limit.');
  }

  return modules;
}

export const providerManager = {
  listSources() {
    return providerStorage.getState().sources;
  },

  listInstalled() {
    return providerStorage.getState().installed;
  },

  getDefaultSource() {
    const state = providerStorage.getState();
    return state.sources.find(source => source.author === state.defaultSource) || null;
  },

  async addSource(input) {
    const source = createProviderSource(input);
    const state = providerStorage.getState();
    if (state.sources.some(item => item.author === source.author && item.url === source.url)) {
      throw new Error('This provider source has already been added.');
    }

    const manifest = await fetchManifest(source);
    const next = {
      ...state,
      sources: [...state.sources, { ...source, addedAt: Date.now(), providerCount: manifest.length }],
      defaultSource: state.defaultSource || source.author,
    };
    providerStorage.saveState(next);
    return { source, providers: manifest };
  },

  async refreshSource(author) {
    const state = providerStorage.getState();
    const source = state.sources.find(item => item.author === author);
    if (!source) throw new Error('Provider source was not found.');

    const providers = await fetchManifest(source);
    const installed = state.installed.map(item => {
      if (item.source.author !== author) return item;
      const latest = providers.find(entry => entry.value === item.value);
      return latest ? { ...item, availableVersion: latest.version, updateAvailable: latest.version !== item.version } : item;
    });
    providerStorage.saveState({
      ...state,
      sources: state.sources.map(item => item.author === author ? { ...item, providerCount: providers.length, checkedAt: Date.now() } : item),
      installed,
    });
    return providers;
  },

  async installProvider(author, value) {
    const state = providerStorage.getState();
    const source = state.sources.find(item => item.author === author);
    if (!source) throw new Error('Provider source was not found.');

    const manifest = await fetchManifest(source);
    const provider = manifest.find(item => item.value === value);
    if (!provider) throw new Error('Provider is not listed in this source.');
    if (provider.disabled) throw new Error('This provider is disabled by its publisher.');

    const modules = await downloadModules(provider);
    const previous = state.installed.find(item => item.source.author === author && item.value === value);
    const approvedHosts = (previous?.approvedHosts || []).filter(host => provider.permissions.hosts.includes(host));
    const key = providerKey(author, value);
    await providerStorage.saveModules(key, {
      provider: { ...provider, installedAt: Date.now(), enabled: previous?.enabled ?? true, approvedHosts },
      modules,
    });

    const installed = state.installed.filter(item => !(item.source.author === author && item.value === value));
    installed.push({ ...provider, installedAt: Date.now(), enabled: previous?.enabled ?? true, approvedHosts, availableVersion: provider.version, updateAvailable: false });
    providerStorage.saveState({ ...state, installed });
    return installed[installed.length - 1];
  },

  async updateProvider(author, value) {
    return this.installProvider(author, value);
  },

  getInstalledProvider(author, value) {
    return providerStorage.getState().installed.find(item => item.source.author === author && item.value === value) || null;
  },

  async getInstalledModules(author, value) {
    const record = await providerStorage.getModules(providerKey(author, value));
    return record?.modules || null;
  },

  approveHostPermissions(author, value, hosts) {
    if (!Array.isArray(hosts)) throw new Error('Approved provider hosts must be an array.');
    const state = providerStorage.getState();
    const installed = state.installed.map(item => {
      if (item.source.author !== author || item.value !== value) return item;
      const declared = item.permissions?.hosts || [];
      const approved = [...new Set(hosts)];
      if (approved.some(host => !declared.includes(host))) {
        throw new Error('A provider can only receive permissions declared in its manifest.');
      }
      return { ...item, approvedHosts: approved };
    });
    const provider = installed.find(item => item.source.author === author && item.value === value);
    if (!provider) throw new Error('Provider is not installed.');
    providerStorage.saveState({ ...state, installed });
    return provider;
  },

  setEnabled(author, value, enabled) {
    const state = providerStorage.getState();
    const installed = state.installed.map(item =>
      item.source.author === author && item.value === value
        ? { ...item, enabled: Boolean(enabled) }
        : item
    );
    providerStorage.saveState({ ...state, installed });
    return installed.find(item => item.source.author === author && item.value === value) || null;
  },

  async removeProvider(author, value) {
    const state = providerStorage.getState();
    await providerStorage.deleteModules(providerKey(author, value));
    providerStorage.saveState({
      ...state,
      installed: state.installed.filter(item => !(item.source.author === author && item.value === value)),
    });
  },

  async removeSource(author) {
    const state = providerStorage.getState();
    const installed = state.installed.filter(item => item.source.author !== author);
    await Promise.all(
      state.installed
        .filter(item => item.source.author === author)
        .map(item => providerStorage.deleteModules(providerKey(author, item.value)))
    );
    const sources = state.sources.filter(item => item.author !== author);
    providerStorage.saveState({
      ...state,
      sources,
      installed,
      defaultSource: state.defaultSource === author ? (sources[0]?.author || null) : state.defaultSource,
    });
  },

  setDefaultSource(author) {
    const state = providerStorage.getState();
    if (!state.sources.some(source => source.author === author)) {
      throw new Error('Cannot select a source that has not been added.');
    }
    providerStorage.saveState({ ...state, defaultSource: author });
  },
};
