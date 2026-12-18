import { supabase } from '../config/supabase';
import { CatalogService } from './catalogService';
import { fetchSharedActivePromotions } from './sharedCatalogCache';

export interface OfferItem {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  description: string;
  discountTxt: string;
  minOrderAmount: number;
  maxDiscountAmount?: number | null;
  storeId?: string | null;
  storeName?: string | null;
  storeImageUrl?: string | null;
  categoryName?: string | null;
  imageUrl?: string | null;
  domain: 'food' | 'grocery' | 'all';
  isActive: boolean;
  validTill?: string | null;
  itemType?: 'promotion_ad' | 'store_offer';
  discountType?: 'percentage' | 'fixed' | 'bogo';
  discountValue?: number;
}

export const DEFAULT_PROMOTIONS: OfferItem[] = [];

const DEFAULT_FOOD_BG =
  'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1200&auto=format&fit=crop&q=80';
const DEFAULT_GROCERY_BG =
  'https://images.unsplash.com/photo-1542838132-92c53300491e?w=1200&auto=format&fit=crop&q=80';

const _offersCache: Map<string, { data: OfferItem[]; ts: number }> = new Map();
const _inFlightOffers: Map<string, Promise<OfferItem[]>> = new Map();
const OFFERS_CACHE_TTL_MS = 5 * 60_000; // 5 minutes fast SWR + localStorage persistence

function sanitizeHttpsUrl(url?: string | null): string | null {
  const clean = (url || '').trim();
  return /^https:\/\//i.test(clean) ? clean : null;
}

