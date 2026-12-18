import { supabase } from '../config/supabase';
import { Store, CatalogItem, Order, CartItem, CartStoreInfo, OrderStatus, Coupon, DeliveryFeeConfig, OrderReviewInput } from '../types';
import { isInsideServiceZone, ZONE_RADIUS_KM } from '../utils/serviceZone';
import { calculateMultiStoreDeliveryFee, getMaxInterStoreDistanceKm, MULTI_STORE_RULE_DEFAULTS } from '../utils/multiStoreFee';
import { getRoute } from './rideService';
import { fetchSharedActivePromotions, fetchSharedFeeConfigRows, fetchSharedFoodStoreIndex, fetchSharedRawStores } from './sharedCatalogCache';
import { computeUnifiedFee, FeeConfigUnavailableError } from './feeEngine';
import { GROCERY_DEFAULT_LOCATION, GROCERY_STORE_ID } from '../constants/hubs';
import { readIdbCatalog, writeIdbCatalog } from './catalogSnapshotService';

export interface Promotion {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  discount: string;
  code: string;
  domain: 'food' | 'grocery' | 'all';
  imageUrl: string;
  bgGradient: string;
}

export interface CategoryItem {
  id: string;
  name: string;
  nameTa: string;
  icon: string;
  domain: 'food' | 'grocery' | 'all';
}

export const CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'All', nameTa: 'அனைத்தும்', icon: '✨', domain: 'all' },
  { id: 'biryani', name: 'Biryani', nameTa: 'பிரியாணி', icon: '🍗', domain: 'food' },
  { id: 'south_indian', name: 'South Indian', nameTa: 'தென்னிந்திய உணவு', icon: '🥞', domain: 'food' },
  { id: 'fast_food', name: 'Burgers & Pizzas', nameTa: 'பர்கர் & பீட்சா', icon: '🍔', domain: 'food' },
  { id: 'starters', name: 'Starters & Grills', nameTa: 'ஸ்டார்ட்டர்ஸ் & கிரில்', icon: '🍖', domain: 'food' },
  { id: 'sweets', name: 'Sweets & Bakes', nameTa: 'இனிப்புகள் & பேக்கரி', icon: '🍰', domain: 'food' },
  { id: 'veg', name: 'Pure Veg', nameTa: 'சுத்த சைவ உணவு', icon: '🥗', domain: 'food' },
  { id: 'vegetables', name: 'Fresh Veggies', nameTa: 'காய்கறிகள்', icon: '🥦', domain: 'grocery' },
  { id: 'fruits', name: 'Fruits', nameTa: 'பழங்கள்', icon: '🍎', domain: 'grocery' },
  { id: 'dairy', name: 'Dairy & Milk', nameTa: 'பால் & டெய்ரி', icon: '🥛', domain: 'grocery' },
  { id: 'snacks', name: 'Snacks & Munchies', nameTa: 'ஸ்நாக்ஸ்', icon: '🍿', domain: 'grocery' },
  { id: 'staples', name: 'Atta, Rice & Oil', nameTa: 'அரிசி, பருப்பு, எண்ணெய்', icon: '🌾', domain: 'grocery' },
];

let _cachedDeliveryFeeConfigs: Record<string, DeliveryFeeConfig> = {};
const _storesCache: Map<string, { data: Store[]; ts: number }> = new Map();
const _categoriesCache: Map<string, { data: CategoryItem[]; ts: number }> = new Map();
const _itemsCache: Map<string, { data: CatalogItem[]; ts: number }> = new Map();
const _inFlightStores: Map<string, Promise<Store[]>> = new Map();
const _inFlightCategories: Map<string, Promise<CategoryItem[]>> = new Map();
const _inFlightItems: Map<string, Promise<CatalogItem[]>> = new Map();
let _inFlightWarmCatalog: Promise<void> | null = null;
const CATALOG_CACHE_TTL_MS = 10 * 60_000; // 10 minutes in-memory SWR cache
const CATALOG_IDB_TTL_MS = 30 * 60_000; // 30 minutes cross-reload IndexedDB cache (zero repeat DB egress)
const CATALOG_CATEGORY_IDB_TTL_MS = 24 * 60 * 60_000; // 24h for categories
const CATALOG_QUERY_TIMEOUT_MS = 12000;

function optimizeCloudinaryThumb(url?: string | null, width = 320): string | null {
  if (!url) return null;
  const clean = String(url).trim();
  if (!clean.startsWith('http')) return null;
  if (!clean.includes('res.cloudinary.com') || !clean.includes('/image/upload/')) {
    return clean;
  }
  const [prefix, rest] = clean.split('/image/upload/');
  const cleanRest = rest.replace(/^(f_auto,q_auto[^/]*\/)/, '');
  return `${prefix}/image/upload/f_auto,q_auto:eco,w_${width},c_limit/${cleanRest}`;
}

function withCatalogTimeout<T>(promise: PromiseLike<T>, label: string): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${CATALOG_QUERY_TIMEOUT_MS}ms`)), CATALOG_QUERY_TIMEOUT_MS)
    ),
  ]);
}

function readPersistentCache<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.data) && Date.now() - (parsed.ts || 0) < 600_000) {
      return parsed.data as T;
    }
  } catch {}
  return null;
}

function writePersistentCache<T>(key: string, data: T): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ data, ts: Date.now() }));
  } catch {}
}

// Delivery fee rules come strictly from live Supabase `fee_config` (via feeEngine / sharedCatalogCache) — no mock fallback prices.

async function resolveAuthUserId(explicitUserId?: string): Promise<string | null> {
  if (explicitUserId && explicitUserId !== 'guest' && explicitUserId.trim()) {
    return explicitUserId.trim();
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user?.id) return session.user.id;
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
  } catch {
    return null;
  }
}

function generateSecureIdempotencyKey(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return `ord_${window.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(8);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `ord_${hex}`;
  }
  throw new Error('Secure random generator unavailable.');
}

const CATEGORY_SLUG_LABELS: Record<string, string> = {
  vegetables: 'Fresh Vegetables',
  fruits: 'Fresh Fruits',
  dairy: 'Dairy & Milk',
  staples: 'Atta, Rice & Oil',
  snacks: 'Snacks & Munchies',
  biryani: 'Biryani',
  south_indian: 'South Indian',
  fast_food: 'Burgers & Pizzas',
  starters: 'Starters & Grills',
  sweets: 'Sweets & Bakes',
  veg: 'Pure Veg',
};

export function formatCategoryDisplay(rawCat?: string | null, fallback = 'General'): string {
  if (!rawCat) return fallback;
  const trimmed = rawCat.trim();
  if (!trimmed || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return fallback;
  }
  const slugMatch = CATEGORY_SLUG_LABELS[trimmed.toLowerCase()];
  if (slugMatch) return slugMatch;
  if (trimmed === trimmed.toLowerCase() && trimmed.includes('_')) {
    return trimmed
      .split('_')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return trimmed;
}

export function extractPackSize(rawUnit?: string | null, name?: string | null, description?: string | null): string {
  if (rawUnit && rawUnit.trim()) return rawUnit.trim();
  const unitRegex = /\b(\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|ml|l|ltr|litre|pc|pcs|pack|packs|bag|bottle|pouch|dozen|box))\b/i;
  const fromName = name?.match(unitRegex)?.[1];
  if (fromName) return fromName;
  const fromDesc = description?.match(unitRegex)?.[1];
  if (fromDesc) return fromDesc;
  return '1 Pack';
}

function resolveIsPureVeg(dbFlag: any, storeName?: string | null): boolean {
  if (typeof dbFlag === 'boolean') return dbFlag;
  const lower = (storeName || '').toLowerCase();
  if (/non[\s-]*veg/i.test(lower)) return false;
  return /\b(pure\s*veg|saiva|சைவ)\b/i.test(lower);
}

