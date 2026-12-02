import { providerManager } from './manager.js';
import { providerStorage } from './storage.js';

const CHANNEL = 'nepoflix-provider-runtime';
const EXECUTION_TIMEOUT_MS = 30000;
const REQUEST_TIMEOUT_MS = 10000;
const MAX_RPC_REQUESTS = 20;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_STORAGE_VALUE_BYTES = 64 * 1024;
const MAX_ARGUMENT_BYTES = 128 * 1024;
const ALLOWED_HEADERS = new Set(['accept', 'content-type', 'origin', 'referer', 'user-agent']);

const BOOTSTRAP = `
(() => {
  const CHANNEL = 'nepoflix-provider-runtime';
  const pending = new Map();
  let nextId = 1;
  let initialized = false;

  const callHost = (method, payload) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    parent.postMessage({ channel: CHANNEL, type: 'rpc', id, method, payload }, '*');
  });

  const api = Object.freeze({
    request: (url, options = {}) => callHost('request', { url, options }),
    storage: Object.freeze({
      get: (key) => callHost('storage.get', { key }),
      set: (key, value) => callHost('storage.set', { key, value }),
      remove: (key) => callHost('storage.remove', { key }),
      keys: () => callHost('storage.keys', {}),
      clear: () => callHost('storage.clear', {}),
    }),
    log: (level, message) => {
      parent.postMessage({ channel: CHANNEL, type: 'log', level: String(level).slice(0, 12), message: String(message).slice(0, 500) }, '*');
    },
  });

  addEventListener('message', async (event) => {
    if (event.source !== parent || !event.data || event.data.channel !== CHANNEL) return;
    const message = event.data;

    if (message.type === 'rpc-result') {
      const task = pending.get(message.id);
      if (!task) return;
      pending.delete(message.id);
      if (message.error) task.reject(new Error(message.error));
      else task.resolve(message.value);
      return;
    }

    if (message.type !== 'execute' || initialized) return;
    initialized = true;

    const urls = [];
    try {
      const modules = {};
      for (const [name, source] of Object.entries(message.modules)) {
        const isCommonJs = /\b(?:module\.exports|exports\s*\.)/.test(source) && !/^\s*(?:export\s|import\s)/m.test(source);
        const moduleSource = isCommonJs
          ? `const module = { exports: {} }; const exports = module.exports; (function (module, exports) { ${source}\n})(module, exports); export default module.exports;`
          : source;
        const blobUrl = URL.createObjectURL(new Blob([moduleSource], { type: 'text/javascript' }));
        urls.push(blobUrl);
        modules[name] = await import(blobUrl);
      }

      const module = modules[message.module];
      if (!module) throw new Error('Provider module is not installed.');
      const exported = module.default && typeof module.default === 'object' ? module.default : module;

      if (message.method === '__catalog') {
        const catalog = Array.isArray(exported.catalog) ? exported.catalog : Array.isArray(module.catalog) ? module.catalog : [];
        const genres = Array.isArray(exported.genres) ? exported.genres : Array.isArray(module.genres) ? module.genres : [];
        parent.postMessage({ channel: CHANNEL, type: 'result', value: { catalog, genres } }, '*');
        return;
      }

      const fn = exported[message.method] || module[message.method];
      if (typeof fn !== 'function') throw new Error('Provider does not implement this operation.');

      const providerContext = Object.freeze({
        request: api.request,
        storage: api.storage,
        log: api.log,
        commonHeaders: Object.freeze({
          Accept: 'application/json, text/html, */*',
        }),
        openWebView: async () => {
          throw new Error('Interactive provider web views are not supported in NepoFlix.');
        },
        kvStore: Object.freeze({
          get: api.storage.get,
          set: api.storage.set,
          delete: api.storage.remove,
          keys: api.storage.keys,
          clear: api.storage.clear,
        }),
        axios: Object.freeze({
          get: async (url, config = {}) => {
            const response = await api.request(url, { method: 'GET', headers: config.headers || {} });
            let data = response.text;
            if (/json/i.test(response.contentType || '')) {
              try { data = JSON.parse(response.text); } catch { /* Keep the original response text. */ }
            }
            return { data, status: response.status, headers: {} };
          },
        }),
      });

      const args = Array.isArray(message.args) ? message.args : [message.args];
      if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])) {
        args[0] = { ...args[0], providerContext };
      }
      const result = await fn(...args, api);
      parent.postMessage({ channel: CHANNEL, type: 'result', value: result }, '*');
    } catch (error) {
      parent.postMessage({
        channel: CHANNEL,
        type: 'result',
        error: error && typeof error.message === 'string' ? error.message.slice(0, 1000) : 'Provider execution failed.',
      }, '*');
    } finally {
      urls.forEach(URL.revokeObjectURL);
    }
  });
})();
`;

