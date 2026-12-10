import { createClient, type SupportedStorage } from '@supabase/supabase-js';
import { getAppConfig } from './appConfig';

const memoryAuthStorage = new Map<string, string>();

/**
 * Provides localStorage-backed auth persistence with an automatic in-memory fallback
 * if browser storage access throws (e.g., strict privacy settings or sandboxed iframes).
 */
function getSafeAuthStorage(): SupportedStorage {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const testKey = '__quickora_storage_check__';
      window.localStorage.setItem(testKey, '1');
      window.localStorage.removeItem(testKey);
      return window.localStorage;
    }
  } catch {
    // Fall back to in-memory storage when localStorage is restricted.
  }

  return {
    getItem: (key: string) => memoryAuthStorage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memoryAuthStorage.set(key, value);
    },
    removeItem: (key: string) => {
      memoryAuthStorage.delete(key);
    },
  };
}

const { supabaseUrl, supabaseAnonKey } = getAppConfig();

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: getSafeAuthStorage(),
  },
});
