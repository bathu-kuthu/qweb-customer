import {
  Map as MapLibreMap,
  Marker as MapLibreMarker,
  NavigationControl,
  addProtocol,
  setWorkerUrl,
  type MarkerOptions,
  type NavigationControlOptions,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { Poi } from '../types';
import { ZONE_CENTER, ZONE_RADIUS_KM } from './serviceZone';

let _workerConfigured = false;
let _pmtilesRegistered = false;
export function ensurePmtilesProtocol() {
  if (!_workerConfigured) {
    try {
      setWorkerUrl(maplibreWorkerUrl);
      _workerConfigured = true;
    } catch {}
  }
  if (_pmtilesRegistered) return;
  try {
    const protocol = new Protocol();
    addProtocol('pmtiles', protocol.tile);
    _pmtilesRegistered = true;
  } catch (err) {
    console.warn('[QuickoraMapStyle] PMTiles protocol note:', err);
  }
}

/**
 * Lightweight MapLibre GL wrapper compatible with OlaMaps SDK call sites
 * so `pmtiles://` protocol works reliably without double-bundling MapLibre.
 */
export class QuickoraMapSdk {
  constructor(_opts?: any) {
    ensurePmtilesProtocol();
  }

  async init(options: any): Promise<MapLibreMap> {
    ensurePmtilesProtocol();
    return new MapLibreMap({
      ...options,
      style: options?.style || buildQuickoraVectorMapStyle(),
    });
  }

  addMarker(options?: MarkerOptions): MapLibreMarker {
    return new MapLibreMarker(options);
  }

  addNavigationControls(options?: NavigationControlOptions): NavigationControl {
    return new NavigationControl(options);
  }
}

export const PLACE_CORRECTIONS: Record<string, { en: string; ta: string }> = {
  'kvk samy st': { en: 'KVK Samy St', ta: 'கே.வி.கே. சாமி வீதி' },
  'ponnampalyam to sathy rd': { en: 'Ponnampalayam – Sathy Rd', ta: 'பொன்னம்பாளையம் – சத்தி சாலை' },
  'samadhi street': { en: 'Samadhi Street', ta: 'சமாதி வீதி' },
  'arulmigu kamatchiamman kovil s st': { en: 'Arulmigu Kamatchiamman Kovil South St', ta: 'அருள்மிகு காமாட்சியம்மன் கோவில் தெற்கு வீதி' },
  'irumborai': { en: 'Irumborai', ta: 'இரும்பொறை' },
  'kavilipalayam': { en: 'Kavilipalayam', ta: 'கவிலிபாளையம்' },
  'kallippaalayam': { en: 'Kallipalayam', ta: 'கள்ளிப்பாளையம்' },
  'chinnakallipatti': { en: 'Chinna Kallipatti', ta: 'சின்னக் கள்ளிப்பட்டி' },
  'mambala thottam street': { en: 'Mambazha Thottam St', ta: 'மாம்பழத் தோட்டம் தெரு' },
  'maraimali adigal street': { en: 'Maraimalai Adigal St', ta: 'மறைமலை அடிகள் வீதி' },
  'marampalayam': { en: 'Marampalayam', ta: 'மரம்பாளையம்' },
  'muduthurai': { en: 'Muduthurai', ta: 'முதுதுறை' },
  'mel muduthurai': { en: 'Mel Muduthurai', ta: 'மேல் முதுதுறை' },
  'paavadi': { en: 'Paavadi', ta: 'பாவாடி' },
  'sri othimalai murugan temple': { en: 'Sri Othimalai Murugan Temple', ta: 'ஸ்ரீ ஓதிமலை முருகன் கோவில்' },
  'srt theater rd': { en: 'SRT Theatre Rd', ta: 'எஸ்.ஆர்.டி. தியேட்டர் சாலை' },
  'kalainyar st': { en: 'Kalaignar St', ta: 'கலைஞர் தெரு' },
  'akkarai sengamppalli': { en: 'Akkarai Sengappalli', ta: 'அக்கரை செங்கப்பள்ளி' },
  'meenampalayam': { en: 'Meenampalayam', ta: 'மீனம்பாளையம்' },
  'karanur': { en: 'Karanur', ta: 'காரனூர்' },
  'othimalai': { en: 'Othimalai', ta: 'ஓதிமலை' },
  'n.m.mahal': { en: 'N.M. Mahal', ta: 'என்.எம். மஹால்' },
  '1st st': { en: '1st Street', ta: '1வது தெரு' },
  'asath st': { en: 'Asath Street', ta: 'அசாத் வீதி' },
  'sokkappa st': { en: 'Sokkappa Street', ta: 'சொக்கப்ப தெரு' },
  'lakshmi nagar': { en: 'Lakshmi Nagar', ta: 'லட்சுமி நகர்' },
  'punjai puliampatti': { en: 'Punjai Puliyampatti', ta: 'புஞ்சைப் புளியம்பட்டி' },
  'punjai puliyampatti': { en: 'Punjai Puliyampatti', ta: 'புஞ்சைப் புளியம்பட்டி' },
  'chellappampalayam': { en: 'Chellappampalayam', ta: 'செல்லப்பம்பாளையம்' },
  'sellappampalayam': { en: 'Chellappampalayam', ta: 'செல்லப்பம்பாளையம்' },
  'kanakarasampalayam': { en: 'Kanakarasampalayam', ta: 'கனகரசம்பாளையம்' },
  'dhasampalayam': { en: 'Dhasampalayam', ta: 'தாசம்பாளையம்' },
  'madhampalayam': { en: 'Madhampalayam', ta: 'மாதம்பாளையம்' },
};

export function sanitizeQuickoraPoiText(rawEn?: string, rawTa?: string): { en: string; ta: string } {
  const enTrim = (rawEn || '').trim().replace(/[\r\n]+/g, ' ');
  const taTrim = (rawTa || '').trim().replace(/[\r\n]+/g, ' ').replace(/\.+$/, '');
  const key = enTrim.toLowerCase().replace(/\s+/g, ' ');
  const fix = PLACE_CORRECTIONS[key];
  return {
    en: fix ? fix.en : enTrim,
    ta: fix ? fix.ta : taTrim,
  };
}

/**
 * Pure Quickora Gray + Rich Forest Green + Rich Water Blue + Crisp White Road Vector Map Style.
 * Uses CDN-backed OpenFreeMap vector tiles + grayscale terrain shading for sub-second loading.
 * Shows regional towns, villages, lakes, rivers, and mountains both inside and outside 10 km.
 */
export function buildQuickoraVectorMapStyle() {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      ne2_shaded: {
        type: 'raster',
        tiles: ['https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 6,
        attribution: '© Natural Earth',
      },
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution: '© OpenStreetMap contributors | OpenMapTiles',
      },
    },
    layers: [
      {
        id: 'qmap-ground-bg',
        type: 'background',
        paint: { 'background-color': '#E5E7EB' },
      },
      {
        id: 'qmap-natural-earth-terrain',
        type: 'raster',
        source: 'ne2_shaded',
        paint: {
          'raster-saturation': -1,
          'raster-contrast': 0.24,
          'raster-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.22, 11, 0.12, 13, 0.02],
        },
      },
      {
        id: 'qmap-landcover',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass', 'farmland', 'wetland', 'rock']]],
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            ['wood', 'forest'], '#5EA668',
            'grass', '#79BF82',
            'wetland', '#72AEA0',
            'rock', '#CFD4DC',
            '#DFE2E7',
          ],
          'fill-opacity': 0.9,
        },
      },
      {
        id: 'qmap-park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: { 'fill-color': '#53AC6C', 'fill-opacity': 0.88 },
      },
      {
        id: 'qmap-park-outline',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: { 'line-color': '#3D8953', 'line-width': 1, 'line-opacity': 0.7 },
      },
      {
        id: 'qmap-landuse',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial', 'school', 'hospital']]],
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'school', '#DCE2EB',
            'hospital', '#E4DFE4',
            'commercial', '#DCE0E6',
            'industrial', '#D5D9DF',
            '#DFE2E7',
          ],
          'fill-opacity': 0.78,
        },
      },
      {
        id: 'qmap-water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: {
          'fill-color': '#62A3CE',
          'fill-outline-color': '#4683AD',
        },
      },
      {
        id: 'qmap-waterway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#5394C2',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.3, 12, 2.2, 15, 4.0, 18, 7.0],
        },
      },
      {
        id: 'qmap-buildings',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 13,
        paint: {
          'fill-color': '#D5DAE2',
          'fill-outline-color': '#BFC5D0',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.5, 15, 0.9],
        },
      },
      {
        id: 'qmap-roads-major-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk', 'primary'], '#9DA6B5',
            '#B6BECB',
          ],
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            8, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 2.4, 1.1],
            11, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 5.2, 3.2],
            14, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 10.5, 7.5],
            17, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 22, 16.5],
          ],
        },
      },
      {
        id: 'qmap-roads-minor-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11.5,
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#C9CFD9',
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 11.5, 1.2, 14, 4.4, 17, 12],
        },
      },
      {
        id: 'qmap-roads-minor-fill',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11.5,
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'class'], ['track', 'service'], '#F3F5F7', '#FFFFFF'],
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 11.5, 0.5, 14, 2.8, 17, 9.2],
        },
      },
      {
        id: 'qmap-roads-major-fill',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            8, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 1.5, 0.5],
            11, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 3.6, 2.0],
            14, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 8.0, 5.4],
            17, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 18.0, 13.0],
          ],
        },
      },
      {
        id: 'qmap-water-name-point',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'water_name',
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 10.5, 13, 12.5, 16, 14.5],
          'text-max-width': 8,
        },
        paint: {
          'text-color': '#1B486B',
          'text-halo-color': 'rgba(255,255,255,0.92)',
          'text-halo-width': 2.2,
        },
      },
      {
        id: 'qmap-water-name-line',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'water_name',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 14, 12],
          'symbol-spacing': 260,
        },
        paint: {
          'text-color': '#1B486B',
          'text-halo-color': 'rgba(255,255,255,0.92)',
          'text-halo-width': 2,
        },
      },
      {
        id: 'qmap-mountain-peak',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'mountain_peak',
        minzoom: 8.5,
        layout: {
          'text-field': [
            'concat',
            '▲ ',
            ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
            ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['get', 'ele']], ' m'], ''],
          ],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 10, 13, 12],
          'text-line-height': 1.15,
          'text-padding': 6,
        },
        paint: {
          'text-color': '#1E4D2B',
          'text-halo-color': 'rgba(255,255,255,0.94)',
          'text-halo-width': 2.2,
        },
      },
      {
        id: 'qmap-road-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 11,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name_int'], ['get', 'name'], ['get', 'ref']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 12.5, 16, 14, 18, 16],
          'text-letter-spacing': 0.02,
          'text-max-angle': 45,
          'symbol-spacing': 135,
        },
        paint: {
          'text-color': '#1E293B',
          'text-halo-color': '#FFFFFF',
          'text-halo-width': 2.4,
        },
      },
      {
        id: 'qmap-place-city',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 4,
        filter: ['==', ['get', 'class'], 'city'],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 7, 13.5, 11, 16.5, 14, 19],
          'text-padding': 8,
        },
        paint: {
          'text-color': '#1E293B',
          'text-halo-color': 'rgba(255,255,255,0.96)',
          'text-halo-width': 2.5,
        },
      },
      {
        id: 'qmap-place-town',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 7.5,
        filter: ['==', ['get', 'class'], 'town'],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11.5, 12, 14, 15, 16],
          'text-padding': 6,
        },
        paint: {
          'text-color': '#334155',
          'text-halo-color': 'rgba(255,255,255,0.95)',
          'text-halo-width': 2.3,
        },
      },
      {
        id: 'qmap-place-village',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 9.0,
        filter: ['in', ['get', 'class'], ['literal', ['village', 'suburb']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9.0, 10, 13, 12.5, 15.5, 14],
          'text-padding': 6,
        },
        paint: {
          'text-color': '#475569',
          'text-halo-color': 'rgba(255,255,255,0.95)',
          'text-halo-width': 2.2,
        },
      },
      {
        id: 'qmap-place-hamlet',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 12.2,
        filter: ['in', ['get', 'class'], ['literal', ['hamlet', 'neighbourhood', 'quarter']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.2, 10, 15, 12.5],
          'text-padding': 5,
        },
        paint: {
          'text-color': '#64748B',
          'text-halo-color': 'rgba(255,255,255,0.94)',
          'text-halo-width': 2.0,
        },
      },
    ],
  };
}

