import { supabase } from '../config/supabase';
import { Ride, Vehicle, LocationPoint, TransportFeeConfig, FareBreakdown } from '../types';
import {
  computeFare as computeUnifiedFare,
  fetchLiveFeeRules,
  FeeConfigUnavailableError,
  getServiceAliasCandidates,
  roundMoney,
} from './feeEngine';

import { FALLBACK_POIS, DEFAULT_PUNJAI_PULIYAMPATTI, fetchLocalPois, useLocalPois, filterPois, getClosestPoi } from './poiService';

// ── Fallback POIs & Live Supabase POI Loader (74+ Locations) ──
export const LOCAL_POIS = FALLBACK_POIS;
export { DEFAULT_PUNJAI_PULIYAMPATTI };
export const fetchPoisFromSupabase = fetchLocalPois;
export { useLocalPois, filterPois, getClosestPoi };

// Pricing rates are fetched strictly from live Supabase `fee_config` (via feeEngine) — zero mock fallback rates.

export type VehicleId = 'taxi_bike' | 'taxi_auto' | 'taxi_car' | 'log_mini_auto' | 'log_truck';

export const VEHICLE_FALLBACK_IMAGE =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='68' height='48' viewBox='0 0 68 48' fill='none'><rect x='2' y='2' width='64' height='44' rx='12' fill='%23FBF0FD' stroke='%23E9D5FF' stroke-width='2'/><path d='M16 30h36M22 24l6-8h13l6 8M23 32a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm22 0a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z' stroke='%239E00B5' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/></svg>";

// Single source of truth vehicle config map (exact public/assets/3d/ filenames)
export const VEHICLE_CONFIG_MAP: Record<VehicleId, Vehicle> = {
  taxi_bike: {
    id: 'taxi_bike',
    name: 'Bike',
    nameTa: 'பைக்',
    category: 'taxi',
    capacity: '1 Person',
    etaMins: 3,
    baseFee: 0,
    includedKm: 0,
    perKmRate: 0,
    icon: '🏍️',
    image: '/assets/3d/Bike.png',
    badge: 'FASTEST',
    description: 'Quick single passenger ride for everyday trips',
    descriptionTa: 'அதிவேக தனிநபர் பயணம்',
  },
  taxi_auto: {
    id: 'taxi_auto',
    name: 'Auto',
    nameTa: 'ஆட்டோ',
    category: 'taxi',
    capacity: '3 Persons',
    etaMins: 5,
    baseFee: 0,
    includedKm: 0,
    perKmRate: 0,
    icon: '🛺',
    image: '/assets/3d/Auto.png',
    badge: 'POPULAR',
    description: 'Comfortable & economical 3-seater auto ride',
    descriptionTa: 'வசதியான 3 நபர் ஆட்டோ பயணம்',
  },
  taxi_car: {
    id: 'taxi_car',
    name: 'Cab',
    nameTa: 'கேப்',
    category: 'taxi',
    capacity: '4 Persons (AC)',
    etaMins: 8,
    baseFee: 0,
    includedKm: 0,
    perKmRate: 0,
    icon: '🚕',
    image: '/assets/3d/Cab.png',
    badge: 'AC',
    description: 'Air-conditioned sedan / hatchback ride with full comfort',
    descriptionTa: 'குளிர்சாதன வசதியுடன் சொகுசு கார் பயணம்',
  },
  log_mini_auto: {
    id: 'log_mini_auto',
    name: 'Tata Ace',
    nameTa: 'டாடா ஏஸ்',
    category: 'logistics',
    capacity: 'Up to 750 kg',
    etaMins: 12,
    baseFee: 0,
    includedKm: 0,
    perKmRate: 0,
    icon: '🛻',
    image: '/assets/3d/Mini_truck.png',
    badge: 'CARGO',
    description: 'Ideal for medium cargo, home shifting & agricultural goods',
    descriptionTa: '750 கிலோ வரை சரக்கு மற்றும் பொருட்கள் கொண்டுசெல்ல',
  },
  log_truck: {
    id: 'log_truck',
    name: 'Pickup',
    nameTa: 'பிக்-அப்',
    category: 'logistics',
    capacity: 'Up to 1500 kg',
    etaMins: 15,
    baseFee: 0,
    includedKm: 0,
    perKmRate: 0,
    icon: '🚛',
    image: '/assets/3d/Truck.png',
    badge: 'CARGO',
    description: 'Heavy logistics vehicle for large commercial and industrial haulage',
    descriptionTa: '1500 கிலோ வரை கனரக சரக்கு வாகனம்',
  },
};

