import { supabase } from '../config/supabase';
import { DeliveryFeeConfig } from '../types';

const CACHE_TTL_MS = 120_000;
const QUERY_TIMEOUT_MS = 6000;

const PROMOTION_COLUMNS =
  'id, title, subtitle, description, discount_type, discount_value, min_order_amount, max_discount_amount, promo_code, store_id, store_type, category_name, image_url, is_active, valid_until, sort_order, created_at';
const STORE_COLUMNS =
  'id, name, name_ta, store_type, rating, order_count, delivery_time, delivery_time_mins, min_order, description, description_ta, image_url, banner_url, address, latitude, longitude, is_active, offers, is_pure_veg';
const FEE_CONFIG_COLUMNS =
  'id, service_type, base_fee, included_km, fee_per_km, minimum_fee, maximum_fee, gst_percentage, is_active, multi_store_enabled, extra_stop_fee, extra_stop_included_km, extra_stop_per_km, max_stores_per_order, max_inter_store_km, min_extra_store_subtotal';

function withQueryTimeout<T>(promise: PromiseLike<T>, label: string): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${QUERY_TIMEOUT_MS}ms`)), QUERY_TIMEOUT_MS)
    ),
  ]);
}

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
      const { data, error } = await withQueryTimeout(
        supabase
          .from('promotions')
          .select(PROMOTION_COLUMNS)
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: false }),
        'fetchSharedActivePromotions'
      );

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
      let query = supabase.from('stores').select(STORE_COLUMNS).eq('is_active', true);
      if (domain) {
        query = query.eq('store_type', domain);
      }
      const { data, error } = await withQueryTimeout(
        query.order('rating', { ascending: false }),
        `fetchSharedRawStores(${key})`
      );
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
      const { data, error } = await withQueryTimeout(
        supabase
          .from('delivery_fee_config')
          .select(FEE_CONFIG_COLUMNS)
          .eq('is_active', true),
        'fetchSharedFeeConfigRows'
      );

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
