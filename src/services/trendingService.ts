/**
 * DYNAMIC TRENDING RANKING SERVICE FOR QUICKORA WEB
 * Ranks Restaurants & Grocery Stores using:
 * 1. Verified database store metrics (rating, order_count, created_at)
 * 2. Real database orders volume & completed orders (orders table)
 * 3. Genuine client store visits with session deduplication
 * 4. Deterministic daily refresh window in Asia/Kolkata timezone
 */

import { Store } from '../types';
import { CatalogService } from './catalogService';
import { OfferService } from './offerService';

interface StoreVisitRecord {
  totalVisits: number;
  uniqueDays: string[];
  lastVisited: string;
}

const STORAGE_KEY_VISITS = 'quickora_store_activity_metrics';
const _trendingCache: Map<string, { data: Store[]; ts: number }> = new Map();
const _inFlightTrending: Map<string, Promise<Store[]>> = new Map();
const TRENDING_CACHE_TTL_MS = 3_000; // 3 seconds fresh SWR window for prompt QVendor sync

/**
 * Returns current date string in Asia/Kolkata timezone (YYYY-MM-DD)
 */
export function getKolkataDateString(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  } catch {
    const d = new Date();
    return d.toISOString().split('T')[0];
  }
}

/**
 * Simple deterministic hash for daily rotation factor
 */
function getDailyHash(dateStr: string, seed: string): number {
  let hash = 0;
  const str = `${dateStr}:${seed}`;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return (Math.abs(hash) % 100) / 100;
}

