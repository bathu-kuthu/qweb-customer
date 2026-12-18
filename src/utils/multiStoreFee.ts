import { CartStoreInfo, DeliveryFeeConfig } from '../types';
import { distanceKm } from './serviceZone';
import { GROCERY_DEFAULT_LOCATION } from '../constants/hubs';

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
  feeSubtotal: number;
  surgeType: string | null;
  surgeAmount: number;
  isSurgeActive: boolean;
  surgeDeduction: boolean;
  customerSurgeFee: number;
  partnerSurgeBonus: number;
  commissionPercentage: number;
  commissionAmount: number;
  deliveryFee: number;
  gstPercentage: number;
  gstAmount: number;
  totalDeliveryCharge: number;
  separateOrdersDeliveryFee: number;
  multiStoreSavings: number;
  isPricingReady: boolean;
  routeSource?: 'osrm_road' | 'haversine_est';
  deliveryTime: string;
}

/**
 * Structural multi-store constraints only (no hardcoded price/rate mocks;
 * base_fee, included_km, fee_per_km, gst, surge, and commission come strictly from live fee_config).
 */
export const MULTI_STORE_RULE_DEFAULTS = {
  multi_store_enabled: true,
  extra_stop_fee: 15,
  extra_stop_included_km: 1,
  extra_stop_per_km: 14,
  max_stores_per_order: 3,
  max_inter_store_km: 4.0,
  min_extra_store_subtotal: 50,
};

const DEFAULT_COORD = {
  lat: GROCERY_DEFAULT_LOCATION.lat,
  lng: GROCERY_DEFAULT_LOCATION.lng,
};

function getStoreCoords(store: CartStoreInfo): { lat: number; lng: number } {
  // Grocery currently has no separate per-store pickup coordinates — always lock to 11.352445, 77.166650
  if (store.domain === 'grocery') {
    return DEFAULT_COORD;
  }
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
  const hasLiveConfig = config != null && config.base_fee != null && Number.isFinite(Number(config.base_fee));
  const cfg = {
    base_fee: hasLiveConfig ? Math.max(0, Number(config!.base_fee)) : 0,
    included_km: hasLiveConfig ? Math.max(0, Number(config!.included_km ?? 0)) : 0,
    fee_per_km: hasLiveConfig ? Math.max(0, Number(config!.fee_per_km ?? 0)) : 0,
    maximum_fee: config?.maximum_fee != null ? Number(config.maximum_fee) : null,
    gst_percentage: hasLiveConfig ? Math.max(0, Number(config!.gst_percentage ?? 0)) : 0,
    commission_percentage: hasLiveConfig ? Math.max(0, Number(config!.commission_percentage ?? 0)) : 0,
    surge_type: config?.surge_type ? String(config.surge_type).trim() || null : null,
    surge_amount: hasLiveConfig ? Math.max(0, Number(config!.surge_amount ?? 0)) : 0,
    is_surge_active: hasLiveConfig ? Boolean(config!.is_surge_active) : false,
    surge_deduction: config?.surge_deduction === undefined || config?.surge_deduction === null ? true : Boolean(config.surge_deduction),
    extra_stop_fee: Number(config?.extra_stop_fee ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_fee),
    extra_stop_included_km: Number(config?.extra_stop_included_km ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_included_km),
    extra_stop_per_km: Number(config?.extra_stop_per_km ?? config?.fee_per_km ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_per_km),
  };

  if (!stores || stores.length === 0 || !hasLiveConfig) {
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
      feeSubtotal: 0,
      surgeType: cfg.surge_type,
      surgeAmount: cfg.surge_amount,
      isSurgeActive: cfg.is_surge_active,
      surgeDeduction: cfg.surge_deduction,
      customerSurgeFee: 0,
      partnerSurgeBonus: 0,
      commissionPercentage: cfg.commission_percentage,
      commissionAmount: 0,
      deliveryFee: 0,
      gstPercentage: cfg.gst_percentage,
      gstAmount: 0,
      totalDeliveryCharge: 0,
      separateOrdersDeliveryFee: 0,
      multiStoreSavings: 0,
      isPricingReady: hasLiveConfig,
      routeSource: 'haversine_est',
      deliveryTime: '15 mins',
    };
  }

  const isGroceryDomain =
    options?.isGrocery ??
    (stores.some((s) => s.domain === 'grocery') || config?.service_type === 'grocery');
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

  let feeSubtotal = Number((totalBaseFee + extraDistanceFee).toFixed(2));
  if (cfg.maximum_fee != null && Number.isFinite(cfg.maximum_fee)) {
    feeSubtotal = Math.min(cfg.maximum_fee, feeSubtotal);
  }
  feeSubtotal = Number(feeSubtotal.toFixed(2));

  const gstAmount =
    cfg.gst_percentage > 0 ? Number(((feeSubtotal * cfg.gst_percentage) / 100).toFixed(2)) : 0;

  const isSurgeActive = Boolean(cfg.is_surge_active) && cfg.surge_amount > 0;
  const activeSurgeAmount = isSurgeActive ? Number(cfg.surge_amount.toFixed(2)) : 0;
  const customerSurgeFee = isSurgeActive && cfg.surge_deduction ? activeSurgeAmount : 0;
  const partnerSurgeBonus = isSurgeActive ? activeSurgeAmount : 0;

  const commissionAmount =
    cfg.commission_percentage > 0
      ? Number(((feeSubtotal * cfg.commission_percentage) / 100).toFixed(2))
      : 0;

  const deliveryFee = Number((feeSubtotal + customerSurgeFee).toFixed(2));
  const totalDeliveryCharge = Number((deliveryFee + gstAmount).toFixed(2));

  // Compute comparison cost if user placed k separate single-store orders
  let separateOrdersDeliveryFee = 0;
  for (const s of stores) {
    const sc = getStoreCoords(s);
    const singleDist = pairKm(sc.lat, sc.lng, safeUserLat, safeUserLng);
    const singleExtra = Math.max(0, singleDist - cfg.included_km);
    const singleSub = Number((cfg.base_fee + singleExtra * cfg.fee_per_km + customerSurgeFee).toFixed(2));
    separateOrdersDeliveryFee += isGroceryDomain ? Number(singleSub.toFixed(2)) : singleSub;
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
    feeSubtotal,
    surgeType: isSurgeActive ? cfg.surge_type : null,
    surgeAmount: activeSurgeAmount,
    isSurgeActive,
    surgeDeduction: cfg.surge_deduction,
    customerSurgeFee,
    partnerSurgeBonus,
    commissionPercentage: cfg.commission_percentage,
    commissionAmount,
    deliveryFee,
    gstPercentage: cfg.gst_percentage,
    gstAmount,
    totalDeliveryCharge,
    separateOrdersDeliveryFee,
    multiStoreSavings,
    isPricingReady: true,
    routeSource: hasRoadOverride ? 'osrm_road' : 'haversine_est',
    deliveryTime,
  };
}

