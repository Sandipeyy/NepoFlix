const STORAGE_KEY = 'nepoflix.providers.v1';
const DATABASE_NAME = 'nepoflix-provider-store';
const DATABASE_VERSION = 1;
const MODULE_STORE = 'modules';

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
    return Promise.reject(new Error('This browser does not support secure provider module storage.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MODULE_STORE)) {
        db.createObjectStore(MODULE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open provider storage.'));
    request.onblocked = () => reject(new Error('Provider storage upgrade is blocked by another tab.'));
  });
}

async function withStore(mode, operation) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(MODULE_STORE, mode);
      const store = transaction.objectStore(MODULE_STORE);
      let result;
      try {
        result = operation(store);
      } catch (error) {
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(result?.result);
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
    await withStore('readwrite', store => store.put({ id: key, ...record }));
  },

  async getModules(key) {
    return withStore('readonly', store => store.get(key));
  },

  async deleteModules(key) {
    await withStore('readwrite', store => store.delete(key));
  },
};
