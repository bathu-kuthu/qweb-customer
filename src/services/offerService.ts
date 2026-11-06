import { supabase } from '../config/supabase';
import { CatalogService } from './catalogService';
import { Coupon } from '../types';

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
  categoryName?: string | null;
  imageUrl?: string | null;
  domain: 'food' | 'grocery' | 'all';
  isActive: boolean;
  validTill?: string | null;
}

export const OfferService = {
  /**
   * Fetches active promotions & offers matching Android OfferService and CatalogService.getPromotions
   */
  async getActiveOffers(domain: 'food' | 'grocery' | 'all' = 'all'): Promise<OfferItem[]> {
    try {
      // 1. Fetch live promotions from Supabase promotions table
      let query = supabase
        .from('promotions')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });

      if (domain !== 'all') {
        query = query.eq('store_type', domain);
      }

      const { data: promoData, error: promoError } = await query;
      if (promoError) {
        console.warn('[OfferService] Fetch promotions error:', promoError.message);
      }

      const items: OfferItem[] = [];

      if (promoData && promoData.length > 0) {
        for (const p of promoData) {
          const sub = p.subtitle || '';
          let discountTxt = 'SPECIAL OFFER';
          let minOrder = 0;

          const minMatch = sub.match(/Add\s+(\d+)/i) || sub.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i);
          if (minMatch) minOrder = Number(minMatch[1]);

          const discFixedMatch = sub.match(/(?:Rs\.?|₹)\s*(\d+)\s+instant/i) || sub.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:flat|off|discount)/i);
          const discPercentMatch = sub.match(/(\d+)%\s+off/i);
          if (discPercentMatch) {
            discountTxt = `${discPercentMatch[1]}% OFF`;
          } else if (discFixedMatch) {
            discountTxt = `₹${discFixedMatch[1]} FLAT OFF`;
          }

          items.push({
            id: p.id,
            code: (p.title || '').toUpperCase(),
            title: p.title || 'Special Promotion',
            subtitle: p.subtitle || discountTxt,
            description: p.description || (minOrder > 0 ? `Minimum order amount of ₹${minOrder} applies.` : 'Valid on eligible orders.'),
            discountTxt,
            minOrderAmount: minOrder,
            storeId: p.store_id || null,
            categoryName: p.category_name || null,
            imageUrl: p.image_url && p.image_url.startsWith('http') ? p.image_url : null,
            domain: p.store_type || 'food',
            isActive: Boolean(p.is_active),
            validTill: null,
          });
        }
      }

      return items;
    } catch (err: any) {
      console.warn('[OfferService] Failed to load offers:', err?.message || err);
      return [];
    }
  },

  /**
   * Validates a coupon using the unified CatalogService validator
   */
  async validateCoupon(code: string, storeId?: string, subtotal = 0, userId = 'guest') {
    return CatalogService.validateCoupon(code, storeId, subtotal, userId);
  },
};
