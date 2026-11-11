import { supabase } from '../config/supabase';
import { CatalogService } from './catalogService';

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

/**
 * Canonical fallback promotions ensuring high-availability promotional flows
 * even when live database rows are empty or after database resets.
 */
export const DEFAULT_PROMOTIONS: OfferItem[] = [
  {
    id: 'c2e72d6c-b249-40c9-8062-a303895852c2',
    code: 'INSTANT50',
    title: 'INSTANT50',
    subtitle: 'Add ₹500 worth food order and get ₹50 instant Discount.',
    description: 'Minimum order amount of ₹500 applies. Fast delivery guaranteed.',
    discountTxt: '₹50 FLAT OFF',
    minOrderAmount: 500,
    storeId: '0abf6b68-f50f-4a08-9805-3819630b32b4', // QFood Special Restaurant
    imageUrl: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=800&auto=format&fit=crop&q=80',
    domain: 'food',
    isActive: true,
  },
  {
    id: 'e1a34b22-8d76-47a1-9a10-b2190cd99101',
    code: 'WELCOME27',
    title: 'WELCOME27',
    subtitle: '27% OFF on South Indian meals & Biryani specials.',
    description: 'Welcome to Quickora! Enjoy 27% off up to ₹100 on orders above ₹199.',
    discountTxt: '27% OFF',
    minOrderAmount: 199,
    maxDiscountAmount: 100,
    storeId: 'e821165b-6c98-4cc1-b90b-96f6536bced2', // Amman Mess
    imageUrl: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=800&auto=format&fit=crop&q=80',
    domain: 'food',
    isActive: true,
  },
  {
    id: 'b78f9901-231a-450e-88ff-c910283011a0',
    code: 'GROCERY25',
    title: 'GROCERY25',
    subtitle: 'Flash Deal — 25% OFF on fresh vegetables & daily maligai.',
    description: 'Get fresh dairy, pantry staples and farm vegetables in 15 mins.',
    discountTxt: '25% OFF',
    minOrderAmount: 150,
    maxDiscountAmount: 100,
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136', // Bathu Maligai & Super Store
    imageUrl: 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?w=800&auto=format&fit=crop&q=80',
    domain: 'grocery',
    isActive: true,
  },
  {
    id: 'f9018234-5511-4abc-9922-d01928374655',
    code: 'QUICKORA50',
    title: 'QUICKORA50',
    subtitle: 'Save Big — Flat ₹50 instant savings across all stores.',
    description: 'Applicable on orders above ₹199 across food and grocery stores.',
    discountTxt: '₹50 FLAT OFF',
    minOrderAmount: 199,
    storeId: null, // Valid for all stores
    imageUrl: 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=800&auto=format&fit=crop&q=80',
    domain: 'all',
    isActive: true,
  },
];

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
        query = query.or(`store_type.eq.${domain},store_type.eq.all`);
      }

      const { data: promoData, error: promoError } = await query;
      if (promoError) {
        console.warn('[OfferService] Fetch promotions error:', promoError.message);
      }

      const items: OfferItem[] = [];

      if (promoData && promoData.length > 0) {
        for (const p of promoData) {
          const title = (p.title || '').trim();
          const sub = (p.subtitle || '').trim();
          const desc = (p.description || '').trim();
          let discountTxt = 'SPECIAL OFFER';
          let minOrder = 0;

          // Parse min order amount
          const minMatch =
            sub.match(/Add\s+(\d+)/i) ||
            sub.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i) ||
            desc.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i);
          if (minMatch) minOrder = Number(minMatch[1]);

          // Parse discount value
          const discFixedMatch =
            sub.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i) ||
            desc.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i);
          const discPercentMatch =
            title.match(/(\d+)%/i) ||
            sub.match(/(\d+)%\s+off/i) ||
            desc.match(/(\d+)%\s+off/i);

          if (discPercentMatch) {
            discountTxt = `${discPercentMatch[1]}% OFF`;
          } else if (discFixedMatch) {
            discountTxt = `₹${discFixedMatch[1]} FLAT OFF`;
          }

          // Extract code
          let code = title.toUpperCase();
          const codeMatch =
            desc.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i) ||
            sub.match(/USE:\s*([A-Z0-9_-]+)/i) ||
            desc.match(/CODE:\s*([A-Z0-9_-]+)/i);

          if (codeMatch && codeMatch[1]) {
            code = codeMatch[1].toUpperCase();
          } else if (title.includes('%') || title.length > 20 || title.includes(' ')) {
            code = discPercentMatch ? `OFF${discPercentMatch[1]}` : 'SAVEBIG';
          }

          items.push({
            id: p.id,
            code,
            title: p.title || 'Special Promotion',
            subtitle: p.subtitle || discountTxt,
            description:
              p.description ||
              (minOrder > 0
                ? `Minimum order amount of ₹${minOrder} applies.`
                : 'Valid on eligible orders.'),
            discountTxt,
            minOrderAmount: minOrder,
            storeId: p.store_id || null,
            categoryName: p.category_name || null,
            imageUrl: p.image_url && p.image_url.startsWith('http') ? p.image_url : null,
            domain: (p.store_type as any) || 'food',
            isActive: Boolean(p.is_active),
            validTill: null,
          });
        }
      }

      if (items.length > 0) {
        return items;
      }

      // 2. High-availability fallback to canonical active promotions
      return domain === 'all'
        ? DEFAULT_PROMOTIONS
        : DEFAULT_PROMOTIONS.filter(p => p.domain === domain || p.domain === 'all');
    } catch (err: any) {
      console.warn('[OfferService] Failed to load offers, using fallback:', err?.message || err);
      return domain === 'all'
        ? DEFAULT_PROMOTIONS
        : DEFAULT_PROMOTIONS.filter(p => p.domain === domain || p.domain === 'all');
    }
  },

  /**
   * Validates a coupon using the unified CatalogService validator
   */
  async validateCoupon(code: string, storeId?: string, subtotal = 0, userId = 'guest') {
    return CatalogService.validateCoupon(code, storeId, subtotal, userId);
  },
};
