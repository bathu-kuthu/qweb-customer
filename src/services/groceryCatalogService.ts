import { supabase } from '../config/supabase';
import { CatalogItem, Store } from '../types';
import { CatalogService } from './catalogService';
import { GROCERY_DEFAULT_LOCATION, GROCERY_STORE_ID } from '../constants/hubs';
import { distanceKm } from '../utils/serviceZone';
import { fetchStaticCatalogSnapshot, readIdbCatalog, writeIdbCatalog } from './catalogSnapshotService';
import { idbDel } from '../utils/idbCache';

export type GroceryLayoutMode = 'all_products' | 'categories' | 'curated';

export interface GroceryCategoryMeta {
  slug: string;
  name: string;
  nameTa: string;
  icon: string;
  img: string;
  count: number;
  subcategories: string[];
}

export interface UnifiedGroceryProduct {
  id: string;
  productCode?: number;
  parentGroupKey: string;
  normalizedKey: string;
  name: string;
  nameTa: string;
  brand: string;
  unit: string;
  categorySlug: string;
  categoryName: string;
  categoryNameTa: string;
  subcategory: string;
  mrp: number | null;
  mrpSource?: string;
  sellingPrice: number;
  stockQty?: number;
  imageUrl: string;
  imageUrlLarge: string;
  imagePublicId?: string;
  imageSource?: string;
  imageSourceType?: string;
  imageLicense?: string;
  imageStatus?: 'ok' | 'needs_review' | 'generic';
  blurDataUrl?: string;
  imageKind: 'loose_ai' | 'generic_pack' | 'store_upload';
  isStaple: boolean;
  isVeg: boolean;
  inStock: boolean;
  fulfillingStoreId: string | null;
  fulfillingStoreName: string | null;
  fulfillingStoreDistKm: number | null;
  fulfillingStoreDetails: Store | null;
  offerCount: number;
  orderCount7d: number;
  orderCount30d: number;
  priceConfidence: 'high' | 'medium' | 'low' | 'verified';
  priceSource: string;
  source: 'store' | 'ai_seed';
}

export interface UnifiedGroceryParentProduct {
  parentGroupKey: string;
  defaultVariant: UnifiedGroceryProduct;
  variants: UnifiedGroceryProduct[];
  hasVariants: boolean;
}

export interface UnifiedGroceryCatalogSnapshot {
  products: UnifiedGroceryProduct[];
  parentProducts: UnifiedGroceryParentProduct[];
  categories: GroceryCategoryMeta[];
  loadedFromDb: number;
  loadedFromSeed: number;
  activeStoreCount: number;
}

const VISIT_COUNT_KEY = 'quickora_grocery_visit_count';
const SESSION_VISIT_BUMPED_KEY = 'quickora_grocery_visit_bumped_session';
const GROCERY_IDB_SNAPSHOT_KEY = 'qkr_grocery_snapshot_v2';
const GROCERY_IDB_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours across reloads (cuts 3,000-row Supabase egress to 0 on repeat visits)

let _cachedSnapshot: { data: UnifiedGroceryCatalogSnapshot; ts: number } | null = null;
let _inFlightSnapshot: Promise<UnifiedGroceryCatalogSnapshot> | null = null;
const SNAPSHOT_TTL_MS = 30 * 60_000; // 30 minutes in-memory TTL
const GROCERY_QUERY_TIMEOUT_MS = 12000;

function withGroceryTimeout<T>(promise: PromiseLike<T>, fallback: T): Promise<T> {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), GROCERY_QUERY_TIMEOUT_MS)),
  ]);
}

const IMAGE_CDN_BASE = String(import.meta.env.VITE_IMAGE_CDN_BASE || '').trim().replace(/\/+$/, '');

