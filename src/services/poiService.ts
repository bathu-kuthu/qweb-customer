import { useState, useEffect } from 'react';
import { supabase } from '../config/supabase';
import { Poi } from '../types';

// ── Built-in Fallback POIs — Matched to Android source of truth ──
export const DEFAULT_PUNJAI_PULIYAMPATTI: Poi = {
  name: 'Punjai Puliyampatti',
  nameTa: 'புஞ்சைப் புளியம்பட்டி',
  lat: 11.3528,
  lng: 77.1686,
};

export const FALLBACK_POIS: Poi[] = [
  DEFAULT_PUNJAI_PULIYAMPATTI,
  { name: 'Kavilipalayam', nameTa: 'கவிலிபாளையம்', lat: 11.383202, lng: 77.225543 },
  { name: 'Koppampalayam', nameTa: 'கொப்பம்பாளையம்', lat: 11.376162, lng: 77.209192 },
  { name: 'Kandisalai', nameTa: 'கண்டிசாலை', lat: 11.373682, lng: 77.204288 },
  { name: 'Damcity', nameTa: 'டேம்சிட்டி', lat: 11.377303, lng: 77.195871 },
  { name: 'Chinnan Kuttai', nameTa: 'சின்ன குட்டை', lat: 11.365848, lng: 77.214973 },
  { name: 'Marampalayam', nameTa: 'மரம்பாளையம்', lat: 11.351732, lng: 77.199997 },
  { name: 'Meenkaran Palayam', nameTa: 'மீன்காரன் பாளையம்', lat: 11.337509, lng: 77.240070 },
  { name: 'Kottakattu Palayam', nameTa: 'கொட்டக்காட்டு பாளையம்', lat: 11.338508, lng: 77.228287 },
  { name: 'Kuttagam', nameTa: 'குட்டகம்', lat: 11.338428, lng: 77.218669 },
  { name: 'Komara Palayam', nameTa: 'குமாரபாளையம்', lat: 11.343887, lng: 77.210387 },
  { name: 'Vaguthu Goundan Pudhur', nameTa: 'வகுத்து கவுண்டன் புதூர்', lat: 11.346879, lng: 77.197703 },
  { name: 'Thanneer Pandhal', nameTa: 'தண்ணீர் பந்தல்', lat: 11.339975, lng: 77.184485 },
  { name: 'ChellappamPalayam', nameTa: 'செல்லப்பம்பாளையம்', lat: 11.373151, lng: 77.189345 },
  { name: 'Vadugapalayam', nameTa: 'வடுகபாளையம்', lat: 11.364614, lng: 77.181862 },
  { name: 'Pungampalli', nameTa: 'புங்கம்பள்ளி', lat: 11.399562, lng: 77.184931 },
  { name: 'Nallur', nameTa: 'நல்லூர்', lat: 11.382340, lng: 77.172607 },
  { name: 'Thottipalayam', nameTa: 'தொட்டிபாளையம்', lat: 11.380819, lng: 77.191294 },
  { name: 'Pudhupalayam', nameTa: 'புதுப்பாளையம்', lat: 11.371064, lng: 77.165046 },
  { name: 'Ponnampalayam', nameTa: 'பொன்னம்பாளையம்', lat: 11.365626, lng: 77.161885 },
  { name: 'KanakarasamPalayam', nameTa: 'கனகரசம்பாளையம்', lat: 11.377483, lng: 77.158106 },
  { name: 'DhasamPalayam', nameTa: 'தாசம்பாளையம்', lat: 11.383829, lng: 77.158885 },
  { name: 'MadhamPalayam', nameTa: 'மாதம்பாளையம்', lat: 11.355930, lng: 77.138680 },
  { name: 'Muduthurai', nameTa: 'முதுதுறை', lat: 11.350478, lng: 77.131064 },
  { name: 'Meenampalayam', nameTa: 'மீனம்பாளையம்', lat: 11.345433, lng: 77.116046 },
  { name: 'Kaatupalayam', nameTa: 'காட்டுப்பாளையம்', lat: 11.348961, lng: 77.109568 },
  { name: 'Mel Muduthurai', nameTa: 'மேல் முதுதுறை', lat: 11.346506, lng: 77.102229 },
  { name: 'Irumborai', nameTa: 'இரும்பொறை', lat: 11.346223, lng: 77.094716 },
  { name: 'Kanuvakkarai', nameTa: 'கனுவாக்கரை', lat: 11.332270, lng: 77.116131 },
  { name: 'Sellappampalayam', nameTa: 'செல்லப்பம்பாளையம்', lat: 11.314626, lng: 77.144603 },
  { name: 'Peranayakkan Pudhur', nameTa: 'பெரநாயக்கன் புதூர்', lat: 11.315781, lng: 77.190394 }
];

