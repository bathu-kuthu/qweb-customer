import { useState, useEffect } from 'react';
import { supabase } from '../config/supabase';
import { Poi, PoiType } from '../types';
import localPoisFallbackJson from '../data/localPoisFallback.json';

// ── Built-in Fallback POIs — Canonical Punjai Puliyampatti & surrounding 10 km POIs ──
export const DEFAULT_PUNJAI_PULIYAMPATTI: Poi = {
  name: 'Punjai Puliyampatti',
  nameTa: 'புஞ்சைப் புளியம்பட்டி',
  lat: 11.3528,
  lng: 77.1686,
  poiType: 'town',
  zoomTier: 1,
  parentLocality: 'Punjai Puliyampatti',
  searchAliases: ['puliyampatti', 'puliampatti', 'pp'],
};

const VALID_POI_TYPES = new Set<PoiType>(['town', 'village', 'village_location', 'landmark', 'street']);

function normalizePoiType(rawType: unknown, name: string): PoiType {
  if (typeof rawType === 'string' && VALID_POI_TYPES.has(rawType as PoiType)) {
    return rawType as PoiType;
  }
  const lower = name.trim().toLowerCase();
  if (lower === 'punjai puliyampatti' || lower === 'punjai puliampatti') return 'town';
  if (/\b(st|street|rd|road|salai|veedhi|nagar|colony|lane)\b/i.test(lower)) return 'street';
  if (
    /\b(temple|kovil|church|mosque|school|college|hospital|clinic|phc|bank|atm|bus\s*stand|market|sandhai|bunk|petrol|mahal|office|police|station|theatre|theater|stop|water\s*tank|panchayat)\b/i.test(
      lower
    )
  ) {
    return 'landmark';
  }
  return 'village';
}

function normalizeZoomTier(rawTier: unknown, poiType: PoiType): 1 | 2 | 3 {
  const n = Number(rawTier);
  if (n === 1 || n === 2 || n === 3) return n;
  if (poiType === 'town' || poiType === 'village') return 1;
  if (poiType === 'street') return 3;
  return 2;
}

export function parseRawPois(rows: any[], inferDefaults: boolean): Poi[] {
  return (rows || [])
    .filter((r) => r && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)) && String(r.name || '').trim())
    .map((r) => {
      const name = String(r.name).trim().replace(/[\r\n]+/g, ' ');
      const rawType = r.poiType || r.poi_type;
      const rawTier = r.zoomTier ?? r.zoom_tier;
      const hasExplicitType = typeof rawType === 'string' && VALID_POI_TYPES.has(rawType as PoiType);
      const hasExplicitTier = Number(rawTier) === 1 || Number(rawTier) === 2 || Number(rawTier) === 3;

      const poiType: PoiType | undefined = hasExplicitType
        ? (rawType as PoiType)
        : inferDefaults
        ? normalizePoiType(undefined, name)
        : undefined;
      const zoomTier: (1 | 2 | 3) | undefined = hasExplicitTier
        ? (Number(rawTier) as 1 | 2 | 3)
        : inferDefaults && poiType
        ? normalizeZoomTier(undefined, poiType)
        : undefined;

      return {
        id: r.id,
        name,
        nameTa: String(r.nameTa || r.name_ta || '').trim().replace(/[\r\n]+/g, ' '),
        lat: Number(r.lat),
        lng: Number(r.lng),
        ...(poiType ? { poiType } : {}),
        ...(zoomTier ? { zoomTier } : {}),
        parentLocality: r.parentLocality || r.parent_locality || undefined,
        searchAliases: Array.isArray(r.searchAliases || r.search_aliases)
          ? (r.searchAliases || r.search_aliases).map((s: any) => String(s).trim()).filter(Boolean)
          : undefined,
      };
    });
}

export const FALLBACK_POIS: Poi[] = parseRawPois(localPoisFallbackJson as any[], true);

const LOCAL_STORAGE_KEY = 'quickora_local_pois_cache_v3';
const POI_QUERY_TIMEOUT_MS = 6000;
let _memoryCachedPois: Poi[] | null = null;
let _inFlightPoisPromise: Promise<Poi[]> | null = null;