export const CatalogService = {
  // Real-DB-only getters (no mock store / mock dish fallbacks)
  getStores(_category?: 'food' | 'grocery'): Store[] {
    return [];
  },

  getStoreById(_id: string): Store | undefined {
    return undefined;
  },

  getItemsByStore(_storeId: string): CatalogItem[] {
    return [];
  },

  getItemsByDomain(_domain: 'food' | 'grocery'): CatalogItem[] {
    return [];
  },

  getTopDishes(): CatalogItem[] {
    return [];
  },

  getPromotions(_domain?: 'food' | 'grocery' | 'all'): Promotion[] {
    return [];
  },

  async fetchLivePromotions(domain: 'food' | 'grocery' = 'grocery'): Promise<Promotion[]> {
    try {
      const data = await fetchSharedActivePromotions(false);
      if (data && data.length > 0) {
        const filtered = data.filter((p: any) => p.store_type === domain || p.store_type === 'all');
        if (filtered.length > 0) {
          return filtered.map((p: any) => {
            const title = (p.title || '').trim();
            const sub = (p.subtitle || '').trim();
            const desc = (p.description || '').trim();

            const pctMatch =
              title.match(/(\d+\s*%(\s*OFF)?)/i) ||
              sub.match(/(\d+\s*%(\s*OFF)?)/i);
            const flatMatch =
              title.match(/(?:Rs\.?|₹|Flat)\s*(\d+)/i) ||
              sub.match(/(?:get|flat|off)\s*(?:Rs\.?|₹)?\s*(\d+)/i);
            const discount = pctMatch
              ? pctMatch[1].toUpperCase().includes('OFF')
                ? pctMatch[1].toUpperCase()
                : `${pctMatch[1].replace(/\s+/g, '')} OFF`
              : flatMatch
                ? `₹${flatMatch[1]} OFF`
                : domain === 'grocery'
                  ? '25% OFF'
                  : 'SPECIAL OFFER';

            const explicitCode =
              title.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i)?.[1] ||
              sub.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
              desc.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
              (/^[A-Z0-9_-]{4,20}$/.test(title) ? title : null);

            return {
              id: p.id,
              title: title || 'SPECIAL OFFER',
              subtitle: sub || 'Fresh & Fast',
              description: desc || 'Get daily essentials & favorites delivered fast.',
              discount,
              code: explicitCode ? explicitCode.toUpperCase() : '',
              domain,
              imageUrl: p.image_url || 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?w=800&auto=format&fit=crop&q=80',
              bgGradient: 'linear-gradient(135deg, #7C008E 0%, #9E00B5 55%, #C028D7 100%)',
            };
          });
        }
      }
    } catch (e) {
      console.warn('[Live Promotions Fetch Notice]', e);
    }
    return [];
  },

  // ─── FEE CALCULATION & DISTANCE HELPERS ──────────────────────────────────
  calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Earth's radius in km
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c).toFixed(1));
  },

  async fetchDeliveryFeeConfig(
    domain: 'food' | 'grocery' = 'food',
    strict = false
  ): Promise<Partial<DeliveryFeeConfig>> {
    if (!strict && _cachedDeliveryFeeConfigs[domain]) {
      return _cachedDeliveryFeeConfigs[domain];
    }
    const data = await fetchSharedFeeConfigRows(strict);

    if (data && data.length > 0) {
      for (const row of data) {
        if (row.service_type) {
          _cachedDeliveryFeeConfigs[row.service_type] = row;
        }
      }
      const matched = data.find((r) => r.service_type === domain);
      if (matched) return matched;
      if (domain === 'food' && data.some((r) => r.service_type === 'grocery' && r.source_table !== 'fee_config')) {
        // Transitional live-DB fallback only while fee_config is empty pre-migration
        const groceryLegacy = data.find((r) => r.service_type === 'grocery');
        if (groceryLegacy) return { ...groceryLegacy, service_type: 'food' };
      }
    }

    if (!strict && _cachedDeliveryFeeConfigs[domain]) {
      return _cachedDeliveryFeeConfigs[domain];
    }
    throw new FeeConfigUnavailableError(domain);
  },

  async calculateRoadDistanceKm(
    fromLat: number,
    fromLng: number,
    toLat: number,
    toLng: number
  ): Promise<{ distanceKm: number; routeSource: 'osrm_road' | 'haversine_est' }> {
    const haversine = this.calculateDistance(fromLat, fromLng, toLat, toLng);
    try {
      const route = await Promise.race([
        getRoute(fromLat, fromLng, toLat, toLng),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
      ]);
      const roadKm = route ? Number(route.distanceKm.toFixed(2)) : NaN;
      if (Number.isFinite(roadKm) && roadKm > 0 && roadKm <= ZONE_RADIUS_KM * 2.5) {
        return { distanceKm: roadKm, routeSource: 'osrm_road' };
      }
    } catch {}
    return { distanceKm: haversine, routeSource: 'haversine_est' };
  },

  calculateDeliveryFee(
    distanceKm: number,
    config?: Partial<DeliveryFeeConfig>
  ): {
    deliveryFee: number;
    feeSubtotal: number;
    deliveryTime: string;
    gstAmount: number;
    isGstApplicable: boolean;
    gstPercentage: number;
    surgeType: string | null;
    surgeAmount: number;
    isSurgeActive: boolean;
    surgeDeduction: boolean;
    customerSurgeFee: number;
    partnerSurgeBonus: number;
    commissionPercentage: number;
    commissionAmount: number;
    totalDeliveryCharge: number;
  } {
    const activeCfg = config || _cachedDeliveryFeeConfigs['food'];
    if (!activeCfg || activeCfg.base_fee == null) {
      throw new FeeConfigUnavailableError('food');
    }

    const calc = computeUnifiedFee(
      {
        serviceType: String(activeCfg.service_type || 'food'),
        baseFee: Number(activeCfg.base_fee),
        includedKm: Number(activeCfg.included_km ?? 0),
        feePerKm: Number(activeCfg.fee_per_km ?? 0),
        gstPercentage: Number(activeCfg.gst_percentage ?? 0),
        commissionPercentage: Number(activeCfg.commission_percentage ?? 0),
        surgeType: activeCfg.surge_type ?? null,
        surgeAmount: Number(activeCfg.surge_amount ?? 0),
        isSurgeActive: Boolean(activeCfg.is_surge_active),
        surgeDeduction:
          activeCfg.surge_deduction === undefined || activeCfg.surge_deduction === null
            ? true
            : Boolean(activeCfg.surge_deduction),
        maximumFee: activeCfg.maximum_fee ?? null,
        isActive: activeCfg.is_active !== false,
        sourceTable: activeCfg.source_table || 'fee_config',
      },
      distanceKm
    );

    let deliveryTime = '10 mins';
    if (calc.distanceKm > calc.includedKm) {
      deliveryTime = `${10 + Math.ceil(calc.extraKm) * 5} mins`;
    }

    return {
      deliveryFee: calc.deliveryFeeLine,
      feeSubtotal: calc.feeSubtotal,
      deliveryTime,
      gstAmount: calc.gstAmount,
      isGstApplicable: calc.gstAmount > 0,
      gstPercentage: calc.gstPercentage,
      surgeType: calc.surgeType,
      surgeAmount: calc.surgeAmount,
      isSurgeActive: calc.isSurgeActive,
      surgeDeduction: calc.surgeDeduction,
      customerSurgeFee: calc.customerSurgeFee,
      partnerSurgeBonus: calc.partnerSurgeBonus,
      commissionPercentage: calc.commissionPercentage,
      commissionAmount: calc.commissionAmount,
      totalDeliveryCharge: calc.customerTotalFee,
    };
  },

  // ─── REALTIME SUPABASE DATA LOADERS (WITH FAST SWR CACHE) ─────────────────
  getCachedStores(domain: 'food' | 'grocery' = 'food'): Store[] {
    const mem = _storesCache.get(domain);
    if (mem && mem.data.length > 0) return mem.data;
    return readPersistentCache<Store[]>(`qkr_cache_stores_${domain}`) || [];
  },

  getCachedCategories(domain: 'food' | 'grocery' = 'food'): CategoryItem[] {
    const mem = _categoriesCache.get(domain);
    if (mem && mem.data.length > 0) return mem.data;
    return readPersistentCache<CategoryItem[]>(`qkr_cache_cats_${domain}`) || [];
  },

  getCachedItems(storeId?: string, domain?: 'food' | 'grocery'): CatalogItem[] {
    const key = storeId ? `store:${storeId}` : `domain:${domain || 'all'}`;
    const mem = _itemsCache.get(key);
    if (mem && mem.data.length > 0) return mem.data;
    return readPersistentCache<CatalogItem[]>(`qkr_cache_items_${key}`) || [];
  },

  async warmInitialCatalog(userLat = 11.3530, userLng = 77.1610): Promise<void> {
    if (_inFlightWarmCatalog) {
      return _inFlightWarmCatalog;
    }
    _inFlightWarmCatalog = (async () => {
      try {
        await Promise.all([
          this.fetchLiveStores('food', userLat, userLng),
          this.fetchLiveStores('grocery', userLat, userLng),
          this.fetchLiveCategories('food'),
          this.fetchLiveCategories('grocery'),
          this.fetchLiveItems(),
        ]);
      } catch {
        // Non-fatal background warm
      } finally {
        _inFlightWarmCatalog = null;
      }
    })();
    return _inFlightWarmCatalog;
  },

  async fetchLiveCategories(domain: 'food' | 'grocery' = 'food', forceFresh = false): Promise<CategoryItem[]> {
    const cached = _categoriesCache.get(domain);
    if (!forceFresh && cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
      return cached.data;
    }

    const persisted = !forceFresh ? readPersistentCache<CategoryItem[]>(`qkr_cache_cats_${domain}`) : null;

    if (!forceFresh && _inFlightCategories.has(domain)) {
      return persisted && persisted.length > 0 ? persisted : _inFlightCategories.get(domain)!;
    }

    const fetchTask = (async (): Promise<CategoryItem[]> => {
      try {
        if (!forceFresh) {
          const idbCats = await readIdbCatalog<CategoryItem[]>(`qkr_idb_cats_${domain}`, CATALOG_CATEGORY_IDB_TTL_MS);
          if (idbCats && idbCats.length > 0) {
            _categoriesCache.set(domain, { data: idbCats, ts: Date.now() });
            writePersistentCache(`qkr_cache_cats_${domain}`, idbCats);
            return idbCats;
          }
        }
        const { data, error } = await withCatalogTimeout(
          supabase
            .from('categories')
            .select('id, name, name_ta, icon, store_type, sort_order, is_active')
            .eq('store_type', domain)
            .eq('is_active', true)
            .order('sort_order', { ascending: true }),
          `fetchLiveCategories(${domain})`
        );

        if (!error && data && data.length > 0) {
          const mapped = data.map((c: any) => ({
            id: c.id,
            name: c.name,
            nameTa: c.name_ta || c.name,
            icon: c.icon || (domain === 'food' ? '🍲' : '🛒'),
            domain,
          }));
          _categoriesCache.set(domain, { data: mapped, ts: Date.now() });
          writePersistentCache(`qkr_cache_cats_${domain}`, mapped);
          void writeIdbCatalog(`qkr_idb_cats_${domain}`, mapped);
          return mapped;
        }
      } catch (e) {
        console.warn('[Live Categories Fetch Notice]', e);
      } finally {
        _inFlightCategories.delete(domain);
      }
      return cached?.data || CATEGORIES.filter(c => c.domain === domain || c.domain === 'all');
    })();

    if (!forceFresh) {
      _inFlightCategories.set(domain, fetchTask);
    }

    if (persisted && persisted.length > 0) {
      _categoriesCache.set(domain, { data: persisted, ts: Date.now() });
      return persisted;
    }

    return fetchTask;
  },

  async fetchLiveStores(domain?: 'food' | 'grocery', userLat = 11.3530, userLng = 77.1610, forceFresh = false): Promise<Store[]> {
    const cacheKey = domain || 'all';
    const cached = _storesCache.get(cacheKey);
    if (!forceFresh && cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
      return cached.data;
    }

    if (!forceFresh && _inFlightStores.has(cacheKey)) {
      return _inFlightStores.get(cacheKey)!;
    }

    const promise = (async () => {
      try {
        if (!forceFresh) {
          const idbStores = await readIdbCatalog<Store[]>(`qkr_idb_stores_${cacheKey}`, CATALOG_IDB_TTL_MS);
          if (idbStores && idbStores.length > 0) {
            _storesCache.set(cacheKey, { data: idbStores, ts: Date.now() });
            writePersistentCache(`qkr_cache_stores_${cacheKey}`, idbStores);
            return idbStores;
          }
        }
        // Fetch fee config, stores, and dish index IN PARALLEL via shared coalesced cache!
        const [feeCfg, data, foodIndex] = await Promise.all([
          this.fetchDeliveryFeeConfig(domain || 'food', false),
          fetchSharedRawStores(domain, forceFresh),
          domain === 'grocery' ? Promise.resolve({} as Record<string, any>) : fetchSharedFoodStoreIndex(forceFresh),
        ]);

        if (Array.isArray(data)) {
          const mapped: Store[] = data.map((d: any) => {
            let dist = 1.5;
            if (d.latitude && d.longitude) {
              dist = this.calculateDistance(userLat, userLng, Number(d.latitude), Number(d.longitude));
            }
            const feeResult = this.calculateDeliveryFee(dist, feeCfg);
            const meta = foodIndex[String(d.id)];
            const resolvedImage =
              optimizeCloudinaryThumb(d.image_url, 480) ||
              optimizeCloudinaryThumb(meta?.heroImageUrl, 480) ||
              'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80';
            const computedVeg = meta
              ? meta.dishCount > 0 && meta.nonVegCount === 0
              : resolveIsPureVeg(d.is_pure_veg, d.name);

            return {
              id: d.id,
              name: d.name,
              nameTa: d.name_ta || d.name,
              category: d.store_type || 'food',
              rating: Number(d.rating) || 4.8,
              ratingCount: d.order_count || 120,
              deliveryTimeMins: parseInt(feeResult.deliveryTime) || 20,
              deliveryTime: feeResult.deliveryTime,
              deliveryFee: feeResult.deliveryFee,
              distanceKm: dist,
              minOrder: d.min_order != null ? Number(d.min_order) : undefined,
              cuisine: d.description || (d.store_type === 'grocery' ? 'Fresh Groceries & Daily Essentials' : 'Biryani, South Indian & Chettinad'),
              cuisineTa: d.description_ta || (d.store_type === 'grocery' ? 'புதிய மளிகை & தினசரி தேவைகள்' : 'சுவையான உணவு & பிரியாணி'),
              imageUrl: resolvedImage,
              bannerUrl: d.banner_url || resolvedImage,
              address: d.address || 'Punjai Puliyampatti',
              latitude: d.latitude,
              longitude: d.longitude,
              is_active: d.is_active,
              isActive: d.is_active,
              featured: true,
              offers: Array.isArray(d.offers) && d.offers.length > 0 ? d.offers : undefined,
              isPureVeg: computedVeg,
              dishCount: meta?.dishCount,
              dishNames: meta?.dishNames,
              categoryTags: meta?.categoryNames,
              verificationStatus: d.verification_status,
            };
          });
          if (mapped.length > 0) {
            _storesCache.set(cacheKey, { data: mapped, ts: Date.now() });
            writePersistentCache(`qkr_cache_stores_${cacheKey}`, mapped);
            void writeIdbCatalog(`qkr_idb_stores_${cacheKey}`, mapped);
          }
          return mapped;
        }
      } catch (e) {
        console.warn('[Live Stores Fetch Notice]', e);
      } finally {
        _inFlightStores.delete(cacheKey);
      }
      return cached?.data || readPersistentCache<Store[]>(`qkr_cache_stores_${cacheKey}`) || [];
    })();

    _inFlightStores.set(cacheKey, promise);
    return promise;
  },

  async fetchStoreDetails(storeId: string): Promise<Store | null> {
    const memStore = this.getStoreById(storeId);
    if (memStore) return memStore;
    try {
      const { data, error } = await supabase
        .from('stores')
        .select('id, name, store_type, rating, order_count, description, image_url, address, latitude, longitude, is_active, verification_status')
        .eq('id', storeId)
        .maybeSingle();

      if (!error && data) {
        const feeCfg = await this.fetchDeliveryFeeConfig(data.store_type === 'grocery' ? 'grocery' : 'food', false);
        const dist = data.latitude && data.longitude ? this.calculateDistance(11.3530, 77.1610, Number(data.latitude), Number(data.longitude)) : 1.5;
        const feeResult = this.calculateDeliveryFee(dist, feeCfg);
        return {
          id: data.id,
          name: data.name,
          nameTa: data.name,
          category: (data.store_type || 'food') as Store['category'],
          rating: Number(data.rating) || 4.8,
          ratingCount: data.order_count || 120,
          deliveryTimeMins: parseInt(feeResult.deliveryTime) || 20,
          deliveryTime: feeResult.deliveryTime,
          deliveryFee: feeResult.deliveryFee,
          distanceKm: dist,
          minOrder: undefined,
          cuisine: data.description || 'Authentic Food & Delicacies',
          imageUrl: data.image_url || 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80',
          bannerUrl: data.image_url,
          address: data.address || 'Punjai Puliyampatti',
          latitude: data.latitude,
          longitude: data.longitude,
          is_active: data.is_active,
          isActive: data.is_active,
          featured: true,
          offers: undefined,
          isPureVeg: resolveIsPureVeg(undefined, data.name),
        };
      }
    } catch {
      // fallback
    }
    return this.getStoreById(storeId) || null;
  },

  async fetchLiveItems(storeId?: string, domain?: 'food' | 'grocery', forceFresh = false): Promise<CatalogItem[]> {
    const cacheKey = storeId ? `store:${storeId}` : `domain:${domain || 'all'}`;
    const cached = _itemsCache.get(cacheKey);
    if (!forceFresh && cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
      return cached.data;
    }

    if (!forceFresh && _inFlightItems.has(cacheKey)) {
      return _inFlightItems.get(cacheKey)!;
    }

    const promise = (async () => {
      try {
        if (!forceFresh) {
          const idbItems = await readIdbCatalog<CatalogItem[]>(`qkr_idb_items_${cacheKey}`, CATALOG_IDB_TTL_MS);
          if (idbItems && idbItems.length > 0) {
            _itemsCache.set(cacheKey, { data: idbItems, ts: Date.now() });
            writePersistentCache(`qkr_cache_items_${cacheKey}`, idbItems);
            return idbItems;
          }
        }
        let query = supabase
          .from('catalog_items')
          .select(
            'id, store_id, category_id, name, name_ta, description, description_ta, price, selling_price, mrp, is_veg, unit, rating, order_count, image_url, is_available, categories(id, name, name_ta, icon), store:stores!inner(id, name, store_type, is_active)'
          )
          .eq('is_available', true)
          .eq('stores.is_active', true);
        if (storeId) {
          query = query.eq('store_id', storeId);
        }
        if (domain) {
          query = query.eq('stores.store_type', domain);
        }
        const { data, error } = await withCatalogTimeout(
          query.order('order_count', { ascending: false }),
          `fetchLiveItems(${cacheKey})`
        );
        if (!error && data && data.length > 0) {
          const mapped: CatalogItem[] = data.map((d: any) => {
            const basePrice = Number(d.mrp ?? d.price) || 0;
            const selling = d.selling_price !== null && d.selling_price !== undefined ? Number(d.selling_price) : Number(d.price) || null;
            const effectivePrice = selling !== null && !Number.isNaN(selling) ? selling : basePrice;
            const origPrice =
              selling !== null && basePrice > selling
                ? basePrice
                : undefined;
            const calcDiscountPct =
              origPrice && origPrice > effectivePrice
                ? Math.round(((origPrice - effectivePrice) / origPrice) * 100)
                : undefined;

            return {
              id: d.id,
              storeId: d.store_id,
              storeName: d.store?.name || 'Quickora Merchant',
              name: d.name,
              nameTa: d.name_ta || d.name,
              description: d.description || '',
              descriptionTa: d.description_ta || '',
              price: effectivePrice,
              originalPrice: origPrice,
              discountPercentage: calcDiscountPct,
              category: formatCategoryDisplay(d.categories?.name || d.category_id, d.store?.store_type === 'grocery' ? 'Groceries' : 'Specialties'),
              categoryIcon: d.categories?.icon || null,
              isVeg: d.is_veg !== null ? Boolean(d.is_veg) : true,
              unit: extractPackSize(d.unit, d.name, d.description),
              rating: Number(d.rating) || 4.8,
              orderCount: d.order_count ?? 0,
              imageUrl: optimizeCloudinaryThumb(d.image_url, 240) || 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            };
          });
          _itemsCache.set(cacheKey, { data: mapped, ts: Date.now() });
          writePersistentCache(`qkr_cache_items_${cacheKey}`, mapped);
          void writeIdbCatalog(`qkr_idb_items_${cacheKey}`, mapped);
          return mapped;
        }
        if (error) {
          throw error;
        }
      } catch (e) {
        console.warn('[Live Catalog Items Fetch Notice]', e);
      } finally {
        _inFlightItems.delete(cacheKey);
      }
      return cached?.data || readPersistentCache<CatalogItem[]>(`qkr_cache_items_${cacheKey}`) || [];
    })();

    _inFlightItems.set(cacheKey, promise);
    return promise;
  },



  // ── Coupon Validation & Quota Checking (Strictly matched to Android CatalogService) ──
  async validateCoupon(
    code: string,
    storeId?: string,
    subtotal: number = 0,
    userId?: string
  ): Promise<{
    valid: boolean;
    coupon?: Coupon;
    discount?: number;
    message?: string;
  }> {
    try {
      const cleanCode = code.trim().toUpperCase();
      if (!cleanCode) {
        return { valid: false, message: 'Please enter a coupon code.' };
      }

      const resolvedUserId = await resolveAuthUserId(userId);

      // 1. Authoritative lookup in live Supabase promotions & offers tables (fail closed on DB errors)
      let coupon: Coupon | undefined = undefined;
      const nowIso = new Date().toISOString();

      const promosPromise = supabase
        .from('promotions')
        .select('*')
        .eq('is_active', true);

      const offersPromise = supabase
        .from('offers')
        .select('*')
        .eq('is_active', true);

      const [promosRes, offersRes] = await Promise.all([promosPromise, offersPromise]);

      if (promosRes.error && (promosRes.error as any).code !== 'PGRST205') {
        return { valid: false, message: 'Unable to validate coupon at this time.' };
      }

      const promos = promosRes.data;
      if (promos && promos.length > 0) {
        const matchingPromo =
          promos.find((p: any) => {
            if (p.valid_until && new Date(p.valid_until).toISOString() < nowIso) return false;
            const pCode = (p.promo_code || '').trim().toUpperCase();
            const t = (p.title || '').trim().toUpperCase();
            const sub = (p.subtitle || '').toUpperCase();
            const desc = (p.description || '').toUpperCase();
            const matchesCode =
              pCode === cleanCode ||
              t === cleanCode ||
              sub.includes(`USE: ${cleanCode}`) ||
              sub.includes(`USE:${cleanCode}`) ||
              desc.includes(`[CODE: ${cleanCode}]`) ||
              desc.includes(`CODE: ${cleanCode}`);
            return matchesCode && (!p.store_id || !storeId || p.store_id === storeId);
          }) || promos.find((p: any) => (p.promo_code || p.title || '').trim().toUpperCase() === cleanCode);

        if (matchingPromo) {
          const sub = matchingPromo.subtitle || '';
          const desc = matchingPromo.description || '';
          let discountValue = matchingPromo.discount_value != null ? Number(matchingPromo.discount_value) : 0;
          let minOrder = matchingPromo.min_order_amount != null ? Number(matchingPromo.min_order_amount) : 0;
          let discountType: 'fixed' | 'percentage' =
            matchingPromo.discount_type === 'percentage' ? 'percentage' : 'fixed';
          let maxDiscount: number | null =
            matchingPromo.max_discount_amount != null ? Number(matchingPromo.max_discount_amount) : null;

          if (!minOrder) {
            const minMatch =
              sub.match(/Add\s+(?:Rs\.?|₹)?\s*(\d+)/i) ||
              sub.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i) ||
              sub.match(/above\s+(?:Rs\.?|₹)?\s*(\d+)/i) ||
              desc.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i);
            if (minMatch) minOrder = Number(minMatch[1]);
          }

          if (!discountValue) {
            const discFixedMatch =
              sub.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i) ||
              desc.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i);
            const discPercentMatch =
              (matchingPromo.title || '').match(/(\d+)%/i) ||
              sub.match(/(\d+)%\s*off/i) ||
              desc.match(/(\d+)%\s*off/i);

            if (discPercentMatch) {
              discountType = 'percentage';
              discountValue = Number(discPercentMatch[1]);
              const maxMatch = desc.match(/up\s+to\s+(?:Rs\.?|₹)?\s*(\d+)/i) || sub.match(/up\s+to\s+(?:Rs\.?|₹)?\s*(\d+)/i);
              if (maxMatch && !maxDiscount) maxDiscount = Number(maxMatch[1]);
            } else if (discFixedMatch) {
              discountType = 'fixed';
              discountValue = Number(discFixedMatch[1]);
            }
          }

          if (discountValue > 0) {
            coupon = {
              id: matchingPromo.id,
              code: cleanCode,
              store_id: matchingPromo.store_id,
              domain: matchingPromo.store_type || 'food',
              discount_type: discountType,
              discount_value: discountValue,
              min_order_amount: minOrder,
              max_discount_amount: maxDiscount,
              start_date: matchingPromo.created_at,
              end_date: matchingPromo.valid_until || undefined,
              is_active: matchingPromo.is_active,
              source: 'promotions',
            };
          }
        }
      }

      if (!coupon && !offersRes.error && offersRes.data && offersRes.data.length > 0) {
        const matchedOffers = offersRes.data.filter((o: any) => {
          const desc = (o.description || '').toUpperCase();
          const name = (o.name || '').toUpperCase();
          return (
            desc.includes(`[CODE: ${cleanCode}]`) ||
            name.includes(`[${cleanCode}]`) ||
            name.includes(`(${cleanCode})`)
          );
        });

        for (const o of matchedOffers) {
          const { data: targets } = await supabase
            .from('offer_targets')
            .select('store_id')
            .eq('offer_id', o.id)
            .limit(5);
          const storeIds = (targets || []).map((t: any) => t.store_id).filter(Boolean);
          if (storeId && storeIds.length > 0 && !storeIds.includes(storeId)) {
            continue;
          }

          const isPct = o.offer_type === 'percentage_discount' || o.offer_type === 'percentage';
          coupon = {
            id: o.id,
            code: cleanCode,
            store_id: storeIds[0],
            domain: o.domain || 'food',
            discount_type: isPct ? 'percentage' : 'fixed',
            discount_value: Number(o.discount_value) || 0,
            min_order_amount: Number(o.min_order_amount) || 0,
            max_discount_amount: o.max_discount_amount != null ? Number(o.max_discount_amount) : null,
            start_date: o.start_at,
            end_date: o.end_at,
            is_active: o.is_active,
            source: 'offers',
          };
          break;
        }
      }

      if (!coupon) {
        return { valid: false, message: 'Invalid or expired coupon code.' };
      }

      if (coupon.store_id && storeId && coupon.store_id !== storeId) {
        return { valid: false, message: 'This coupon is not applicable for this restaurant.' };
      }

      // 2. Check date validity if start/end dates specified
      const now = new Date();
      if (coupon.start_date && new Date(coupon.start_date) > now) {
        return { valid: false, message: 'This coupon is not active yet.' };
      }
      if (coupon.end_date && new Date(coupon.end_date) < now) {
        return { valid: false, message: 'This coupon has expired.' };
      }

      // 3. Check minimum order subtotal
      if (subtotal < (coupon.min_order_amount || 0)) {
        return {
          valid: false,
          message: `Minimum order amount of ₹${coupon.min_order_amount} required to use this coupon.`,
        };
      }

      // 4. Enforce weekly (last 7 days) and monthly (last 30 days) usage limits per authenticated user (fail closed on DB errors)
      if (resolvedUserId) {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

        const { data: redemptions, error: rError } = await supabase
          .from('coupon_redemptions')
          .select('id, redeemed_at')
          .eq('coupon_id', coupon.id)
          .eq('user_id', resolvedUserId)
          .gte('redeemed_at', thirtyDaysAgo);

        if (rError && (rError as any).code !== 'PGRST205') {
          return {
            valid: false,
            message: 'Unable to verify coupon usage limit right now. Please try again.',
          };
        }

        if (redemptions) {
          const weeklyCount = redemptions.filter((r: any) => r.redeemed_at >= sevenDaysAgo).length;
          const monthlyCount = redemptions.length;

          if (weeklyCount >= (coupon.weekly_limit_per_user || 2)) {
            return {
              valid: false,
              message: `You have reached the weekly limit (${coupon.weekly_limit_per_user || 2}) for this coupon.`,
            };
          }
          if (monthlyCount >= (coupon.monthly_limit_per_user || 5)) {
            return {
              valid: false,
              message: `You have reached the monthly limit (${coupon.monthly_limit_per_user || 5}) for this coupon.`,
            };
          }
        }
      }

      // 5. Calculate authoritative discount clamped to subtotal
      let discount = 0;
      if (coupon.discount_type === 'percentage') {
        const pct = Math.min(100, Math.max(0, Number(coupon.discount_value) || 0));
        discount = Math.round((subtotal * pct) / 100);
        if (coupon.max_discount_amount && discount > coupon.max_discount_amount) {
          discount = coupon.max_discount_amount;
        }
      } else {
        discount = Math.max(0, Number(coupon.discount_value) || 0);
      }
      discount = Number(Math.min(discount, Math.max(0, subtotal)).toFixed(2));

      return {
        valid: true,
        coupon,
        discount,
      };
    } catch {
      return { valid: false, message: 'Unable to validate coupon at this time.' };
    }
  },

  // ── Authoritative Order Placement (Matches Android CatalogService.placeOrder schema) ──
  async placeOrder(payload: {
    userId: string;
    domain: 'food' | 'grocery';
    storeId?: string;
    storeName?: string;
    items: CartItem[];
    subtotal: number;
    deliveryFee: number;
    gst?: number;
    discount?: number;
    total: number;
    deliveryAddress: string;
    deliveryAddressId?: string;
    deliveryLat?: number;
    deliveryLng?: number;
    storeLat?: number;
    storeLng?: number;
    customerName?: string;
    customerPhone: string;
    deliveryNotes?: string;
    paymentMethod: 'cod' | 'cashfree' | 'upi';
    appliedCouponId?: string;
    appliedCouponCode?: string;
    distanceKm?: number;
    idempotencyKey?: string;
  }): Promise<Order> {
    // 1. Authoritative user resolution (require active authenticated session)
    const { data: { session } } = await supabase.auth.getSession();
    const effectiveUserId = session?.user?.id;
    if (!effectiveUserId) {
      throw new Error('You must be logged in to place an order.');
    }

    // 1b. Require a real saved address record with valid map coordinates
    const hasCoords =
      typeof payload.deliveryLat === 'number' &&
      Number.isFinite(payload.deliveryLat) &&
      typeof payload.deliveryLng === 'number' &&
      Number.isFinite(payload.deliveryLng);

    if (!payload.deliveryAddressId || !payload.deliveryAddress?.trim() || !hasCoords) {
      throw new Error('Please select a saved delivery address pinned on the map before placing an order.');
    }

    const { data: verifiedAddr, error: addrCheckErr } = await supabase
      .from('food_addresses')
      .select('id, user_id')
      .eq('id', payload.deliveryAddressId)
      .eq('user_id', effectiveUserId)
      .maybeSingle();

    if (addrCheckErr || !verifiedAddr) {
      throw new Error('Selected delivery address was not found in your saved addresses. Please select or add an address on the map.');
    }

    const isGroceryPayload = payload.domain === 'grocery';
    const rawStoreId = payload.storeId || payload.items[0]?.item?.storeId || '';
    const storeName = isGroceryPayload
      ? GROCERY_DEFAULT_LOCATION.label
      : payload.storeName || payload.items[0]?.storeName || 'Quickora Store';
    const idempotencyKey = payload.idempotencyKey || generateSecureIdempotencyKey();
    const paymentRef = `${payload.paymentMethod === 'cod' ? 'COD' : 'UPI'}_${idempotencyKey.slice(0, 8)}`;

    const isUuid = (val: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

    let storeId = rawStoreId;
    let storeData: any = null;

    if (isGroceryPayload) {
      // Skip store verification & cross-store checks for Grocery; prefer canonical 'Grocery Store' UUID
      const preferredIds = Array.from(new Set([GROCERY_STORE_ID, ...(isUuid(rawStoreId) ? [rawStoreId] : [])]));
      for (const candidateId of preferredIds) {
        const { data: exactStore } = await supabase
          .from('stores')
          .select('id, name, store_type, is_active, latitude, longitude')
          .eq('id', candidateId)
          .maybeSingle();
        if (exactStore?.id) {
          storeId = exactStore.id;
          storeData = exactStore;
          break;
        }
      }
      if (!storeData) {
        const { data: anyGrocery } = await supabase
          .from('stores')
          .select('id, name, store_type, is_active, latitude, longitude')
          .eq('store_type', 'grocery')
          .order('is_active', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (anyGrocery?.id) {
          storeId = anyGrocery.id;
          storeData = anyGrocery;
        } else {
          const { data: anyStore } = await supabase
            .from('stores')
            .select('id, name, store_type, is_active, latitude, longitude')
            .limit(1)
            .maybeSingle();
          if (anyStore?.id) {
            storeId = anyStore.id;
            storeData = anyStore;
          }
        }
      }
      if (!storeData || !isUuid(storeId)) {
        throw new Error('Unable to resolve a backing store record for grocery checkout.');
      }
    } else {
      // Food flow: strict store verification & cross-store isolation
      if (!storeId || storeId === 'default_store') {
        throw new Error('Please select a valid store to place your order.');
      }

      for (const item of payload.items) {
        const itemStoreId = item.item?.storeId;
        if (itemStoreId && itemStoreId !== storeId) {
          throw new Error(`Cross-store order rejected. Item "${item.item?.name || 'Unknown'}" belongs to a different store.`);
        }
      }

      const { data: fetchedStore, error: storeError } = await supabase
        .from('stores')
        .select('id, name, store_type, is_active, latitude, longitude')
        .eq('id', storeId)
        .maybeSingle();

      if (storeError) {
        console.error('[CatalogService] Store lookup failed:', storeError);
        throw new Error('Unable to verify store availability. Please check your connection and try again.');
      }

      if (!fetchedStore) {
        throw new Error('The selected store was not found or is no longer available.');
      }

      if (fetchedStore.is_active === false) {
        throw new Error(`${fetchedStore.name || 'This store'} is currently closed and not accepting orders.`);
      }
      storeData = fetchedStore;
    }

    // Validate cart items
    if (!payload.items || payload.items.length === 0) {
      throw new Error('Your cart is empty. Please add items to place an order.');
    }

    const itemIds = payload.items.map(i => i.item?.id).filter(Boolean);
    if (itemIds.length !== payload.items.length) {
      throw new Error('One or more items in your cart are invalid. Please refresh the store menu.');
    }

    const queryIds = isGroceryPayload ? itemIds.filter(isUuid) : itemIds;
    let liveItems: any[] = [];
    if (queryIds.length > 0) {
      const { data: queriedItems, error: itemsError } = await supabase
        .from('catalog_items')
        .select('id, name, price, selling_price, store_id, is_available, is_active, source')
        .in('id', queryIds);

      if (itemsError) {
        console.error('[CatalogService] Item lookup failed:', itemsError);
        throw new Error('Unable to verify item availability. Please try again.');
      }
      liveItems = queriedItems || [];
    }

    const isGroceryDomain = isGroceryPayload || storeData.store_type === 'grocery';
    const liveItemMap = new Map(liveItems.map(item => [item.id, item]));

    if (!isGroceryDomain) {
      if (liveItems.length === 0) {
        throw new Error('None of the items in your cart could be found in the store catalog.');
      }

      // Ensure every single item in the cart was found in the database
      const missingCartItems = payload.items.filter(i => !liveItemMap.has(i.item.id));
      if (missingCartItems.length > 0) {
        const missingNames = missingCartItems.map(i => i.item.name || 'Unknown item').join(', ');
        throw new Error(`The following item(s) are no longer listed in this store's catalog: ${missingNames}`);
      }

      // Backend Cross-Store Boundary check on live database records
      const crossStoreItems = liveItems.filter(
        item => item.store_id && item.store_id !== storeId
      );
      if (crossStoreItems.length > 0) {
        const crossNames = crossStoreItems.map(item => item.name).join(', ');
        throw new Error(`Cross-store order rejected. The following item(s) belong to a different store: ${crossNames}`);
      }
    }

    // Stock enforcement stays strict for Food; disabled/manual fulfilment applies for Grocery (Round 3 rule 6)
    const inactiveOrUnavailable = liveItems.filter(item =>
      isGroceryDomain ? item.is_active === false : item.is_available === false
    );
    if (inactiveOrUnavailable.length > 0) {
      const unavailableNames = inactiveOrUnavailable.map(item => item.name).join(', ');
      throw new Error(
        isGroceryDomain
          ? `The following item(s) have been discontinued: ${unavailableNames}`
          : `The following item(s) are currently out of stock: ${unavailableNames}`
      );
    }

    // Validate quantities and authoritatively recompute subtotal from live database prices
    let authoritativeSubtotal = 0;
    const formattedItems = payload.items.map(i => {
      const qty = Number(i.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
        throw new Error(`Invalid quantity for "${i.item.name || 'item'}". Please adjust your cart.`);
      }
      const live = liveItemMap.get(i.item.id);
      const rawUnitPrice =
        live?.selling_price != null
          ? Number(live.selling_price)
          : live?.price != null
            ? Number(live.price)
            : isGroceryDomain
              ? Number(i.item.price)
              : NaN;
      if (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0) {
        throw new Error(`Invalid item price for "${live?.name || i.item.name}". Please refresh the menu.`);
      }
      authoritativeSubtotal += rawUnitPrice * qty;
      return {
        id: i.item.id,
        name: live?.name || i.item.name,
        quantity: qty,
        price: rawUnitPrice,
        isVeg: i.item.isVeg,
        image_url: i.item.imageUrl,
      };
    });
    authoritativeSubtotal = Number(authoritativeSubtotal.toFixed(2));

    if (isGroceryDomain && authoritativeSubtotal < GROCERY_DEFAULT_LOCATION.minOrder) {
      throw new Error(
        `Minimum grocery order value is ₹${GROCERY_DEFAULT_LOCATION.minOrder}. Please add ₹${Math.ceil(
          GROCERY_DEFAULT_LOCATION.minOrder - authoritativeSubtotal
        )} more to place your order.`
      );
    }

    // Authoritatively calculate delivery distance, live DB fee config, GST, surge, commission, and coupon discount
    const rawStoreLat = storeData.latitude != null ? Number(storeData.latitude) : payload.storeLat;
    const rawStoreLng = storeData.longitude != null ? Number(storeData.longitude) : payload.storeLng;

    // Grocery ALWAYS uses locked default hub 11.352445, 77.166650 as origin for customer delivery fee calculation
    const storeLat = isGroceryDomain ? GROCERY_DEFAULT_LOCATION.lat : rawStoreLat;
    const storeLng = isGroceryDomain ? GROCERY_DEFAULT_LOCATION.lng : rawStoreLng;

    const hasDeliveryCoords =
      typeof payload.deliveryLat === 'number' &&
      typeof payload.deliveryLng === 'number' &&
      Number.isFinite(payload.deliveryLat) &&
      Number.isFinite(payload.deliveryLng);
    const hasStoreCoords =
      typeof storeLat === 'number' &&
      typeof storeLng === 'number' &&
      Number.isFinite(storeLat) &&
      Number.isFinite(storeLng) &&
      storeLat !== 0 &&
      storeLng !== 0;

    if (!hasDeliveryCoords) {
      throw new Error('Valid delivery coordinates are required to place an order.');
    }

    if (!isInsideServiceZone(payload.deliveryLat!, payload.deliveryLng!)) {
      throw new Error(`Delivery address is outside our ${ZONE_RADIUS_KM} km service zone.`);
    }

    let authoritativeDistKm: number;
    if (hasStoreCoords) {
      const straightKm = this.calculateDistance(payload.deliveryLat!, payload.deliveryLng!, storeLat!, storeLng!);
      if (straightKm > ZONE_RADIUS_KM) {
        throw new Error(`Selected store only delivers within ${ZONE_RADIUS_KM} km of the store.`);
      }
      if (isGroceryDomain) {
        const roadRes = await this.calculateRoadDistanceKm(storeLat!, storeLng!, payload.deliveryLat!, payload.deliveryLng!);
        authoritativeDistKm = roadRes.distanceKm;
      } else {
        authoritativeDistKm = straightKm;
      }
    } else if (typeof payload.distanceKm === 'number' && Number.isFinite(payload.distanceKm) && payload.distanceKm >= 0 && payload.distanceKm <= ZONE_RADIUS_KM) {
      authoritativeDistKm = Number(payload.distanceKm.toFixed(2));
    } else {
      throw new Error('Unable to verify delivery distance within our service zone.');
    }

    const liveFeeConfig = await this.fetchDeliveryFeeConfig(isGroceryDomain ? 'grocery' : payload.domain, true);
    const feeInfo = this.calculateDeliveryFee(authoritativeDistKm, liveFeeConfig);
    const authoritativeDeliveryFee = feeInfo.deliveryFee;
    const authoritativeGst = feeInfo.gstAmount;

    let authoritativeDiscount = 0;
    let verifiedCoupon: Coupon | null = null;
    if (payload.appliedCouponCode || payload.appliedCouponId) {
      let lookupCode = payload.appliedCouponCode?.trim().toUpperCase();
      if (!lookupCode && payload.appliedCouponId) {
        const { data: promoRow } = await supabase
          .from('promotions')
          .select('title, subtitle, description')
          .eq('id', payload.appliedCouponId)
          .eq('is_active', true)
          .maybeSingle();
        if (promoRow) {
          lookupCode = (
            promoRow.title?.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i)?.[1] ||
            promoRow.subtitle?.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
            promoRow.description?.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
            promoRow.title ||
            ''
          ).trim().toUpperCase();
        }
      }
      if (!lookupCode) {
        throw new Error('Applied coupon could not be verified. Please remove it and try again.');
      }
      const couponCheck = await this.validateCoupon(lookupCode, storeId, authoritativeSubtotal, effectiveUserId);
      if (!couponCheck.valid || !couponCheck.coupon || couponCheck.discount === undefined) {
        throw new Error(couponCheck.message || 'Applied coupon is invalid or expired.');
      }
      verifiedCoupon = couponCheck.coupon;
      authoritativeDiscount = Number(Math.min(couponCheck.discount, authoritativeSubtotal).toFixed(2));
    }

    const discountedSubtotal = Math.max(0, authoritativeSubtotal - authoritativeDiscount);
    const authoritativeTotal = Number((discountedSubtotal + authoritativeDeliveryFee + authoritativeGst).toFixed(2));

    // Note on Inventory Architecture:
    // In the existing PostgreSQL production schema, catalog_items contains only
    // boolean availability (is_available). There is no product_variants table or
    // numeric stock count column in the database. Client-submitted variant fields
    // are not treated as authoritative live inventory. Numeric stock enforcement
    // is not supported by the existing schema; the authoritative database-backed
    // source of truth enforced here is strictly catalog_items.is_available.

    // 3. Client-side Idempotency pre-check
    const { data: existingOrder } = await supabase
      .from('orders')
      .select('*')
      .eq('user_id', effectiveUserId)
      .eq('payment_ref', paymentRef)
      .maybeSingle();

    if (existingOrder?.id) {
      const recovered = {
        ...existingOrder,
        store_name: storeName,
        discount: existingOrder.offer_discount ?? 0,
      } as Order;
      this.saveActiveOrderLocal(recovered);
      return recovered;
    }

    // 4. Strictly validate columns against public.orders schema (with graceful pre-migration snapshot fallback)
    const coreInsertRecord = {
      user_id: effectiveUserId,
      store_id: storeId,
      store_type: payload.domain,
      items: formattedItems,
      subtotal: Number(authoritativeSubtotal.toFixed(2)),
      delivery_fee: Number(authoritativeDeliveryFee.toFixed(2)),
      gst: authoritativeGst,
      total: authoritativeTotal,
      status: (payload.paymentMethod === 'cod' ? 'confirmed' : 'pending') as OrderStatus,
      delivery_address: payload.deliveryAddress,
      delivery_lat: payload.deliveryLat != null ? Number(payload.deliveryLat) : null,
      delivery_lng: payload.deliveryLng != null ? Number(payload.deliveryLng) : null,
      store_lat: hasStoreCoords ? Number(storeLat) : (payload.storeLat != null ? Number(payload.storeLat) : null),
      store_lng: hasStoreCoords ? Number(storeLng) : (payload.storeLng != null ? Number(payload.storeLng) : null),
      customer_name: payload.customerName || 'Customer',
      customer_phone: payload.customerPhone.replace(/\D/g, ''),
      base_fee: Number(liveFeeConfig.base_fee ?? feeInfo.feeSubtotal),
      delivery_fee_per_km: Number(liveFeeConfig.fee_per_km ?? 0),
      distance_km: Number(authoritativeDistKm.toFixed(2)),
      payment_method: (payload.paymentMethod === 'cod' ? 'cod' : 'upi') as 'cod' | 'upi',
      payment_status: 'pending' as 'pending' | 'paid', // MUST be pending at creation time
      payment_ref: paymentRef,
      notes: payload.deliveryNotes?.trim() || null,
    };

    const insertWithSnapshot = {
      ...coreInsertRecord,
      surge_type: feeInfo.surgeType,
      surge_amount: feeInfo.surgeAmount,
      surge_deducted: feeInfo.isSurgeActive && feeInfo.surgeDeduction,
      partner_surge_bonus: feeInfo.partnerSurgeBonus,
      commission_percentage: feeInfo.commissionPercentage,
      commission_amount: feeInfo.commissionAmount,
    };

    let { data, error } = await supabase
      .from('orders')
      .insert([insertWithSnapshot])
      .select('*')
      .single();

    if (error && (((error as any).code === '42703') || ((error as any).code === 'PGRST204') || String(error.message || '').includes('column'))) {
      ({ data, error } = await supabase
        .from('orders')
        .insert([coreInsertRecord])
        .select('*')
        .single());
    }

    if (error) {
      // Concurrency & Idempotency: Gracefully recover order if unique constraint uq_orders_user_payment_ref hit (23505)
      if ((error as any).code === '23505') {
        const { data: recoveredOrder } = await supabase
          .from('orders')
          .select('*')
          .eq('user_id', effectiveUserId)
          .eq('payment_ref', paymentRef)
          .maybeSingle();

        if (recoveredOrder?.id) {
          const recovered = {
            ...recoveredOrder,
            store_name: storeName,
            discount: recoveredOrder.offer_discount ?? 0,
          } as Order;
          this.saveActiveOrderLocal(recovered);
          return recovered;
        }
      }
      console.warn('[CatalogService] Order insertion error:', error);
      throw new Error('We were unable to place your order right now. Please try again.');
    }

    if (!data) {
      throw new Error('We were unable to place your order right now. Please try again.');
    }

    // Record coupon redemption if verified coupon was applied (idempotent)
    if (verifiedCoupon && authoritativeDiscount > 0) {
      const { error: redemptionError } = await supabase
        .from('coupon_redemptions')
        .upsert([{
          coupon_id: verifiedCoupon.id,
          user_id: effectiveUserId,
          order_id: data.id,
          discount_applied: authoritativeDiscount,
        }], { onConflict: 'order_id,coupon_id', ignoreDuplicates: true });

      if (redemptionError && (redemptionError as any).code !== 'PGRST205') {
        console.warn('[CatalogService] Coupon redemption tracking notice:', redemptionError.message);
      }
    }

    const confirmedOrder: Order = {
      ...(data as any),
      store_name: storeName,
      discount: data.offer_discount ?? authoritativeDiscount,
    };
    this.saveActiveOrderLocal(confirmedOrder);
    return confirmedOrder;
  },

  /**
   * Authoritative Multi-Store Delivery Checkout (1 to 3 stores in a single pooled route).
   * - Single store delegates cleanly to placeOrder() (zero regression).
   * - Multi-store invokes atomic `checkout_multi_store_order` RPC (creates 1 order_batches + k child orders),
   *   with resilient direct fallback creating k linked child orders (pooled fee on Stop 1, ₹0 fee on Stop 2/3)
   *   so Vendor Portal and QPartner work seamlessly immediately!
   */
  async placeMultiStoreOrder(payload: {
    userId: string;
    storeGroups: Array<{
      store: CartStoreInfo;
      items: CartItem[];
    }>;
    deliveryAddress: string;
    deliveryAddressId?: string;
    deliveryLat?: number;
    deliveryLng?: number;
    customerName: string;
    customerPhone: string;
    deliveryNotes?: string;
    paymentMethod: 'cod' | 'upi';
    appliedCouponId?: string;
    appliedCouponCode?: string;
    appliedCouponStoreId?: string | null;
    paymentRef?: string;
  }): Promise<Order> {
    if (!payload.storeGroups || payload.storeGroups.length === 0) {
      throw new Error('Your cart is empty. Please add items to place an order.');
    }

    // Single-store OR unified Grocery path: delegate directly to placeOrder() (grocery calculates from 11.352445, 77.166650 with zero store verification blocks)
    const allGrocery = payload.storeGroups.every((g) => g.store.domain === 'grocery');
    if (payload.storeGroups.length === 1 || allGrocery) {
      const single = payload.storeGroups[0];
      const mergedItems = payload.storeGroups.flatMap((g) => g.items);
      const sub = mergedItems.reduce((acc, ci) => acc + ci.item.price * ci.quantity, 0);
      return this.placeOrder({
        userId: payload.userId,
        domain: allGrocery ? 'grocery' : single.store.domain,
        storeId: single.store.id,
        storeName: allGrocery ? GROCERY_DEFAULT_LOCATION.label : single.store.name,
        items: mergedItems,
        subtotal: sub,
        deliveryFee: 0,
        gst: 0,
        discount: 0,
        total: sub,
        deliveryAddress: payload.deliveryAddress,
        deliveryAddressId: payload.deliveryAddressId,
        deliveryLat: payload.deliveryLat,
        deliveryLng: payload.deliveryLng,
        storeLat: allGrocery ? GROCERY_DEFAULT_LOCATION.lat : single.store.latitude,
        storeLng: allGrocery ? GROCERY_DEFAULT_LOCATION.lng : single.store.longitude,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        deliveryNotes: payload.deliveryNotes,
        paymentMethod: payload.paymentMethod,
        appliedCouponId: payload.appliedCouponId,
        appliedCouponCode: payload.appliedCouponCode,
        idempotencyKey: payload.paymentRef,
      });
    }

    const effectiveUserId = await resolveAuthUserId(payload.userId);
    if (!effectiveUserId) {
      throw new Error('Please sign in to place your order.');
    }

    if (
      typeof payload.deliveryLat !== 'number' ||
      typeof payload.deliveryLng !== 'number' ||
      !Number.isFinite(payload.deliveryLat) ||
      !Number.isFinite(payload.deliveryLng)
    ) {
      throw new Error('Valid delivery coordinates are required to place an order.');
    }
    if (!isInsideServiceZone(payload.deliveryLat, payload.deliveryLng)) {
      throw new Error(`Delivery address is outside our ${ZONE_RADIUS_KM} km service zone.`);
    }

    const hasGroceryStops = payload.storeGroups.some((g) => g.store.domain === 'grocery');
    const liveFeeConfig = await this.fetchDeliveryFeeConfig(hasGroceryStops ? 'grocery' : 'food', true);
    const maxStores = Number(liveFeeConfig.max_stores_per_order ?? MULTI_STORE_RULE_DEFAULTS.max_stores_per_order);
    const maxInterKm = Number(liveFeeConfig.max_inter_store_km ?? MULTI_STORE_RULE_DEFAULTS.max_inter_store_km);
    const minExtraSub = Number(
      liveFeeConfig.min_extra_store_subtotal ?? MULTI_STORE_RULE_DEFAULTS.min_extra_store_subtotal
    );

    if (payload.storeGroups.length > maxStores) {
      throw new Error(`Maximum ${maxStores} stores are allowed in a single delivery.`);
    }

    // Validate live stores & catalog items from DB
    const storeIds = payload.storeGroups.map((g) => g.store.id);
    const allItemIds = payload.storeGroups.flatMap((g) => g.items.map((ci) => ci.item.id));

    const [{ data: liveStoresData, error: storesErr }, { data: liveItemsData, error: itemsErr }] = await Promise.all([
      supabase.from('stores').select('id, name, store_type, address, latitude, longitude, is_active').in('id', storeIds),
      supabase.from('catalog_items').select('id, name, price, selling_price, store_id, is_available, is_active, source, is_veg, image_url').in('id', allItemIds),
    ]);

    if (storesErr || !liveStoresData || liveStoresData.length !== storeIds.length) {
      throw new Error('One or more stores in your cart are currently unavailable.');
    }
    if (itemsErr || !liveItemsData) {
      throw new Error('Unable to verify item availability. Please try again.');
    }

    const liveStoreMap = new Map(liveStoresData.map((s: any) => [s.id, s]));
    const liveItemMap = new Map(liveItemsData.map((i: any) => [i.id, i]));

    const validatedStores: CartStoreInfo[] = [];
    const validatedStops: Array<{
      store: CartStoreInfo;
      subtotal: number;
      formattedItems: Array<{ id: string; name: string; quantity: number; price: number; isVeg: boolean; image_url?: string }>;
    }> = [];

    for (let idx = 0; idx < payload.storeGroups.length; idx++) {
      const grp = payload.storeGroups[idx];
      const dbStore: any = liveStoreMap.get(grp.store.id);
      if (!dbStore || dbStore.is_active === false) {
        throw new Error(`"${grp.store.name}" is currently closed.`);
      }

      const resolvedStore: CartStoreInfo = {
        id: dbStore.id,
        name: dbStore.name,
        domain: dbStore.store_type === 'grocery' ? 'grocery' : 'food',
        latitude: dbStore.latitude != null ? Number(dbStore.latitude) : grp.store.latitude,
        longitude: dbStore.longitude != null ? Number(dbStore.longitude) : grp.store.longitude,
        address: dbStore.address || grp.store.address,
      };

      if (validatedStores.length > 0) {
        const pairDist = getMaxInterStoreDistanceKm(validatedStores, resolvedStore);
        if (pairDist > maxInterKm) {
          throw new Error(`"${resolvedStore.name}" is ${pairDist} km away from your other cart store(s) (max ${maxInterKm} km allowed).`);
        }
      }

      let stopSub = 0;
      const isStoreGrocery = dbStore.store_type === 'grocery';
      const formattedItems = grp.items.map((ci) => {
        const dbItem: any = liveItemMap.get(ci.item.id);
        const belongsToStoreOrSeed =
          dbItem && (dbItem.store_id === dbStore.id || (isStoreGrocery && dbItem.store_id === null));
        if (!belongsToStoreOrSeed) {
          throw new Error(`"${ci.item.name}" is no longer available in ${dbStore.name}.`);
        }
        if (isStoreGrocery ? dbItem.is_active === false : dbItem.is_available === false) {
          throw new Error(
            isStoreGrocery
              ? `"${dbItem.name}" has been discontinued.`
              : `"${dbItem.name}" is currently out of stock.`
          );
        }
        const unitPrice = dbItem.selling_price != null ? Number(dbItem.selling_price) : Number(dbItem.price);
        stopSub += unitPrice * ci.quantity;
        return {
          id: dbItem.id,
          name: dbItem.name,
          quantity: ci.quantity,
          price: unitPrice,
          isVeg: dbItem.is_veg !== false,
          image_url: dbItem.image_url || ci.item.imageUrl,
        };
      });
      stopSub = Number(stopSub.toFixed(2));

      if (idx > 0 && stopSub < minExtraSub) {
        throw new Error(`Add at least ₹${minExtraSub} from ${dbStore.name} for multi-store delivery.`);
      }

      validatedStores.push(resolvedStore);
      validatedStops.push({ store: resolvedStore, subtotal: stopSub, formattedItems });
    }

    const totalSubtotal = Number(validatedStops.reduce((acc, s) => acc + s.subtotal, 0).toFixed(2));
    // Measure OSRM road route across ordered stops -> customer cleanly for Grocery orders
    let roadRouteKmOverride: number | null = null;
    if (hasGroceryStops && validatedStores.length > 0) {
      let prevLat = Number(validatedStores[0].latitude) || GROCERY_DEFAULT_LOCATION.lat;
      let prevLng = Number(validatedStores[0].longitude) || GROCERY_DEFAULT_LOCATION.lng;
      let totalRoadKm = 0;
      for (let i = 1; i < validatedStores.length; i++) {
        const nextLat = Number(validatedStores[i].latitude) || GROCERY_DEFAULT_LOCATION.lat;
        const nextLng = Number(validatedStores[i].longitude) || GROCERY_DEFAULT_LOCATION.lng;
        const leg = await this.calculateRoadDistanceKm(prevLat, prevLng, nextLat, nextLng);
        totalRoadKm += leg.distanceKm;
        prevLat = nextLat;
        prevLng = nextLng;
      }
      const lastLeg = await this.calculateRoadDistanceKm(prevLat, prevLng, payload.deliveryLat, payload.deliveryLng);
      totalRoadKm += lastLeg.distanceKm;
      roadRouteKmOverride = Number(totalRoadKm.toFixed(2));
    }

    const breakdown = calculateMultiStoreDeliveryFee(
      validatedStores,
      payload.deliveryLat,
      payload.deliveryLng,
      liveFeeConfig,
      { roadRouteKmOverride, isGrocery: hasGroceryStops }
    );

    // Authoritatively validate coupon (store-isolated when store-specific)
    let authoritativeDiscount = 0;
    let verifiedCoupon: Coupon | null = null;
    if (payload.appliedCouponCode) {
      const targetSub = payload.appliedCouponStoreId
        ? validatedStops.find((s) => s.store.id === payload.appliedCouponStoreId)?.subtotal || 0
        : totalSubtotal;
      const check = await this.validateCoupon(
        payload.appliedCouponCode,
        payload.appliedCouponStoreId || undefined,
        targetSub,
        effectiveUserId
      );
      if (!check.valid || !check.coupon || check.discount === undefined) {
        throw new Error(check.message || 'Applied coupon is invalid or expired.');
      }
      verifiedCoupon = check.coupon;
      authoritativeDiscount = Number(Math.min(check.discount, targetSub).toFixed(2));
    }

    const paymentRef =
      payload.paymentRef ||
      `qmb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // 1. Try authoritative PostgreSQL atomic RPC `checkout_multi_store_order`
    try {
      const rpcStops = validatedStops.map((s, idx) => ({
        store_id: s.store.id,
        items: s.formattedItems,
        ...(idx === 0 && roadRouteKmOverride != null ? { road_distance_km: roadRouteKmOverride } : {}),
      }));
      const { data: rpcData, error: rpcError } = await supabase.rpc('checkout_multi_store_order', {
        p_stops: rpcStops,
        p_delivery_address: payload.deliveryAddress,
        p_delivery_lat: payload.deliveryLat,
        p_delivery_lng: payload.deliveryLng,
        p_customer_name: payload.customerName || 'Customer',
        p_customer_phone: payload.customerPhone.replace(/\D/g, ''),
        p_payment_method: payload.paymentMethod,
        p_payment_ref: paymentRef,
        p_notes: payload.deliveryNotes?.trim() || null,
        p_discount: authoritativeDiscount,
        p_discount_store_id: verifiedCoupon?.store_id || null,
      });

      if (!rpcError && rpcData?.success && Array.isArray(rpcData.orders) && rpcData.orders.length > 0) {
        const primary = rpcData.orders[0];
        const allFormattedItems = validatedStops.flatMap((s) => s.formattedItems);
        const batchOrder: Order = {
          id: primary.id,
          batch_id: rpcData.batch_id,
          pickup_sequence_order: 1,
          is_batch_primary: true,
          batch_stops: rpcData.orders.map((o: any, i: number) => ({
            seq: o.pickup_sequence_order || i + 1,
            store_id: o.store_id,
            store_name: o.store_name,
            store_type: o.store_type,
            subtotal: Number(o.subtotal),
            order_id: o.id,
          })),
          user_id: effectiveUserId,
          store_id: primary.store_id,
          store_name: rpcData.orders.map((o: any) => o.store_name).join(' + '),
          store_type: primary.store_type || 'food',
          items: allFormattedItems,
          subtotal: Number(rpcData.subtotal),
          delivery_fee: Number(rpcData.delivery_fee),
          gst: Number(rpcData.gst || 0),
          discount: Number(rpcData.discount || 0),
          total: Number(rpcData.grand_total),
          status: (primary.status || (payload.paymentMethod === 'cod' ? 'confirmed' : 'pending')) as OrderStatus,
          delivery_address: payload.deliveryAddress,
          delivery_lat: payload.deliveryLat,
          delivery_lng: payload.deliveryLng,
          customer_name: payload.customerName,
          customer_phone: payload.customerPhone.replace(/\D/g, ''),
          payment_method: payload.paymentMethod,
          payment_status: 'pending',
          created_at: new Date().toISOString(),
        };
        this.saveActiveOrderLocal(batchOrder);
        return batchOrder;
      }

      // Throw genuine business errors from RPC directly to user
      if (rpcError && rpcError.code !== 'PGRST202' && rpcError.code !== '42883' && !rpcError.message?.includes('Could not find the function')) {
        throw new Error(rpcError.message || 'Unable to place multi-store order.');
      }
    } catch (rpcCatch: any) {
      if (rpcCatch?.message && !rpcCatch.message.includes('Could not find the function')) {
        throw rpcCatch;
      }
    }

    // 2. Resilient fallback when `checkout_multi_store_order` migration has not yet been applied in Supabase
    const orderedStops = breakdown.orderedStops.map((st) => validatedStops.find((v) => v.store.id === st.id)!);
    const createdChildOrders: any[] = [];
    const batchTag = `BATCH:${paymentRef.slice(-8).toUpperCase()}`;

    for (let i = 0; i < orderedStops.length; i++) {
      const stop = orderedStops[i];
      const isPrimary = i === 0;
      const stopFee = isPrimary ? breakdown.deliveryFee : 0;
      const stopGst = isPrimary ? breakdown.gstAmount : 0;
      const stopDiscount =
        verifiedCoupon?.store_id
          ? verifiedCoupon.store_id === stop.store.id
            ? authoritativeDiscount
            : 0
          : isPrimary
            ? authoritativeDiscount
            : 0;
      const stopTotal = Number((Math.max(0, stop.subtotal - stopDiscount) + stopFee + stopGst).toFixed(2));
      const stopTag = `[Multi-Store Stop ${i + 1}/${orderedStops.length} · ${batchTag}]`;

      const { data: childData, error: childErr } = await supabase
        .from('orders')
        .insert([
          {
            user_id: effectiveUserId,
            store_id: stop.store.id,
            store_type: stop.store.domain,
            items: stop.formattedItems,
            subtotal: stop.subtotal,
            delivery_fee: stopFee,
            gst: stopGst,
            total: stopTotal,
            status: (payload.paymentMethod === 'cod' ? 'confirmed' : 'pending') as OrderStatus,
            delivery_address: payload.deliveryAddress,
            delivery_lat: payload.deliveryLat,
            delivery_lng: payload.deliveryLng,
            store_lat: stop.store.latitude ?? null,
            store_lng: stop.store.longitude ?? null,
            customer_name: payload.customerName || 'Customer',
            customer_phone: payload.customerPhone.replace(/\D/g, ''),
            base_fee: isPrimary ? breakdown.totalBaseFee : 0,
            delivery_fee_per_km: breakdown.perKmRate,
            distance_km: isPrimary ? breakdown.optimalRouteKm : breakdown.legDistancesKm[i] || 1.0,
            payment_method: payload.paymentMethod,
            payment_status: 'pending',
            payment_ref: `${paymentRef}_s${i + 1}`,
            notes: payload.deliveryNotes?.trim() ? `${payload.deliveryNotes.trim()} ${stopTag}` : stopTag,
          },
        ])
        .select('*')
        .single();

      if (childErr || !childData) {
        throw new Error('We were unable to place your multi-store order right now. Please try again.');
      }
      createdChildOrders.push({ ...childData, store_name: stop.store.name });
    }

    const grandTotal = Number(
      (Math.max(0, totalSubtotal - authoritativeDiscount) + breakdown.deliveryFee + breakdown.gstAmount).toFixed(2)
    );
    const primaryOrder: Order = {
      ...(createdChildOrders[0] as any),
      store_name: orderedStops.map((s) => s.store.name).join(' + '),
      items: orderedStops.flatMap((s) => s.formattedItems),
      subtotal: totalSubtotal,
      delivery_fee: breakdown.deliveryFee,
      gst: breakdown.gstAmount,
      discount: authoritativeDiscount,
      total: grandTotal,
      batch_stops: createdChildOrders.map((o, idx) => ({
        seq: idx + 1,
        store_id: o.store_id,
        store_name: o.store_name,
        store_type: o.store_type,
        subtotal: Number(o.subtotal),
        order_id: o.id,
      })),
    };

    this.saveActiveOrderLocal(primaryOrder);
    return primaryOrder;
  },

  saveActiveOrderLocal(order: Order) {
    if (!order?.id || !order?.user_id) return;
    localStorage.setItem('quickora_active_order', JSON.stringify(order));
  },

  getActiveOrderLocal(expectedUserId?: string | null): Order | null {
    if (!expectedUserId) return null;
    const raw = localStorage.getItem('quickora_active_order');
    if (!raw) return null;
    try {
      const order = JSON.parse(raw);
      if (!order?.id || order.user_id !== expectedUserId) return null;
      if (order.status === 'delivered' || order.status === 'cancelled' || order.payment_status === 'failed') {
        localStorage.removeItem('quickora_active_order');
        return null;
      }
      return order;
    } catch {
      return null;
    }
  },

  clearActiveOrderLocal() {
    localStorage.removeItem('quickora_active_order');
  },

  async enrichOrdersMetadata(rawOrders: any[]): Promise<Order[]> {
    const cleanRows = (rawOrders || []).filter((o) => {
      const notes = String(o?.notes || '');
      const ref = String(o?.payment_ref || '');
      if (notes.includes('[SYNTHETIC_TEST]')) return false;
      if (/^(MOCK_|TEST_E2E_)/i.test(ref)) return false;
      return true;
    });

    if (cleanRows.length === 0) return [];

    const storeIds = Array.from(
      new Set(
        cleanRows
          .filter((o) => o?.store_id && !o?.store_name)
          .map((o) => String(o.store_id))
      )
    );
    const driverIds = Array.from(
      new Set(
        cleanRows
          .filter((o) => o?.driver_id)
          .map((o) => String(o.driver_id))
      )
    );

    const storeMap = new Map<string, any>();
    const driverMap = new Map<string, any>();

    try {
      const [storesRes, driversRes] = await Promise.all([
        storeIds.length > 0
          ? supabase
              .from('stores')
              .select('id, name, store_type, image_url')
              .in('id', storeIds)
          : Promise.resolve({ data: null }),
        driverIds.length > 0
          ? supabase
              .from('users')
              .select('id, name, phone, rating, driver_rating, vehicle_type, vehicle_number')
              .in('id', driverIds)
          : Promise.resolve({ data: null }),
      ]);

      (storesRes.data || []).forEach((s: any) => storeMap.set(s.id, s));
      (driversRes.data || []).forEach((d: any) => driverMap.set(d.id, d));
    } catch {
      // Non-fatal metadata enrichment
    }

    return cleanRows.map((o: any) => {
      const st = o.store_id ? storeMap.get(o.store_id) : null;
      const dr = o.driver_id ? driverMap.get(o.driver_id) : null;
      const driverVehicle = dr
        ? [dr.vehicle_type, dr.vehicle_number].filter(Boolean).join(' • ')
        : undefined;

      return {
        ...o,
        store_name: o.store_name || st?.name || 'Quickora Store',
        store_type: o.store_type || st?.store_type || 'food',
        driver_name: o.driver_name || dr?.name || undefined,
        driver_phone: o.driver_phone || dr?.phone || undefined,
        driver_rating: o.driver_rating ?? dr?.driver_rating ?? dr?.rating ?? undefined,
        driver_vehicle: o.driver_vehicle || driverVehicle || undefined,
      } as Order;
    });
  },

  async fetchActiveUserOrder(userId: string): Promise<Order | null> {
    if (!userId) return null;
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', userId)
        .in('status', ['pending', 'confirmed', 'preparing', 'out_for_delivery', 'on_way'])
        .order('created_at', { ascending: false })
        .limit(5);

      if (error) {
        return this.getActiveOrderLocal(userId);
      }

      const validActive = (data || []).filter((o: any) => o.payment_status !== 'failed');
      const enriched = await this.enrichOrdersMetadata(validActive);
      const newest = enriched[0] || null;

      if (newest) {
        this.saveActiveOrderLocal(newest);
        return newest;
      }

      this.clearActiveOrderLocal();
      return null;
    } catch {
      return this.getActiveOrderLocal(userId);
    }
  },

  async getUserOrders(userId: string, limit = 50): Promise<Order[]> {
    if (!userId) return [];
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!error && data) {
        const now = Date.now();
        const ONE_DAY = 24 * 60 * 60 * 1000;
        const processed = [...data] as Order[];

        for (let i = 0; i < processed.length; i++) {
          const ord = processed[i];
          // Only unattended 'pending' orders older than 24h may be auto-cancelled.
          // Orders that are accepted ('confirmed'), in kitchen ('preparing'),
          // dispatched ('out_for_delivery'), or 'delivered' are strictly protected.
          if (ord.status === 'pending') {
            const orderTime = new Date(ord.created_at).getTime();
            if (now - orderTime > ONE_DAY) {
              const autoCancelNote = 'Cancel Reason: Auto-cancelled due to inactivity';
              const updatedNotes = ord.notes ? `${ord.notes} | ${autoCancelNote}` : autoCancelNote;
              processed[i] = {
                ...ord,
                status: 'cancelled',
                cancel_reason: 'Auto-cancelled due to inactivity',
                notes: updatedNotes,
              };

              supabase
                .from('orders')
                .update({ status: 'cancelled', notes: updatedNotes, updated_at: new Date().toISOString() })
                .eq('id', ord.id)
                .eq('user_id', userId)
                .eq('status', 'pending')
                .then(({ error: autoErr }) => {
                  if (autoErr) console.warn('[CatalogService] Auto-cancel update notice:', autoErr.message);
                });
            }
          }
        }

        return await this.enrichOrdersMetadata(processed);
      }
    } catch {
      // ignore
    }

    return [];
  },

  async cancelOrder(
    orderId: string,
    reason: string | null,
    _isPaid?: boolean
  ): Promise<{ success: boolean; refundInitiated?: boolean; error?: string }> {
    try {
      const currentUserId = await resolveAuthUserId();
      if (!currentUserId) {
        return { success: false, error: 'Authentication required to cancel an order.' };
      }

      const cancelNote = reason ? `Cancel Reason: ${reason}` : 'Cancel Reason: Cancelled by customer';
      const { data: current, error: fetchErr } = await supabase
        .from('orders')
        .select('notes, status, payment_status')
        .eq('id', orderId)
        .eq('user_id', currentUserId)
        .maybeSingle();

      if (fetchErr || !current) {
        return { success: false, error: 'Order not found or you do not have permission to cancel it.' };
      }

      if (!['pending', 'confirmed'].includes(current.status)) {
        return { success: false, error: 'Cannot cancel an order that is already in preparation or out for delivery.' };
      }

      const updatedNotes = current.notes ? `${current.notes} | ${cancelNote}` : cancelNote;
      const { data: updatedRows, error } = await supabase
        .from('orders')
        .update({
          status: 'cancelled',
          notes: updatedNotes,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId)
        .eq('user_id', currentUserId)
        .in('status', ['pending', 'confirmed'])
        .select('id');

      if (error) {
        if (import.meta.env.DEV) console.warn('[CatalogService] cancelOrder error:', error.message);
        return { success: false, error: 'Failed to cancel order. Please try again.' };
      }
      if (!updatedRows || updatedRows.length === 0) {
        return { success: false, error: 'Cannot cancel an order that is already in preparation or out for delivery.' };
      }

      // Authoritative DB check for payment_status before triggering server-side refund
      const isActuallyPaid = current.payment_status === 'paid';
      let refundInitiated = false;
      if (isActuallyPaid) {
        try {
          const { data: refundRes } = await supabase.functions.invoke('refund-order', {
            body: { orderId, reason },
          });
          if (refundRes && !refundRes.error) {
            refundInitiated = true;
          }
        } catch (rErr) {
          console.warn('[CatalogService] Refund function invocation notice:', rErr);
        }
      }

      return { success: true, refundInitiated };
    } catch (e: any) {
      if (import.meta.env.DEV) console.warn('[CatalogService] cancelOrder exception:', e?.message);
      return { success: false, error: 'Failed to cancel order. Please try again.' };
    }
  },

  async submitOrderReview(input: OrderReviewInput): Promise<boolean> {
    try {
      // In the database schema, store reviews are stored in public.store_reviews
      const rating = Math.min(5, Math.max(1, Math.round(input.restaurant_rating || input.food_rating || 5)));
      const { error } = await supabase
        .from('store_reviews')
        .insert([{
          store_id: input.store_id,
          user_id: input.user_id,
          rating,
          comment: input.feedback?.trim() || null,
        }]);

      if (error) {
        console.warn('[CatalogService] submitOrderReview error:', error.message);
        throw error;
      }
      return true;
    } catch (e) {
      console.warn('[CatalogService] submitOrderReview unexpected exception:', e);
      return false;
    }
  },
};
