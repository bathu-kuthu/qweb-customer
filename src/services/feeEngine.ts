import { supabase } from '../config/supabase';
import { fetchStaticCatalogSnapshot } from './catalogSnapshotService';

export type CanonicalFeeService =
  | 'food'
  | 'grocery'
  | 'bike'
  | 'auto'
  | 'taxi'
  | 'mini_truck'
  | 'truck';

export interface UnifiedFeeRule {
  serviceType: string;
  baseFee: number;
  includedKm: number;
  feePerKm: number;
  gstPercentage: number;
  commissionPercentage: number;
  surgeType: string | null;
  surgeAmount: number;
  isSurgeActive: boolean;
  surgeDeduction: boolean; // true => customer pays; false => Quickora absorbs (partner still receives surgeAmount)
  minimumFee?: number;
  maximumFee?: number | null;
  longPickupChargePerKm?: number;
  cancellationFee?: number;
  isActive: boolean;
  updatedAt?: string;
  sourceTable: 'fee_config' | 'delivery_fee_config' | 'transport_fee_config';
}

export interface UnifiedFeeCalculation {
  distanceKm: number;
  pickupDistanceKm: number;
  baseFee: number;
  includedKm: number;
  extraKm: number;
  extraKmFee: number;
  longPickupCharge: number;
  feeSubtotal: number;       // baseFee + extraKm * feePerKm + longPickupCharge
  gstPercentage: number;
  gstAmount: number;         // roundMoney((feeSubtotal * gstPercentage) / 100)
  surgeType: string | null;
  surgeAmount: number;
  isSurgeActive: boolean;
  surgeDeduction: boolean;
  customerSurgeFee: number;  // (isSurgeActive && surgeDeduction) ? surgeAmount : 0
  partnerSurgeBonus: number; // isSurgeActive ? surgeAmount : 0
  commissionPercentage: number;
  commissionAmount: number;  // roundMoney(((baseFee + extraKmFee) * commissionPercentage) / 100)
  customerTotalFee: number;  // roundMoney(feeSubtotal + gstAmount + customerSurgeFee)
  deliveryFeeLine: number;   // roundMoney(feeSubtotal + customerSurgeFee)
}

/**
 * Consistent 2-decimal money rounding used across all fee & fare calculations.
 */
export function roundMoney(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export class FeeConfigUnavailableError extends Error {
  constructor(serviceType: string) {
    super(`Live pricing config unavailable for "${serviceType}". Please try again.`);
    this.name = 'FeeConfigUnavailableError';
  }
}

const FEE_CACHE_TTL_MS = 10 * 60_000; // 10 min TTL + localStorage persistence (zero always-on Realtime channel)
const FEE_LOCAL_STORAGE_KEY = 'qkr_fee_rules_v1';

interface FeeTableCache {
  rules: UnifiedFeeRule[];
  loadedAt: number;
}

let _feeCache: FeeTableCache | null = null;
let _inFlightFetch: Promise<UnifiedFeeRule[]> | null = null;
const _subscribers = new Set<() => void>();

function readLocalFeeCache(): FeeTableCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FEE_LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FeeTableCache;
    if (
      parsed &&
      Array.isArray(parsed.rules) &&
      parsed.rules.length > 0 &&
      Date.now() - (parsed.loadedAt || 0) < FEE_CACHE_TTL_MS
    ) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeLocalFeeCache(rules: UnifiedFeeRule[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      FEE_LOCAL_STORAGE_KEY,
      JSON.stringify({ rules, loadedAt: Date.now() })
    );
  } catch {
    // Ignore quota errors
  }
}

/**
 * Normalize legacy and UI service names onto canonical search priority lists.
 */