function withTimeout<T>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('poi_type') ||
    msg.includes('zoom_tier') ||
    msg.includes('parent_locality') ||
    msg.includes('search_aliases')
  );
}

/**
 * Merge live Supabase rows with bundled fallback JSON so all 200+ POIs and zoom-tier
 * metadata resolve cleanly even before remote DB migrations are pushed.
 */
export function mergeAndDeduplicatePois(primaryList: Poi[], secondaryList: Poi[]): Poi[] {
  const byKey = new Map<string, Poi>();

  const makeKey = (p: Poi) =>
    `${p.name.trim().toLowerCase()}@${Number(p.lat).toFixed(3)},${Number(p.lng).toFixed(3)}`;

  const fallbackByName = new Map<string, Poi>();
  for (const fb of secondaryList) {
    fallbackByName.set(fb.name.trim().toLowerCase(), fb);
  }

  for (const raw of primaryList) {
    const fb = fallbackByName.get(raw.name.trim().toLowerCase());
    const poiType = raw.poiType ?? fb?.poiType ?? normalizePoiType(undefined, raw.name);
    const zoomTier = raw.zoomTier ?? fb?.zoomTier ?? normalizeZoomTier(undefined, poiType);
    const merged: Poi = {
      ...raw,
      nameTa: raw.nameTa || fb?.nameTa || raw.name,
      poiType,
      zoomTier,
      parentLocality: raw.parentLocality || fb?.parentLocality,
      searchAliases:
        raw.searchAliases && raw.searchAliases.length > 0 ? raw.searchAliases : fb?.searchAliases,
    };
    byKey.set(makeKey(merged), merged);
  }

  for (const fb of secondaryList) {
    const k = makeKey(fb);
    if (!byKey.has(k)) {
      const sameNameExists = Array.from(byKey.values()).some(
        (existing) => existing.name.trim().toLowerCase() === fb.name.trim().toLowerCase()
      );
      if (!sameNameExists) {
        byKey.set(k, fb);
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const tierA = a.zoomTier ?? 2;
    const tierB = b.zoomTier ?? 2;
    if (tierA !== tierB) return tierA - tierB;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Load cached POIs from localStorage synchronously for instantaneous initial render
 */
function getInitialCachedPois(): Poi[] {
  if (_memoryCachedPois && _memoryCachedPois.length > 0) {
    return _memoryCachedPois;
  }
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const merged = mergeAndDeduplicatePois(parseRawPois(parsed, false), FALLBACK_POIS);
        _memoryCachedPois = merged;
        return merged;
      }
    }
  } catch {}
  return FALLBACK_POIS;
}

/**
 * Fetch all active local POIs from Supabase `local_pois` table with mandatory 2-step PostgREST fallback:
 * 1) Full schema with `poi_type, zoom_tier, parent_locality, search_aliases`
 * 2) Legacy schema `id, name, name_ta, lat, lng, is_active` on column-missing 400/PGRST error
 * Always merges with bundled `localPoisFallback.json` so 200+ POIs & zoom-out villages always render.
 */
const LOCAL_STORAGE_TS_KEY = 'qkr_local_pois_ts_v1';
const POI_LOCAL_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours — local landmarks rarely change

function isLocalPoiCacheFresh(): boolean {
  try {
    const ts = Number(localStorage.getItem(LOCAL_STORAGE_TS_KEY) || '0');
    return ts > 0 && Date.now() - ts < POI_LOCAL_TTL_MS;
  } catch {
    return false;
  }
}

export async function fetchLocalPois(forceRefresh = false): Promise<Poi[]> {
  if (!forceRefresh && _memoryCachedPois && _memoryCachedPois.length > 0 && isLocalPoiCacheFresh()) {
    return _memoryCachedPois;
  }

  // Zero-egress path: if localStorage already has a fresh (<24h) synced copy, skip Supabase query
  if (!forceRefresh && isLocalPoiCacheFresh()) {
    const cached = getInitialCachedPois();
    if (cached.length > 0) {
      return cached;
    }
  }

  if (!forceRefresh && _inFlightPoisPromise) {
    return _inFlightPoisPromise;
  }

  const task = (async (): Promise<Poi[]> => {
    try {
      // Step 1: Extended schema projection
      let res: { data: any[] | null; error: any } = await withTimeout(
        supabase
          .from('local_pois')
          .select('id, name, name_ta, lat, lng, is_active, poi_type, zoom_tier, parent_locality, search_aliases')
          .eq('is_active', true)
          .order('name'),
        POI_QUERY_TIMEOUT_MS,
        'local_pois extended query'
      );

      // Step 2: Automatic fallback when remote DB migration hasn't added metadata columns yet
      if (res.error && isMissingColumnError(res.error)) {
        res = await withTimeout(
          supabase
            .from('local_pois')
            .select('id, name, name_ta, lat, lng, is_active')
            .eq('is_active', true)
            .order('name'),
          POI_QUERY_TIMEOUT_MS,
          'local_pois legacy query'
        );
      }

      if (res.error || !res.data || res.data.length === 0) {
        const fallbackAll = await withTimeout(
          supabase
            .from('local_pois')
            .select('id, name, name_ta, lat, lng')
            .order('name'),
          POI_QUERY_TIMEOUT_MS,
          'local_pois minimal query'
        );

        if (fallbackAll.error || !fallbackAll.data || fallbackAll.data.length === 0) {
          return getInitialCachedPois();
        }

        return processAndCache(fallbackAll.data);
      }

      return processAndCache(res.data);
    } catch (err) {
      console.warn('[poiService] fetchLocalPois failed, using cached/fallback:', err);
      return getInitialCachedPois();
    } finally {
      _inFlightPoisPromise = null;
    }
  })();

  if (!forceRefresh) {
    _inFlightPoisPromise = task;
  }
  return task;
}

function processAndCache(rawList: any[]): Poi[] {
  const normalizedLive = parseRawPois(rawList, false);
  const merged = mergeAndDeduplicatePois(normalizedLive, FALLBACK_POIS);

  if (merged.length > 0) {
    _memoryCachedPois = merged;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
      localStorage.setItem(LOCAL_STORAGE_TS_KEY, String(Date.now()));
    } catch {}
    return merged;
  }

  return getInitialCachedPois();
}