export function getQuickoraVectorStyleUrl(): any {
  return buildQuickoraVectorMapStyle();
}

/**
 * Lazily attaches Overture Maps building footprints (houses) and commercial places
 * AFTER the base vector map is already interactive, keeping initial load sub-second.
 */
export function mountQuickoraEnrichedLayersDeferred(map: any) {
  if (!map) return;
  ensurePmtilesProtocol();

  const attach = () => {
    try {
      if (!map || !map.getStyle?.()) return;

      const roadLabelAnchor = map.getLayer('qmap-water-name-point')
        ? 'qmap-water-name-point'
        : map.getLayer('qmap-road-labels')
          ? 'qmap-road-labels'
          : undefined;

      if (!map.getSource('overture-buildings')) {
        map.addSource('overture-buildings', {
          type: 'vector',
          url: 'pmtiles://https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-10-21.0/buildings.pmtiles',
          attribution: '© Overture Maps Foundation, Microsoft, Google Open Buildings',
        });
      }

      if (!map.getLayer('overture-buildings-2d')) {
        map.addLayer(
          {
            id: 'overture-buildings-2d',
            type: 'fill',
            source: 'overture-buildings',
            'source-layer': 'building',
            minzoom: 13.5,
            paint: {
              'fill-color': '#D3D8E0',
              'fill-outline-color': '#B8C0CC',
              'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0.55, 15.5, 0.92],
            },
          },
          roadLabelAnchor
        );
      }

      if (!map.getSource('overture-places')) {
        map.addSource('overture-places', {
          type: 'vector',
          url: 'pmtiles://https://tiles.overturemaps.org/2026-10-21.0/places.pmtiles',
          attribution: '© Overture Maps Foundation (Places)',
        });
      }

      if (!map.getLayer('overture-places-labels')) {
        map.addLayer({
          id: 'overture-places-labels',
          type: 'symbol',
          source: 'overture-places',
          'source-layer': 'place',
          minzoom: 14.8,
          filter: ['>=', ['coalesce', ['get', 'confidence'], 0], 0.55],
          layout: {
            'text-field': ['coalesce', ['get', '@name'], ''],
            'text-font': ['Noto Sans Regular'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 14.8, 10.5, 17, 12.5, 18.5, 14],
            'text-padding': 4,
            'text-max-width': 9,
          },
          paint: {
            'text-color': '#475569',
            'text-halo-color': 'rgba(255, 255, 255, 0.95)',
            'text-halo-width': 2.0,
          },
        });
      }
    } catch (err) {
      console.warn('[QuickoraMapStyle] Deferred Overture mount note:', err);
    }
  };

  setTimeout(attach, 60);
}

