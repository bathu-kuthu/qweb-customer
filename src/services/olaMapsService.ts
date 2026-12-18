/**
 * OLA MAPS CLIENT SERVICE FOR QUICKORA WEB
 * Supports: Autocomplete with service-zone biasing, Place Details, Reverse Geocoding,
 * and high-availability OpenStreetMap Nominatim fallbacks.
 *
 * Source of truth: Quickora Vendor / Android OLA Maps API integration.
 */

import { ZONE_CENTER } from '../utils/serviceZone';
import { getQuickoraVectorStyleUrl } from '../utils/quickoraMapStyle';

export const OLA_API_KEY = (
  import.meta.env.EXPO_PUBLIC_OLA_API_KEY ||
  import.meta.env.VITE_OLA_API_KEY ||
  ''
).trim();

const OLA_BASE_URL = 'https://api.olamaps.io';

/**
 * Returns the fast-loading Quickora Custom Vector Map style (pure gray ground, rich forest green
 * mountains/parks, rich blue water/lakes, crisp white roads, regional places outside 10 km,
 * and sub-second CDN vector tile streaming).
 */
export function getOlaMapStyleConfig(): {
  style: string;
  transformRequest?: (url: string) => { url: string };
} {
  return {
    style: getQuickoraVectorStyleUrl(),
    transformRequest: (url: string) => ({ url }),
  };
}

export interface PlacePrediction {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
  lat?: number;
  lng?: number;
}

export interface PlaceDetails {
  placeId: string;
  address: string;
  lat: number;
  lng: number;
  name?: string;
}