/**
 * React hook to access live Supabase `local_pois` list merged with bundled 200+ local fallback POIs.
 * Provides instant cached values on mount and refreshes at most once every 24h (no idle Realtime socket).
 */
export function useLocalPois(): Poi[] {
  const [pois, setPois] = useState<Poi[]>(getInitialCachedPois);

  useEffect(() => {
    let isCancelled = false;

    fetchLocalPois().then(data => {
      if (!isCancelled && data && data.length > 0) {
        setPois(data);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, []);

  return pois;
}

/**
 * Filter POIs by search term across English name, Tamil name, parent locality, or search aliases
 */
export function filterPois(pois: Poi[], query: string, limit = 20): Poi[] {
  if (!query || !query.trim()) {
    return pois.slice(0, limit);
  }

  const clean = query.trim().toLowerCase();
  return pois
    .filter(p => {
      const nameMatch = p.name.toLowerCase().includes(clean);
      const taMatch = p.nameTa ? p.nameTa.toLowerCase().includes(clean) : false;
      const parentMatch = p.parentLocality ? p.parentLocality.toLowerCase().includes(clean) : false;
      const aliasMatch = Array.isArray(p.searchAliases)
        ? p.searchAliases.some(alias => alias.toLowerCase().includes(clean))
        : false;
      return nameMatch || taMatch || parentMatch || aliasMatch;
    })
    .slice(0, limit);
}

/**
 * Find closest POI landmark to given coordinate using Haversine formula
 */
export function getClosestPoi(pois: Poi[], lat: number, lng: number): Poi | null {
  if (!pois || pois.length === 0) return null;
  let closest: Poi | null = null;
  let minDist = Infinity;

  for (const p of pois) {
    const dLat = (p.lat - lat) * (Math.PI / 180);
    const dLng = (p.lng - lng) * (Math.PI / 180);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat * (Math.PI / 180)) *
        Math.cos(p.lat * (Math.PI / 180)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distKm = 6371 * c;

    if (distKm < minDist) {
      minDist = distKm;
      closest = p;
    }
  }

  return closest;
}