const LOCAL_STORAGE_KEY = 'quickora_local_pois_cache_v1';
let _memoryCachedPois: Poi[] | null = null;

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
        _memoryCachedPois = parsed;
        return parsed;
      }
    }
  } catch {}
  return FALLBACK_POIS;
}

let _inFlightPoisPromise: Promise<Poi[]> | null = null;

/**
 * Fetch all active local POIs from Supabase `local_pois` table.
 * Coalesces concurrent callers and strips whitespace / newlines cleanly.
 */
export async function fetchLocalPois(forceRefresh = false): Promise<Poi[]> {
  if (!forceRefresh && _memoryCachedPois && _memoryCachedPois.length > 0) {
    return _memoryCachedPois;
  }

  if (!forceRefresh && _inFlightPoisPromise) {
    return _inFlightPoisPromise;
  }

  const task = (async (): Promise<Poi[]> => {
    try {
      const { data, error } = await supabase
        .from('local_pois')
        .select('id, name, name_ta, lat, lng, is_active')
        .eq('is_active', true)
        .order('name');

      if (error || !data || data.length === 0) {
        // Fallback query without is_active filter just in case
        const { data: allData, error: err2 } = await supabase
          .from('local_pois')
          .select('id, name, name_ta, lat, lng')
          .order('name');

        if (err2 || !allData || allData.length === 0) {
          return getInitialCachedPois();
        }

        return processAndCache(allData);
      }

      return processAndCache(data);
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
  const valid: Poi[] = rawList
    .filter((r: any) => !isNaN(Number(r.lat)) && !isNaN(Number(r.lng)))
    .map((r: any) => ({
      id: r.id,
      name: (r.name || '').trim().replace(/[\r\n]+/g, ' '),
      nameTa: (r.name_ta || r.nameTa || '').trim().replace(/[\r\n]+/g, ' '),
      lat: Number(r.lat),
      lng: Number(r.lng),
    }))
    .filter(p => p.name.length > 0);

  if (valid.length > 0) {
    _memoryCachedPois = valid;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(valid));
    } catch {}
    return valid;
  }

  return getInitialCachedPois();
}

/**
 * React hook to access live Supabase `local_pois` list (74+ locations).
 * Provides instant cached values on mount, then updates gracefully.
 * Automatically listens to live Supabase inserts/updates via Postgres Changes!
 */
export function useLocalPois(): Poi[] {
  const [pois, setPois] = useState<Poi[]>(getInitialCachedPois);

  useEffect(() => {
    let isCancelled = false;

    // 1. Initial fetch from Supabase
    fetchLocalPois().then(data => {
      if (!isCancelled && data && data.length > 0) {
        setPois(data);
      }
    });

    // 2. Realtime listener: whenever a row is inserted, updated, or deleted in `local_pois`
    const channelId = `local_pois_${Math.random().toString(36).substring(2, 9)}`;
    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'local_pois' },
        async () => {
          const fresh = await fetchLocalPois(true);
          if (!isCancelled && fresh && fresh.length > 0) {
            setPois([...fresh]);
          }
        }
      )
      .subscribe();

    return () => {
      isCancelled = true;
      try {
        supabase.removeChannel(channel);
      } catch {}
    };
  }, []);

  return pois;
}

/**
 * Filter POIs by search term across English name, Tamil name, or transliteration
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
      return nameMatch || taMatch;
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