export const ALL_VEHICLES: Vehicle[] = [
  VEHICLE_CONFIG_MAP.taxi_bike,
  VEHICLE_CONFIG_MAP.taxi_auto,
  VEHICLE_CONFIG_MAP.taxi_car,
  VEHICLE_CONFIG_MAP.log_mini_auto,
  VEHICLE_CONFIG_MAP.log_truck,
];

// Alias for backwards compatibility
export const VEHICLES = ALL_VEHICLES;

// ── Fee Engine & Calculation Service ──
let _cachedTransportConfigs: TransportFeeConfig[] | null = null;
let _lastTransportFetch = 0;

export const FeeConfigService = {
  async getAllTransportConfigs(forceRefresh = false, strict = false): Promise<TransportFeeConfig[]> {
    const now = Date.now();
    if (!forceRefresh && !strict && _cachedTransportConfigs && now - _lastTransportFetch < 30000) {
      return _cachedTransportConfigs;
    }
    const rules = await fetchLiveFeeRules(forceRefresh || strict);
    const vehicleIds = ALL_VEHICLES.map((v) => v.id);
    const mapped: TransportFeeConfig[] = [];

    for (const vid of vehicleIds) {
      const candidates = getServiceAliasCandidates(vid);
      const matched =
        candidates
          .map((c) => rules.find((r) => r.sourceTable === 'fee_config' && r.serviceType === c))
          .find(Boolean) ||
        candidates
          .map((c) => rules.find((r) => r.serviceType === c))
          .find(Boolean);

      if (matched) {
        mapped.push({
          id: `${matched.sourceTable}:${vid}`,
          vehicle_type: vid,
          base_fee: matched.baseFee,
          included_km: matched.includedKm,
          fee_per_km: matched.feePerKm,
          minimum_fare: matched.minimumFee ?? matched.baseFee,
          long_pickup_charge_per_km: matched.longPickupChargePerKm ?? 0,
          waiting_charge_per_minute: 0,
          cancellation_fee: matched.cancellationFee ?? 0,
          gst_percentage: matched.gstPercentage,
          commission_percentage: matched.commissionPercentage,
          surge_type: matched.surgeType,
          surge_amount: matched.surgeAmount,
          is_surge_active: matched.isSurgeActive,
          surge_deduction: matched.surgeDeduction,
          is_active: matched.isActive,
        });
      }
    }

    if (mapped.length > 0) {
      _cachedTransportConfigs = mapped;
      _lastTransportFetch = Date.now();
      return mapped;
    }

    if (_cachedTransportConfigs && _cachedTransportConfigs.length > 0) {
      return _cachedTransportConfigs;
    }
    throw new FeeConfigUnavailableError('transport');
  },

  async getTransportConfig(vehicleType: string, strict = false): Promise<TransportFeeConfig> {
    const configs = await this.getAllTransportConfigs(strict, strict);
    const candidates = getServiceAliasCandidates(vehicleType);
    const match = configs.find((c) => c.vehicle_type === vehicleType || candidates.includes(c.vehicle_type));
    if (match) return match;
    throw new FeeConfigUnavailableError(vehicleType);
  },

  getSyncConfig(vehicleType: string): TransportFeeConfig | undefined {
    if (_cachedTransportConfigs) {
      const candidates = getServiceAliasCandidates(vehicleType);
      return _cachedTransportConfigs.find(
        (c) => c.vehicle_type === vehicleType || candidates.includes(c.vehicle_type)
      );
    }
    return undefined;
  },

  computeFare(config: TransportFeeConfig, distanceKm: number, pickupDistanceKm = 0): FareBreakdown & { total: number; dur: number } {
    const calc = computeUnifiedFare(
      {
        serviceType: config.vehicle_type,
        baseFee: Number(config.base_fee) || 0,
        includedKm: Number(config.included_km) || 0,
        feePerKm: Number(config.fee_per_km) || 0,
        longPickupChargePerKm: Number(config.long_pickup_charge_per_km) || 0,
        gstPercentage: Number(config.gst_percentage) || 0,
        commissionPercentage: Number(config.commission_percentage) || 0,
        surgeType: config.surge_type ?? null,
        surgeAmount: Number(config.surge_amount) || 0,
        isSurgeActive: Boolean(config.is_surge_active),
        surgeDeduction:
          config.surge_deduction === undefined || config.surge_deduction === null
            ? true
            : Boolean(config.surge_deduction),
        isActive: config.is_active !== false,
        sourceTable: 'fee_config',
      },
      distanceKm,
      pickupDistanceKm
    );

    return {
      total: calc.customerTotalFee,
      base: calc.baseFee,
      extra: calc.extraKmFee,
      rate: roundMoney(Number(config.fee_per_km) || 0),
      dur: Math.max(2, Math.round(calc.distanceKm * 2.5)),
      included_km: calc.includedKm,
      extra_km_charge: calc.extraKmFee,
      long_pickup_charge: calc.longPickupCharge,
      subtotal: calc.feeSubtotal,
      gst_percentage: calc.gstPercentage,
      gst_amount: calc.gstAmount,
      cancellation_fee: roundMoney(Number(config.cancellation_fee) || 0),
      surge_charges: calc.customerSurgeFee,
      surge_type: calc.surgeType,
      surge_amount: calc.surgeAmount,
      is_surge_active: calc.isSurgeActive,
      surge_deduction: calc.surgeDeduction,
      customer_surge_fee: calc.customerSurgeFee,
      partner_surge_bonus: calc.partnerSurgeBonus,
      commission_percentage: calc.commissionPercentage,
      commission_amount: calc.commissionAmount,
    };
  }
};