export function buildNeutralZoneCircleGeoJson(
  centerLng = ZONE_CENTER.lng,
  centerLat = ZONE_CENTER.lat,
  radiusKm = ZONE_RADIUS_KM
) {
  const points = 72;
  const coords: [number, number][] = [];
  for (let i = 0; i <= points; i++) {
    const angle = (i / points) * 2 * Math.PI;
    const dLat = (radiusKm / 6371) * (180 / Math.PI);
    const dLng = dLat / Math.cos((centerLat * Math.PI) / 180);
    coords.push([centerLng + dLng * Math.cos(angle), centerLat + dLat * Math.sin(angle)]);
  }
  return {
    type: 'Feature' as const,
    geometry: {
      type: 'Polygon' as const,
      coordinates: [coords],
    },
    properties: { radiusKm },
  };
}

function createCrispPoiSprite(
  text: string,
  poiType: Poi['poiType'] = 'village',
  zoomTier: 1 | 2 | 3 = 1
): ImageData | null {
  if (typeof document === 'undefined' || !text) return null;
  const scale = 2;
  const isTown = poiType === 'town';
  const isVillage = poiType === 'village' || zoomTier === 1;
  const fontSize = isTown ? 14 : isVillage ? 12.5 : zoomTier === 2 ? 11.5 : 11;
  const fontWeight = isTown ? 700 : isVillage ? 600 : 500;
  const hasTamil = /[\u0B80-\u0BFF]/.test(text);
  const font = `${fontWeight} ${fontSize}px ${
    hasTamil ? "'Noto Sans Tamil', 'Satoshi', system-ui, sans-serif" : "'Satoshi', system-ui, sans-serif"
  }`;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return null;
  mctx.font = font;
  const textW = mctx.measureText(text).width;

  const padX = isTown ? 9 : 8;
  const padY = 5;
  const cssW = Math.ceil(textW + padX * 2);
  const cssH = Math.ceil(fontSize * 1.35 + padY * 2);

  const canvas = document.createElement('canvas');
  canvas.width = cssW * scale;
  canvas.height = cssH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.lineWidth = isTown ? 4.5 : 4.0;
  ctx.strokeText(text, cssW / 2, cssH / 2);

  ctx.fillStyle = isTown ? '#0F172A' : isVillage ? '#1E293B' : zoomTier === 2 ? '#334155' : '#475569';
  ctx.fillText(text, cssW / 2, cssH / 2);

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

const POI_LAYER_IDS = ['quickora-poi-villages', 'quickora-poi-landmarks', 'quickora-poi-streets'] as const;

/**
 * Adds or updates HarfBuzz-shaped Satoshi + Noto Sans Tamil POI text labels (ZERO dots)
 * across 3 zoom-gated layers:
 * - `quickora-poi-villages` (minzoom: 9.0) — shows town & surrounding village names on zoom-out!
 * - `quickora-poi-landmarks` (minzoom: 12.5) — shows village sub-locations & landmarks
 * - `quickora-poi-streets` (minzoom: 14.2) — shows streets at street-level zoom
 */
export function syncQuickoraPoiLabelsOnMap(
  map: any,
  pois: Poi[],
  isTamil: boolean,
  onPoiClick?: (poi: Poi) => void
) {
  if (!map) return;

  const buildGeoJson = () => ({
    type: 'FeatureCollection' as const,
    features: (pois || [])
      .filter(p => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
      .map((p, idx) => {
        const clean = sanitizeQuickoraPoiText(p.name, p.nameTa);
        const label = isTamil && clean.ta ? clean.ta : clean.en;
        const isTown = p.poiType === 'town' || clean.en.toLowerCase() === 'punjai puliyampatti';
        const poiType = isTown ? 'town' : (p.poiType || 'village');
        const zoomTier: 1 | 2 | 3 = isTown
          ? 1
          : p.zoomTier || (poiType === 'village' ? 1 : poiType === 'street' ? 3 : 2);
        const priority = isTown ? 1 : zoomTier === 1 ? 2 : zoomTier === 2 ? 5 : 8;

        const slug = clean.en.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28) || String(idx);
        const spriteKey = `qpoi_${slug}_t${zoomTier}_${isTamil ? 'ta' : 'en'}`;
        if (label && !map.hasImage(spriteKey)) {
          const img = createCrispPoiSprite(label, poiType, zoomTier);
          if (img) {
            try {
              map.addImage(spriteKey, img, { pixelRatio: 2 });
            } catch {}
          }
        }
        return {
          type: 'Feature' as const,
          id: idx + 1,
          geometry: {
            type: 'Point' as const,
            coordinates: [Number(p.lng), Number(p.lat)],
          },
          properties: {
            id: p.id ?? idx + 1,
            name: clean.en,
            nameTa: clean.ta || clean.en,
            lat: Number(p.lat),
            lng: Number(p.lng),
            poiType,
            zoomTier,
            parentLocality: p.parentLocality || '',
            spriteKey,
            priority,
          },
        };
      }),
  });

  const existingSource = map.getSource('quickora-local-pois-source');
  if (existingSource) {
    existingSource.setData(buildGeoJson());
    return;
  }

  // Defer sprite canvas work slightly so first WebGL frame never drops
  const mountLayers = () => {
    try {
      if (map.getSource('quickora-local-pois-source')) return;
      map.addSource('quickora-local-pois-source', {
        type: 'geojson',
        data: buildGeoJson(),
      });

      // Layer 1: Town & Village Names — visible on zoom-out (minzoom 9.0)
      map.addLayer({
        id: 'quickora-poi-villages',
        type: 'symbol',
        source: 'quickora-local-pois-source',
        minzoom: 9.0,
        filter: ['<=', ['get', 'zoomTier'], 1],
        layout: {
          'icon-image': ['get', 'spriteKey'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 9.0, 0.72, 11.5, 0.84, 14, 0.96, 17, 1.12],
          'icon-allow-overlap': false,
          'icon-padding': 6,
          'symbol-sort-key': ['get', 'priority'],
        },
      });

      // Layer 2: Village Locations & Landmarks (minzoom 12.5)
      map.addLayer({
        id: 'quickora-poi-landmarks',
        type: 'symbol',
        source: 'quickora-local-pois-source',
        minzoom: 12.5,
        filter: ['==', ['get', 'zoomTier'], 2],
        layout: {
          'icon-image': ['get', 'spriteKey'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.78, 15, 0.94, 17.5, 1.08],
          'icon-allow-overlap': false,
          'icon-padding': 5,
          'symbol-sort-key': ['get', 'priority'],
        },
      });

      // Layer 3: Street Names (minzoom 14.2)
      map.addLayer({
        id: 'quickora-poi-streets',
        type: 'symbol',
        source: 'quickora-local-pois-source',
        minzoom: 14.2,
        filter: ['>=', ['get', 'zoomTier'], 3],
        layout: {
          'icon-image': ['get', 'spriteKey'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 14.2, 0.8, 16.5, 0.98, 18.5, 1.1],
          'icon-allow-overlap': false,
          'icon-padding': 4,
          'symbol-sort-key': ['get', 'priority'],
        },
      });

      if (onPoiClick && !map.__quickoraPoiListenersBound) {
        map.__quickoraPoiListenersBound = true;
        for (const layerId of POI_LAYER_IDS) {
          map.on('click', layerId, (e: any) => {
            const feat = e.features?.[0];
            if (!feat?.properties) return;
            const props = feat.properties;
            onPoiClick({
              id: props.id,
              name: props.name,
              nameTa: props.nameTa || props.name,
              lat: Number(props.lat),
              lng: Number(props.lng),
              poiType: props.poiType,
              zoomTier: Number(props.zoomTier) as 1 | 2 | 3,
              parentLocality: props.parentLocality || undefined,
            });
          });
          map.on('mouseenter', layerId, () => {
            map.getCanvas().style.cursor = 'pointer';
          });
          map.on('mouseleave', layerId, () => {
            map.getCanvas().style.cursor = '';
          });
        }
      }
    } catch (err) {
      console.warn('[QuickoraMapStyle] Failed to mount POI labels:', err);
    }
  };

  if (typeof requestAnimationFrame !== 'undefined') {
    requestAnimationFrame(mountLayers);
  } else {
    mountLayers();
  }
}

