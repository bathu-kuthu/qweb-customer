import { CartStoreInfo, DeliveryFeeConfig } from '../types';
import { distanceKm } from './serviceZone';

export interface MultiStoreFeeBreakdown {
  stopCount: number;
  orderedStops: CartStoreInfo[];
  legDistancesKm: number[]; // [S1->S2, ..., Sk->User]
  optimalRouteKm: number;
  primaryBaseFee: number;
  extraStopFeePerStore: number;
  extraStopFeeTotal: number;
  totalBaseFee: number;
  primaryIncludedKm: number;
  extraStopIncludedKm: number;
  totalIncludedKm: number;
  extraKm: number;
  perKmRate: number;
  extraDistanceFee: number;
  deliveryFee: number;
  gstPercentage: number;
  gstAmount: number;
  totalDeliveryCharge: number;
  separateOrdersDeliveryFee: number;
  multiStoreSavings: number;
  routeSource?: 'osrm_road' | 'haversine_est';
  deliveryTime: string;
}

export const DEFAULT_MULTI_STORE_CONFIG = {
  base_fee: 30,
  included_km: 2,
  fee_per_km: 14,
  minimum_fee: 30,
  maximum_fee: null as number | null,
  gst_percentage: 18,
  multi_store_enabled: true,
  extra_stop_fee: 15,
  extra_stop_included_km: 1,
  extra_stop_per_km: 14,
  max_stores_per_order: 3,
  max_inter_store_km: 4.0,
  min_extra_store_subtotal: 50,
};

export const DEFAULT_GROCERY_MULTI_STORE_CONFIG = {
  service_type: 'grocery' as const,
  base_fee: 30,
  included_km: 0,
  fee_per_km: 12,
  minimum_fee: 30,
  maximum_fee: null as number | null,
  gst_percentage: 0,
  multi_store_enabled: true,
  extra_stop_fee: 15,
  extra_stop_included_km: 1,
  extra_stop_per_km: 12,
  max_stores_per_order: 3,
  max_inter_store_km: 4.0,
  min_extra_store_subtotal: 50,
};

const DEFAULT_COORD = { lat: 11.3528, lng: 77.1686 };

function getStoreCoords(store: CartStoreInfo): { lat: number; lng: number } {
  const lat = Number(store.latitude);
  const lng = Number(store.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
    return { lat, lng };
  }
  return DEFAULT_COORD;
}

function pairKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  return Number(distanceKm(aLat, aLng, bLat, bLng).toFixed(2));
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const p of permutations(rest)) {
      out.push([arr[i], ...p]);
    }
  }
  return out;
}

/**
 * Check maximum distance between an incoming store and all existing stores in cart.
 */
export function getMaxInterStoreDistanceKm(
  existingStores: CartStoreInfo[],
  incomingStore: CartStoreInfo
): number {
  if (existingStores.length === 0) return 0;
  const inc = getStoreCoords(incomingStore);
  let maxDist = 0;
  for (const s of existingStores) {
    const sc = getStoreCoords(s);
    const d = pairKm(sc.lat, sc.lng, inc.lat, inc.lng);
    if (d > maxDist) maxDist = d;
  }
  return maxDist;
}

/**
 * Authoritative Pooled Optimal-Route Multi-Store Delivery Fee Calculator.
 *
 * Guarantees zero cart-order loophole:
 *   Optimal route = min over all stop orders of [S1 -> S2 -> ... -> Sk -> User]
 *   TotalBaseFee  = base_fee + (k - 1) * extra_stop_fee
 *   TotalInclKm   = included_km + (k - 1) * extra_stop_included_km
 *   ExtraKm       = max(0, optimalRouteKm - TotalInclKm)
 *   DeliveryFee   = max(minimum_fee, TotalBaseFee + ExtraKm * perKmRate)
 */