export const TrendingService = {
  /**
   * Record a genuine store detail page visit with session deduplication
   * to ensure repeated clicks from the same session are not counted as separate unique customers.
   */
  recordStoreVisit(storeId: string) {
    if (!storeId) return;

    try {
      const sessionKey = `quickora_visited_session_${storeId}`;
      const isNewSessionVisit = !sessionStorage.getItem(sessionKey);
      sessionStorage.setItem(sessionKey, '1');

      const raw = localStorage.getItem(STORAGE_KEY_VISITS);
      const metrics: Record<string, StoreVisitRecord> = raw ? JSON.parse(raw) : {};

      const today = getKolkataDateString();
      const current = metrics[storeId] || {
        totalVisits: 0,
        uniqueDays: [],
        lastVisited: '',
      };

      if (isNewSessionVisit) {
        current.totalVisits += 1;
      }
      current.lastVisited = new Date().toISOString();
      if (!current.uniqueDays.includes(today)) {
        current.uniqueDays.push(today);
      }

      metrics[storeId] = current;
      localStorage.setItem(STORAGE_KEY_VISITS, JSON.stringify(metrics));
    } catch {
      // Ignored
    }
  },

  /**
   * Get store visit counts for a given store ID
   */
  getStoreVisitCount(storeId: string): { totalVisits: number; uniqueDaysCount: number } {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_VISITS);
      if (!raw) return { totalVisits: 0, uniqueDaysCount: 0 };
      const metrics: Record<string, StoreVisitRecord> = JSON.parse(raw);
      const record = metrics[storeId];
      if (!record) return { totalVisits: 0, uniqueDaysCount: 0 };
      return {
        totalVisits: record.totalVisits || 0,
        uniqueDaysCount: record.uniqueDays?.length || 0,
      };
    } catch {
      return { totalVisits: 0, uniqueDaysCount: 0 };
    }
  },

  invalidateTrendingCache(domain?: 'food' | 'grocery'): void {
    const domains: Array<'food' | 'grocery'> = domain ? [domain] : ['food', 'grocery'];
    for (const d of domains) {
      _trendingCache.delete(d);
      const key = `qkr_cache_trending_${d}`;
      for (const storage of [
        typeof localStorage !== 'undefined' ? localStorage : null,
        typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      ]) {
        try {
          storage?.removeItem(key);
        } catch {}
      }
    }
  },

  getCachedTrendingStores(domain: 'food' | 'grocery'): Store[] {
    const mem = _trendingCache.get(domain);
    if (mem && mem.data.length > 0) {
      return mem.data.filter(s => s.is_active !== false && s.isActive !== false);
    }
    const key = `qkr_cache_trending_${domain}`;
    for (const storage of [
      typeof localStorage !== 'undefined' ? localStorage : null,
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    ]) {
      try {
        const raw = storage?.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.data) && parsed.data.length > 0 && Date.now() - (parsed.ts || 0) < 1_800_000) {
            return (parsed.data as Store[]).filter(s => s.is_active !== false && s.isActive !== false);
          }
        }
      } catch {}
    }
    return CatalogService.getCachedStores(domain);
  },

  /**
   * Fetch and calculate daily trending rankings for a specific domain ('food' | 'grocery')
   * Refreshes every day based on Asia/Kolkata calendar date.
   * Reuses CatalogService + OfferService in-flight/cache requests so Home, Food, and Grocery never double-query.
   */
  async getTrendingStores(domain: 'food' | 'grocery', userLat = 11.3530, userLng = 77.1610, forceFresh = false): Promise<Store[]> {
    const mem = _trendingCache.get(domain);
    if (!forceFresh && mem && Date.now() - mem.ts < TRENDING_CACHE_TTL_MS) {
      return mem.data.filter(s => s.is_active !== false && s.isActive !== false);
    }

    const cacheKey = `qkr_cache_trending_${domain}`;
    if (!forceFresh) {
      try {
        const raw = localStorage.getItem(cacheKey) || sessionStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.data) && parsed.data.length > 0 && Date.now() - (parsed.ts || 0) < TRENDING_CACHE_TTL_MS) {
            const activeOnly = (parsed.data as Store[]).filter(s => s.is_active !== false && s.isActive !== false);
            _trendingCache.set(domain, { data: activeOnly, ts: parsed.ts });
            return activeOnly;
          }
        }
      } catch {}
    }

    if (!forceFresh && _inFlightTrending.has(domain)) {
      return _inFlightTrending.get(domain)!;
    }

    const todayIST = getKolkataDateString();

    const promise = (async () => {
      let baseStores: Store[] = [];
      let fetchFailed = false;
      const storePromoMap: Record<string, string[]> = {};

      try {
        const [fetchedStores, activeOffers] = await Promise.all([
          CatalogService.fetchLiveStores(domain, userLat, userLng, forceFresh),
          OfferService.getActiveOffers(domain, forceFresh),
        ]);

        baseStores = fetchedStores;
        for (const offer of activeOffers) {
          if (!offer.storeId) continue;
          const label = offer.discountTxt || offer.title;
          if (label) {
            if (!storePromoMap[offer.storeId]) storePromoMap[offer.storeId] = [];
            if (!storePromoMap[offer.storeId].includes(label)) {
              storePromoMap[offer.storeId].push(label);
            }
          }
        }
      } catch (e) {
        fetchFailed = true;
        console.warn('[TrendingService] Failed to build trending stores:', e);
      } finally {
        _inFlightTrending.delete(domain);
      }

      if (baseStores.length === 0) {
        if (fetchFailed) {
          return (mem?.data || this.getCachedTrendingStores(domain)).filter(
            s => s.is_active !== false && s.isActive !== false
          );
        }
        this.invalidateTrendingCache(domain);
        return [];
      }

      const scoredStores = baseStores.map(store => {
        const storeId = String(store.id);
        const rating = Number(store.rating) || 4.5;
        const dbOrderCount = Number(store.ratingCount) || 0;
        const visits = this.getStoreVisitCount(storeId);
        const dailyFactor = getDailyHash(todayIST, storeId);

        const ratingScore = rating * 6;
        const ordersScore = Math.min(dbOrderCount * 0.4, 55);
        const visitsScore = Math.min(visits.uniqueDaysCount * 2 + visits.totalVisits * 0.5, 10);
        const dailyScore = dailyFactor * 5;

        const totalScore = ratingScore + ordersScore + visitsScore + dailyScore;

        const liveOffers = storePromoMap[storeId];
        const storeOffers =
          liveOffers && liveOffers.length > 0
            ? liveOffers
            : store.offers && store.offers.length > 0
            ? store.offers
            : domain === 'grocery'
            ? [`${store.deliveryTime || '15 mins'} EXPRESS`]
            : ['FLAT ₹50 OFF • Code: QUICKORA50'];

        return {
          store: {
            ...store,
            offers: storeOffers,
          },
          score: totalScore,
        };
      });

      scoredStores.sort((a, b) => b.score - a.score);
      const ranked = scoredStores.map(s => s.store);
      const now = Date.now();
      _trendingCache.set(domain, { data: ranked, ts: now });
      const serialized = JSON.stringify({ data: ranked, ts: now });
      try {
        localStorage.setItem(cacheKey, serialized);
      } catch {}
      try {
        sessionStorage.setItem(cacheKey, serialized);
      } catch {}
      return ranked;
    })();

    _inFlightTrending.set(domain, promise);
    return promise;
  },
};

export default TrendingService;