export interface OlaMapsTelemetryStats {
  totalCalls: number;
  networkRequestsSent: number;
  cacheHits: number;
  localPoiShortCircuits: number;
  deduplicatedInFlightHits: number;
  skippedShortQueries: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const AUTOCOMPLETE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DETAILS_AND_REVERSE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CACHE_ENTRIES = 500;
const STORAGE_KEYS = {
  autocomplete: 'qkr_ola_auto_v2',
  details: 'qkr_ola_details_v2',
  reverse: 'qkr_ola_rev_v2',
} as const;

function loadPersistedMap<T>(storageKey: string): Map<string, CacheEntry<T>> {
  const map = new Map<string, CacheEntry<T>>();
  try {
    if (typeof window === 'undefined') return map;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return map;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return map;
    const now = Date.now();
    for (const row of parsed) {
      if (Array.isArray(row) && typeof row[0] === 'string' && row[1] && Number(row[1].expiresAt) > now) {
        map.set(row[0], row[1] as CacheEntry<T>);
      }
    }
  } catch {
    // ignore storage errors
  }
  return map;
}

function persistMap<T>(storageKey: string, map: Map<string, CacheEntry<T>>): void {
  try {
    if (typeof window === 'undefined') return;
    const entries = Array.from(map.entries()).slice(-MAX_CACHE_ENTRIES);
    window.localStorage.setItem(storageKey, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

class OlaMapsService {
  private apiKey: string;
  private autocompleteCache = loadPersistedMap<PlacePrediction[]>(STORAGE_KEYS.autocomplete);
  private placeDetailsCache = loadPersistedMap<PlaceDetails>(STORAGE_KEYS.details);
  private reverseGeocodeCache = loadPersistedMap<string>(STORAGE_KEYS.reverse);

  private inFlightAutocomplete = new Map<string, Promise<PlacePrediction[]>>();
  private inFlightPlaceDetails = new Map<string, Promise<PlaceDetails | null>>();
  private inFlightReverseGeocode = new Map<string, Promise<string>>();

  private stats: OlaMapsTelemetryStats = {
    totalCalls: 0,
    networkRequestsSent: 0,
    cacheHits: 0,
    localPoiShortCircuits: 0,
    deduplicatedInFlightHits: 0,
    skippedShortQueries: 0,
  };

  constructor() {
    this.apiKey = OLA_API_KEY;
  }

  private getCached<T>(map: Map<string, CacheEntry<T>>, key: string, storageKey?: string): T | undefined {
    const entry = map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      map.delete(key);
      if (storageKey) persistMap(storageKey, map);
      return undefined;
    }
    // LRU touch
    map.delete(key);
    map.set(key, entry);
    return entry.value;
  }

  private setCached<T>(
    map: Map<string, CacheEntry<T>>,
    key: string,
    value: T,
    ttlMs: number,
    storageKey: string
  ): void {
    if (map.has(key)) map.delete(key);
    while (map.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
      else break;
    }
    map.set(key, { value, expiresAt: Date.now() + ttlMs });
    persistMap(storageKey, map);
  }

  recordLocalShortCircuit(): void {
    this.stats.localPoiShortCircuits++;
  }

  getStats(): OlaMapsTelemetryStats {
    return { ...this.stats };
  }

  resetStats(): void {
    this.stats = {
      totalCalls: 0,
      networkRequestsSent: 0,
      cacheHits: 0,
      localPoiShortCircuits: 0,
      deduplicatedInFlightHits: 0,
      skippedShortQueries: 0,
    };
  }

  clearCache(): void {
    this.autocompleteCache.clear();
    this.placeDetailsCache.clear();
    this.reverseGeocodeCache.clear();
    this.inFlightAutocomplete.clear();
    this.inFlightPlaceDetails.clear();
    this.inFlightReverseGeocode.clear();
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(STORAGE_KEYS.autocomplete);
        window.localStorage.removeItem(STORAGE_KEYS.details);
        window.localStorage.removeItem(STORAGE_KEYS.reverse);
      }
    } catch {}
  }

  /**
   * Search places using Ola Maps Autocomplete API with regional biasing, persistent LRU cache, and in-flight coalescing
   */
  async autocomplete(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    this.stats.totalCalls++;
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 3) {
      this.stats.skippedShortQueries++;
      return [];
    }

    const cacheKey = trimmed.toLowerCase();
    const cached = this.getCached(this.autocompleteCache, cacheKey, STORAGE_KEYS.autocomplete);
    if (cached !== undefined) {
      this.stats.cacheHits++;
      return cached;
    }

    const existingInFlight = this.inFlightAutocomplete.get(cacheKey);
    if (existingInFlight && !signal) {
      this.stats.deduplicatedInFlightHits++;
      return existingInFlight;
    }

    const requestPromise = (async (): Promise<PlacePrediction[]> => {
      if (this.apiKey) {
        try {
          this.stats.networkRequestsSent++;
          const url = `${OLA_BASE_URL}/places/v1/autocomplete?input=${encodeURIComponent(
            trimmed
          )}&location=${ZONE_CENTER.lat},${ZONE_CENTER.lng}&radius=150000&api_key=${this.apiKey}`;

          const res = await fetch(url, {
            headers: { 'X-Request-Id': `web-auto-${Date.now()}` },
            signal,
          });

          if (res.ok) {
            const data = await res.json();
            const predictions = data.predictions || [];
            if (predictions.length > 0) {
              const mapped: PlacePrediction[] = predictions.map((p: any) => ({
                placeId: p.place_id || String(Math.random()),
                description: p.description || p.formatted_address || trimmed,
                mainText: p.structured_formatting?.main_text || p.name || trimmed,
                secondaryText: p.structured_formatting?.secondary_text || p.description || '',
                lat: p.geometry?.location?.lat,
                lng: p.geometry?.location?.lng,
              }));
              this.setCached(
                this.autocompleteCache,
                cacheKey,
                mapped,
                AUTOCOMPLETE_TTL_MS,
                STORAGE_KEYS.autocomplete
              );
              return mapped;
            }
          }
        } catch (err: any) {
          if (err.name === 'AbortError') throw err;
          console.warn('[OlaMapsService] Autocomplete primary endpoint notice:', err.message);
        }
      }

      // High availability fallback: OpenStreetMap Nominatim with India country bounds
      this.stats.networkRequestsSent++;
      const fallbackResults = await this.fallbackSearch(trimmed, signal);
      if (fallbackResults.length > 0) {
        this.setCached(
          this.autocompleteCache,
          cacheKey,
          fallbackResults,
          AUTOCOMPLETE_TTL_MS,
          STORAGE_KEYS.autocomplete
        );
      }
      return fallbackResults;
    })();

    this.inFlightAutocomplete.set(cacheKey, requestPromise);
    try {
      return await requestPromise;
    } finally {
      this.inFlightAutocomplete.delete(cacheKey);
    }
  }

