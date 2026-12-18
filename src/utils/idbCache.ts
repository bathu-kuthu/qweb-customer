/**
 * Zero-dependency IndexedDB key-value cache with TTL support.
 * Used to persist catalog snapshots (1,600+ grocery items, food stores, categories)
 * across page reloads and days so repeat visits hit 0 bytes of Supabase DB egress.
 */

const DB_NAME = 'quickora_cache_v1';
const STORE_NAME = 'kv';
const DB_VERSION = 1;

interface CacheEnvelope<T> {
  key: string;
  value: T;
  ts: number;
  etag?: string;
}

let _dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (_dbPromise) return _dbPromise;

  _dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return _dbPromise;
}

export async function idbGetEntry<T>(key: string): Promise<CacheEnvelope<T> | null> {
  try {
    const db = await openCacheDb();
    if (!db) return null;
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const result = req.result as CacheEnvelope<T> | undefined;
          resolve(result ?? null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

export async function idbGet<T>(key: string, maxAgeMs: number): Promise<T | null> {
  const entry = await idbGetEntry<T>(key);
  if (!entry) return null;
  if (maxAgeMs > 0 && Date.now() - (entry.ts || 0) > maxAgeMs) {
    return null;
  }
  return entry.value;
}

export async function idbSet<T>(key: string, value: T, etag?: string): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const record: CacheEnvelope<T> = {
          key,
          value,
          ts: Date.now(),
          ...(etag ? { etag } : {}),
        };
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Graceful no-op when storage quota or private browsing blocks IndexedDB
  }
}

export async function idbDel(key: string): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Ignore
  }
}