export function getServiceAliasCandidates(serviceType: string): string[] {
  const clean = String(serviceType || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

  switch (clean) {
    case 'food':
      return ['food'];
    case 'grocery':
      return ['grocery'];
    case 'shops':
    case 'retail':
      return ['shops', 'grocery'];
    case 'bike':
    case 'taxi_bike':
    case 'bike_taxi':
      return ['bike', 'taxi_bike'];
    case 'log_bike':
      return ['log_bike', 'bike', 'taxi_bike'];
    case 'auto':
    case 'taxi_auto':
      return ['auto', 'taxi_auto'];
    case 'taxi':
    case 'taxi_car':
    case 'cab':
      return ['taxi', 'taxi_car'];
    case 'mini_truck':
    case 'tata_ace':
    case 'log_mini_auto':
      return ['mini_truck', 'mini truck', 'log_mini_auto'];
    case 'truck':
    case 'pickup':
    case 'log_truck':
      return ['truck', 'log_truck'];
    default:
      return [clean];
  }
}

function normalizeRowName(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
}

function mapFeeConfigRow(row: Record<string, any>): UnifiedFeeRule {
  // Support explicit surge_type/surge_amount/is_surge_active/surge_deduction,
  // while gracefully falling back to legacy rain/demand/festival toggles if present.
  let isSurgeActive = Boolean(row.is_surge_active);
  let surgeType: string | null = row.surge_type ? String(row.surge_type).trim() || null : null;
  let surgeAmount = Number(row.surge_amount ?? 0) || 0;

  if (!isSurgeActive && surgeAmount === 0) {
    const nowMs = Date.now();
    const isNotExpired = (exp: unknown) => !exp || new Date(String(exp)).getTime() > nowMs;
    if (row.rain_surge_enabled && isNotExpired(row.rain_surge_expires_at) && Number(row.rain_surge_amount ?? 0) > 0) {
      isSurgeActive = true;
      surgeType = 'rain';
      surgeAmount = Number(row.rain_surge_amount);
    } else if (row.demand_surge_enabled && isNotExpired(row.demand_surge_expires_at) && Number(row.demand_surge_amount ?? 0) > 0) {
      isSurgeActive = true;
      surgeType = 'demand';
      surgeAmount = Number(row.demand_surge_amount);
    } else if (row.festival_surge_enabled && Number(row.festival_surge_amount ?? 0) > 0) {
      isSurgeActive = true;
      surgeType = 'festival';
      surgeAmount = Number(row.festival_surge_amount);
    }
  }

  return {
    serviceType: normalizeRowName(row.service_type),
    baseFee: Math.max(0, Number(row.base_fee ?? 0)),
    includedKm: Math.max(0, Number(row.included_km ?? 0)),
    feePerKm: Math.max(0, Number(row.fee_per_km ?? 0)),
    gstPercentage: Math.max(0, Number(row.gst_percentage ?? 0)),
    commissionPercentage: Math.max(0, Number(row.commission_percentage ?? 0)),
    surgeType,
    surgeAmount: Math.max(0, surgeAmount),
    isSurgeActive,
    surgeDeduction: row.surge_deduction === undefined || row.surge_deduction === null ? true : Boolean(row.surge_deduction),
    minimumFee: row.minimum_fee != null ? Number(row.minimum_fee) : undefined,
    maximumFee: row.maximum_fee != null ? Number(row.maximum_fee) : null,
    longPickupChargePerKm: Number(row.long_pickup_charge_per_km ?? 0),
    cancellationFee: Number(row.cancellation_fee ?? 0),
    isActive: row.is_active !== false,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    sourceTable: 'fee_config',
  };
}

function mapDeliveryConfigRow(row: Record<string, any>): UnifiedFeeRule {
  return {
    serviceType: normalizeRowName(row.service_type),
    baseFee: Math.max(0, Number(row.base_fee ?? 0)),
    includedKm: Math.max(0, Number(row.included_km ?? 0)),
    feePerKm: Math.max(0, Number(row.fee_per_km ?? 0)),
    gstPercentage: Math.max(0, Number(row.gst_percentage ?? 0)),
    commissionPercentage: Math.max(0, Number(row.commission_percentage ?? 0)),
    surgeType: row.surge_type ? String(row.surge_type).trim() || null : null,
    surgeAmount: Math.max(0, Number(row.surge_amount ?? 0)),
    isSurgeActive: Boolean(row.is_surge_active),
    surgeDeduction: row.surge_deduction === undefined || row.surge_deduction === null ? true : Boolean(row.surge_deduction),
    minimumFee: row.minimum_fee != null ? Number(row.minimum_fee) : undefined,
    maximumFee: row.maximum_fee != null ? Number(row.maximum_fee) : null,
    isActive: row.is_active !== false,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    sourceTable: 'delivery_fee_config',
  };
}

function mapTransportConfigRow(row: Record<string, any>): UnifiedFeeRule {
  return {
    serviceType: normalizeRowName(row.vehicle_type),
    baseFee: Math.max(0, Number(row.base_fee ?? 0)),
    includedKm: Math.max(0, Number(row.included_km ?? 0)),
    feePerKm: Math.max(0, Number(row.fee_per_km ?? 0)),
    gstPercentage: Math.max(0, Number(row.gst_percentage ?? 0)),
    commissionPercentage: Math.max(0, Number(row.commission_percentage ?? 0)),
    surgeType: row.surge_type ? String(row.surge_type).trim() || null : null,
    surgeAmount: Math.max(0, Number(row.surge_amount ?? 0)),
    isSurgeActive: Boolean(row.is_surge_active),
    surgeDeduction: row.surge_deduction === undefined || row.surge_deduction === null ? true : Boolean(row.surge_deduction),
    minimumFee: row.minimum_fare != null ? Number(row.minimum_fare) : undefined,
    longPickupChargePerKm: Number(row.long_pickup_charge_per_km ?? 0),
    cancellationFee: Number(row.cancellation_fee ?? 0),
    isActive: row.is_active !== false,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    sourceTable: 'transport_fee_config',
  };
}

export function invalidateUnifiedFeeCache(): void {
  _feeCache = null;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(FEE_LOCAL_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  _subscribers.forEach((cb) => {
    try {
      cb();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeFeeConfigUpdates(listener: () => void): () => void {
  _subscribers.add(listener);
  return () => {
    _subscribers.delete(listener);
  };
}

/**
 * Fetch all active pricing rules from live Supabase tables (or static CDN snapshot when configured):
 * Priority 1: public.fee_config (single authoritative source of truth)
 * Priority 2: public.delivery_fee_config + public.transport_fee_config (only if fee_config is incomplete)
 * Cached for 10 minutes in memory + localStorage; zero always-on Realtime WebSockets.
 */
export async function fetchLiveFeeRules(forceRefresh = false): Promise<UnifiedFeeRule[]> {
  if (!forceRefresh && _feeCache && Date.now() - _feeCache.loadedAt < FEE_CACHE_TTL_MS) {
    return _feeCache.rules;
  }

  if (!forceRefresh) {
    const persisted = readLocalFeeCache();
    if (persisted) {
      _feeCache = persisted;
      return persisted.rules;
    }
  }

  if (!forceRefresh && _inFlightFetch) {
    return _inFlightFetch;
  }

  const promise = (async () => {
    // Optional ₹0-egress static CDN snapshot check
    if (!forceRefresh) {
      const cdnSnap = await fetchStaticCatalogSnapshot(false);
      if (cdnSnap && Array.isArray(cdnSnap.feeConfig) && cdnSnap.feeConfig.length > 0) {
        const mappedFromCdn = cdnSnap.feeConfig
          .map((row: Record<string, any>) => mapFeeConfigRow(row))
          .filter((r) => Boolean(r.serviceType));
        if (mappedFromCdn.length > 0) {
          _feeCache = { rules: mappedFromCdn, loadedAt: Date.now() };
          writeLocalFeeCache(mappedFromCdn);
          return mappedFromCdn;
        }
      }
    }

    const FEE_CONFIG_COLS =
      'service_type, base_fee, included_km, fee_per_km, gst_percentage, commission_percentage, surge_type, surge_amount, is_surge_active, surge_deduction, is_active, updated_at';

    let feeRes = await supabase
      .from('fee_config')
      .select(FEE_CONFIG_COLS)
      .eq('is_active', true);

    if (feeRes.error && /column .* does not exist/i.test(feeRes.error.message || '')) {
      feeRes = await supabase.from('fee_config').select('*').eq('is_active', true);
    }

    const combined: UnifiedFeeRule[] = [];
    const seenKeys = new Set<string>();

    if (!feeRes.error && Array.isArray(feeRes.data)) {
      for (const row of feeRes.data) {
        const mapped = mapFeeConfigRow(row);
        if (mapped.serviceType && !seenKeys.has(`fee:${mapped.serviceType}`)) {
          seenKeys.add(`fee:${mapped.serviceType}`);
          combined.push(mapped);
        }
      }
    }

    // Only hit legacy runtime tables if authoritative fee_config did not supply all canonical services
    const requiredCore = ['food', 'grocery', 'bike', 'auto', 'taxi', 'mini_truck', 'truck'];
    const missingAnyCore = requiredCore.some((svc) => !seenKeys.has(`fee:${svc}`));

    if (missingAnyCore) {
      const [deliveryRes, transportRes] = await Promise.all([
        supabase
          .from('delivery_fee_config')
          .select('service_type, base_fee, included_km, fee_per_km, gst_percentage, commission_percentage, surge_type, surge_amount, is_surge_active, surge_deduction, minimum_fee, maximum_fee, is_active, updated_at')
          .eq('is_active', true),
        supabase
          .from('transport_fee_config')
          .select('vehicle_type, base_fee, included_km, fee_per_km, gst_percentage, commission_percentage, surge_type, surge_amount, is_surge_active, surge_deduction, minimum_fare, long_pickup_charge_per_km, cancellation_fee, is_active, updated_at')
          .eq('is_active', true),
      ]);

      if (!deliveryRes.error && Array.isArray(deliveryRes.data)) {
        for (const row of deliveryRes.data) {
          const mapped = mapDeliveryConfigRow(row);
          if (mapped.serviceType && !seenKeys.has(`fee:${mapped.serviceType}`)) {
            combined.push(mapped);
          }
        }
      }

      if (!transportRes.error && Array.isArray(transportRes.data)) {
        for (const row of transportRes.data) {
          const mapped = mapTransportConfigRow(row);
          if (mapped.serviceType && !seenKeys.has(`fee:${mapped.serviceType}`)) {
            combined.push(mapped);
          }
        }
      }
    }

    if (combined.length > 0) {
      _feeCache = { rules: combined, loadedAt: Date.now() };
      writeLocalFeeCache(combined);
      return combined;
    }

    if (_feeCache && _feeCache.rules.length > 0) {
      return _feeCache.rules;
    }

    throw new FeeConfigUnavailableError('all');
  })();

  _inFlightFetch = promise;
  try {
    return await promise;
  } finally {
    if (_inFlightFetch === promise) {
      _inFlightFetch = null;
    }
  }
}

export async function getLiveFeeRuleForService(
  serviceType: string,
  forceRefresh = false
): Promise<UnifiedFeeRule> {
  const rules = await fetchLiveFeeRules(forceRefresh);
  const candidates = getServiceAliasCandidates(serviceType);

  // First check fee_config entries in candidate priority order
  for (const key of candidates) {
    const match = rules.find((r) => r.sourceTable === 'fee_config' && r.serviceType === key);
    if (match) return match;
  }

  // Fallback to synced runtime tables for that candidate
  for (const key of candidates) {
    const match = rules.find((r) => r.serviceType === key);
    if (match) return match;
  }

  // Transitional live-DB fallback only while public.fee_config has zero rows before SQL migration runs
  if (candidates.includes('food') && !rules.some((r) => r.sourceTable === 'fee_config')) {
    const groceryLegacy = rules.find((r) => r.serviceType === 'grocery');
    if (groceryLegacy) {
      return { ...groceryLegacy, serviceType: 'food' };
    }
  }

  throw new FeeConfigUnavailableError(serviceType);
}

/**
 * Single authoritative pure fare calculation function (used by both preview & booking).
 * All money values are rounded consistently via roundMoney().
 *
 *   extraKm          = max(0, distanceKm - includedKm)
 *   extraKmFee       = roundMoney(extraKm * feePerKm)
 *   longPickupCharge = roundMoney(pickupDistanceKm * longPickupChargePerKm)
 *   feeSubtotal      = roundMoney(baseFee + extraKmFee + longPickupCharge)
 *   gstAmount        = roundMoney((feeSubtotal * gstPercentage) / 100)
 *   customerSurgeFee = (isSurgeActive && surgeDeduction) ? surgeAmount : 0
 *   partnerSurgeBonus= isSurgeActive ? surgeAmount : 0
 *   commissionAmount = roundMoney(((baseFee + extraKmFee) * commissionPercentage) / 100)
 *   customerTotalFee = roundMoney(feeSubtotal + gstAmount + customerSurgeFee)
 */
export function computeFare(
  rule: UnifiedFeeRule,
  distanceKm: number,
  pickupDistanceKm = 0
): UnifiedFeeCalculation {
  const safeDist = Number.isFinite(distanceKm) ? Math.max(0, roundMoney(distanceKm)) : 0;
  const safePickupDist = Number.isFinite(pickupDistanceKm)
    ? Math.max(0, roundMoney(pickupDistanceKm))
    : 0;

  const baseFee = roundMoney(Math.max(0, Number(rule.baseFee) || 0));
  const includedKm = Math.max(0, Number(rule.includedKm) || 0);
  const feePerKm = Math.max(0, Number(rule.feePerKm) || 0);
  const longPickupRate = Math.max(0, Number(rule.longPickupChargePerKm) || 0);
  const gstPercentage = Math.max(0, Number(rule.gstPercentage) || 0);
  const commissionPercentage = Math.max(0, Number(rule.commissionPercentage) || 0);

  const extraKm = Number(Math.max(0, safeDist - includedKm).toFixed(2));
  const extraKmFee = roundMoney(extraKm * feePerKm);
  const longPickupCharge = roundMoney(safePickupDist * longPickupRate);
  const basePlusDistance = roundMoney(baseFee + extraKmFee);
  let feeSubtotal = roundMoney(basePlusDistance + longPickupCharge);

  if (rule.maximumFee != null && Number.isFinite(rule.maximumFee)) {
    feeSubtotal = Math.min(feeSubtotal, roundMoney(rule.maximumFee));
  }

  const gstAmount = gstPercentage > 0 ? roundMoney((feeSubtotal * gstPercentage) / 100) : 0;

  const isSurgeActive = Boolean(rule.isSurgeActive) && Number(rule.surgeAmount) > 0;
  const surgeAmount = isSurgeActive ? roundMoney(Math.max(0, Number(rule.surgeAmount) || 0)) : 0;
  const surgeDeduction = Boolean(rule.surgeDeduction);

  const customerSurgeFee = isSurgeActive && surgeDeduction ? surgeAmount : 0;
  const partnerSurgeBonus = isSurgeActive ? surgeAmount : 0;

  const commissionAmount =
    commissionPercentage > 0 ? roundMoney((basePlusDistance * commissionPercentage) / 100) : 0;

  const deliveryFeeLine = roundMoney(feeSubtotal + customerSurgeFee);
  const customerTotalFee = roundMoney(deliveryFeeLine + gstAmount);

  return {
    distanceKm: safeDist,
    pickupDistanceKm: safePickupDist,
    baseFee,
    includedKm,
    extraKm,
    extraKmFee,
    longPickupCharge,
    feeSubtotal,
    gstPercentage,
    gstAmount,
    surgeType: isSurgeActive ? rule.surgeType : null,
    surgeAmount,
    isSurgeActive,
    surgeDeduction,
    customerSurgeFee,
    partnerSurgeBonus,
    commissionPercentage,
    commissionAmount,
    customerTotalFee,
    deliveryFeeLine,
  };
}

// Backwards-compatible alias used by Food/Grocery checkout services
export const computeUnifiedFee = computeFare;

export function formatSurgeLabel(surgeType: string | null | undefined): string {
  const clean = String(surgeType || '').trim();
  if (!clean) return 'Surge fee';
  const title = clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
  return title.includes('surge') ? title : `${title} Surge`;
}
