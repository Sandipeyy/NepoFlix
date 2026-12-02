const STORAGE_KEY = 'nepoflix.providers.v1';
const DATABASE_NAME = 'nepoflix-provider-store';
const DATABASE_VERSION = 2;
const MODULE_STORE = 'modules';
const DATA_STORE = 'provider-data';

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { sources: [], installed: [], defaultSource: null };
    const parsed = JSON.parse(raw);
    return {
      sources: Array.isArray(parsed.sources) ? parsed.sources : [],
      installed: Array.isArray(parsed.installed) ? parsed.installed : [],
      defaultSource: typeof parsed.defaultSource === 'string' ? parsed.defaultSource : null,
    };
  } catch {
    return { sources: [], installed: [], defaultSource: null };
  }
}

function writeState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function openDatabase() {
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('This browser does not support provider storage.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MODULE_STORE)) {
        db.createObjectStore(MODULE_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(DATA_STORE)) {
        db.createObjectStore(DATA_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open provider storage.'));
    request.onblocked = () => reject(new Error('Provider storage upgrade is blocked by another tab.'));
  });
}

async function withStore(storeName, mode, operation) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      let request;
      try {
        request = operation(store);
      } catch (error) {
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error || new Error('Provider storage transaction failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('Provider storage transaction was aborted.'));
    });
  } finally {
    db.close();
  }
}

export const providerStorage = {
  getState: readState,
  saveState: writeState,

  async saveModules(key, record) {
    await withStore(MODULE_STORE, 'readwrite', store => store.put({ id: key, ...record }));
  },

  async getModules(key) {
    return withStore(MODULE_STORE, 'readonly', store => store.get(key));
  },

  async deleteModules(key) {
    await withStore(MODULE_STORE, 'readwrite', store => store.delete(key));
    await withStore(DATA_STORE, 'readwrite', store => {
      const request = store.getAllKeys();
      request.onsuccess = () => {
        for (const id of request.result) {
          if (String(id).startsWith(`${key}:`)) store.delete(id);
        }
      };
      return request;
    });
  },

  async getProviderValue(key) {
    const record = await withStore(DATA_STORE, 'readonly', store => store.get(key));
    return record?.value ?? null;
  },

  async setProviderValue(key, value) {
    await withStore(DATA_STORE, 'readwrite', store => store.put({ id: key, value }));
  },

  async removeProviderValue(key) {
    await withStore(DATA_STORE, 'readwrite', store => store.delete(key));
  },

  async listProviderKeys(prefix) {
    const keys = await withStore(DATA_STORE, 'readonly', store => store.getAllKeys());
    return keys
      .map(String)
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length));
  },

  async clearProviderValues(prefix) {
    await withStore(DATA_STORE, 'readwrite', store => {
      const request = store.getAllKeys();
      request.onsuccess = () => {
        for (const key of request.result) {
          if (String(key).startsWith(prefix)) store.delete(key);
        }
      };
      return request;
    });
  },
};