  /**
   * Fetch exact coordinates & formatted address for a selected place ID
   */
  async getPlaceDetails(placeId: string, signal?: AbortSignal): Promise<PlaceDetails | null> {
    this.stats.totalCalls++;
    if (!placeId) return null;

    const cached = this.getCached(this.placeDetailsCache, placeId, STORAGE_KEYS.details);
    if (cached !== undefined) {
      this.stats.cacheHits++;
      return cached;
    }

    const existingInFlight = this.inFlightPlaceDetails.get(placeId);
    if (existingInFlight && !signal) {
      this.stats.deduplicatedInFlightHits++;
      return existingInFlight;
    }

    const requestPromise = (async (): Promise<PlaceDetails | null> => {
      if (this.apiKey && !placeId.startsWith('nom_') && !placeId.startsWith('ph_')) {
        try {
          this.stats.networkRequestsSent++;
          const url = `${OLA_BASE_URL}/places/v1/details?place_id=${encodeURIComponent(
            placeId
          )}&api_key=${this.apiKey}`;

          const res = await fetch(url, {
            headers: { 'X-Request-Id': `web-det-${Date.now()}` },
            signal,
          });

          if (res.ok) {
            const data = await res.json();
            const result = data.result;
            if (result && result.geometry?.location) {
              const details: PlaceDetails = {
                placeId,
                address: result.formatted_address || result.name || '',
                lat: Number(result.geometry.location.lat),
                lng: Number(result.geometry.location.lng),
                name: result.name || '',
              };
              this.setCached(
                this.placeDetailsCache,
                placeId,
                details,
                DETAILS_AND_REVERSE_TTL_MS,
                STORAGE_KEYS.details
              );
              return details;
            }
          }
        } catch (err: any) {
          if (err.name === 'AbortError') throw err;
          console.warn('[OlaMapsService] Place details primary error:', err.message);
        }
      }

      return null;
    })();

    this.inFlightPlaceDetails.set(placeId, requestPromise);
    try {
      return await requestPromise;
    } finally {
      this.inFlightPlaceDetails.delete(placeId);
    }
  }

  /**
   * Reverse Geocode coordinates to human-readable address with 4-decimal (~11m) persistent 7-day LRU cache
   */
  async reverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
    this.stats.totalCalls++;
    if (isNaN(lat) || isNaN(lng)) return '';

    const coordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = this.getCached(this.reverseGeocodeCache, coordKey, STORAGE_KEYS.reverse);
    if (cached !== undefined) {
      this.stats.cacheHits++;
      return cached;
    }

    const existingInFlight = this.inFlightReverseGeocode.get(coordKey);
    if (existingInFlight && !signal) {
      this.stats.deduplicatedInFlightHits++;
      return existingInFlight;
    }

