import { supabase } from '../config/supabase';
import { DeliveryFeeConfig } from '../types';
import { fetchLiveFeeRules, UnifiedFeeRule } from './feeEngine';
import { fetchStaticCatalogSnapshot } from './catalogSnapshotService';

const CACHE_TTL_MS = 10 * 60_000; // 10 min shared coalesced cache + localStorage persistence
const QUERY_TIMEOUT_MS = 12000;

function readSharedLs<T>(key: string, ttlMs = CACHE_TTL_MS): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T; ts?: number };
    if (parsed && parsed.data !== undefined && Date.now() - (parsed.ts || 0) < ttlMs) {
      return parsed.data;
    }
  } catch {}
  return null;
}

function writeSharedLs<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify({ data, ts: Date.now() }));
  } catch {}
}

const PROMOTION_COLUMNS =
  'id, title, subtitle, description, discount_type, discount_value, min_order_amount, max_discount_amount, promo_code, store_id, store_type, image_url, is_active, valid_until, sort_order, created_at';
// Authoritative columns present in public.stores (never select nonexistent columns like name_ta/banner_url)
const STORE_COLUMNS =
  'id, name, store_type, rating, order_count, description, image_url, address, latitude, longitude, is_active, verification_status';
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
  if (!forceFresh) {
    const lsPromos = readSharedLs<any[]>('qkr_shared_promos_v1');
    if (Array.isArray(lsPromos)) {
      _rawPromosCache = { data: lsPromos, ts: Date.now() };
      return lsPromos;
    }
  }
  if (!forceFresh && _inFlightPromos) {
    return _inFlightPromos;
  }

  const task = (async () => {
    try {
      if (!forceFresh) {
        const cdnSnap = await fetchStaticCatalogSnapshot(false);
        if (cdnSnap && Array.isArray(cdnSnap.promotions) && cdnSnap.promotions.length > 0) {
          _rawPromosCache = { data: cdnSnap.promotions, ts: Date.now() };
          writeSharedLs('qkr_shared_promos_v1', cdnSnap.promotions);
          return cdnSnap.promotions;
        }
      }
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
        writeSharedLs('qkr_shared_promos_v1', data);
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
  if (!forceFresh) {
    const lsStores = readSharedLs<any[]>(`qkr_shared_stores_${key}_v1`);
    if (Array.isArray(lsStores) && lsStores.length > 0) {
      _rawStoresCache.set(key, { data: lsStores, ts: Date.now() });
      return lsStores;
    }
  }
  const existing = !forceFresh ? _inFlightStores.get(key) : undefined;
  if (existing) {
    return existing;
  }

  const task = (async () => {
    try {
      if (!forceFresh) {
        const cdnSnap = await fetchStaticCatalogSnapshot(false);
        if (cdnSnap && Array.isArray(cdnSnap.stores) && cdnSnap.stores.length > 0) {
          const filtered = domain
            ? cdnSnap.stores.filter((s: any) => s.store_type === domain)
            : cdnSnap.stores;
          if (filtered.length > 0) {
            _rawStoresCache.set(key, { data: filtered, ts: Date.now() });
            writeSharedLs(`qkr_shared_stores_${key}_v1`, filtered);
            return filtered;
          }
        }
      }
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
      if (rows.length > 0) {
        _rawStoresCache.set(key, { data: rows, ts: Date.now() });
        writeSharedLs(`qkr_shared_stores_${key}_v1`, rows);
      }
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
 * Coalesced query merging authoritative `public.fee_config` (via feeEngine) with
 * multi-store routing constraints from `public.delivery_fee_config`.
 */
export async function fetchSharedFeeConfigRows(forceFresh = false): Promise<DeliveryFeeConfig[]> {
  if (!forceFresh && _feeConfigRowsCache && Date.now() - _feeConfigRowsCache.ts < CACHE_TTL_MS) {
    return _feeConfigRowsCache.data;
  }
  if (!forceFresh) {
    const lsFeeRows = readSharedLs<DeliveryFeeConfig[]>('qkr_shared_fee_rows_v1');
    if (Array.isArray(lsFeeRows) && lsFeeRows.length > 0) {
      _feeConfigRowsCache = { data: lsFeeRows, ts: Date.now() };
      return lsFeeRows;
    }
  }
  if (!forceFresh && _inFlightFeeConfigRows) {
    return _inFlightFeeConfigRows;
  }

  const task = (async () => {
    try {
      const [liveRules, deliveryRes] = await Promise.all([
        fetchLiveFeeRules(forceFresh),
        withQueryTimeout(
          supabase
            .from('delivery_fee_config')
            .select(FEE_CONFIG_COLUMNS)
            .eq('is_active', true),
          'fetchSharedFeeConfigRows'
        ),
      ]);

      const deliveryMap = new Map<string, any>();
      if (!deliveryRes.error && Array.isArray(deliveryRes.data)) {
        for (const r of deliveryRes.data) {
          deliveryMap.set(String(r.service_type || '').toLowerCase(), r);
        }
      }

      const toDeliveryConfig = (rule: UnifiedFeeRule): DeliveryFeeConfig => {
        const meta = deliveryMap.get(rule.serviceType) || {};
        return {
          id: `${rule.sourceTable}:${rule.serviceType}`,
          service_type: (rule.serviceType === 'grocery' || rule.serviceType === 'shops' ? rule.serviceType : 'food') as DeliveryFeeConfig['service_type'],
          base_fee: rule.baseFee,
          included_km: rule.includedKm,
          fee_per_km: rule.feePerKm,
          minimum_fee: rule.minimumFee ?? rule.baseFee,
          maximum_fee: rule.maximumFee ?? null,
          gst_percentage: rule.gstPercentage,
          commission_percentage: rule.commissionPercentage,
          surge_type: rule.surgeType,
          surge_amount: rule.surgeAmount,
          is_surge_active: rule.isSurgeActive,
          surge_deduction: rule.surgeDeduction,
          is_active: rule.isActive,
          source_table: rule.sourceTable,
          multi_store_enabled: meta.multi_store_enabled,
          extra_stop_fee: meta.extra_stop_fee,
          extra_stop_included_km: meta.extra_stop_included_km,
          extra_stop_per_km: meta.extra_stop_per_km,
          max_stores_per_order: meta.max_stores_per_order,
          max_inter_store_km: meta.max_inter_store_km,
          min_extra_store_subtotal: meta.min_extra_store_subtotal,
        };
      };

      const deliveryDomains: Array<'food' | 'grocery' | 'shops'> = ['food', 'grocery', 'shops'];
      const rows: DeliveryFeeConfig[] = [];
      for (const dom of deliveryDomains) {
        const primaryRule =
          liveRules.find((r) => r.sourceTable === 'fee_config' && r.serviceType === dom) ||
          liveRules.find((r) => r.serviceType === dom);
        if (primaryRule) {
          rows.push(toDeliveryConfig(primaryRule));
        }
      }

      if (rows.length > 0) {
        _feeConfigRowsCache = { data: rows, ts: Date.now() };
        writeSharedLs('qkr_shared_fee_rows_v1', rows);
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

export interface FoodStoreDishMeta {
  dishCount: number;
  vegCount: number;
  nonVegCount: number;
  categoryNames: string[];
  dishNames: string[];
  heroImageUrl?: string;
}

let _foodStoreIndexCache: { data: Record<string, FoodStoreDishMeta>; ts: number } | null = null;
let _inFlightFoodStoreIndex: Promise<Record<string, FoodStoreDishMeta>> | null = null;

/**
 * Lightweight single-query index mapping active food store IDs to their real dishes,
 * categories, veg status, and a real dish fallback image when store.image_url is null.
 */
export async function fetchSharedFoodStoreIndex(
  forceFresh = false
): Promise<Record<string, FoodStoreDishMeta>> {
  if (!forceFresh && _foodStoreIndexCache && Date.now() - _foodStoreIndexCache.ts < CACHE_TTL_MS) {
    return _foodStoreIndexCache.data;
  }
  if (!forceFresh && _inFlightFoodStoreIndex) {
    return _inFlightFoodStoreIndex;
  }

  const task = (async () => {
    try {
      const { data, error } = await withQueryTimeout(
        supabase
          .from('catalog_items')
          .select('store_id, name, is_veg, image_url, categories(name), store:stores!inner(store_type, is_active)')
          .eq('is_available', true)
          .eq('stores.is_active', true)
          .eq('stores.store_type', 'food'),
        'fetchSharedFoodStoreIndex'
      );
      if (error || !Array.isArray(data)) {
        return _foodStoreIndexCache?.data || {};
      }
      const index: Record<string, FoodStoreDishMeta> = {};
      for (const row of data as any[]) {
        const sid = String(row.store_id || '');
        if (!sid) continue;
        if (!index[sid]) {
          index[sid] = {
            dishCount: 0,
            vegCount: 0,
            nonVegCount: 0,
            categoryNames: [],
            dishNames: [],
          };
        }
        const entry = index[sid];
        entry.dishCount += 1;
        if (row.is_veg === false) entry.nonVegCount += 1;
        else entry.vegCount += 1;
        if (row.name && !entry.dishNames.includes(row.name)) {
          entry.dishNames.push(row.name);
        }
        const catName = row.categories?.name;
        if (catName && !entry.categoryNames.includes(catName)) {
          entry.categoryNames.push(catName);
        }
        if (!entry.heroImageUrl && row.image_url && String(row.image_url).startsWith('http')) {
          entry.heroImageUrl = row.image_url;
        }
      }
      _foodStoreIndexCache = { data: index, ts: Date.now() };
      return index;
    } catch {
      return _foodStoreIndexCache?.data || {};
    } finally {
      _inFlightFoodStoreIndex = null;
    }
  })();

  if (!forceFresh) {
    _inFlightFoodStoreIndex = task;
  }
  return task;
}
