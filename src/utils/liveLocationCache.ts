import { getClosestPoi } from '../services/poiService';
import { olaMapsService } from '../services/olaMapsService';
import { calculateDistanceKm } from '../services/rideService';
import { Poi } from '../types';
import { isInsideServiceZone } from './serviceZone';

export interface CachedLiveLocation {
  lat: number;
  lng: number;
  accuracy: number;
  inZone: boolean;
  shortName: string;
  ts: number;
}

const STORAGE_KEY = 'quickora_live_gps_cache_v1';
const CACHE_TTL_MS = 120_000;

let _memoryCache: CachedLiveLocation | null = null;
let _inFlightPrefetch: Promise<CachedLiveLocation | null> | null = null;

export function getCachedLiveLocation(): CachedLiveLocation | null {
  const now = Date.now();
  if (_memoryCache && now - _memoryCache.ts < CACHE_TTL_MS) {
    return _memoryCache;
  }
  try {
    const raw = typeof window !== 'undefined' ? window.sessionStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedLiveLocation;
    if (
      parsed &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng) &&
      Number.isFinite(parsed.accuracy) &&
      parsed.accuracy <= 60 &&
      now - Number(parsed.ts || 0) < CACHE_TTL_MS
    ) {
      _memoryCache = parsed;
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveCachedLiveLocation(entry: CachedLiveLocation): void {
  _memoryCache = entry;
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
    }
  } catch {
    // ignore storage errors
  }
}

export async function prefetchLiveLocation(pois: Poi[] = []): Promise<CachedLiveLocation | null> {
  const fresh = getCachedLiveLocation();
  if (fresh) return fresh;
  if (_inFlightPrefetch) return _inFlightPrefetch;

  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    return null;
  }

  _inFlightPrefetch = (async () => {
    try {
      // Avoid triggering unsolicited OS prompts if permission was explicitly denied
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions
          .query({ name: 'geolocation' as PermissionName })
          .catch(() => null);
        if (perm && perm.state === 'denied') {
          return null;
        }
      }

      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 7000,
          maximumAge: 30000,
        });
      });

      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const accuracy = Math.round(pos.coords.accuracy ?? 999);
      if (accuracy > 60 || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        return null;
      }

      const inZone = isInsideServiceZone(lat, lng);
      let shortName = 'Current Location';

      const closest = pois.length > 0 ? getClosestPoi(pois, lat, lng) : null;
      if (closest && calculateDistanceKm(lat, lng, closest.lat, closest.lng) < 0.2) {
        shortName = closest.name;
      } else {
        try {
          const rev = await olaMapsService.reverseGeocode(lat, lng);
          if (typeof rev === 'string' && rev.trim()) {
            shortName = rev.split(',')[0].trim();
          }
        } catch {
          // keep fallback name
        }
      }

      const entry: CachedLiveLocation = {
        lat,
        lng,
        accuracy,
        inZone,
        shortName,
        ts: Date.now(),
      };
      saveCachedLiveLocation(entry);
      return entry;
    } catch {
      return null;
    } finally {
      _inFlightPrefetch = null;
    }
  })();

  return _inFlightPrefetch;
}

