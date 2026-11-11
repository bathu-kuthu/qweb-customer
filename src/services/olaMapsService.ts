/**
 * OLA MAPS CLIENT SERVICE FOR QUICKORA WEB
 * Supports: Autocomplete with service-zone biasing, Place Details, Reverse Geocoding,
 * and high-availability OpenStreetMap Nominatim fallbacks.
 *
 * Source of truth: Quickora Vendor / Android OLA Maps API integration.
 */

import { ZONE_CENTER } from '../utils/serviceZone';

export const OLA_API_KEY = (
  import.meta.env.EXPO_PUBLIC_OLA_API_KEY ||
  import.meta.env.VITE_OLA_API_KEY ||
  ''
).trim();

const OLA_BASE_URL = 'https://api.olamaps.io';
const OLA_DEFAULT_LIGHT_STYLE =
  'https://api.olamaps.io/tiles/vector/v1/styles/default-light-standard/style.json';

const OSM_FALLBACK_STYLE_URL = `data:application/json;charset=utf-8,${encodeURIComponent(
  JSON.stringify({
    version: 8,
    sources: {
      'osm-raster': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'osm-raster-layer',
        type: 'raster',
        source: 'osm-raster',
        minzoom: 0,
        maxzoom: 22,
      },
    ],
  })
)}`;

/**
 * Returns Ola Maps init style & transformRequest options.
 * When OLA_API_KEY is unset, falls back cleanly to an inline OpenStreetMap raster style
 * so interactive maps, markers, and service-zone overlays render without 401 errors.
 */
export function getOlaMapStyleConfig(): {
  style: string;
  transformRequest?: (url: string) => { url: string };
} {
  if (OLA_API_KEY) {
    return { style: OLA_DEFAULT_LIGHT_STYLE };
  }
  return {
    style: OSM_FALLBACK_STYLE_URL,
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
  deduplicatedInFlightHits: number;
  skippedShortQueries: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

class OlaMapsService {
  private apiKey: string;
  private autocompleteCache = new Map<string, CacheEntry<PlacePrediction[]>>();
  private placeDetailsCache = new Map<string, CacheEntry<PlaceDetails>>();
  private reverseGeocodeCache = new Map<string, CacheEntry<string>>();

  private inFlightAutocomplete = new Map<string, Promise<PlacePrediction[]>>();
  private inFlightPlaceDetails = new Map<string, Promise<PlaceDetails | null>>();
  private inFlightReverseGeocode = new Map<string, Promise<string>>();

  private stats: OlaMapsTelemetryStats = {
    totalCalls: 0,
    networkRequestsSent: 0,
    cacheHits: 0,
    deduplicatedInFlightHits: 0,
    skippedShortQueries: 0,
  };

  constructor() {
    this.apiKey = OLA_API_KEY;
  }

  private getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
    const entry = map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      map.delete(key);
      return undefined;
    }
    return entry.value;
  }

  private setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T): void {
    if (map.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  getStats(): OlaMapsTelemetryStats {
    return { ...this.stats };
  }

  resetStats(): void {
    this.stats = {
      totalCalls: 0,
      networkRequestsSent: 0,
      cacheHits: 0,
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
  }

  /**
   * Search places using Ola Maps Autocomplete API with regional biasing, TTL cache, and in-flight coalescing
   */
  async autocomplete(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    this.stats.totalCalls++;
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2) {
      this.stats.skippedShortQueries++;
      return [];
    }

    const cacheKey = trimmed.toLowerCase();
    const cached = this.getCached(this.autocompleteCache, cacheKey);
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
              this.setCached(this.autocompleteCache, cacheKey, mapped);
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
        this.setCached(this.autocompleteCache, cacheKey, fallbackResults);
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

    const cached = this.getCached(this.placeDetailsCache, placeId);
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
      if (this.apiKey && !placeId.startsWith('nom_')) {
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
              this.setCached(this.placeDetailsCache, placeId, details);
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
   * Reverse Geocode coordinates to human-readable address with 5-decimal (~1.1m) TTL cache and coalescing
   */
  async reverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
    this.stats.totalCalls++;
    if (isNaN(lat) || isNaN(lng)) return '';

    const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    const cached = this.getCached(this.reverseGeocodeCache, coordKey);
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
                this.setCached(this.reverseGeocodeCache, coordKey, formatted);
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
        this.setCached(this.reverseGeocodeCache, coordKey, fallbackAddr);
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

  private async fallbackSearch(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          query
        )}&format=json&addressdetails=1&limit=6&countrycodes=in`,
        {
          headers: { 'User-Agent': 'QuickoraWeb/1.0', 'Accept-Language': 'en' },
          signal,
        }
      );
      if (res.ok) {
        const data = await res.json();
        return (data || []).map((item: any) => ({
          placeId: `nom_${item.place_id || item.osm_id}`,
          description: item.display_name,
          mainText: item.name || item.display_name.split(',')[0],
          secondaryText: item.display_name.split(',').slice(1, 3).join(',').trim(),
          lat: parseFloat(item.lat),
          lng: parseFloat(item.lon),
        }));
      }
    } catch {
      // Ignored
    }
    return [];
  }

  private async fallbackReverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`,
        {
          headers: { 'User-Agent': 'QuickoraWeb/1.0', 'Accept-Language': 'en' },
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