// ── Great-Circle Haversine Distance (with 1.35x road curvature factor) ──
export function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return parseFloat((R * c * 1.4).toFixed(2));
}

// ── OSRM Routable Road Navigation API with 5-minute TTL Cache & In-Flight Deduplication ──
export interface RouteResult {
  distanceKm: number;
  durationMin: number;
  coords: [number, number][];
}

const ROUTE_CACHE_TTL_MS = 5 * 60 * 1000;
const _routeCache = new Map<string, { value: RouteResult; expiresAt: number }>();
const _inFlightRoutes = new Map<string, Promise<RouteResult | null>>();

export async function getRoute(oLat: number, oLng: number, dLat: number, dLng: number): Promise<RouteResult | null> {
  const routeKey = `${oLat.toFixed(5)},${oLng.toFixed(5)}->${dLat.toFixed(5)},${dLng.toFixed(5)}`;
  const cached = _routeCache.get(routeKey);
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.value;
  }

  const existing = _inFlightRoutes.get(routeKey);
  if (existing) {
    return existing;
  }

  const routePromise = (async (): Promise<RouteResult | null> => {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${oLng},${oLat};${dLng},${dLat}?overview=full&geometries=geojson`,
        { signal: controller.signal }
      );
      clearTimeout(tid);
      if (!res.ok) return null;
      const json = await res.json();
      if (json.code !== 'Ok' || !Array.isArray(json.routes) || json.routes.length === 0) return null;
      const route = json.routes[0];
      if (!route.geometry || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2) return null;
      const coords: [number, number][] = route.geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng]);

      const wpPickup = json.waypoints?.[0];
      const wpDrop = json.waypoints?.[1];

      const rawPickupAccessMeters = wpPickup?.distance != null ? Number(wpPickup.distance) : 0;
      const rawDropAccessMeters = wpDrop?.distance != null ? Number(wpDrop.distance) : 0;
      const roadDistanceMeters = Number(route.distance);

      // 10-meter access distance normalization rule from Android
      const pickupAccessMeters = rawPickupAccessMeters > 10 ? rawPickupAccessMeters : 0;
      const dropAccessMeters = rawDropAccessMeters > 10 ? rawDropAccessMeters : 0;
      const distanceKm = parseFloat(((pickupAccessMeters + roadDistanceMeters + dropAccessMeters) / 1000).toFixed(2));
      const durationMin = Math.max(1, Math.round(route.duration / 60));
      const result: RouteResult = {
        distanceKm,
        durationMin,
        coords,
      };
      if (_routeCache.size >= 100) {
        const firstKey = _routeCache.keys().next().value;
        if (firstKey !== undefined) _routeCache.delete(firstKey);
      }
      _routeCache.set(routeKey, { value: result, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
      return result;
    } catch {
      clearTimeout(tid);
      return null;
    }
  })();

  _inFlightRoutes.set(routeKey, routePromise);
  try {
    return await routePromise;
  } finally {
    _inFlightRoutes.delete(routeKey);
  }
}

// ── Unified calculateFare Function ──
export function calculateFare(vehicle: Vehicle, distKm: number): {
  base: number;
  extraDistKm: number;
  extraCharge: number;
  total: number;
} {
  const cfg = FeeConfigService.getSyncConfig(vehicle.id);
  if (!cfg) {
    throw new FeeConfigUnavailableError(vehicle.id);
  }
  const details = FeeConfigService.computeFare(cfg, distKm, 0);
  return {
    base: details.base,
    extraDistKm: Math.max(0, distKm - details.included_km),
    extraCharge: details.extra,
    total: details.total,
  };
}

// ── Standard Cancellation Reasons from Android source of truth ──
export const CANCEL_REASONS = [
  "Wrong pickup/drop location",
  "Driver is not reachable",
  "Driver asked for extra amount",
  "Driver denied to go to destination",
  "Driver is taking too long to arrive",
  "Found another ride",
  "My plan changed",
  "Vehicle condition is poor",
  "Driver behavior was inappropriate",
  "Other reason"
];

// ── Production Ride Service ──
const _inFlightRideRequests = new Map<string, Promise<Ride>>();

async function resolveCurrentUserId(explicitUserId?: string): Promise<string | null> {
  if (explicitUserId && explicitUserId.trim()) {
    return explicitUserId.trim();
  }
  try {
    const { data } = await supabase.auth.getUser();
    return data?.user?.id || null;
  } catch {
    return null;
  }
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

const ACTIVE_RIDE_CACHE_PREFIX = '@quickora_active_ride_';
const ACTIVE_RIDE_STATUSES = ['pending', 'accepted', 'picked_up', 'on_ride', 'payment_pending'] as const;

export function getCachedActiveRide(userId?: string | null): Ride | null {
  if (!userId || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${ACTIVE_RIDE_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Ride;
    if (!parsed?.id || parsed.user_id !== userId) return null;
    if (!ACTIVE_RIDE_STATUSES.includes(parsed.status as any)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedActiveRide(userId: string, ride: Ride): void {
  if (!userId || !ride?.id || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${ACTIVE_RIDE_CACHE_PREFIX}${userId}`, JSON.stringify(ride));
  } catch {
    // ignore storage quota errors
  }
}