export function withCloudinaryWidth(url: string, width: 200 | 600): string {
  if (!url) return url;
  // Standardize on 2 canonical widths (240px cards / 480px detail) + q_auto:eco to minimize Cloudinary transformation credits & bytes
  const targetWidth = width === 200 ? 240 : 480;

  if (IMAGE_CDN_BASE && url.includes('res.cloudinary.com') && url.includes('/image/upload/')) {
    const afterUpload = url.split('/image/upload/')[1] || '';
    const cleanedPath = afterUpload
      .replace(/^(?:[^/]*,[^/]*\/)+/, '')
      .replace(/^v\d+\//, '');
    if (cleanedPath) {
      return `${IMAGE_CDN_BASE}/${cleanedPath}`;
    }
  }

  if (!url.includes('res.cloudinary.com') || !url.includes('/image/upload/')) {
    return url;
  }
  const [prefix, rest] = url.split('/image/upload/');
  const cleanRest = rest.replace(/^(f_auto,q_auto[^/]*\/)/, '');
  return `${prefix}/image/upload/f_auto,q_auto:eco,w_${targetWidth},c_limit/${cleanRest}`;
}

export function normalizeGroceryKey(name: string, brand: string, unit: string): string {
  const b = (brand || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, ' ').trim();
  const n = (name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, ' ').trim();
  const u = (unit || '').toLowerCase().trim().replace(/\s+/g, '');
  return [b, n, u].filter(Boolean).join('|');
}

function extractUnitAndBase(rawName: string, rawUnit?: string | null, rawBrand?: string | null): string {
  let cleanUnit = (rawUnit || '').toLowerCase().trim().replace(/\s+/g, '');
  if (!cleanUnit || cleanUnit === '1pack') {
    const unitMatch = (rawName || '').match(/\b(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|l|ltr|ml|pcs|pc|pack|sachets|pads|tablets|coils|cups)\b/i);
    if (unitMatch) {
      cleanUnit = `${unitMatch[1]}${unitMatch[2].toLowerCase().replace(/^gms?$/, 'g').replace(/^ltr$/, 'l')}`;
    }
  }
  let stripped = (rawName || '').toLowerCase();
  if (rawBrand) {
    const bLower = rawBrand.toLowerCase().trim();
    if (bLower && stripped.startsWith(bLower)) {
      stripped = stripped.slice(bLower.length).trim();
    }
  }
  stripped = stripped
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|l|ltr|ml|pcs|pc|pack|sachets|pads|tablets|coils|cups)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${stripped}|${cleanUnit}`;
}

function normalizeNameUnitFallback(name: string, unit: string, brand = ''): string {
  return extractUnitAndBase(name, unit, brand);
}

function slugifyCategoryName(name: string): string {
  const lower = (name || '').toLowerCase();
  if (lower.includes('rice') || lower.includes('grain')) return 'rice-grains';
  if (lower.includes('dal') || lower.includes('pulse')) return 'dals-pulses';
  if (lower.includes('oil') || lower.includes('ghee')) return 'oils-ghee';
  if (lower.includes('spice') || lower.includes('masala')) return 'spices-masalas';
  if (lower.includes('veg')) return 'vegetables';
  if (lower.includes('fruit') || lower.includes('green')) return 'fruits-greens';
  if (lower.includes('dairy') || lower.includes('curd') || lower.includes('milk') || lower.includes('egg')) return 'dairy-eggs';
  if (lower.includes('atta') || lower.includes('flour')) return 'atta-flours';
  if (lower.includes('salt') || lower.includes('sugar') || lower.includes('jaggery')) return 'salt-sugar-jaggery';
  if (lower.includes('tea') || lower.includes('coffee') || lower.includes('malt')) return 'tea-coffee';
  if (lower.includes('biscuit') || lower.includes('bakery')) return 'biscuits-bakery';
  if (lower.includes('snack') || lower.includes('instant')) return 'snacks-instant';
  if (lower.includes('drink') || lower.includes('beverage') || lower.includes('water')) return 'beverages-water';
  if (lower.includes('pooja') || lower.includes('devotional')) return 'pooja-devotional';
  if (lower.includes('personal')) return 'personal-care';
  if (lower.includes('home') || lower.includes('clean')) return 'home-care';
  if (lower.includes('baby')) return 'baby-care';
  if (lower.includes('stationery') || lower.includes('utility') || lower.includes('kitchen')) return 'stationery-kitchen';
  return lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rice-grains';
}

export function layoutForVisitCount(visits: number): GroceryLayoutMode {
  if (visits <= 1) return 'all_products';
  if (visits === 2) return 'categories';
  return 'curated';
}

export async function trackAndResolveGroceryLayout(userId?: string | null): Promise<{
  visitCount: number;
  defaultLayout: GroceryLayoutMode;
}> {
  let localCount = 0;
  try {
    localCount = Math.max(0, parseInt(localStorage.getItem(VISIT_COUNT_KEY) || '0', 10) || 0);
  } catch {}

  let alreadyBumpedThisSession = false;
  try {
    alreadyBumpedThisSession = sessionStorage.getItem(SESSION_VISIT_BUMPED_KEY) === '1';
  } catch {}

  if (!alreadyBumpedThisSession) {
    localCount = Math.max(1, localCount + 1);
    try {
      localStorage.setItem(VISIT_COUNT_KEY, String(localCount));
      sessionStorage.setItem(SESSION_VISIT_BUMPED_KEY, '1');
    } catch {}

    if (userId) {
      try {
        const { data } = await supabase.rpc('record_grocery_visit', { p_user_id: userId });
        if (typeof data === 'number' && data > localCount) {
          localCount = data;
          try {
            localStorage.setItem(VISIT_COUNT_KEY, String(localCount));
          } catch {}
        }
      } catch {
        // Non-blocking fallback when RPC or guest user isn't migrated yet
      }
    }
  } else if (localCount === 0) {
    localCount = 1;
  }

  return {
    visitCount: localCount,
    defaultLayout: layoutForVisitCount(localCount),
  };
}

export function makeParentGroupKey(brand: string, rawName: string): string {
  const b = (brand || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, ' ').trim();
  let stripped = (rawName || '').toLowerCase();
  if (b && stripped.startsWith(b)) {
    stripped = stripped.slice(b.length).trim();
  }
  stripped = stripped
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|l|ltr|ml|pcs|pc|pack|sachets|pads|tablets|coils|cups)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return b ? `${b}::${stripped}` : stripped;
}

function parseUnitSortRank(unit: string): number {
  const m = (unit || '').toLowerCase().match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|l|ltr|ml|pcs|pc|pack|tray|pouch|box)?/);
  if (!m) return 999999;
  const val = parseFloat(m[1]) || 0;
  const u = m[2] || '';
  if (u === 'kg' || u === 'l' || u === 'ltr') return val * 1000;
  if (u === 'g' || u === 'gm' || u === 'gms' || u === 'ml') return val;
  return val * 10 + 50000;
}

export function groupUnifiedGroceryVariants(products: UnifiedGroceryProduct[]): UnifiedGroceryParentProduct[] {
  const buckets = new Map<string, UnifiedGroceryProduct[]>();
  for (const p of products) {
    if ((p.brand || '').toLowerCase().startsWith('quickora')) continue;
    const key = p.parentGroupKey || makeParentGroupKey(p.brand, p.name);
    const arr = buckets.get(key) || [];
    arr.push(p);
    buckets.set(key, arr);
  }

  const parents: UnifiedGroceryParentProduct[] = [];
  for (const [parentGroupKey, rawList] of buckets.entries()) {
    const variants = [...rawList].sort((a, b) => parseUnitSortRank(a.unit) - parseUnitSortRank(b.unit));
    const preferred =
      variants.find((v) => v.source === 'store') ||
      variants.find((v) => v.imageStatus === 'ok' && /^(500\s*g|500\s*ml|1\s*kg|1\s*l)/i.test(v.unit)) ||
      variants.find((v) => /^(500\s*g|500\s*ml|1\s*kg|1\s*l|100\s*g)/i.test(v.unit)) ||
      variants[0];
    parents.push({
      parentGroupKey,
      defaultVariant: preferred,
      variants,
      hasVariants: variants.length > 1,
    });
  }

  parents.sort((a, b) => {
    const da = a.defaultVariant;
    const db = b.defaultVariant;
    if (da.orderCount30d !== db.orderCount30d) return db.orderCount30d - da.orderCount30d;
    if (da.source !== db.source) return da.source === 'store' ? -1 : 1;
    if (da.isStaple !== db.isStaple) return da.isStaple ? -1 : 1;
    return da.name.localeCompare(db.name);
  });
  return parents;
}

export function toCartCatalogItem(product: UnifiedGroceryProduct): CatalogItem {
  const hasRealDiscount = product.mrp != null && Number.isFinite(product.mrp) && product.mrp > product.sellingPrice;
  return {
    id: product.id,
    storeId: GROCERY_STORE_ID,
    storeName: GROCERY_DEFAULT_LOCATION.name,
    category: product.categorySlug,
    name: `${product.name}${product.unit && !product.name.toLowerCase().includes(product.unit.toLowerCase()) ? ` (${product.unit})` : ''}`,
    nameTa: product.nameTa,
    description: `${product.unit}${product.brand ? ` • ${product.brand}` : ''}`,
    price: product.sellingPrice,
    originalPrice: hasRealDiscount ? Number(product.mrp) : undefined,
    imageUrl: product.imageUrl,
    isVeg: product.isVeg,
    isAvailable: true,
  };
}

interface StoreCandidate {
  id: string;
  normalizedKey: string;
  fallbackNameUnitKey: string;
  name: string;
  nameTa?: string;
  brand: string;
  unit: string;
  categorySlug: string;
  subcategory: string;
  mrp: number;
  sellingPrice: number;
  imageUrl?: string;
  imageKind?: string;
  isVeg: boolean;
  isAvailable: boolean;
  store: Store;
  distKm: number;
}

function compareCandidates(a: StoreCandidate, b: StoreCandidate): number {
  if (a.isAvailable !== b.isAvailable) return a.isAvailable ? -1 : 1;
  if (Math.abs(a.distKm - b.distKm) > 0.05) return a.distKm - b.distKm;
  return a.sellingPrice - b.sellingPrice;
}

export const GroceryCatalogService = {
  invalidateCache() {
    _cachedSnapshot = null;
    void idbDel(GROCERY_IDB_SNAPSHOT_KEY);
  },

  getCachedSnapshot(): UnifiedGroceryCatalogSnapshot | null {
    if (_cachedSnapshot && Date.now() - _cachedSnapshot.ts < SNAPSHOT_TTL_MS) {
      return _cachedSnapshot.data;
    }
    return null;
  },

  async fetchUnifiedCatalog(
    forceFresh = false,
    userLat = 11.353,
    userLng = 77.161
  ): Promise<UnifiedGroceryCatalogSnapshot> {
    const now = Date.now();
    if (!forceFresh && _cachedSnapshot && now - _cachedSnapshot.ts < SNAPSHOT_TTL_MS) {
      return _cachedSnapshot.data;
    }
    if (!forceFresh && _inFlightSnapshot) {
      return _inFlightSnapshot;
    }

    _inFlightSnapshot = (async () => {
      // 0. Zero-egress IndexedDB check: hydrate full unified grocery snapshot across reloads (24h TTL)
      if (!forceFresh) {
        const persisted = await readIdbCatalog<UnifiedGroceryCatalogSnapshot>(
          GROCERY_IDB_SNAPSHOT_KEY,
          GROCERY_IDB_TTL_MS
        );
        if (persisted && Array.isArray(persisted.products) && persisted.products.length > 0) {
          _cachedSnapshot = { data: persisted, ts: Date.now() };
          return persisted;
        }
      }

      // 0.5. Optional static CDN snapshot (₹0 Supabase DB egress when VITE_CATALOG_CDN_URL is configured)
      const cdnSnap = !forceFresh ? await fetchStaticCatalogSnapshot(false) : null;
      const cdnCatalogItems =
        cdnSnap && Array.isArray(cdnSnap.catalogItems) && cdnSnap.catalogItems.length > 0
          ? cdnSnap.catalogItems
          : null;

      // 1. Parallel fetch: lazy compact 1,616+ Puliyampatti master catalog JSON + live stores + live DB items (skipped if CDN snapshot supplied items)
      const [compactModule, stores, liveDbItemsRes] = await Promise.all([
        import('../data/puliyampattiCatalog.json'),
        CatalogService.fetchLiveStores('grocery', userLat, userLng, forceFresh),
        cdnCatalogItems
          ? Promise.resolve({ data: cdnCatalogItems } as any)
          : withGroceryTimeout(
              supabase
                .from('catalog_items')
                .select(
                  'id, store_id, category_id, name, name_ta, brand, unit, subcategory, mrp, mrp_source, selling_price, price, stock_qty, image_url, image_public_id, image_source, image_source_type, image_license, image_status, image_kind, is_staple, is_veg, is_active, source, normalized_key, parent_group_key, product_code, price_confidence, price_source'
                )
                .limit(3000),
              { data: null } as any
            ),
      ]);

      const compact = (compactModule as any).default || compactModule;
      const blurs: Record<string, string> = compact?.blurs || {};
      const storeMap = new Map<string, Store>();
      let nearestGroceryStore: Store | null = null;
      for (const s of stores || []) {
        if (s.isActive !== false) {
          storeMap.set(s.id, s);
          if (!nearestGroceryStore || (s.distanceKm ?? 99) < (nearestGroceryStore.distanceKm ?? 99)) {
            nearestGroceryStore = s;
          }
        }
      }

      const rawDbRows: any[] = Array.isArray(liveDbItemsRes?.data) ? liveDbItemsRes.data : [];
      const hasMigratedSeed = rawDbRows.some((r) => r.source === 'ai_seed');

      // Query rolling metrics only once migration tables are populated in Supabase (prevents 404 console spam)
      const metricsMap = new Map<string, { d7: number; d30: number }>();
      if (hasMigratedSeed) {
        const metricsRes = await withGroceryTimeout(
          supabase
            .from('grocery_daily_metrics')
            .select('normalized_key, order_count_7d, order_count_30d')
            .limit(2000),
          { data: null } as any
        );
        if (Array.isArray(metricsRes?.data)) {
          for (const m of metricsRes.data as any[]) {
            if (m.normalized_key) {
              metricsMap.set(String(m.normalized_key), {
                d7: Number(m.order_count_7d || 0),
                d30: Number(m.order_count_30d || 0),
              });
            }
          }
        }
      }

      const categoryMap = new Map<string, GroceryCategoryMeta>();
      const subcatSets = new Map<string, Set<string>>();
      for (const c of compact?.categories || []) {
        categoryMap.set(c.slug, {
          slug: c.slug,
          name: c.name,
          nameTa: c.name_ta,
          icon: c.icon,
          img: c.img,
          count: 0,
          subcategories: [],
        });
        subcatSets.set(c.slug, new Set());
      }

      // Build lookup indices from DB rows (both ai_seed overrides and live store offers)
      const dbSeedMap = new Map<string, any>();
      const storeCandidatesByKey = new Map<string, StoreCandidate[]>();
      const storeCandidatesByNameUnit = new Map<string, StoreCandidate[]>();
      const unmatchedStoreItems: StoreCandidate[] = [];

      const dbRows: any[] = rawDbRows.filter(
        (r) =>
          r.is_active !== false &&
          !String(r.brand || '').toLowerCase().startsWith('quickora') &&
          (r.source === 'ai_seed' || r.domain === 'grocery' || storeMap.has(String(r.store_id || '')))
      );
      for (const row of dbRows) {
        const nk =
          row.normalized_key ||
          normalizeGroceryKey(String(row.name || ''), String(row.brand || ''), String(row.unit || ''));

        if (row.source === 'ai_seed' || !row.store_id) {
          dbSeedMap.set(nk, row);
          continue;
        }

        const canonicalGroceryStore: Store =
          storeMap.get(GROCERY_STORE_ID) ||
          ({
            id: GROCERY_STORE_ID,
            name: GROCERY_DEFAULT_LOCATION.name,
            category: 'grocery',
            rating: 4.8,
            deliveryTimeMins: 15,
            cuisine: 'Groceries & Daily Essentials',
            imageUrl: '',
            address: 'Punjai Puliyampatti, Tamil Nadu 638459',
            latitude: GROCERY_DEFAULT_LOCATION.lat,
            longitude: GROCERY_DEFAULT_LOCATION.lng,
            isActive: true,
          } satisfies Store);

        const ownerStore =
          storeMap.get(String(row.store_id)) ||
          (row.domain === 'grocery' ? canonicalGroceryStore : undefined);
        if (!ownerStore) continue;

        const unitStr = String(row.unit || '').trim() || '1 Pack';
        const sellPrice = Number(row.selling_price ?? row.price ?? 0);
        if (sellPrice <= 0) continue;
        const mrpPrice = row.mrp != null && Number(row.mrp) > 0 ? Number(row.mrp) : null;
        const cand: StoreCandidate = {
          id: String(row.id),
          normalizedKey: nk,
          fallbackNameUnitKey: normalizeNameUnitFallback(String(row.name || ''), unitStr),
          name: String(row.name || ''),
          nameTa: row.name_ta || undefined,
          brand: String(row.brand || '').trim(),
          unit: unitStr,
          categorySlug: slugifyCategoryName(String(row.subcategory || row.category_id || row.name || '')),
          subcategory: String(row.subcategory || 'Fresh Picks'),
          mrp: mrpPrice as any,
          sellingPrice: sellPrice,
          imageUrl: row.image_url || undefined,
          imageKind: row.image_kind || 'store_upload',
          isVeg: row.is_veg !== false,
          isAvailable: row.is_active !== false,
          store: canonicalGroceryStore,
          distKm: Number(distanceKm(GROCERY_DEFAULT_LOCATION.lat, GROCERY_DEFAULT_LOCATION.lng, userLat, userLng).toFixed(2)),
        };

        const listByKey = storeCandidatesByKey.get(nk) || [];
        listByKey.push(cand);
        storeCandidatesByKey.set(nk, listByKey);

        const listByNu = storeCandidatesByNameUnit.get(cand.fallbackNameUnitKey) || [];
        listByNu.push(cand);
        storeCandidatesByNameUnit.set(cand.fallbackNameUnitKey, listByNu);
      }

      const unifiedMap = new Map<string, UnifiedGroceryProduct>();
      const consumedStoreIds = new Set<string>();

      // 2. Hydrate Puliyampatti catalog items & attach best matching store fulfillment
      const rawSeedItems: any[] = Array.isArray(compact?.items) ? compact.items : [];
      for (const tup of rawSeedItems) {
        // [id, nk, name, nameTa, brand, unit, catSlug, subcat, mrp, price, img240, kind, staple, veg, conf, src, productCode?, imgStatus?, parentGroupKey?, imgSourceType?]
        const [
          seedId, nk, name, nameTa, brand, unit, catSlug, subcat,
          baseMrp, baseSell, img240, imgKind, stapleFlag, vegFlag,
          conf, src, seedCode, seedImgStatus, seedParentKey, seedImgSrcType,
        ] = tup;
        if (String(brand || '').toLowerCase().startsWith('quickora')) continue;
        const dbSeed = dbSeedMap.get(nk);
        if (dbSeed && dbSeed.is_active === false) continue;

        const effName = dbSeed?.name || name;
        const effNameTa = dbSeed?.name_ta || nameTa;
        const effBrand = dbSeed?.brand || brand;
        const effUnit = dbSeed?.unit || unit;
        const effSubcat = dbSeed?.subcategory || subcat;
        const effMrp: number | null =
          dbSeed?.mrp != null
            ? Number(dbSeed.mrp)
            : baseMrp != null && Number(baseMrp) > 0
            ? Number(baseMrp)
            : null;
        const effSell = Number(dbSeed?.selling_price ?? dbSeed?.price ?? baseSell);
        const effPgk = dbSeed?.parent_group_key || seedParentKey || makeParentGroupKey(effBrand, effName);
        const fallbackNu = normalizeNameUnitFallback(effName, effUnit, effBrand);
        const rawFullNameNu = normalizeNameUnitFallback(effName, effUnit);

        const rawCands = [
          ...(storeCandidatesByKey.get(nk) || []),
          ...(storeCandidatesByNameUnit.get(fallbackNu) || []),
          ...(storeCandidatesByNameUnit.get(rawFullNameNu) || []),
        ];
        // Dedupe candidates by catalog row id and rank: nearest_km -> lowest_price (stock unenforced)
        const dedupedCands = Array.from(new Map(rawCands.map((c) => [c.id, c])).values()).sort(compareCandidates);
        for (const c of dedupedCands) consumedStoreIds.add(c.id);

        const winner = dedupedCands[0] || null;
        const hubFallback = winner ? null : nearestGroceryStore;
        const hasRealStoreUpload = Boolean(
          winner?.imageUrl &&
            (winner.imageKind === 'store_upload' ||
              (!winner.imageUrl.startsWith('/grocery-images/') && winner.imageUrl.startsWith('http')))
        );

        const base240 = dbSeed?.image_url?.startsWith('/grocery-images/')
          ? dbSeed.image_url
          : img240;

        const metric = metricsMap.get(nk);

        const resolvedUrl =
          hasRealStoreUpload && winner?.imageUrl
            ? winner.imageUrl
            : dbSeed?.image_url && String(dbSeed.image_url).startsWith('http')
            ? dbSeed.image_url
            : base240;

        const resolvedStore = winner?.store || hubFallback || null;
        const finalProd: UnifiedGroceryProduct = {
          id: winner ? winner.id : dbSeed?.id || seedId,
          productCode: Number(dbSeed?.product_code ?? seedCode ?? 0) || undefined,
          parentGroupKey: effPgk,
          normalizedKey: nk,
          name: winner?.name || effName,
          nameTa: winner?.nameTa || effNameTa,
          brand: effBrand,
          unit: effUnit,
          categorySlug: catSlug,
          categoryName: categoryMap.get(catSlug)?.name || catSlug,
          categoryNameTa: categoryMap.get(catSlug)?.nameTa || catSlug,
          subcategory: effSubcat,
          mrp: winner ? winner.mrp : effMrp,
          mrpSource: dbSeed?.mrp_source || src || undefined,
          sellingPrice: winner ? winner.sellingPrice : effSell,
          stockQty: dbSeed?.stock_qty != null ? Number(dbSeed.stock_qty) : 0,
          imageUrl: resolvedUrl,
          imageUrlLarge:
            hasRealStoreUpload && winner?.imageUrl
              ? winner.imageUrl
              : resolvedUrl.includes('-240.webp')
              ? resolvedUrl.replace('-240.webp', '-480.webp')
              : resolvedUrl,
          imagePublicId: dbSeed?.image_public_id || undefined,
          imageSource: dbSeed?.image_source || undefined,
          imageSourceType: dbSeed?.image_source_type || seedImgSrcType || (hasRealStoreUpload ? 'store_upload' : 'placeholder'),
          imageLicense: dbSeed?.image_license || undefined,
          imageStatus: dbSeed?.image_status || seedImgStatus || (hasRealStoreUpload ? 'ok' : 'needs_review'),
          blurDataUrl: resolvedUrl.startsWith('http') ? undefined : blurs[base240],
          imageKind: hasRealStoreUpload ? 'store_upload' : (imgKind || 'generic_pack'),
          isStaple: Boolean(dbSeed?.is_staple ?? stapleFlag),
          isVeg: Boolean(vegFlag),
          // Round 3 Rule 6: Do not enforce stock; manual fulfilment keeps ADD active at all times
          inStock: true,
          fulfillingStoreId: GROCERY_STORE_ID,
          fulfillingStoreName: GROCERY_DEFAULT_LOCATION.name,
          fulfillingStoreDistKm: Number(
            distanceKm(GROCERY_DEFAULT_LOCATION.lat, GROCERY_DEFAULT_LOCATION.lng, userLat, userLng).toFixed(2)
          ),
          fulfillingStoreDetails:
            storeMap.get(GROCERY_STORE_ID) ||
            ({
              id: GROCERY_STORE_ID,
              name: GROCERY_DEFAULT_LOCATION.name,
              category: 'grocery',
              rating: 4.8,
              deliveryTimeMins: 15,
              cuisine: 'Groceries & Daily Essentials',
              imageUrl: '',
              address: 'Punjai Puliyampatti, Tamil Nadu 638459',
              latitude: GROCERY_DEFAULT_LOCATION.lat,
              longitude: GROCERY_DEFAULT_LOCATION.lng,
              isActive: true,
            } satisfies Store),
          offerCount: dedupedCands.length,
          orderCount7d: metric?.d7 || 0,
          orderCount30d: metric?.d30 || 0,
          priceConfidence: (dbSeed?.price_confidence || conf || 'high') as any,
          priceSource: dbSeed?.price_source || src || 'Unprinted Local Market',
          source: winner ? 'store' : 'ai_seed',
        };

        unifiedMap.set(nk, finalProd);
        const catObj = categoryMap.get(catSlug);
        if (catObj) {
          subcatSets.get(catSlug)?.add(effSubcat);
        }
      }

      // 2b. Include any extra Supabase ai_seed/admin grocery rows not present in compact JSON snapshot
      for (const [nk, dbSeed] of dbSeedMap.entries()) {
        if (unifiedMap.has(nk) || dbSeed.is_active === false) continue;
        const unitStr = String(dbSeed.unit || '1 Pack').trim();
        const catSlug = categoryMap.has(slugifyCategoryName(String(dbSeed.subcategory || dbSeed.category_id || dbSeed.name || '')))
          ? slugifyCategoryName(String(dbSeed.subcategory || dbSeed.category_id || dbSeed.name || ''))
          : 'snacks-instant';
        const catObj = categoryMap.get(catSlug);
        const effName = String(dbSeed.name || '');
        const effBrand = String(dbSeed.brand || '');
        const sellVal = Number(dbSeed.selling_price ?? dbSeed.price ?? 0);
        if (!effName || sellVal <= 0) continue;
        const mrpVal = dbSeed.mrp != null && Number(dbSeed.mrp) > 0 ? Number(dbSeed.mrp) : null;
        const prodImg = dbSeed.image_url || catObj?.img || '/grocery-images/pack-pouch-amber-240.webp';
        const metric = metricsMap.get(nk);

        unifiedMap.set(nk, {
          id: String(dbSeed.id),
          productCode: Number(dbSeed.product_code ?? 0) || undefined,
          parentGroupKey: dbSeed.parent_group_key || makeParentGroupKey(effBrand, effName),
          normalizedKey: nk,
          name: effName,
          nameTa: String(dbSeed.name_ta || effName),
          brand: effBrand,
          unit: unitStr,
          categorySlug: catSlug,
          categoryName: catObj?.name || 'Daily Essentials',
          categoryNameTa: catObj?.nameTa || 'அன்றாட பொருட்கள்',
          subcategory: String(dbSeed.subcategory || 'Daily Essentials'),
          mrp: mrpVal,
          mrpSource: dbSeed.mrp_source || undefined,
          sellingPrice: sellVal,
          stockQty: dbSeed.stock_qty != null ? Number(dbSeed.stock_qty) : 0,
          imageUrl: prodImg,
          imageUrlLarge: prodImg,
          imagePublicId: dbSeed.image_public_id || undefined,
          imageSource: dbSeed.image_source || undefined,
          imageSourceType: dbSeed.image_source_type || 'admin_upload',
          imageStatus: dbSeed.image_status || 'ok',
          imageKind: dbSeed.image_kind || 'photo',
          isStaple: Boolean(dbSeed.is_staple),
          isVeg: dbSeed.is_veg !== false,
          inStock: true,
          fulfillingStoreId: GROCERY_STORE_ID,
          fulfillingStoreName: GROCERY_DEFAULT_LOCATION.name,
          fulfillingStoreDistKm: Number(
            distanceKm(GROCERY_DEFAULT_LOCATION.lat, GROCERY_DEFAULT_LOCATION.lng, userLat, userLng).toFixed(2)
          ),
          fulfillingStoreDetails:
            storeMap.get(GROCERY_STORE_ID) ||
            ({
              id: GROCERY_STORE_ID,
              name: GROCERY_DEFAULT_LOCATION.name,
              category: 'grocery',
              rating: 4.8,
              deliveryTimeMins: 15,
              cuisine: 'Groceries & Daily Essentials',
              imageUrl: '',
              address: 'Punjai Puliyampatti, Tamil Nadu 638459',
              latitude: GROCERY_DEFAULT_LOCATION.lat,
              longitude: GROCERY_DEFAULT_LOCATION.lng,
              isActive: true,
            } satisfies Store),
          offerCount: 1,
          orderCount7d: metric?.d7 || 0,
          orderCount30d: metric?.d30 || 0,
          priceConfidence: dbSeed.price_confidence || 'verified',
          priceSource: dbSeed.price_source || 'Admin Added',
          source: 'ai_seed',
        });
        if (catObj) {
          subcatSets.get(catSlug)?.add(String(dbSeed.subcategory || 'Daily Essentials'));
        }
      }

      // 3. Add any extra custom store-added grocery products that were NOT in the seeded master list
      for (const list of storeCandidatesByKey.values()) {
        for (const cand of list) {
          if (!consumedStoreIds.has(cand.id)) {
            unmatchedStoreItems.push(cand);
          }
        }
      }
      const extraGrouped = new Map<string, StoreCandidate[]>();
      for (const c of unmatchedStoreItems) {
        const arr = extraGrouped.get(c.normalizedKey) || [];
        arr.push(c);
        extraGrouped.set(c.normalizedKey, arr);
      }
      for (const [nk, group] of extraGrouped.entries()) {
        if (unifiedMap.has(nk)) continue;
        const ranked = [...group].sort(compareCandidates);
        const w = ranked[0];
        const catSlug = categoryMap.has(w.categorySlug) ? w.categorySlug : 'snacks-instant';
        const catObj = categoryMap.get(catSlug);
        const fallbackImg = catObj?.img || '/grocery-images/pack-pouch-amber-240.webp';
        const prodImg = w.imageUrl || fallbackImg;
        const metric = metricsMap.get(nk);

        unifiedMap.set(nk, {
          id: w.id,
          parentGroupKey: makeParentGroupKey(w.brand, w.name),
          normalizedKey: nk,
          name: w.name,
          nameTa: w.nameTa || w.name,
          brand: w.brand,
          unit: w.unit,
          categorySlug: catSlug,
          categoryName: catObj?.name || 'Local Store Specials',
          categoryNameTa: catObj?.nameTa || 'கடை சிறப்புப் பொருட்கள்',
          subcategory: w.subcategory,
          mrp: w.mrp,
          sellingPrice: w.sellingPrice,
          imageUrl: prodImg,
          imageUrlLarge: prodImg.includes('-240.webp') ? prodImg.replace('-240.webp', '-480.webp') : prodImg,
          blurDataUrl: blurs[fallbackImg],
          imageKind: w.imageUrl && !w.imageUrl.startsWith('/grocery-images/') ? 'store_upload' : 'generic_pack',
          imageSourceType: 'store_upload',
          isStaple: false,
          isVeg: w.isVeg,
          inStock: true,
          fulfillingStoreId: GROCERY_STORE_ID,
          fulfillingStoreName: GROCERY_DEFAULT_LOCATION.name,
          fulfillingStoreDistKm: Number(
            distanceKm(GROCERY_DEFAULT_LOCATION.lat, GROCERY_DEFAULT_LOCATION.lng, userLat, userLng).toFixed(2)
          ),
          fulfillingStoreDetails: w.store,
          offerCount: ranked.length,
          orderCount7d: metric?.d7 || 0,
          orderCount30d: metric?.d30 || 0,
          priceConfidence: 'verified',
          priceSource: 'Local Store Rate',
          source: 'store',
        });
        if (catObj) {
          subcatSets.get(catSlug)?.add(w.subcategory);
        }
      }

      // Final category metadata list & sorted variant/parent lists:
      const products = Array.from(unifiedMap.values()).sort((a, b) => {
        if (a.orderCount30d !== b.orderCount30d) return b.orderCount30d - a.orderCount30d;
        if (a.isStaple !== b.isStaple) return a.isStaple ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      const parentProducts = groupUnifiedGroceryVariants(products);
      for (const pp of parentProducts) {
        const catObj = categoryMap.get(pp.defaultVariant.categorySlug);
        if (catObj) catObj.count += 1;
      }

      const categories = Array.from(categoryMap.values()).map((c) => ({
        ...c,
        subcategories: Array.from(subcatSets.get(c.slug) || []),
      }));

      const snapshot: UnifiedGroceryCatalogSnapshot = {
        products,
        parentProducts,
        categories,
        loadedFromDb: dbRows.length,
        loadedFromSeed: rawSeedItems.length,
        activeStoreCount: storeMap.size,
      };
      _cachedSnapshot = { data: snapshot, ts: Date.now() };
      void writeIdbCatalog(GROCERY_IDB_SNAPSHOT_KEY, snapshot);
      return snapshot;
    })().finally(() => {
      _inFlightSnapshot = null;
    });

    return _inFlightSnapshot;
  },
};