export const OfferService = {
  getCachedOffers(domain: 'food' | 'grocery' | 'all' = 'all'): OfferItem[] {
    const mem = _offersCache.get(domain);
    if (mem && mem.data.length > 0) return mem.data;
    try {
      const raw = localStorage.getItem(`qkr_cache_offers_${domain}`) || sessionStorage.getItem(`qkr_cache_offers_${domain}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.data)) return parsed.data;
      }
    } catch {}
    return [];
  },

  /**
   * Fetches active promotional ads (public.promotions) and store offers (public.offers + offer_targets)
   * with linked restaurant branding and background images.
   */
  async getActiveOffers(domain: 'food' | 'grocery' | 'all' = 'all', forceFresh = false): Promise<OfferItem[]> {
    const cached = _offersCache.get(domain);
    if (!forceFresh && cached && Date.now() - cached.ts < OFFERS_CACHE_TTL_MS) {
      return cached.data;
    }

    if (!forceFresh) {
      try {
        const raw = localStorage.getItem(`qkr_cache_offers_${domain}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.data) && Date.now() - (parsed.ts || 0) < OFFERS_CACHE_TTL_MS) {
            _offersCache.set(domain, { data: parsed.data, ts: parsed.ts });
            return parsed.data;
          }
        }
      } catch {}
    }

    if (!forceFresh && _inFlightOffers.has(domain)) {
      return _inFlightOffers.get(domain)!;
    }

    const promise = (async (): Promise<OfferItem[]> => {
    try {
      const nowMs = Date.now();

      // 1. Reuse shared active promotions cache & query active structured offers concurrently (explicit columns — no select('*'))
      let offersQuery = supabase
        .from('offers')
        .select('id, name, description, domain, offer_type, discount_value, min_order_amount, max_discount_amount, buy_quantity, get_quantity, is_active, priority, start_at, end_at, created_at')
        .eq('is_active', true)
        .order('priority', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(40);

      if (domain !== 'all') {
        offersQuery = offersQuery.or(`domain.eq.${domain},domain.eq.all`);
      }

      const [allPromosData, offersRes] = await Promise.all([
        fetchSharedActivePromotions(forceFresh),
        offersQuery,
      ]);

      const filteredPromos =
        domain === 'all'
          ? allPromosData
          : allPromosData.filter((p: any) => p.store_type === domain || p.store_type === 'all');

      const validPromos = (filteredPromos || []).filter((p: any) => {
        if (p.valid_until) {
          const endMs = new Date(p.valid_until).getTime();
          if (!isNaN(endMs) && endMs < nowMs) return false;
        }
        return true;
      });

      const validRawOffers =
        !offersRes.error && offersRes.data
          ? offersRes.data.filter((o: any) => {
              if (o.start_at) {
                const startMs = new Date(o.start_at).getTime();
                if (!isNaN(startMs) && startMs > nowMs) return false;
              }
              if (o.end_at) {
                const endMs = new Date(o.end_at).getTime();
                if (!isNaN(endMs) && endMs < nowMs) return false;
              }
              return true;
            })
          : [];

      // 3. Resolve offer_targets for live offers
      const offerStoreMap = new Map<string, string>();
      if (validRawOffers.length > 0) {
        const offerIds = validRawOffers.map((o: any) => o.id).filter(Boolean);
        const { data: targetsData } = await supabase
          .from('offer_targets')
          .select('offer_id, store_id')
          .in('offer_id', offerIds);

        (targetsData || []).forEach((t: any) => {
          if (t.offer_id && t.store_id && !offerStoreMap.has(t.offer_id)) {
            offerStoreMap.set(t.offer_id, t.store_id);
          }
        });
      }

      // 4. Fetch referenced store names and cover images cleanly
      const storeIds = new Set<string>();
      validPromos.forEach((p: any) => {
        if (p.store_id) storeIds.add(p.store_id);
      });
      offerStoreMap.forEach((sId) => storeIds.add(sId));

      const storeLookup = new Map<
        string,
        { id: string; name: string; image_url: string | null; is_active: boolean; store_type: string }
      >();

      if (storeIds.size > 0) {
        const { data: storesData } = await supabase
          .from('stores')
          .select('id, name, image_url, is_active, store_type')
          .in('id', Array.from(storeIds));

        (storesData || []).forEach((s: any) => {
          storeLookup.set(s.id, s);
        });
      }

      const items: OfferItem[] = [];
      const seenCodes = new Set<string>();

      // 5. Map promotional ad banners
      for (const p of validPromos) {
        const linkedStore = p.store_id ? storeLookup.get(p.store_id) : undefined;
        if (p.store_id && linkedStore && linkedStore.is_active === false) {
          continue;
        }

        const title = (p.title || '').trim();
        const sub = (p.subtitle || '').trim();
        const desc = (p.description || '').trim();

        let minOrder = p.min_order_amount != null ? Number(p.min_order_amount) : 0;
        if (!minOrder) {
          const minMatch =
            sub.match(/Add\s+(\d+)/i) ||
            sub.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i) ||
            sub.match(/above\s+(?:Rs\.?|₹)?\s*(\d+)/i) ||
            desc.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i);
          if (minMatch) minOrder = Number(minMatch[1]);
        }

        let discountType: 'percentage' | 'fixed' | undefined =
          p.discount_type === 'percentage' || p.discount_type === 'fixed' ? p.discount_type : undefined;
        let discountValue: number | undefined =
          p.discount_value != null && Number(p.discount_value) > 0 ? Number(p.discount_value) : undefined;

        const discFixedMatch =
          sub.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i) ||
          desc.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i) ||
          title.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:flat|off)/i);
        const discPercentMatch =
          title.match(/(\d+)%/i) ||
          sub.match(/(\d+)%\s*off/i) ||
          desc.match(/(\d+)%\s*off/i);

        if (!discountType && !discountValue) {
          if (discPercentMatch) {
            discountType = 'percentage';
            discountValue = Number(discPercentMatch[1]);
          } else if (discFixedMatch) {
            discountType = 'fixed';
            discountValue = Number(discFixedMatch[1]);
          }
        }

        let discountTxt = 'PROMO AD';
        if (discountType === 'percentage' && discountValue) {
          discountTxt = `${discountValue}% OFF`;
        } else if (discountType === 'fixed' && discountValue) {
          discountTxt = `₹${discountValue} FLAT OFF`;
        } else if (discPercentMatch) {
          discountTxt = `${discPercentMatch[1]}% OFF`;
        } else if (discFixedMatch) {
          discountTxt = `₹${discFixedMatch[1]} FLAT OFF`;
        }

        let code = p.promo_code ? String(p.promo_code).trim().toUpperCase() : '';
        if (!code) {
          const codeMatch =
            desc.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i) ||
            sub.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i) ||
            desc.match(/CODE:\s*([A-Z0-9_-]+)/i);
          if (codeMatch?.[1]) {
            code = codeMatch[1].toUpperCase();
          } else if (discountValue && /^[A-Z0-9_-]{3,20}$/.test(title.toUpperCase())) {
            code = title.toUpperCase();
          }
        }

        const cleanSubtitle = sub.replace(/\s*•?\s*USE:\s*[A-Z0-9_-]+/gi, '').trim();
        const cleanDesc = desc.replace(/\[CODE:\s*[A-Z0-9_-]+\]\s*/gi, '').trim();

        const itemDomain: 'food' | 'grocery' | 'all' =
          p.store_type === 'grocery' ? 'grocery' : p.store_type === 'all' ? 'all' : 'food';

        const bgImage =
          sanitizeHttpsUrl(p.image_url) ||
          sanitizeHttpsUrl(linkedStore?.image_url) ||
          (itemDomain === 'grocery' ? DEFAULT_GROCERY_BG : DEFAULT_FOOD_BG);

        if (code) seenCodes.add(code);

        items.push({
          id: p.id,
          code,
          title: title || 'Special Promotion',
          subtitle: cleanSubtitle || discountTxt,
          description:
            cleanDesc ||
            (minOrder > 0 ? `Valid on orders above ₹${minOrder}.` : 'Limited-time restaurant spotlight offer.'),
          discountTxt,
          minOrderAmount: minOrder,
          maxDiscountAmount: p.max_discount_amount != null ? Number(p.max_discount_amount) : null,
          storeId: p.store_id || null,
          storeName: linkedStore?.name || null,
          storeImageUrl: sanitizeHttpsUrl(linkedStore?.image_url),
          categoryName: p.category_name || null,
          imageUrl: bgImage,
          domain: itemDomain,
          isActive: Boolean(p.is_active),
          validTill: p.valid_until || null,
          itemType: 'promotion_ad',
          discountType,
          discountValue,
        });
      }

      // 6. Map structured Store Offers (public.offers)
      for (const o of validRawOffers) {
        const storeId = offerStoreMap.get(o.id) || null;
        const linkedStore = storeId ? storeLookup.get(storeId) : undefined;
        if (storeId && linkedStore && linkedStore.is_active === false) {
          continue;
        }

        const rawDesc = (o.description || '').trim();
        const codeMatch =
          rawDesc.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i) ||
          (o.name || '').match(/\[([A-Z0-9_-]+)\]/) ||
          (o.name || '').match(/\(([A-Z0-9_-]+)\)$/);
        const code = (codeMatch?.[1] || codeMatch?.[2] || '').toUpperCase();

        if (code && seenCodes.has(code)) continue;
        if (code) seenCodes.add(code);

        const displayTitle = (o.name || 'Store Offer')
          .replace(/\s*\[[A-Z0-9_-]+\]/gi, '')
          .replace(/\s*\([A-Z0-9_-]+\)$/gi, '')
          .trim();

        const cleanDesc = rawDesc.replace(/\[CODE:\s*[A-Z0-9_-]+\]\s*/gi, '').trim();
        const isPct = o.offer_type === 'percentage_discount';
        const isFixed = o.offer_type === 'fixed_discount';
        const isBogo = o.offer_type === 'bogo';

        const discountTxt = isPct
          ? `${o.discount_value}% OFF`
          : isFixed
          ? `₹${o.discount_value} FLAT OFF`
          : isBogo
          ? `BUY ${o.buy_quantity || 1} GET ${o.get_quantity || 1}`
          : 'SPECIAL OFFER';

        const itemDomain: 'food' | 'grocery' | 'all' =
          o.domain === 'grocery' ? 'grocery' : o.domain === 'all' ? 'all' : 'food';

        items.push({
          id: o.id,
          code,
          title: displayTitle,
          subtitle:
            Number(o.min_order_amount) > 0
              ? `${discountTxt} • Min order ₹${Number(o.min_order_amount)}`
              : discountTxt,
          description: cleanDesc || 'Exclusive store discount automatically verified at checkout.',
          discountTxt,
          minOrderAmount: Number(o.min_order_amount) || 0,
          maxDiscountAmount: o.max_discount_amount != null ? Number(o.max_discount_amount) : null,
          storeId,
          storeName: linkedStore?.name || null,
          storeImageUrl: sanitizeHttpsUrl(linkedStore?.image_url),
          categoryName: null,
          imageUrl:
            sanitizeHttpsUrl(linkedStore?.image_url) ||
            (itemDomain === 'grocery' ? DEFAULT_GROCERY_BG : DEFAULT_FOOD_BG),
          domain: itemDomain,
          isActive: true,
          validTill: o.end_at || null,
          itemType: 'store_offer',
          discountType: isPct ? 'percentage' : isFixed ? 'fixed' : 'bogo',
          discountValue: Number(o.discount_value) || 0,
        });
      }

      _offersCache.set(domain, { data: items, ts: Date.now() });
      try {
        const payload = JSON.stringify({ data: items, ts: Date.now() });
        localStorage.setItem(`qkr_cache_offers_${domain}`, payload);
        sessionStorage.setItem(`qkr_cache_offers_${domain}`, payload);
      } catch {}
      return items;
    } catch (err: any) {
      console.warn('[OfferService] Failed to load live offers:', err?.message || err);
      return cached?.data || [];
    } finally {
      _inFlightOffers.delete(domain);
    }
    })();

    _inFlightOffers.set(domain, promise);
    return promise;
  },

  /**
   * Validates a coupon using the unified CatalogService validator
   */
  async validateCoupon(code: string, storeId?: string, subtotal = 0, userId?: string) {
    return CatalogService.validateCoupon(code, storeId, subtotal, userId);
  },
};