function createSandboxDocument() {
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline' blob:",
    "connect-src 'none'",
    "img-src data: blob:",
    "style-src 'unsafe-inline'",
    "font-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');

  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body><script>${BOOTSTRAP}</script></body></html>`;
}

function matchesHost(host, permission) {
  if (permission.startsWith('*.')) {
    const suffix = permission.slice(2);
    return host !== suffix && host.endsWith(`.${suffix}`);
  }
  return host === permission;
}

function validateProviderRequest(urlValue, options, provider) {
  let url;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error('Provider requested an invalid URL.');
  }

  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Provider requests must use HTTPS without credentials or custom ports.');
  }

  const host = url.hostname.toLowerCase();
  const permissions = provider.approvedHosts || [];
  if (!permissions.some(permission => matchesHost(host, permission))) {
    throw new Error(`Provider has not been granted access to ${host}.`);
  }

  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('Provider request options are invalid.');
  }

  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    throw new Error('The current provider network bridge supports GET requests only.');
  }

  const headers = {};
  for (const [name, value] of Object.entries(options.headers || {})) {
    const key = name.toLowerCase();
    if (!ALLOWED_HEADERS.has(key) || typeof value !== 'string' || value.length > 2048) {
      throw new Error(`Provider header is not allowed: ${name}.`);
    }
    headers[key] = value;
  }

  return { url: url.href, headers };
}

async function requestThroughProxy(request, provider) {
  const { url, headers } = validateProviderRequest(request.url, request.options, provider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch('/api/proxy', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, method: 'GET', headers }),
      signal: controller.signal,
    });

    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_RESPONSE_BYTES) throw new Error('Provider response exceeds the size limit.');

    const body = await response.text();
    if (new TextEncoder().encode(body).byteLength > MAX_RESPONSE_BYTES) {
      throw new Error('Provider response exceeds the size limit.');
    }

    if (!response.ok) {
      let message = `Provider request failed (${response.status}).`;
      try {
        const payload = JSON.parse(body);
        if (typeof payload.error === 'string') message = payload.error;
      } catch { /* Keep the generic status message. */ }
      throw new Error(message);
    }

    return {
      status: response.status,
      contentType: response.headers.get('content-type') || '',
      text: body,
    };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('Provider network request timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function serializeSize(value, limit, label) {
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw new Error(`${label} must be JSON-serializable.`);
  }
  if (typeof encoded !== 'string' || new TextEncoder().encode(encoded).byteLength > limit) {
    throw new Error(`${label} exceeds the allowed size.`);
  }
  return encoded;
}

function validateStorageKey(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(value)) {
    throw new Error('Provider storage keys must be 1–80 safe characters.');
  }
  return value;
}

export const providerRuntime = {
  async execute(author, providerValue, moduleName, method, args = []) {
    if (!['catalog', 'posts', 'meta', 'stream', 'episodes', 'settings'].includes(moduleName)) {
      throw new Error('Unknown provider module.');
    }
    if (typeof method !== 'string' || (method !== '__catalog' && !/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(method))) {
      throw new Error('Invalid provider operation.');
    }

    const provider = providerManager.getInstalledProvider(author, providerValue);
    if (!provider || !provider.enabled) throw new Error('Provider is not installed or is disabled.');

    const modules = await providerManager.getInstalledModules(author, providerValue);
    if (!modules || !modules[moduleName]) throw new Error('Provider module is not installed.');
    serializeSize(args, MAX_ARGUMENT_BYTES, 'Provider arguments');

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none';
    iframe.srcdoc = createSandboxDocument();

    let frameWindow;
    let rpcCount = 0;
    let settled = false;
    let timer;

    try {
      const result = await new Promise((resolve, reject) => {
        const finish = (error, output) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          window.removeEventListener('message', onMessage);
          iframe.remove();
          if (error) reject(error);
          else resolve(output);
        };

        const onMessage = async event => {
          if (event.source !== frameWindow || event.origin !== 'null') return;
          const message = event.data;
          if (!message || message.channel !== CHANNEL) return;

          if (message.type === 'result') {
            finish(message.error ? new Error(message.error) : null, message.value);
            return;
          }

          if (message.type !== 'rpc' || !Number.isSafeInteger(message.id)) return;
          rpcCount += 1;
          if (rpcCount > MAX_RPC_REQUESTS) {
            finish(new Error('Provider exceeded its network and storage request limit.'));
            return;
          }

          try {
            let value;
            if (message.method === 'request') {
              value = await requestThroughProxy(message.payload || {}, provider);
            } else if (message.method === 'storage.get') {
              const key = validateStorageKey(message.payload?.key);
              value = await providerStorage.getProviderValue(`${author}:${providerValue}:${key}`);
            } else if (message.method === 'storage.set') {
              const key = validateStorageKey(message.payload?.key);
              const data = message.payload?.value;
              serializeSize(data, MAX_STORAGE_VALUE_BYTES, 'Provider storage value');
              await providerStorage.setProviderValue(`${author}:${providerValue}:${key}`, data);
              value = true;
            } else if (message.method === 'storage.remove') {
              const key = validateStorageKey(message.payload?.key);
              await providerStorage.removeProviderValue(`${author}:${providerValue}:${key}`);
              value = true;
            } else if (message.method === 'storage.keys') {
              value = await providerStorage.listProviderKeys(`${author}:${providerValue}:`);
            } else if (message.method === 'storage.clear') {
              await providerStorage.clearProviderValues(`${author}:${providerValue}:`);
              value = true;
            } else {
              throw new Error('Provider requested an unsupported host operation.');
            }

            frameWindow.postMessage({ channel: CHANNEL, type: 'rpc-result', id: message.id, value }, '*');
          } catch (error) {
            frameWindow.postMessage({
              channel: CHANNEL,
              type: 'rpc-result',
              id: message.id,
              error: error?.message || 'Provider host operation failed.',
            }, '*');
          }
        };

        window.addEventListener('message', onMessage);
        timer = setTimeout(() => finish(new Error('Provider execution timed out.')), EXECUTION_TIMEOUT_MS);

        iframe.addEventListener('load', () => {
          frameWindow = iframe.contentWindow;
          if (!frameWindow) {
            finish(new Error('Provider sandbox could not be initialized.'));
            return;
          }
          frameWindow.postMessage({
            channel: CHANNEL,
            type: 'execute',
            module: moduleName,
            method,
            args,
            modules,
          }, '*');
        }, { once: true });

        document.body.appendChild(iframe);
      });

      return result;
    } finally {
      clearTimeout(timer);
      iframe.remove();
    }
  },

  async getCatalog(author, providerValue) {
    const result = await this.execute(author, providerValue, 'catalog', '__catalog');
    if (!result || !Array.isArray(result.catalog)) {
      throw new Error('Provider catalog module returned an invalid catalogue.');
    }
    return {
      catalog: result.catalog,
      genres: Array.isArray(result.genres) ? result.genres : [],
    };
  },

  getPosts(author, providerValue, input) {
    return this.execute(author, providerValue, 'posts', 'getPosts', [input]);
  },

  getSearchPosts(author, providerValue, input) {
    return this.execute(author, providerValue, 'posts', 'getSearchPosts', [input]);
  },

  getMeta(author, providerValue, input) {
    return this.execute(author, providerValue, 'meta', 'getMeta', [input]);
  },

  getStream(author, providerValue, input) {
    return this.execute(author, providerValue, 'stream', 'getStream', [input]);
  },

  getEpisodes(author, providerValue, input) {
    return this.execute(author, providerValue, 'episodes', 'getEpisodes', [input]);
  },
};
