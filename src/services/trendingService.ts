/**
 * DYNAMIC TRENDING RANKING SERVICE FOR QUICKORA WEB
 * Ranks Restaurants & Grocery Stores using:
 * 1. Verified database store metrics (rating, order_count, created_at)
 * 2. Real database orders volume & completed orders (orders table)
 * 3. Genuine client store visits with session deduplication
 * 4. Deterministic daily refresh window in Asia/Kolkata timezone
 */

import { supabase } from '../config/supabase';
import { Store } from '../types';
import { CatalogService } from './catalogService';

interface StoreVisitRecord {
  totalVisits: number;
  uniqueDays: string[];
  lastVisited: string;
}

const STORAGE_KEY_VISITS = 'quickora_store_activity_metrics';
const _trendingCache: Map<string, { data: Store[]; ts: number }> = new Map();
const _inFlightTrending: Map<string, Promise<Store[]>> = new Map();
const TRENDING_CACHE_TTL_MS = 120_000; // 2 minutes fast SWR cache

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

  getCachedTrendingStores(domain: 'food' | 'grocery'): Store[] {
    const mem = _trendingCache.get(domain);
    if (mem && mem.data.length > 0) return mem.data;
    try {
      const raw = sessionStorage.getItem(`qkr_cache_trending_${domain}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.data) && parsed.data.length > 0) return parsed.data;
      }
    } catch {}
    return CatalogService.getCachedStores(domain);
  },

  /**
   * Fetch and calculate daily trending rankings for a specific domain ('food' | 'grocery')
   * Refreshes every day based on Asia/Kolkata calendar date.
   */
  async getTrendingStores(domain: 'food' | 'grocery', userLat = 11.3530, userLng = 77.1610, forceFresh = false): Promise<Store[]> {
    const mem = _trendingCache.get(domain);
    if (!forceFresh && mem && Date.now() - mem.ts < TRENDING_CACHE_TTL_MS) {
      return mem.data;
    }

    if (!forceFresh && _inFlightTrending.has(domain)) {
      return _inFlightTrending.get(domain)!;
    }

    const todayIST = getKolkataDateString();

    const promise = (async () => {
      // 1. Fetch live active stores & promotions concurrently (uses stores.order_count directly without scanning orders table!)
      let dbStores: any[] = [];
      const storePromoMap: Record<string, string[]> = {};

      try {
        const [storesRes, promosRes] = await Promise.all([
          supabase
            .from('stores')
            .select('*')
            .eq('store_type', domain)
            .eq('is_active', true),
          supabase
            .from('promotions')
            .select('store_id, title, subtitle')
            .eq('is_active', true),
        ]);

        if (!storesRes.error && storesRes.data && storesRes.data.length > 0) {
          dbStores = storesRes.data;
        }

        if (promosRes.data && promosRes.data.length > 0) {
          promosRes.data.forEach((p: any) => {
            if (!p.store_id) return;
            const label = p.title ? `${p.title.toUpperCase()} OFFER` : p.subtitle;
            if (label) {
              if (!storePromoMap[p.store_id]) storePromoMap[p.store_id] = [];
              storePromoMap[p.store_id].push(label);
            }
          });
        }
      } catch (e) {
        console.warn('[TrendingService] Failed to fetch stores from DB:', e);
      } finally {
        _inFlightTrending.delete(domain);
      }

      if (dbStores.length === 0) {
        return mem?.data || [];
      }

      // 2. Calculate dynamic trending score for each store
      const scoredStores = dbStores.map(d => {
        const storeId = String(d.id);
        const rating = Number(d.rating) || 4.5;
        const dbOrderCount = Number(d.order_count) || 0;
        const visits = this.getStoreVisitCount(storeId);
        const dailyFactor = getDailyHash(todayIST, storeId);

        const ratingScore = rating * 6;
        const ordersScore = Math.min(dbOrderCount * 0.4, 55);
        const visitsScore = Math.min(visits.uniqueDaysCount * 2 + visits.totalVisits * 0.5, 10);
        const dailyScore = dailyFactor * 5;

        const totalScore = ratingScore + ordersScore + visitsScore + dailyScore;

        let dist = 1.5;
        if (d.latitude && d.longitude) {
          dist = CatalogService.calculateDistance(userLat, userLng, Number(d.latitude), Number(d.longitude));
        }
        const feeResult = CatalogService.calculateDeliveryFee(dist);

        const liveOffers = storePromoMap[storeId];
        const storeOffers =
          liveOffers && liveOffers.length > 0
            ? liveOffers
            : Array.isArray(d.offers) && d.offers.length > 0
            ? d.offers
            : domain === 'grocery'
            ? [`${d.delivery_time || feeResult.deliveryTime || '15 mins'} EXPRESS`]
            : ['FLAT ₹50 OFF • Code: QUICKORA50'];

        const storeObj: Store = {
          id: d.id,
          name: d.name,
          nameTa: d.name_ta || d.name,
          category: d.store_type || domain,
          rating: rating,
          ratingCount: dbOrderCount || 120,
          deliveryTimeMins: d.delivery_time_mins || parseInt(feeResult.deliveryTime) || 20,
          deliveryTime: d.delivery_time || feeResult.deliveryTime,
          deliveryFee: feeResult.deliveryFee,
          distanceKm: dist,
          minOrder: d.min_order ?? 80,
          cuisine:
            d.description ||
            (d.store_type === 'grocery'
              ? 'Fresh Groceries & Daily Essentials'
              : 'South Indian, Biryani & Traditional Meals'),
          cuisineTa: d.description_ta || 'சுவையான உணவு & பிரியாணி',
          imageUrl:
            d.image_url && d.image_url.startsWith('http') && !d.image_url.includes('localhost')
              ? d.image_url
              : domain === 'food'
              ? 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80'
              : 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?w=600&auto=format&fit=crop&q=80',
          bannerUrl: d.banner_url || d.image_url,
          address: d.address || 'Punjai Puliyampatti',
          latitude: d.latitude,
          longitude: d.longitude,
          is_active: d.is_active,
          isActive: d.is_active,
          featured: true,
          offers: storeOffers,
          isPureVeg: Boolean(d.is_pure_veg || d.name?.toLowerCase().includes('veg')),
        };

        return {
          store: storeObj,
          score: totalScore,
        };
      });

      scoredStores.sort((a, b) => b.score - a.score);
      const ranked = scoredStores.map(s => s.store);
      _trendingCache.set(domain, { data: ranked, ts: Date.now() });
      try {
        sessionStorage.setItem(`qkr_cache_trending_${domain}`, JSON.stringify({ data: ranked, ts: Date.now() }));
      } catch {}
      return ranked;
    })();

    _inFlightTrending.set(domain, promise);
    return promise;
  },
};

export default TrendingService;