    const requestPromise = (async (): Promise<string> => {
      if (this.apiKey) {
        try {
          this.stats.networkRequestsSent++;
          const url = `${OLA_BASE_URL}/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${this.apiKey}`;
          const res = await fetch(url, {
            headers: { 'X-Request-Id': `web-rev-${Date.now()}` },
            signal,
          });

          if (res.ok) {
            const data = await res.json();
            if (data.results && data.results.length > 0) {
              const formatted = data.results[0].formatted_address;
              if (formatted && formatted.length > 5) {
                this.setCached(
                  this.reverseGeocodeCache,
                  coordKey,
                  formatted,
                  DETAILS_AND_REVERSE_TTL_MS,
                  STORAGE_KEYS.reverse
                );
                return formatted;
              }
            }
          }
        } catch (err: any) {
          if (err.name === 'AbortError') throw err;
          console.warn('[OlaMapsService] Reverse geocode primary notice:', err.message);
        }
      }

      // Fallback: OpenStreetMap Nominatim reverse geocode
      this.stats.networkRequestsSent++;
      const fallbackAddr = await this.fallbackReverseGeocode(lat, lng, signal);
      if (fallbackAddr) {
        this.setCached(
          this.reverseGeocodeCache,
          coordKey,
          fallbackAddr,
          DETAILS_AND_REVERSE_TTL_MS,
          STORAGE_KEYS.reverse
        );
      }
      return fallbackAddr;
    })();