export function calculateMultiStoreDeliveryFee(
  stores: CartStoreInfo[],
  userLat: number,
  userLng: number,
  config?: Partial<DeliveryFeeConfig>,
  options?: { roadRouteKmOverride?: number | null; isGrocery?: boolean }
): MultiStoreFeeBreakdown {
  const isGroceryDomain =
    options?.isGrocery ??
    (stores.some((s) => s.domain === 'grocery') || config?.service_type === 'grocery');
  const fallbackCfg = isGroceryDomain ? DEFAULT_GROCERY_MULTI_STORE_CONFIG : DEFAULT_MULTI_STORE_CONFIG;
  const cfg = {
    base_fee: Number(config?.base_fee ?? fallbackCfg.base_fee),
    included_km: Number(config?.included_km ?? fallbackCfg.included_km),
    fee_per_km: Number(config?.fee_per_km ?? fallbackCfg.fee_per_km),
    minimum_fee: Number(config?.minimum_fee ?? config?.base_fee ?? fallbackCfg.minimum_fee),
    maximum_fee: config?.maximum_fee != null ? Number(config.maximum_fee) : null,
    gst_percentage: Number(config?.gst_percentage ?? fallbackCfg.gst_percentage),
    extra_stop_fee: Number(config?.extra_stop_fee ?? fallbackCfg.extra_stop_fee),
    extra_stop_included_km: Number(config?.extra_stop_included_km ?? fallbackCfg.extra_stop_included_km),
    extra_stop_per_km: Number(config?.extra_stop_per_km ?? config?.fee_per_km ?? fallbackCfg.extra_stop_per_km),
  };

  if (!stores || stores.length === 0) {
    return {
      stopCount: 0,
      orderedStops: [],
      legDistancesKm: [],
      optimalRouteKm: 0,
      primaryBaseFee: cfg.base_fee,
      extraStopFeePerStore: cfg.extra_stop_fee,
      extraStopFeeTotal: 0,
      totalBaseFee: 0,
      primaryIncludedKm: cfg.included_km,
      extraStopIncludedKm: cfg.extra_stop_included_km,
      totalIncludedKm: 0,
      extraKm: 0,
      perKmRate: cfg.fee_per_km,
      extraDistanceFee: 0,
      deliveryFee: 0,
      gstPercentage: cfg.gst_percentage,
      gstAmount: 0,
      totalDeliveryCharge: 0,
      separateOrdersDeliveryFee: 0,
      multiStoreSavings: 0,
      routeSource: 'haversine_est',
      deliveryTime: '15 mins',
    };
  }

  const safeUserLat = Number.isFinite(userLat) && userLat !== 0 ? userLat : DEFAULT_COORD.lat;
  const safeUserLng = Number.isFinite(userLng) && userLng !== 0 ? userLng : DEFAULT_COORD.lng;
  const k = stores.length;

  // Evaluate all stop order permutations (k <= 3 => max 6 permutations)
  const candidates = k <= 4 ? permutations(stores) : [stores];
  let bestRouteKm = Infinity;
  let bestOrder = stores;
  let bestLegs: number[] = [];

  for (const seq of candidates) {
    const legs: number[] = [];
    let totalKm = 0;
    for (let i = 0; i < seq.length - 1; i++) {
      const c1 = getStoreCoords(seq[i]);
      const c2 = getStoreCoords(seq[i + 1]);
      const d = pairKm(c1.lat, c1.lng, c2.lat, c2.lng);
      legs.push(d);
      totalKm += d;
    }
    const last = getStoreCoords(seq[seq.length - 1]);
    const finalLeg = pairKm(last.lat, last.lng, safeUserLat, safeUserLng);
    legs.push(finalLeg);
    totalKm = Number((totalKm + finalLeg).toFixed(2));

    if (totalKm < bestRouteKm) {
      bestRouteKm = totalKm;
      bestOrder = seq;
      bestLegs = legs;
    }
  }

  const hasRoadOverride =
    typeof options?.roadRouteKmOverride === 'number' &&
    Number.isFinite(options.roadRouteKmOverride) &&
    options.roadRouteKmOverride > 0;
  if (hasRoadOverride) {
    bestRouteKm = Number(options!.roadRouteKmOverride!.toFixed(2));
  }

  const extraStopFeeTotal = Number(((k - 1) * cfg.extra_stop_fee).toFixed(2));
  const totalBaseFee = Number((cfg.base_fee + extraStopFeeTotal).toFixed(2));
  const totalIncludedKm = Number((cfg.included_km + (k - 1) * cfg.extra_stop_included_km).toFixed(2));
  const extraKm = Number(Math.max(0, bestRouteKm - totalIncludedKm).toFixed(2));
  const perKmRate = k > 1 ? cfg.extra_stop_per_km : cfg.fee_per_km;
  const extraDistanceFee = Number((extraKm * perKmRate).toFixed(2));

  let rawFee = Math.max(cfg.minimum_fee, totalBaseFee + extraDistanceFee);
  // Grocery Round 3 rule: base Rs 30 + Rs 12/km road distance, rounded sensibly to nearest Rupee
  let deliveryFee = isGroceryDomain ? Math.round(rawFee) : Number(rawFee.toFixed(2));
  if (cfg.maximum_fee != null && cfg.maximum_fee >= cfg.minimum_fee) {
    deliveryFee = Math.min(cfg.maximum_fee, deliveryFee);
  }
  deliveryFee = isGroceryDomain ? Math.round(deliveryFee) : Number(deliveryFee.toFixed(2));

  const gstAmount = cfg.gst_percentage > 1 ? Number(((deliveryFee * cfg.gst_percentage) / 100).toFixed(2)) : 0;
  const totalDeliveryCharge = Number((deliveryFee + gstAmount).toFixed(2));

  // Compute comparison cost if user placed k separate single-store orders
  let separateOrdersDeliveryFee = 0;
  for (const s of stores) {
    const sc = getStoreCoords(s);
    const singleDist = pairKm(sc.lat, sc.lng, safeUserLat, safeUserLng);
    const singleExtra = Math.max(0, singleDist - cfg.included_km);
    const rawSingle = Math.max(cfg.minimum_fee, cfg.base_fee + singleExtra * cfg.fee_per_km);
    const singleFee = isGroceryDomain ? Math.round(rawSingle) : Number(rawSingle.toFixed(2));
    separateOrdersDeliveryFee += singleFee;
  }
  separateOrdersDeliveryFee = Number(separateOrdersDeliveryFee.toFixed(2));
  const multiStoreSavings = k > 1 ? Math.max(0, Number((separateOrdersDeliveryFee - deliveryFee).toFixed(2))) : 0;

  const baseMins = 12 + (k - 1) * 7 + Math.ceil(Math.max(0, bestRouteKm - 2)) * 4;
  const deliveryTime = `${baseMins}–${baseMins + 8} mins`;

  return {
    stopCount: k,
    orderedStops: bestOrder,
    legDistancesKm: bestLegs,
    optimalRouteKm: bestRouteKm,
    primaryBaseFee: cfg.base_fee,
    extraStopFeePerStore: cfg.extra_stop_fee,
    extraStopFeeTotal,
    totalBaseFee,
    primaryIncludedKm: cfg.included_km,
    extraStopIncludedKm: cfg.extra_stop_included_km,
    totalIncludedKm,
    extraKm,
    perKmRate,
    extraDistanceFee,
    deliveryFee,
    gstPercentage: cfg.gst_percentage,
    gstAmount,
    totalDeliveryCharge,
    separateOrdersDeliveryFee,
    multiStoreSavings,
    routeSource: hasRoadOverride ? 'osrm_road' : 'haversine_est',
    deliveryTime,
  };
}

