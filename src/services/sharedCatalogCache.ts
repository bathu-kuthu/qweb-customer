import { supabase } from '../config/supabase';
import { DeliveryFeeConfig } from '../types';

const CACHE_TTL_MS = 120_000;

let _rawPromosCache: { data: any[]; ts: number } | null = null;
let _inFlightPromos: Promise<any[]> | null = null;

const _rawStoresCache = new Map<string, { data: any[]; ts: number }>();
const _inFlightStores = new Map<string, Promise<any[]>>();

let _feeConfigRowsCache: { data: DeliveryFeeConfig[]; ts: number } | null = null;
let _inFlightFeeConfigRows: Promise<DeliveryFeeConfig[]> | null = null;

/**
 * Coalesced query for active `public.promotions` shared across Home, Offers & Trending services.
 */
export async function fetchSharedActivePromotions(forceFresh = false): Promise<any[]> {
  if (!forceFresh && _rawPromosCache && Date.now() - _rawPromosCache.ts < CACHE_TTL_MS) {
    return _rawPromosCache.data;
  }
  if (!forceFresh && _inFlightPromos) {
    return _inFlightPromos;
  }

  const task = (async () => {
    try {
      const { data, error } = await supabase
        .from('promotions')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        _rawPromosCache = { data, ts: Date.now() };
        return data;
      }
      if (error) {
        console.warn('[SharedCache] Fetch promotions notice:', error.message);
      }
      return _rawPromosCache?.data || [];
    } catch (e) {
      console.warn('[SharedCache] Fetch promotions error:', e);
      return _rawPromosCache?.data || [];
    } finally {
      _inFlightPromos = null;
    }
  })();

  if (!forceFresh) {
    _inFlightPromos = task;
  }
  return task;
}

/**
 * Coalesced query for active `public.stores` filtered by `store_type` ('food' | 'grocery' | 'all').
 */
export async function fetchSharedRawStores(
  domain?: 'food' | 'grocery',
  forceFresh = false
): Promise<any[]> {
  const key = domain || 'all';
  const cached = _rawStoresCache.get(key);
  if (!forceFresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }
  const existing = !forceFresh ? _inFlightStores.get(key) : undefined;
  if (existing) {
    return existing;
  }

  const task = (async () => {
    try {
      let query = supabase.from('stores').select('*').eq('is_active', true);
      if (domain) {
        query = query.eq('store_type', domain);
      }
      const { data, error } = await query.order('rating', { ascending: false });
      if (error) {
        console.warn(`[SharedCache] Fetch stores (${key}) notice:`, error.message);
        return cached?.data || [];
      }
      const rows = Array.isArray(data) ? data : [];
      _rawStoresCache.set(key, { data: rows, ts: Date.now() });
      return rows;
    } catch (e) {
      console.warn(`[SharedCache] Fetch stores (${key}) error:`, e);
      return cached?.data || [];
    } finally {
      _inFlightStores.delete(key);
    }
  })();

  if (!forceFresh) {
    _inFlightStores.set(key, task);
  }
  return task;
}

/**
 * Coalesced query for active `public.delivery_fee_config` rows across food & grocery domains.
 */
export async function fetchSharedFeeConfigRows(forceFresh = false): Promise<DeliveryFeeConfig[]> {
  if (!forceFresh && _feeConfigRowsCache && Date.now() - _feeConfigRowsCache.ts < CACHE_TTL_MS) {
    return _feeConfigRowsCache.data;
  }
  if (!forceFresh && _inFlightFeeConfigRows) {
    return _inFlightFeeConfigRows;
  }

  const task = (async () => {
    try {
      const { data, error } = await supabase
        .from('delivery_fee_config')
        .select('*')
        .eq('is_active', true);

      if (error) throw error;
      const rows = Array.isArray(data) ? (data as DeliveryFeeConfig[]) : [];
      if (rows.length > 0) {
        _feeConfigRowsCache = { data: rows, ts: Date.now() };
      }
      return rows;
    } catch (err: any) {
      console.warn('[SharedCache] Delivery fee config notice:', err?.message || err);
      return _feeConfigRowsCache?.data || [];
    } finally {
      _inFlightFeeConfigRows = null;
    }
  })();

  if (!forceFresh) {
    _inFlightFeeConfigRows = task;
  }
  return task;
}