    this.inFlightReverseGeocode.set(coordKey, requestPromise);
    try {
      return await requestPromise;
    } finally {
      this.inFlightReverseGeocode.delete(coordKey);
    }
  }

  private async fetchNominatim(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    try {
      // Soft-bias Nominatim results around Punjai Puliyampatti / Erode / Coimbatore (76.55..77.75, 10.85..11.75)
      // bounded=0 allows regional cities like Coimbatore/Tiruppur/Salem while ranking nearby Tamil Nadu spots first
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
        query
      )}&format=json&addressdetails=1&limit=10&countrycodes=in&viewbox=76.55,11.75,77.75,10.85&bounded=0`;
      const res = await fetch(url, {
        headers: { 'Accept-Language': 'en' },
        signal,
      });
      if (res.ok) {
        const data = await res.json();
        return (data || []).map((item: any) => {
          const parts = String(item.display_name || '')
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean);
          const mainText = item.name || parts[0] || query;
          const secondaryParts = parts
            .filter((p) => p.toLowerCase() !== mainText.toLowerCase() && !/^\d{6}$/.test(p) && p.toLowerCase() !== 'india')
            .slice(0, 3);
          return {
            placeId: `nom_${item.place_id || item.osm_id}`,
            description: item.display_name || mainText,
            mainText,
            secondaryText: secondaryParts.join(', '),
            lat: parseFloat(item.lat),
            lng: parseFloat(item.lon),
          };
        });
      }
    } catch {
      // Ignored
    }
    return [];
  }

  private async fetchPhoton(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    try {
      // Komoot Photon (free OpenStreetMap fuzzy geocoder) with live location bias centered on Punjai Puliyampatti
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${ZONE_CENTER.lat}&lon=${
        ZONE_CENTER.lng
      }&limit=10&lang=en`;
      const res = await fetch(url, {
        headers: { 'Accept-Language': 'en' },
        signal,
      });
      if (res.ok) {
        const data = await res.json();
        const features = Array.isArray(data?.features) ? data.features : [];
        const results: PlacePrediction[] = [];
        for (let i = 0; i < features.length; i++) {
          const f = features[i];
          const coords = f?.geometry?.coordinates;
          const props = f?.properties || {};
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

          // Restrict to India
          const cc = String(props.countrycode || '').toUpperCase();
          const inIndiaBounds = lat >= 6.5 && lat <= 37.5 && lng >= 68.0 && lng <= 97.5;
          if (cc && cc !== 'IN') continue;
          if (!cc && !inIndiaBounds) continue;

          const mainText = String(
            props.name || props.street || props.locality || props.district || props.city || query
          ).trim();
          const metaParts = [props.street, props.locality, props.district, props.city, props.county, props.state]
            .map((v) => (v ? String(v).trim() : ''))
            .filter(Boolean);
          const uniqueMeta: string[] = [];
          for (const part of metaParts) {
            if (part.toLowerCase() === mainText.toLowerCase()) continue;
            if (!uniqueMeta.some((u) => u.toLowerCase() === part.toLowerCase())) {
              uniqueMeta.push(part);
            }
          }
          const secondaryText = uniqueMeta.slice(0, 3).join(', ') || 'Tamil Nadu';
          results.push({
            placeId: `ph_${props.osm_id || i}_${lat.toFixed(4)}`,
            description: [mainText, ...uniqueMeta, props.country || 'India'].filter(Boolean).join(', '),
            mainText,
            secondaryText,
            lat,
            lng,
          });
        }
        return results;
      }
    } catch {
      // Ignored
    }
    return [];
  }

  private approxKmFromZone(lat: number, lng: number): number {
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat - ZONE_CENTER.lat);
    const dLng = toRad(lng - ZONE_CENTER.lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(ZONE_CENTER.lat)) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private mergePredictions(lists: PlacePrediction[][], rawQuery: string): PlacePrediction[] {
    const allowDistantCity = /\b(chennai|madurai|bangalore|bengaluru|trichy|hosur|kochi|ernakulam|mysore|mysuru|hyderabad|mumbai|delhi)\b/i.test(
      rawQuery
    );
    const merged: PlacePrediction[] = [];
    const seenCoordKeys: Array<{ lat: number; lng: number }> = [];

    for (const item of lists.flat()) {
      if (item.lat == null || item.lng == null || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) {
        continue;
      }
      const distKm = this.approxKmFromZone(item.lat, item.lng);
      // Filter out irrelevant out-of-state noise (e.g. Nagpur 1554 km away) unless user explicitly searched a distant city
      if (!allowDistantCity && distKm > 180) continue;

      // Deduplicate only physically overlapping map pins (~150m), NEVER distinct places sharing a common name
      const isNearDup = seenCoordKeys.some(
        (p) => Math.abs(p.lat - item.lat!) < 0.0014 && Math.abs(p.lng - item.lng!) < 0.0014
      );
      if (isNearDup) continue;
      seenCoordKeys.push({ lat: item.lat, lng: item.lng });
      merged.push(item);
    }

    return merged.sort((a, b) => {
      const dA = a.lat != null && a.lng != null ? this.approxKmFromZone(a.lat, a.lng) : 9999;
      const dB = b.lat != null && b.lng != null ? this.approxKmFromZone(b.lat, b.lng) : 9999;
      return dA - dB;
    });
  }

  private async fallbackSearch(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    const [nomResults, photonResults] = await Promise.all([
      this.fetchNominatim(query, signal),
      this.fetchPhoton(query, signal),
    ]);

    let merged = this.mergePredictions([photonResults, nomResults], query);

    // If raw landmark/compound query returned 0 regional Tamil Nadu results (e.g. "Bhavanisagar Dam"),
    // retry cleanly with Tamil Nadu qualifier AND core place token ("Bhavanisagar")!
    if (merged.length === 0) {
      const retryQueries: string[] = [];
      if (!/tamil\s*nadu/i.test(query)) {
        retryQueries.push(`${query}, Tamil Nadu`);
      }
      const stripped = query
        .replace(/\b(dam|reservoir|bus\s*stand|stop|junction|nagar|colony|road|street)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped.length >= 3 && stripped.toLowerCase() !== query.toLowerCase()) {
        retryQueries.push(stripped);
      }

      if (retryQueries.length > 0) {
        const retrySets = await Promise.all(
          retryQueries.flatMap((rq) => [this.fetchPhoton(rq, signal), this.fetchNominatim(rq, signal)])
        );
        merged = this.mergePredictions(retrySets, query);
      }
    }

    return merged;
  }

  private async fallbackReverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`,
        {
          headers: { 'Accept-Language': 'en' },
          signal,
        }
      );
      if (res.ok) {
        const data = await res.json();
        if (data.display_name) return data.display_name;
      }
    } catch {
      // Ignored
    }
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

export const olaMapsService = new OlaMapsService();
export default olaMapsService;

