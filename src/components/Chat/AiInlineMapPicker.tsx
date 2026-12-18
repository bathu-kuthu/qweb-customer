import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Crosshair, Minus, Plus } from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { AiLang, AiResolvedPlace } from '../../services/quickoraAiService';
import { getOlaMapStyleConfig, OLA_API_KEY, olaMapsService } from '../../services/olaMapsService';
import { getClosestPoi } from '../../services/poiService';
import { Poi } from '../../types';
import {
  buildNeutralZoneCircleGeoJson,
  mountQuickoraEnrichedLayersDeferred,
  QuickoraMapSdk,
  syncQuickoraPoiLabelsOnMap,
} from '../../utils/quickoraMapStyle';
import { distanceKm as haversineKm, ZONE_CENTER, ZONE_RADIUS_KM } from '../../utils/serviceZone';

interface AiInlineMapPickerProps {
  target: 'pickup' | 'drop';
  lang: AiLang;
  initialCoords?: { lat: number; lng: number } | null;
  pois: Poi[];
  onCancel: () => void;
  onConfirm: (place: AiResolvedPlace) => void;
}

export const AiInlineMapPicker: React.FC<AiInlineMapPickerProps> = ({
  target,
  lang,
  initialCoords,
  pois,
  onCancel,
  onConfirm,
}) => {
  const startLat = initialCoords?.lat ?? ZONE_CENTER.lat;
  const startLng = initialCoords?.lng ?? ZONE_CENTER.lng;

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const mapLoadedRef = useRef(false);
  const poisRef = useRef<Poi[]>(pois);
  poisRef.current = pois;

  useEffect(() => {
    if (!mapRef.current || !mapLoadedRef.current) return;
    try {
      syncQuickoraPoiLabelsOnMap(mapRef.current, pois, lang === 'ta');
    } catch {}
  }, [pois, lang]);

  const [coords, setCoords] = useState<{ lat: number; lng: number }>({ lat: startLat, lng: startLng });
  const [placeName, setPlaceName] = useState<string>(
    lang === 'ta' ? 'புஞ்சைப் புளியம்பட்டி' : 'Punjai Puliyampatti'
  );
  const [placeSub, setPlaceSub] = useState<string>('Punjai Puliyampatti, Tamil Nadu');
  const [fullAddress, setFullAddress] = useState<string>('Punjai Puliyampatti, Tamil Nadu');
  const [isDragging, setIsDragging] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);

  const distFromZone = Number(haversineKm(coords.lat, coords.lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
  const inZone = distFromZone <= ZONE_RADIUS_KM;
  const pickupBlockedOutside = target === 'pickup' && !inZone;

  const resolveCenterAddress = async (lat: number, lng: number, signal?: AbortSignal) => {
    setIsResolving(true);
    try {
      const closest = getClosestPoi(poisRef.current, lat, lng);
      const isCloseLocal = closest && haversineKm(lat, lng, closest.lat, closest.lng) < 0.25;

      if (isCloseLocal && closest) {
        olaMapsService.recordLocalShortCircuit();
        const cleanName = closest.name.charAt(0).toUpperCase() + closest.name.slice(1);
        setPlaceName(cleanName);
        setPlaceSub(closest.nameTa ? `${closest.nameTa} · Punjai Puliyampatti` : 'Punjai Puliyampatti Zone');
        setFullAddress(`${cleanName}, Punjai Puliyampatti`);
        return;
      }

      const rev = await olaMapsService.reverseGeocode(lat, lng, signal);
      if (signal?.aborted) return;

      if (rev && rev.trim()) {
        const parts = rev
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s && !/^\d{6}$/.test(s) && s.toLowerCase() !== 'india');
        const main = parts[0] || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        const sub = parts.slice(1, 3).join(', ') || 'Tamil Nadu';
        setPlaceName(main);
        setPlaceSub(sub);
        setFullAddress(rev.trim());
      } else {
        const fallback = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        setPlaceName(fallback);
        setPlaceSub('Pinned on Quickora Map');
        setFullAddress(fallback);
      }
    } catch {
      // keep existing label
    } finally {
      if (!signal?.aborted) setIsResolving(false);
    }
  };

  useEffect(() => {
    if (!mapContainerRef.current) return;
    let isMounted = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeAbort: AbortController | null = null;

    const init = async () => {
      try {
        const sdk = new QuickoraMapSdk({ apiKey: OLA_API_KEY, mode: '2d' });
        const map = await sdk.init({
          ...getOlaMapStyleConfig(),
          container: mapContainerRef.current!,
          center: [startLng, startLat],
          zoom: target === 'drop' ? 13.5 : 15,
          attributionControl: { compact: true },
        });
        if (!isMounted) {
          try { map.remove(); } catch {}
          return;
        }
        mapRef.current = map;

        map.on('load', () => {
          if (!isMounted) return;
          mapLoadedRef.current = true;
          try {
            mountQuickoraEnrichedLayersDeferred(map);
            const circle = buildNeutralZoneCircleGeoJson(ZONE_CENTER.lng, ZONE_CENTER.lat, ZONE_RADIUS_KM);
            map.addSource('qai-map-zone', { type: 'geojson', data: circle });
            map.addLayer({
              id: 'qai-map-zone-line',
              type: 'line',
              source: 'qai-map-zone',
              paint: {
                'line-color': '#64748B',
                'line-width': 1.5,
                'line-dasharray': [4, 4],
                'line-opacity': 0.55,
              },
            });
            syncQuickoraPoiLabelsOnMap(map, poisRef.current, lang === 'ta');
          } catch {}

          // Resolve initial center label
          activeAbort = new AbortController();
          resolveCenterAddress(startLat, startLng, activeAbort.signal);
        });

        let lastResLat = startLat;
        let lastResLng = startLng;

        map.on('dragstart', () => {
          if (isMounted) setIsDragging(true);
          if (timer) clearTimeout(timer);
        });

        map.on('moveend', () => {
          if (!isMounted) return;
          setIsDragging(false);
          const c = map.getCenter();
          if (!c) return;
          setCoords({ lat: c.lat, lng: c.lng });
          if (haversineKm(lastResLat, lastResLng, c.lat, c.lng) < 0.035) {
            return;
          }
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (!isMounted) return;
            lastResLat = c.lat;
            lastResLng = c.lng;
            if (activeAbort) activeAbort.abort();
            activeAbort = new AbortController();
            resolveCenterAddress(c.lat, c.lng, activeAbort.signal);
          }, 700);
        });
      } catch (err) {
        console.warn('[AiInlineMapPicker] Map init notice:', err);
      }
    };

    init();

    return () => {
      isMounted = false;
      if (timer) clearTimeout(timer);
      if (activeAbort) activeAbort.abort();
      if (mapRef.current) {
        try { mapRef.current.remove(); } catch {}
        mapRef.current = null;
      }
    };
  }, [startLat, startLng, target, lang]);

  const handleLocateGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation || !mapRef.current) return;
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocatingGps(false);
        const { latitude, longitude } = pos.coords;
        setCoords({ lat: latitude, lng: longitude });
        mapRef.current?.flyTo({ center: [longitude, latitude], zoom: 15.5, speed: 1.4 });
      },
      () => setIsLocatingGps(false),
      { enableHighAccuracy: true, timeout: 6500, maximumAge: 30000 }
    );
  };

  const handleConfirmPin = () => {
    if (pickupBlockedOutside) return;
    onConfirm({
      name: placeName,
      subtitle: placeSub,
      address: fullAddress,
      lat: coords.lat,
      lng: coords.lng,
      distanceFromZoneKm: distFromZone,
      inZone,
      source: 'ola_maps',
    });
  };

  return (
    <div className="qai-map-picker-overlay" role="dialog" aria-modal="true" aria-label="Pick location on map">
      {/* Unobstructed >= 68% Interactive Map Stage */}
      <div className="qai-map-picker-stage">
        <div ref={mapContainerRef} className="qai-map-picker-canvas" />

        <div className="qai-map-picker-top">
          <button type="button" className="qai-map-back-btn" onClick={onCancel} aria-label="Back to assistant">
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <div className={`qai-map-mode-pill ${target}`}>
            <span className={`qai-map-mode-dot ${target}`} aria-hidden="true" />
            <span>
              {target === 'pickup'
                ? lang === 'ta'
                  ? 'பிக்கப் இடத்தை நகர்த்தி தேர்வு செய்'
                  : lang === 'en'
                  ? 'Drag map to set Pickup'
                  : 'Map-ah nagathi Pickup select pannu'
                : lang === 'ta'
                ? 'டிராப் இடத்தை நகர்த்தி தேர்வு செய்'
                : lang === 'en'
                ? 'Drag map to set Drop'
                : 'Map-ah nagathi Drop select pannu'}
            </span>
          </div>
        </div>

        {/* Dead-Center Pin */}
        <div className={`qai-map-center-pin ${isDragging ? 'lifted' : ''}`} aria-hidden="true">
          <span className={`qai-map-pin-tag ${target}`}>{target === 'pickup' ? 'PICKUP' : 'DROP'}</span>
          <span className={`qai-map-pin-head ${target}`}>
            <span className="qai-map-pin-dot" />
          </span>
          <span className="qai-map-pin-stem" />
          <span className="qai-map-pin-shadow" />
        </div>

        {/* Zoom & GPS Controls */}
        <div className="qai-map-controls">
          <button type="button" className="qai-map-ctrl-btn" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in">
            <Plus size={17} aria-hidden="true" />
          </button>
          <button type="button" className="qai-map-ctrl-btn" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out">
            <Minus size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`qai-map-ctrl-btn ${isLocatingGps ? 'locating' : ''}`}
            onClick={handleLocateGps}
            aria-label="Center on my GPS"
          >
            <Crosshair size={17} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Compact Bottom Confirm Sheet */}
      <div className="qai-map-picker-footer">
        <div className="qai-map-addr-row">
          <span className={`qai-step-dot ${target}`} aria-hidden="true" />
          <div className="qai-map-addr-copy">
            <strong>{isResolving ? (lang === 'ta' ? 'இடம் சரிபார்க்கிறது...' : 'Pinpointing...') : placeName}</strong>
            <span>{placeSub} · {distFromZone} km</span>
          </div>
        </div>

        {pickupBlockedOutside && (
          <p className="qai-map-zone-warn">
            {lang === 'ta'
              ? `பிக்கப் ${ZONE_RADIUS_KM} கி.மீ எல்லைக்குள் இருக்க வேண்டும்.`
              : lang === 'en'
              ? `Pickup must be inside the ${ZONE_RADIUS_KM} km Puliyampatti zone.`
              : `Pickup ${ZONE_RADIUS_KM} km Puliyampatti circle-kulla irukkanum.`}
          </p>
        )}

        <button
          type="button"
          className="qai-primary-btn"
          disabled={pickupBlockedOutside || isResolving}
          onClick={handleConfirmPin}
        >
          <span>
            {target === 'pickup'
              ? lang === 'ta'
                ? 'பிக்கப் உறுதி செய்'
                : lang === 'en'
                ? 'Confirm Pickup Pin'
                : 'Pickup Confirm Pannu'
              : lang === 'ta'
              ? 'டிராப் உறுதி செய்'
              : lang === 'en'
              ? 'Confirm Drop Pin'
              : 'Drop Confirm Pannu'}
          </span>
          <Check size={17} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

