/**
 * OLA MAPS CLIENT SERVICE FOR QUICKORA WEB
 * Supports: Autocomplete with service-zone biasing, Place Details, Reverse Geocoding,
 * and high-availability OpenStreetMap Nominatim fallbacks.
 *
 * Source of truth: Quickora Vendor / Android OLA Maps API integration.
 */

import { ZONE_CENTER } from '../utils/serviceZone';

const OLA_API_KEY = (
  import.meta.env.EXPO_PUBLIC_OLA_API_KEY ||
  import.meta.env.VITE_OLA_API_KEY ||
  ''
).trim();

const OLA_BASE_URL = 'https://api.olamaps.io';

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

class OlaMapsService {
  private apiKey: string;

  constructor() {
    this.apiKey = OLA_API_KEY;
  }

  /**
   * Search places using Ola Maps Autocomplete API with regional biasing and timeout abort
   */
  async autocomplete(query: string, signal?: AbortSignal): Promise<PlacePrediction[]> {
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2) {
      return [];
    }

    if (this.apiKey) {
      try {
        const url = `${OLA_BASE_URL}/places/v1/autocomplete?input=${encodeURIComponent(
          trimmed
        )}&location=${ZONE_CENTER.lat},${ZONE_CENTER.lng}&radius=15000&api_key=${this.apiKey}`;

        const res = await fetch(url, {
          headers: { 'X-Request-Id': `web-auto-${Date.now()}` },
          signal,
        });

        if (res.ok) {
          const data = await res.json();
          const predictions = data.predictions || [];
          if (predictions.length > 0) {
            return predictions.map((p: any) => ({
              placeId: p.place_id || String(Math.random()),
              description: p.description || p.formatted_address || trimmed,
              mainText: p.structured_formatting?.main_text || p.name || trimmed,
              secondaryText: p.structured_formatting?.secondary_text || p.description || '',
              lat: p.geometry?.location?.lat,
              lng: p.geometry?.location?.lng,
            }));
          }
        }
      } catch (err: any) {
        if (err.name === 'AbortError') throw err;
        console.warn('[OlaMapsService] Autocomplete primary endpoint notice:', err.message);
      }
    }

    // High availability fallback: OpenStreetMap Nominatim with India country bounds
    return this.fallbackSearch(trimmed, signal);
  }

  /**
   * Fetch exact coordinates & formatted address for a selected place ID
   */
  async getPlaceDetails(placeId: string, signal?: AbortSignal): Promise<PlaceDetails | null> {
    if (!placeId) return null;

    if (this.apiKey && !placeId.startsWith('nom_')) {
      try {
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
            return {
              placeId,
              address: result.formatted_address || result.name || '',
              lat: Number(result.geometry.location.lat),
              lng: Number(result.geometry.location.lng),
              name: result.name || '',
            };
          }
        }
      } catch (err: any) {
        if (err.name === 'AbortError') throw err;
        console.warn('[OlaMapsService] Place details primary error:', err.message);
      }
    }

    return null;
  }

  /**
   * Reverse Geocode coordinates to human-readable address
   */
  async reverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
    if (isNaN(lat) || isNaN(lng)) return '';

    if (this.apiKey) {
      try {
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
    return this.fallbackReverseGeocode(lat, lng, signal);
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