export function clearCachedActiveRide(userId?: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (userId) {
      window.localStorage.removeItem(`${ACTIVE_RIDE_CACHE_PREFIX}${userId}`);
    } else {
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith(ACTIVE_RIDE_CACHE_PREFIX)) {
          window.localStorage.removeItem(key);
        }
      }
    }
  } catch {
    // ignore
  }
}

export const RideService = {
  /**
   * Generates a 4-digit OTP strictly using CSPRNG with rejection sampling (no Math.random fallback).
   */
  generateOTP(): string {
    if (typeof window === 'undefined' || !window.crypto?.getRandomValues) {
      throw new Error('Secure random generator unavailable for OTP generation.');
    }
    const range = 9000;
    const maxValid = Math.floor(0x100000000 / range) * range;
    const arr = new Uint32Array(1);
    let rand = 0;
    do {
      window.crypto.getRandomValues(arr);
      rand = arr[0];
    } while (rand >= maxValid);
    return String((rand % range) + 1000);
  },

  clearCachedOtp(rideId?: string): void {
    if (!rideId || typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.removeItem(`@ride_otp_${rideId}`);
    } catch { }
  },

  async computeAuthoritativeFare(
    vehicleId: string,
    pickup: LocationPoint,
    drop: LocationPoint,
    strictConfig = true
  ) {
    const cfg = await FeeConfigService.getTransportConfig(vehicleId, strictConfig);
    const routeInfo = await getRoute(
      pickup.latitude,
      pickup.longitude,
      drop.latitude,
      drop.longitude
    );
    const isRouteVerified = Boolean(routeInfo && Number.isFinite(routeInfo.distanceKm) && routeInfo.distanceKm >= 0);
    const distanceKm = isRouteVerified
      ? routeInfo!.distanceKm
      : calculateDistanceKm(pickup.latitude, pickup.longitude, drop.latitude, drop.longitude);
    const fareCalc = FeeConfigService.computeFare(cfg, distanceKm, 0);
    return {
      cfg,
      routeInfo,
      isRouteVerified,
      distanceKm,
      fareCalc,
    };
  },

  async createRide(payload: {
    userId: string;
    vehicleId: string;
    pickup: LocationPoint;
    drop: LocationPoint;
    distanceKm: number;
    fare?: number;
    senderPhone?: string;
    receiverPhone?: string;
    details?: string;
  }): Promise<Ride> {
    if (!payload.userId) {
      throw new Error('Authentication required to book a ride.');
    }
    if (
      !isValidCoord(payload.pickup?.latitude, payload.pickup?.longitude) ||
      !isValidCoord(payload.drop?.latitude, payload.drop?.longitude)
    ) {
      throw new Error('Valid pickup and drop coordinates are required.');
    }

    const reqKey = `${payload.userId}_${payload.vehicleId}_${payload.pickup.name}_${payload.drop.name}`;
    if (_inFlightRideRequests.has(reqKey)) {
      return _inFlightRideRequests.get(reqKey)!;
    }

    const executionPromise = (async () => {
      // 1. Fail-closed collision & duplicate guard: check for active in-progress ride
      const { data: existingActive, error: activeCheckError } = await supabase
        .from('rides')
        .select('*')
        .eq('user_id', payload.userId)
        .in('status', ['pending', 'accepted', 'picked_up', 'on_ride'])
        .order('created_at', { ascending: false })
        .limit(1);

      if (activeCheckError) {
        throw new Error('Unable to verify active ride status. Please try again.');
      }

      if (existingActive && existingActive.length > 0) {
        const active = existingActive[0];
        const ageMs = Date.now() - new Date(active.created_at).getTime();

        const pLat = active.pickup_location?.latitude;
        const pLng = active.pickup_location?.longitude;
        const dLat = active.drop_location?.latitude;
        const dLng = active.drop_location?.longitude;
        const isSameCoords =
          pLat != null &&
          pLng != null &&
          dLat != null &&
          dLng != null &&
          calculateDistanceKm(Number(pLat), Number(pLng), payload.pickup.latitude, payload.pickup.longitude) < 0.05 &&
          calculateDistanceKm(Number(dLat), Number(dLng), payload.drop.latitude, payload.drop.longitude) < 0.05;
        const isSameAddress =
          active.pickup_address === payload.pickup.address &&
          active.drop_address === payload.drop.address;

        // Idempotently absorb pending ride created within last 45s for same route
        if (
          active.status === 'pending' &&
          ageMs < 45000 &&
          (isSameCoords || isSameAddress)
        ) {
          return active as Ride;
        }

        if (['accepted', 'picked_up', 'on_ride'].includes(active.status)) {
          throw new Error('You already have an active ride in progress.');
        }
      }

      // 2. Authoritative fee calculation using shared computeFare & exact coordinates
      const {
        distanceKm: verifiedDistanceKm,
        fareCalc,
      } = await this.computeAuthoritativeFare(
        payload.vehicleId,
        payload.pickup,
        payload.drop,
        true
      );

      const randomHex =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
          : Array.from(crypto.getRandomValues(new Uint8Array(4)))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
      const reqId = `req_${Date.now()}_${randomHex}`;
      const otp = this.generateOTP();

      const isTaxi = payload.vehicleId.startsWith('taxi_');
      const sanitize10 = (p?: string | null) => {
        if (!p) return null;
        const digits = p.replace(/\D/g, '').slice(-10);
        return digits.length === 10 ? digits : null;
      };

      const coreInsertRecord = {
        user_id: payload.userId,
        service_type: payload.vehicleId,
        pickup_location: payload.pickup,
        drop_location: payload.drop,
        pickup_address: payload.pickup.address,
        drop_address: payload.drop.address,
        distance_km: verifiedDistanceKm,
        fare: fareCalc.total,
        base_fare: fareCalc.base,
        distance_fare: fareCalc.extra,
        status: 'pending',
        details: '[REQ:' + reqId + '] ' + (payload.details || ''),
        otp_code: otp,
        sender_phone: isTaxi ? null : sanitize10(payload.senderPhone),
        receiver_phone: isTaxi ? null : sanitize10(payload.receiverPhone),
      };

      const insertWithSnapshot = {
        ...coreInsertRecord,
        gst: fareCalc.gst_amount,
        surge_type: fareCalc.surge_type ?? null,
        surge_amount: fareCalc.surge_amount ?? 0,
        surge_deducted: Boolean(fareCalc.is_surge_active && fareCalc.surge_deduction),
        partner_surge_bonus: fareCalc.partner_surge_bonus ?? 0,
        commission_percentage: fareCalc.commission_percentage ?? 0,
        commission_amount: fareCalc.commission_amount ?? 0,
      };

      let { data, error } = await supabase
        .from('rides')
        .insert([insertWithSnapshot])
        .select('*')
        .single();

      if (error && (((error as any).code === '42703') || ((error as any).code === 'PGRST204') || String(error.message || '').includes('column'))) {
        ({ data, error } = await supabase
          .from('rides')
          .insert([coreInsertRecord])
          .select('*')
          .single());
      }

      if (error) {
        if (import.meta.env.DEV) {
          console.warn('[RideService] Ride booking DB notice:', error);
        }
        throw new Error('Unable to book your ride right now. Please try again.');
      }

      const ride = data as Ride;

      // Non-blocking: trigger FCM HTTP v1 push notification to matching online QPartner drivers
      void supabase.functions
        .invoke('notify-driver', {
          body: { type: 'INSERT', table: 'rides', record: ride },
        })
        .catch(() => {});

      // Cache OTP & active ride snapshot locally in case RLS masks it or tab reloads
      setCachedActiveRide(payload.userId, ride);
      try {
        if (typeof window !== 'undefined' && window.localStorage && otp) {
          window.localStorage.setItem(`@ride_otp_${ride.id}`, otp);
        }
      } catch { }

      return ride;
    })();

    _inFlightRideRequests.set(reqKey, executionPromise);
    executionPromise.finally(() => {
      setTimeout(() => {
        _inFlightRideRequests.delete(reqKey);
      }, 4000);
    });

    return executionPromise;
  },

  async getActiveRide(userId: string): Promise<Ride | null> {
    const { data, error } = await supabase
      .from('rides')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['pending', 'accepted', 'picked_up', 'on_ride', 'payment_pending'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      clearCachedActiveRide(userId);
      return null;
    }
    const ride = data as Ride;

    // If driver is assigned, fetch driver profile from users table
    if (ride.driver_id) {
      try {
        const { data: driverData } = await supabase
          .from('users')
          .select('id, name, phone, avatar, vehicle_type, vehicle_number, rating, driver_rating, current_lat, current_lng')
          .eq('id', ride.driver_id)
          .maybeSingle();
        if (driverData) {
          ride.driver_name = driverData.name || 'Quickora Partner';
          ride.driver_phone = driverData.phone || undefined;
          ride.driver_avatar = (driverData as any).avatar || null;
          ride.driver_vehicle_type = driverData.vehicle_type || null;
          ride.driver_vehicle_number = driverData.vehicle_number || null;
          ride.driver_rating = driverData.driver_rating ?? driverData.rating ?? 4.9;
          if ((driverData as any).current_lat != null && (driverData as any).current_lng != null) {
            (ride as any).driver_lat = Number((driverData as any).current_lat);
            (ride as any).driver_lng = Number((driverData as any).current_lng);
          }
        }
      } catch { }
    }

    setCachedActiveRide(userId, ride);
    return ride;
  },

  async getRideById(rideId: string, userId?: string): Promise<Ride | null> {
    const resolvedUserId = await resolveCurrentUserId(userId);
    if (!resolvedUserId) return null;

    const { data, error } = await supabase
      .from('rides')
      .select('*')
      .eq('id', rideId)
      .eq('user_id', resolvedUserId)
      .maybeSingle();

    if (error || !data) return null;
    const ride = data as Ride;

    if (ride.driver_id) {
      try {
        const { data: driverData } = await supabase
          .from('users')
          .select('id, name, phone, avatar, vehicle_type, vehicle_number, rating, driver_rating, current_lat, current_lng')
          .eq('id', ride.driver_id)
          .maybeSingle();
        if (driverData) {
          ride.driver_name = driverData.name || 'Quickora Partner';
          ride.driver_phone = driverData.phone || undefined;
          ride.driver_avatar = (driverData as any).avatar || null;
          ride.driver_vehicle_type = driverData.vehicle_type || null;
          ride.driver_vehicle_number = driverData.vehicle_number || null;
          ride.driver_rating = driverData.driver_rating ?? driverData.rating ?? 4.9;
          if ((driverData as any).current_lat != null && (driverData as any).current_lng != null) {
            (ride as any).driver_lat = Number((driverData as any).current_lat);
            (ride as any).driver_lng = Number((driverData as any).current_lng);
          }
        }
      } catch { }
    }

    return ride;
  },

  async cancelRide(rideId: string, reason = 'Cancelled by user', userId?: string): Promise<{ success: boolean; error?: string }> {
    const resolvedUserId = await resolveCurrentUserId(userId);
    if (!resolvedUserId) {
      return { success: false, error: 'Authentication required to cancel a ride.' };
    }

    const { data, error } = await supabase
      .from('rides')
      .update({
        status: 'cancelled',
        cancel_reason: reason,
        details: reason ? `Cancelled: ${reason}` : 'Cancelled by user',
        updated_at: new Date().toISOString(),
      })
      .eq('id', rideId)
      .eq('user_id', resolvedUserId)
      .in('status', ['pending', 'accepted', 'picked_up'])
      .select('id');

    if (error) {
      if (import.meta.env.DEV) console.warn('[RideService] cancelRide error:', error.message);
      return { success: false, error: 'Unable to cancel ride right now. Please try again.' };
    }
    if (!data || data.length === 0) {
      return {
        success: false,
        error: 'Ride cannot be cancelled once the trip is in progress or completed.',
      };
    }

    this.clearCachedOtp(rideId);
    clearCachedActiveRide(resolvedUserId);
    return { success: true };
  },

  async rateTrip(rideId: string, userId: string, driverId: string, rating: number, comment?: string): Promise<boolean> {
    if (!userId) return false;
    const clampedRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 0)));
    if (!Number.isFinite(clampedRating) || clampedRating < 1) return false;

    try {
      if (driverId) {
        const { error: reviewErr } = await supabase
          .from('reviews')
          .insert([{
            ride_id: rideId,
            user_id: userId,
            driver_id: driverId,
            rating: clampedRating,
            comment: comment || null,
            review_target: 'driver',
          }]);
        if (reviewErr) {
          console.warn('[RideService] rateTrip insert review notice:', reviewErr.message);
        }
      }

      const { error } = await supabase
        .from('rides')
        .update({
          is_reviewed: true,
          details: comment ? `[Rating: ${clampedRating}★] ${comment}` : undefined,
          updated_at: new Date().toISOString(),
        })
        .eq('id', rideId)
        .eq('user_id', userId);
      return !error;
    } catch (e) {
      console.warn('[RideService] rateTrip error:', e);
      return false;
    }
  },

  subscribeToRide(rideId: string, onUpdate: (r: Ride) => void, onLocationUpdate?: (coords: { lat: number; lng: number }) => void) {
    // Deterministic channel ID so broadcast peers join the same room
    const channelId = `ride_${rideId}`;
    let driverChannel: ReturnType<typeof supabase.channel> | null = null;
    let trackedDriverId: string | null = null;

    const attachDriverLocationSub = (driverId?: string | null) => {
      if (!driverId || !onLocationUpdate || trackedDriverId === driverId) return;
      trackedDriverId = driverId;
      if (driverChannel) {
        supabase.removeChannel(driverChannel);
      }
      driverChannel = supabase
        .channel(`driver_loc_${rideId}_${driverId}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'users', filter: 'id=eq.' + driverId },
          (payload) => {
            const row = payload.new as any;
            if (row?.current_lat != null && row?.current_lng != null) {
              onLocationUpdate({
                lat: Number(row.current_lat),
                lng: Number(row.current_lng),
              });
            }
          }
        )
        .subscribe();
    };

    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rides', filter: 'id=eq.' + rideId },
        async (payload) => {
          if (payload.new) {
            const updated = payload.new as Ride;
            if (updated.driver_id) {
              attachDriverLocationSub(updated.driver_id);
              try {
                const { data: driverData } = await supabase
                  .from('users')
                  .select('id, name, phone, avatar, vehicle_type, vehicle_number, rating, driver_rating, current_lat, current_lng')
                  .eq('id', updated.driver_id)
                  .maybeSingle();
                if (driverData) {
                  updated.driver_name = driverData.name || 'Quickora Partner';
                  updated.driver_phone = driverData.phone || undefined;
                  updated.driver_avatar = (driverData as any).avatar || null;
                  updated.driver_vehicle_type = driverData.vehicle_type || null;
                  updated.driver_vehicle_number = driverData.vehicle_number || null;
                  updated.driver_rating = driverData.driver_rating ?? driverData.rating ?? 4.9;
                  if ((driverData as any).current_lat != null && (driverData as any).current_lng != null) {
                    const lat = Number((driverData as any).current_lat);
                    const lng = Number((driverData as any).current_lng);
                    (updated as any).driver_lat = lat;
                    (updated as any).driver_lng = lng;
                    onLocationUpdate?.({ lat, lng });
                  }
                }
              } catch { }
            }
            onUpdate(updated);
          }
        }
      )
      .on('broadcast', { event: 'location' }, ({ payload }) => {
        if (payload?.lat != null && payload?.lng != null && onLocationUpdate) {
          onLocationUpdate({ lat: Number(payload.lat), lng: Number(payload.lng) });
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      if (driverChannel) {
        supabase.removeChannel(driverChannel);
      }
    };
  },

  async getUserRides(userId: string, limit = 20): Promise<Ride[]> {
    const { data, error } = await supabase
      .from('rides')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error || !data) return [];
    return data as Ride[];
  },
};
