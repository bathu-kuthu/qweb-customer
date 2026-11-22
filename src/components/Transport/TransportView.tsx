import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import {
  ALL_VEHICLES,
  DEFAULT_PUNJAI_PULIYAMPATTI,
  useLocalPois,
  FeeConfigService,
  calculateDistanceKm,
  getRoute,
  RideService,
  RouteResult,
  getClosestPoi,
} from '../../services/rideService';
import { olaMapsService, PlacePrediction, OLA_API_KEY, getOlaMapStyleConfig } from '../../services/olaMapsService';
import { Poi, LocationPoint, Vehicle, Ride, FareState, DomainType } from '../../types';
import { isInsideServiceZone, isLongDistanceDropAllowed, ZONE_CENTER, ZONE_RADIUS_KM } from '../../utils/serviceZone';
import {
  QuickoraMapSdk,
  mountQuickoraEnrichedLayersDeferred,
  syncQuickoraPoiLabelsOnMap,
  buildNeutralZoneCircleGeoJson,
} from '../../utils/quickoraMapStyle';
import { ActiveRideTracker } from './ActiveRideTracker';
import {
  AlertTriangle,
  Sparkles,
  ShieldCheck,
  Bike,
  Car,
  Package,
  Plus,
  Minus,
  Crosshair,
  Search,
  X,
  MapPin,
  Landmark,
  Map as MapIcon,
  Check,
  ArrowRight,
  ArrowLeft,
  Navigation,
  Edit3,
  HelpCircle,
} from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';
import './TransportView.css';

export interface TransportViewProps {
  openAuthModal: () => void;
  openNotifications?: () => void;
  openProfile?: () => void;
  setDomain?: (d: DomainType) => void;
  initialVehicleCategory?: 'taxi' | 'logistics';
}

type BookingStep = 'pickup' | 'drop' | 'vehicles';
type InputMode = 'map' | 'search';

export const TransportView: React.FC<TransportViewProps> = ({
  openAuthModal,
  initialVehicleCategory = 'taxi',
}) => {
  const { lang } = useLanguage();
  const { user } = useAuth();
  const isTamil = lang === 'ta';

  // ── POIs State (Live Supabase local_pois) ──
  const pois = useLocalPois();

  // ── Direct Map-First Booking State (Drops directly on Pickup Pin!) ──
  const [bookingStep, setBookingStep] = useState<BookingStep>('pickup');
  const [inputMode, setInputMode] = useState<InputMode>('map');
  const [showStepGuide, setShowStepGuide] = useState(true);

  // Pickup & Drop Points
  const [pickupPoi, setPickupPoi] = useState<Poi>(DEFAULT_PUNJAI_PULIYAMPATTI);
  const [pickupSource, setPickupSource] = useState<'default' | 'current' | 'map' | 'search'>('default');
  const [dropPoi, setDropPoi] = useState<Poi | null>(null);
  const [dropSource, setDropSource] = useState<'map' | 'search' | 'current' | null>(null);

  // Current GPS Resolution State
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [userGpsCoords, setUserGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Live Map Crosshair Selection State (for both Pickup & Drop steps on the SAME map)
  const [mapPickCoords, setMapPickCoords] = useState<{ lat: number; lng: number }>({
    lat: DEFAULT_PUNJAI_PULIYAMPATTI.lat,
    lng: DEFAULT_PUNJAI_PULIYAMPATTI.lng,
  });
  const [mapPickAddress, setMapPickAddress] = useState<string>('');
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);

  // Inline Top Search Bar State (No modal / page redirect!)
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Selected Vehicle & Confirm Ride Prompt
  const [vehicleTab, setVehicleTab] = useState<'all' | 'taxi' | 'logistics'>(
    initialVehicleCategory === 'logistics' ? 'logistics' : 'all'
  );
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle>(() => {
    if (initialVehicleCategory === 'logistics') {
      return ALL_VEHICLES.find(v => v.category === 'logistics') || ALL_VEHICLES[0];
    }
    return ALL_VEHICLES[0];
  });
  const [isVehicleSelectedForConfirm, setIsVehicleSelectedForConfirm] = useState(false);

  useEffect(() => {
    if (initialVehicleCategory === 'logistics') {
      setVehicleTab('logistics');
      const logVeh = ALL_VEHICLES.find(v => v.category === 'logistics');
      if (logVeh) setSelectedVehicle(logVeh);
    } else if (initialVehicleCategory === 'taxi') {
      setVehicleTab('all');
      const taxiVeh = ALL_VEHICLES.find(v => v.category === 'taxi');
      if (taxiVeh) setSelectedVehicle(taxiVeh);
    }
  }, [initialVehicleCategory]);

  // Fares, Route & Booking State
  const [allFares, setAllFares] = useState<Record<string, FareState>>({});
  const [calculating, setCalculating] = useState(false);
  const [routeData, setRouteData] = useState<RouteResult | null>(null);
  const [receiverPhone, setReceiverPhone] = useState('');
  const [logisticsDetails, setLogisticsDetails] = useState('');
  const [bookingLoading, setBookingLoading] = useState(false);
  const [activeRide, setActiveRide] = useState<Ride | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Map SDK & Markers Refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomSheetRef = useRef<HTMLDivElement | null>(null);
  const olaMapInstanceRef = useRef<any>(null);
  const olaMapsSdkRef = useRef<any>(null);
  const pickupMarkerRef = useRef<any>(null);
  const dropMarkerRef = useRef<any>(null);
  const vehicleMarkerRef = useRef<any>(null);
  const userGpsMarkerRef = useRef<any>(null);
  const isMapLoadedRef = useRef(false);
  const hasFetchedGpsRef = useRef(false);
  const resolvedGpsRef = useRef<{ lat: number; lng: number; address: string; inZone: boolean } | null>(null);
  const programmaticMoveRef = useRef(false);

  const [bottomSheetHeight, setBottomSheetHeight] = useState(210);

  const stepRef = useRef<BookingStep>('pickup');
  stepRef.current = bookingStep;
  const userRef = useRef(user);
  userRef.current = user;
  const pickupPoiRef = useRef<Poi>(pickupPoi);
  pickupPoiRef.current = pickupPoi;
  const isCrosshairActive = bookingStep === 'pickup' || bookingStep === 'drop';

  const flyMapTo = useCallback((lng: number, lat: number, zoom: number, speed = 1.25) => {
    const map = olaMapInstanceRef.current;
    if (!map) return;
    programmaticMoveRef.current = true;
    map.flyTo({ center: [lng, lat], zoom, speed });
  }, []);

  // Helper: Resolve Current GPS quickly (Zoom to GPS if in 10km circle, else Punjai Puliyampatti)
  const detectCurrentLocation = useCallback(
    async (applyTo: 'auto' | 'pickup' | 'drop'): Promise<{ lat: number; lng: number; name: string; inZone: boolean } | null> => {
      if (typeof window === 'undefined' || !('geolocation' in navigator)) {
        setGpsNotice(
          isTamil
            ? 'உங்கள் உலாவியில் GPS ஆதரவு இல்லை — புஞ்சை புளியம்பட்டி மையமாகக் காட்டப்படுகிறது.'
            : 'Browser location is unavailable — centered on Punjai Puliyampatti.'
        );
        return null;
      }

      setIsLocatingGps(true);
      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;
            const inZone = isInsideServiceZone(lat, lng);

            let shortName = isTamil ? 'தற்போதைய இடம்' : 'Current Location';
            try {
              const addr = await olaMapsService.reverseGeocode(lat, lng);
              if (typeof addr === 'string' && addr.trim()) {
                shortName = addr.split(',')[0].trim();
              }
            } catch {
              // keep fallback
            }

            const closest = getClosestPoi(pois, lat, lng);
            if (closest && calculateDistanceKm(lat, lng, closest.lat, closest.lng) < 0.2) {
              shortName = isTamil && closest.nameTa ? closest.nameTa : closest.name;
            }

            resolvedGpsRef.current = { lat, lng, address: shortName, inZone };
            setUserGpsCoords({ lat, lng });
            setIsLocatingGps(false);

            if (inZone) {
              setGpsNotice(null);
              const livePoi: Poi = {
                name: shortName,
                nameTa: shortName,
                lat,
                lng,
              };

              if (applyTo === 'auto' || applyTo === 'pickup') {
                setPickupPoi(livePoi);
                setPickupSource('current');
                setMapPickCoords({ lat, lng });
                setMapPickAddress(shortName);
              } else if (applyTo === 'drop') {
                setDropPoi(livePoi);
                setDropSource('current');
                setMapPickCoords({ lat, lng });
                setMapPickAddress(shortName);
              }

              if (olaMapInstanceRef.current) {
                flyMapTo(lng, lat, 15.2, 1.4);
              }
            } else {
              // Outside 10km delivery circle → keep Punjai Puliyampatti as main center!
              setGpsNotice(
                isTamil
                  ? 'நீங்கள் 10 கி.மீ சேவை எல்லைக்கு வெளியே உள்ளீர்கள் — புஞ்சை புளியம்பட்டி மையமாகக் காட்டப்படுகிறது.'
                  : 'Your current location is outside the 10 km delivery circle — centered on Punjai Puliyampatti.'
              );
              if (applyTo === 'auto' || applyTo === 'pickup') {
                setPickupPoi(DEFAULT_PUNJAI_PULIYAMPATTI);
                setPickupSource('default');
                setMapPickCoords({
                  lat: DEFAULT_PUNJAI_PULIYAMPATTI.lat,
                  lng: DEFAULT_PUNJAI_PULIYAMPATTI.lng,
                });
                setMapPickAddress(
                  isTamil ? DEFAULT_PUNJAI_PULIYAMPATTI.nameTa : DEFAULT_PUNJAI_PULIYAMPATTI.name
                );
              }
              if (olaMapInstanceRef.current) {
                flyMapTo(ZONE_CENTER.lng, ZONE_CENTER.lat, 13.5, 1.2);
              }
            }

            resolve({ lat, lng, name: shortName, inZone });
          },
          () => {
            setIsLocatingGps(false);
            setGpsNotice(
              isTamil
                ? 'தற்போதைய இருப்பிடம் கிடைக்கவில்லை — புஞ்சை புளியம்பட்டி மையமாகக் காட்டப்படுகிறது.'
                : 'Location permission off — centered on Punjai Puliyampatti.'
            );
            resolve(null);
          },
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
        );
      });
    },
    [isTamil, pois]
  );

  // Auto-fetch GPS immediately on mount
  useEffect(() => {
    if (hasFetchedGpsRef.current) return;
    hasFetchedGpsRef.current = true;
    detectCurrentLocation('auto');
  }, [detectCurrentLocation]);

  // Check active ride for authenticated user on mount, and enforce clean state on logout
  useEffect(() => {
    if (user?.id) {
      RideService.getActiveRide(user.id).then((r) => {
        if (r) setActiveRide(r);
      });
    } else {
      setBookingStep('pickup');
      setDropPoi(null);
      setSearchFocused(false);
    }
  }, [user?.id]);

  // ── Fare & Road Route Calculation Pipeline ──
  const calcIdRef = useRef(0);

  const calculateAllFares = useCallback(
    async (p: Poi, d: Poi | null, calcId: number) => {
      if (!d) {
        setCalculating(false);
        setAllFares({});
        setRouteData(null);
        return;
      }

      const baseDist = calculateDistanceKm(p.lat, p.lng, d.lat, d.lng);
      if (baseDist < 0.05) {
        if (calcIdRef.current === calcId) {
          setCalculating(false);
          setAllFares({});
          setRouteData(null);
        }
        return;
      }

      setCalculating(true);
      const configs = await FeeConfigService.getAllTransportConfigs();
      const estDist = parseFloat(baseDist.toFixed(2));
      const estDur = Math.max(2, Math.round(estDist * 2.5));
      const initialFaresMap: Record<string, FareState> = {};

      for (const v of ALL_VEHICLES) {
        const cfg = configs.find((c) => c.vehicle_type === v.id) || FeeConfigService.getSyncConfig(v.id);
        const details = FeeConfigService.computeFare(cfg, estDist, 0);
        initialFaresMap[v.id] = {
          total: details.total,
          dist: estDist,
          dur: estDur,
          coords: [
            [p.lat, p.lng],
            [d.lat, d.lng],
          ],
          breakdown: {
            base: details.base,
            extra: details.extra,
            rate: details.rate,
            included_km: details.included_km,
            extra_km_charge: details.extra_km_charge,
            long_pickup_charge: details.long_pickup_charge,
            surge_charges: 0,
            subtotal: details.subtotal,
            gst_percentage: 0,
            gst_amount: 0,
            cancellation_fee: details.cancellation_fee,
          },
        };
      }

      if (calcIdRef.current === calcId) {
        setAllFares(initialFaresMap);
      }

      try {
        const route = await getRoute(p.lat, p.lng, d.lat, d.lng);
        if (calcIdRef.current === calcId && route) {
          setRouteData(route);
          const finalDist = route.distanceKm;
          const dur = route.durationMin;
          const updatedFaresMap: Record<string, FareState> = {};

          for (const v of ALL_VEHICLES) {
            const cfg = configs.find((c) => c.vehicle_type === v.id) || FeeConfigService.getSyncConfig(v.id);
            const details = FeeConfigService.computeFare(cfg, finalDist, 0);
            updatedFaresMap[v.id] = {
              total: details.total,
              dist: finalDist,
              dur: dur || details.dur,
              coords: route.coords,
              breakdown: {
                base: details.base,
                extra: details.extra,
                rate: details.rate,
                included_km: details.included_km,
                extra_km_charge: details.extra_km_charge,
                long_pickup_charge: details.long_pickup_charge,
                surge_charges: 0,
                subtotal: details.subtotal,
                gst_percentage: 0,
                gst_amount: 0,
                cancellation_fee: details.cancellation_fee,
              },
            };
          }
          setAllFares(updatedFaresMap);
        }
      } catch {
        // Keep preliminary fares
      } finally {
        if (calcIdRef.current === calcId) setCalculating(false);
      }
    },
    []
  );

  useEffect(() => {
    calcIdRef.current++;
    calculateAllFares(pickupPoi, dropPoi, calcIdRef.current);
  }, [pickupPoi, dropPoi, calculateAllFares]);

  // ── Live Sync: Update Local POIs on Map ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapLoadedRef.current) return;
    try {
      syncQuickoraPoiLabelsOnMap(map, pois, isTamil);
    } catch {
      // ignore
    }
  }, [pois, isTamil]);

  // ── Initialize Full-Page Quickora Vector Map ──
  useEffect(() => {
    if (!mapContainerRef.current || activeRide) return;

    let isMounted = true;

    const initOlaMap = async () => {
      try {
        if (olaMapInstanceRef.current) {
          try {
            olaMapInstanceRef.current.remove();
          } catch {}
          olaMapInstanceRef.current = null;
          isMapLoadedRef.current = false;
        }

        const olaMaps = new QuickoraMapSdk({ apiKey: OLA_API_KEY, mode: '2d' });
        olaMapsSdkRef.current = olaMaps;

        const initialCenter =
          resolvedGpsRef.current && resolvedGpsRef.current.inZone
            ? [resolvedGpsRef.current.lng, resolvedGpsRef.current.lat]
            : [ZONE_CENTER.lng, ZONE_CENTER.lat];

        const map = await olaMaps.init({
          ...getOlaMapStyleConfig(),
          container: mapContainerRef.current,
          center: initialCenter,
          zoom: resolvedGpsRef.current?.inZone ? 15.2 : 13.5,
          attributionControl: { compact: true },
        });

        if (!isMounted) {
          try { map.remove(); } catch {}
          return;
        }
        olaMapInstanceRef.current = map;

        map.on('load', () => {
          if (!isMounted) return;
          isMapLoadedRef.current = true;
          setMapReady(true);
          mountQuickoraEnrichedLayersDeferred(map);

          try {
            const zonePolygon = buildNeutralZoneCircleGeoJson(ZONE_CENTER.lng, ZONE_CENTER.lat, ZONE_RADIUS_KM);
            map.addSource('quickora-zone-polygon', { type: 'geojson', data: zonePolygon });
            map.addLayer({
              id: 'quickora-zone-boundary-line',
              type: 'line',
              source: 'quickora-zone-polygon',
              paint: {
                'line-color': '#64748B',
                'line-width': 1.5,
                'line-dasharray': [4, 4],
                'line-opacity': 0.55,
              },
            });
          } catch {}

          try {
            map.addSource('quickora-route-source', {
              type: 'geojson',
              data: { type: 'FeatureCollection', features: [] },
            });
            map.addLayer({
              id: 'quickora-route-casing',
              type: 'line',
              source: 'quickora-route-source',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: { 'line-color': '#F3E8FF', 'line-width': 8, 'line-opacity': 0.75 },
            });
            map.addLayer({
              id: 'quickora-route-core',
              type: 'line',
              source: 'quickora-route-source',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: { 'line-color': '#9E00B5', 'line-width': 4.5, 'line-opacity': 1.0 },
            });
          } catch {}

          syncQuickoraPoiLabelsOnMap(map, pois, isTamil, (clickedPoi) => {
            if (!userRef.current) {
              openAuthModal();
              return;
            }
            const curStep = stepRef.current;
            if (curStep === 'pickup') {
              setPickupPoi(clickedPoi);
              setPickupSource('map');
              setMapPickCoords({ lat: clickedPoi.lat, lng: clickedPoi.lng });
              setMapPickAddress(isTamil && clickedPoi.nameTa ? clickedPoi.nameTa : clickedPoi.name);
              setStatusMessage(null);
              flyMapTo(clickedPoi.lng, clickedPoi.lat, 15.2, 1.2);
            } else if (curStep === 'drop') {
              setDropPoi(clickedPoi);
              setDropSource('map');
              setMapPickCoords({ lat: clickedPoi.lat, lng: clickedPoi.lng });
              setMapPickAddress(isTamil && clickedPoi.nameTa ? clickedPoi.nameTa : clickedPoi.name);
              setStatusMessage(null);
              flyMapTo(clickedPoi.lng, clickedPoi.lat, 15, 1.2);
            }
          });
        });
      } catch (err) {
        console.warn('[TransportView] Map setup error:', err);
      }
    };

    initOlaMap();

    return () => {
      isMounted = false;
      if (pickupMarkerRef.current) {
        try { pickupMarkerRef.current.remove(); } catch {}
        pickupMarkerRef.current = null;
      }
      if (dropMarkerRef.current) {
        try { dropMarkerRef.current.remove(); } catch {}
        dropMarkerRef.current = null;
      }
      if (vehicleMarkerRef.current) {
        try { vehicleMarkerRef.current.remove(); } catch {}
        vehicleMarkerRef.current = null;
      }
      if (userGpsMarkerRef.current) {
        try { userGpsMarkerRef.current.remove(); } catch {}
        userGpsMarkerRef.current = null;
      }
      setMapReady(false);
      if (olaMapInstanceRef.current) {
        try { olaMapInstanceRef.current.remove(); } catch {}
        olaMapInstanceRef.current = null;
        isMapLoadedRef.current = false;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRide]);

  // ── Observe Bottom Sheet Height & Keep Map Projection Padded Above Card ──
  useEffect(() => {
    const el = bottomSheetRef.current;
    if (!el) return;

    const measure = () => {
      const h = el.offsetHeight || 200;
      setBottomSheetHeight(h);
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [bookingStep, statusMessage, isVehicleSelectedForConfirm, vehicleTab, showStepGuide, activeRide]);

  const [viewportH, setViewportH] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844
  );

  useEffect(() => {
    const onResize = () => setViewportH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const topOverlaySafePad = isCrosshairActive ? 74 : 56;
  const maxSafeBottomPad = Math.max(200, Math.round(viewportH * 0.36));
  const bottomOverlaySafePad = Math.min(bottomSheetHeight + 16, maxSafeBottomPad);

  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapLoadedRef.current) return;
    if (bookingStep === 'vehicles') return;
    try {
      programmaticMoveRef.current = true;
      map.setPadding({
        top: topOverlaySafePad,
        bottom: bottomOverlaySafePad,
        left: 16,
        right: 16,
      });
    } catch {}
  }, [bookingStep, topOverlaySafePad, bottomOverlaySafePad]);

  // ── Sync Pickup / Drop Markers & Route Polyline with Step ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    const sdk = olaMapsSdkRef.current;
    if (!map || !sdk || !isMapLoadedRef.current) return;

    // 1. Show pinned Pickup Marker during Drop & Vehicles (and Landing) steps
    const shouldShowPickupMarker = bookingStep !== 'pickup';
    if (shouldShowPickupMarker) {
      const labelText = isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name;
      if (!pickupMarkerRef.current) {
        const pEl = document.createElement('div');
        pEl.className = 'ola-pill-marker-container';
        const badge = document.createElement('div');
        badge.className = 'ola-marker-pill-badge pickup-pill-color';
        badge.textContent = `● ${labelText}`;
        const dot = document.createElement('div');
        dot.className = 'ola-marker-pin-dot pickup-dot-color';
        pEl.appendChild(badge);
        pEl.appendChild(dot);
        pickupMarkerRef.current = sdk.addMarker({ element: pEl, anchor: 'bottom' })
          .setLngLat([pickupPoi.lng, pickupPoi.lat])
          .addTo(map);
      } else {
        pickupMarkerRef.current.setLngLat([pickupPoi.lng, pickupPoi.lat]);
        const pBadge = pickupMarkerRef.current.getElement()?.querySelector('.ola-marker-pill-badge');
        if (pBadge) pBadge.textContent = `● ${labelText}`;
      }
    } else if (pickupMarkerRef.current) {
      try { pickupMarkerRef.current.remove(); } catch {}
      pickupMarkerRef.current = null;
    }

    // 2. Show Drop Marker & Route Line in 'vehicles' step (or if dropPoi selected in drop step)
    const showDropOnMap = Boolean(dropPoi && bookingStep === 'vehicles');
    if (showDropOnMap && dropPoi) {
      const dropLabel = isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name;
      if (!dropMarkerRef.current) {
        const dEl = document.createElement('div');
        dEl.className = 'ola-pill-marker-container';
        const badge = document.createElement('div');
        badge.className = 'ola-marker-pill-badge drop-pill-color';
        badge.textContent = `● ${dropLabel}`;
        const dot = document.createElement('div');
        dot.className = 'ola-marker-pin-dot drop-dot-color';
        dEl.appendChild(badge);
        dEl.appendChild(dot);
        dropMarkerRef.current = sdk.addMarker({ element: dEl, anchor: 'bottom' })
          .setLngLat([dropPoi.lng, dropPoi.lat])
          .addTo(map);
      } else {
        dropMarkerRef.current.setLngLat([dropPoi.lng, dropPoi.lat]);
        const dBadge = dropMarkerRef.current.getElement()?.querySelector('.ola-marker-pill-badge');
        if (dBadge) dBadge.textContent = `● ${dropLabel}`;
      }

      const coords: [number, number][] =
        routeData && routeData.coords.length >= 2
          ? routeData.coords
          : [
              [pickupPoi.lat, pickupPoi.lng],
              [dropPoi.lat, dropPoi.lng],
            ];
      const geoCoords = coords.map(([lat, lng]) => [lng, lat]);

      try {
        const source = map.getSource('quickora-route-source');
        if (source) {
          source.setData({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: geoCoords },
            properties: {},
          });
        }
      } catch {}

      try {
        let minLng = Math.min(pickupPoi.lng, dropPoi.lng);
        let maxLng = Math.max(pickupPoi.lng, dropPoi.lng);
        let minLat = Math.min(pickupPoi.lat, dropPoi.lat);
        let maxLat = Math.max(pickupPoi.lat, dropPoi.lat);
        geoCoords.forEach(([lng, lat]) => {
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        });

        const sheetH = bottomSheetRef.current?.offsetHeight || 340;
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        map.fitBounds(
          [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
          {
            padding: { top: 76, bottom: sheetH + 40, left: 48, right: 48 },
            maxZoom: 15,
            duration: 650,
          }
        );
      } catch {}
    } else {
      if (dropMarkerRef.current) {
        try { dropMarkerRef.current.remove(); } catch {}
        dropMarkerRef.current = null;
      }
      if (vehicleMarkerRef.current) {
        try { vehicleMarkerRef.current.remove(); } catch {}
        vehicleMarkerRef.current = null;
      }
      try {
        const source = map.getSource('quickora-route-source');
        if (source) {
          source.setData({ type: 'FeatureCollection', features: [] });
        }
      } catch {}
    }
  }, [bookingStep, pickupPoi, dropPoi, routeData, isTamil]);

  // ── Show User Current GPS Location Mark on Map ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    const sdk = olaMapsSdkRef.current;
    if (!map || !sdk || !mapReady || !userGpsCoords) return;

    const youText = isTamil ? 'நீங்கள்' : 'YOU';
    if (!userGpsMarkerRef.current) {
      const container = document.createElement('div');
      container.className = 'qride-gps-marker-container';

      const youPill = document.createElement('div');
      youPill.className = 'qride-gps-you-badge';
      youPill.textContent = youText;

      const dotWrap = document.createElement('div');
      dotWrap.className = 'qride-gps-dot-wrap';

      const pulse = document.createElement('div');
      pulse.className = 'qride-gps-pulse-ring';

      const dot = document.createElement('div');
      dot.className = 'qride-gps-dot';

      dotWrap.appendChild(pulse);
      dotWrap.appendChild(dot);
      container.appendChild(youPill);
      container.appendChild(dotWrap);

      userGpsMarkerRef.current = sdk
        .addMarker({ element: container, anchor: 'center' })
        .setLngLat([userGpsCoords.lng, userGpsCoords.lat])
        .addTo(map);
    } else {
      userGpsMarkerRef.current.setLngLat([userGpsCoords.lng, userGpsCoords.lat]);
      const pill = userGpsMarkerRef.current.getElement()?.querySelector('.qride-gps-you-badge');
      if (pill) pill.textContent = youText;
    }
  }, [mapReady, userGpsCoords, isTamil]);

  // ── Live Crosshair Center Resolution on Pan/Zoom (Works Directly on SAME Map!) ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isCrosshairActive) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeAbortController: AbortController | null = null;
    let lastResolvedLat = NaN;
    let lastResolvedLng = NaN;

    const updateCenter = async () => {
      const center = map.getCenter();
      if (!center) return;
      setMapPickCoords({ lat: center.lat, lng: center.lng });

      // Check local POIs first within 120m for instant offline name
      const closest = getClosestPoi(pois, center.lat, center.lng);
      const isCloseLocal = closest && calculateDistanceKm(center.lat, center.lng, closest.lat, closest.lng) < 0.12;

      if (
        !isNaN(lastResolvedLat) &&
        !isNaN(lastResolvedLng) &&
        Math.abs(center.lat - lastResolvedLat) < 0.00005 &&
        Math.abs(center.lng - lastResolvedLng) < 0.00005
      ) {
        return;
      }

      if (isCloseLocal && closest) {
        const poiLabel = isTamil && closest.nameTa ? closest.nameTa : closest.name;
        setMapPickAddress(poiLabel);
        if (stepRef.current === 'pickup') {
          setPickupPoi(closest);
          setPickupSource('map');
        } else if (stepRef.current === 'drop') {
          setDropPoi(closest);
          setDropSource('map');
        }
      }

      if (activeAbortController) activeAbortController.abort();
      const controller = new AbortController();
      activeAbortController = controller;

      setIsReverseGeocoding(true);
      try {
        const addr = await olaMapsService.reverseGeocode(center.lat, center.lng, controller.signal);
        if (!controller.signal.aborted) {
          lastResolvedLat = center.lat;
          lastResolvedLng = center.lng;
          const shortAddr = (addr || `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`).split(',')[0].trim();
          const finalName = isCloseLocal && closest ? (isTamil && closest.nameTa ? closest.nameTa : closest.name) : shortAddr;
          setMapPickAddress(finalName);

          const resolvedPoi: Poi = {
            name: finalName,
            nameTa: finalName,
            lat: center.lat,
            lng: center.lng,
          };

          if (stepRef.current === 'pickup') {
            setPickupPoi(resolvedPoi);
            setPickupSource('map');
          } else if (stepRef.current === 'drop') {
            const curPickup = pickupPoiRef.current;
            const distFromPickup = calculateDistanceKm(curPickup.lat, curPickup.lng, center.lat, center.lng);
            if (distFromPickup >= 0.05) {
              setDropPoi(resolvedPoi);
              setDropSource('map');
            }
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          const fallbackLabel = `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`;
          setMapPickAddress(fallbackLabel);
        }
      } finally {
        if (activeAbortController === controller && !controller.signal.aborted) {
          setIsReverseGeocoding(false);
        }
      }
    };

    const scheduleUpdate = (delayMs = 280) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(updateCenter, delayMs);
    };

    const onDragStart = () => {
      programmaticMoveRef.current = false;
    };

    const onMoveEnd = () => {
      if (programmaticMoveRef.current) {
        programmaticMoveRef.current = false;
        return;
      }
      scheduleUpdate(260);
    };

    map.on('dragstart', onDragStart);
    map.on('moveend', onMoveEnd);

    return () => {
      if (timer) clearTimeout(timer);
      if (activeAbortController) activeAbortController.abort();
      setIsReverseGeocoding(false);
      map.off('dragstart', onDragStart);
      map.off('moveend', onMoveEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCrosshairActive, bookingStep]);

  // ── Inline Autocomplete Search ──
  useEffect(() => {
    if (!searchFocused || !searchQuery.trim() || searchQuery.trim().length < 2) {
      setPredictions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true);
      try {
        const res = await olaMapsService.autocomplete(searchQuery, controller.signal);
        if (!controller.signal.aborted) setPredictions(res);
      } catch (e: any) {
        if (e?.name !== 'AbortError') {
          console.warn('[TransportView] Autocomplete error:', e);
        }
      } finally {
        if (!controller.signal.aborted) setIsSearchingPlaces(false);
      }
    }, 280);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, searchFocused]);

  // ── Action Handlers for Step Transitions ──
  const handleChooseCurrentLocationAction = async () => {
    if (!user) {
      openAuthModal();
      return;
    }
    setStatusMessage(null);

    if (bookingStep === 'drop') {
      // STRICT RULE: If user already selected Current Location as Pickup, block selecting it again for Drop!
      const liveGps = resolvedGpsRef.current;
      const isPickupSameAsCurrent =
        pickupSource === 'current' ||
        Boolean(liveGps && calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, liveGps.lat, liveGps.lng) < 0.15);

      if (isPickupSameAsCurrent) {
        setStatusMessage(
          isTamil
            ? 'நீங்கள் ஏற்கனவே உங்கள் தற்போதைய இடத்தை பிக்கப்பாகத் தேர்ந்தெடுத்துள்ளீர்கள். வேறு டிராப் இடத்தைத் தேர்ந்தெடுக்கவும் அல்லது "Change Pickup" அழுத்தவும்.'
            : 'You already chose your Current Location as Pickup. Please pick a different Drop on the map/search, or tap "Change Pickup".'
        );
        return;
      }

      const detected = await detectCurrentLocation('drop');
      if (detected && !detected.inZone && !isLongDistanceDropAllowed(selectedVehicle.id)) {
        setStatusMessage(
          isTamil
            ? 'உங்கள் தற்போதைய இடம் 10 கி.மீ சேவை எல்லைக்கு வெளியே உள்ளது.'
            : 'Current location is outside the 10 km circle.'
        );
      }
      return;
    }

    // Pickup Step: use current GPS if inside 10km circle, else center on Punjai Puliyampatti
    await detectCurrentLocation('pickup');
  };

  const handleSelectOnMapChip = () => {
    setSearchFocused(false);
    setInputMode('map');
    setStatusMessage(null);
  };

  const handleSearchChip = () => {
    setInputMode('search');
    setSearchFocused(true);
    setTimeout(() => searchInputRef.current?.focus(), 60);
  };

  const applySelectedPoi = (newPoi: Poi, sourceType: 'search' | 'map') => {
    if (!user) {
      openAuthModal();
      return;
    }
    setStatusMessage(null);
    setSearchFocused(false);
    setSearchQuery('');
    setInputMode('map');

    if (bookingStep === 'pickup') {
      setPickupPoi(newPoi);
      setPickupSource(sourceType);
      setMapPickCoords({ lat: newPoi.lat, lng: newPoi.lng });
      setMapPickAddress(isTamil && newPoi.nameTa ? newPoi.nameTa : newPoi.name);
      if (olaMapInstanceRef.current) {
        flyMapTo(newPoi.lng, newPoi.lat, 15.2, 1.3);
      }
    } else if (bookingStep === 'drop') {
      const dist = calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, newPoi.lat, newPoi.lng);
      if (dist < 0.05) {
        setStatusMessage(
          isTamil
            ? 'பிக்கப் மற்றும் டிராப் ஒரே இடமாக இருக்கக்கூடாது. வேறு இடத்தைத் தேர்ந்தெடுக்கவும்.'
            : 'Drop cannot be the same as Pickup. Please select a different destination.'
        );
        return;
      }
      setDropPoi(newPoi);
      setDropSource(sourceType);
      setMapPickCoords({ lat: newPoi.lat, lng: newPoi.lng });
      setMapPickAddress(isTamil && newPoi.nameTa ? newPoi.nameTa : newPoi.name);
      if (olaMapInstanceRef.current) {
        flyMapTo(newPoi.lng, newPoi.lat, 14.8, 1.3);
      }
    }
  };

  const handleSelectPrediction = async (item: PlacePrediction) => {
    let lat = item.lat;
    let lng = item.lng;
    let name = item.mainText || item.description;

    if (!lat || !lng) {
      try {
        const details = await olaMapsService.getPlaceDetails(item.placeId);
        if (details) {
          lat = details.lat;
          lng = details.lng;
          name = details.name || details.address;
        }
      } catch {}
    }

    if (lat && lng) {
      applySelectedPoi({ name, nameTa: name, lat, lng }, 'search');
    }
  };

  const handleContinueToSelectDrop = () => {
    if (!user) {
      openAuthModal();
      return;
    }
    setStatusMessage(null);
    // Lock current center crosshair if user panned map
    const center = olaMapInstanceRef.current?.getCenter?.();
    if (center && inputMode === 'map' && mapPickAddress) {
      const distFromCurPickup = calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, center.lat, center.lng);
      if (distFromCurPickup > 0.03) {
        setPickupPoi({
          name: mapPickAddress,
          nameTa: mapPickAddress,
          lat: center.lat,
          lng: center.lng,
        });
      }
    }

    setSearchQuery('');
    setSearchFocused(false);
    setInputMode('map');
    setBookingStep('drop');

    // Slight pan hint / keep map ready for drop panning
    const nextHint = isTamil
      ? 'வரைபடத்தை நகர்த்தி அல்லது மேலே தேடி டிராப் இடத்தைத் தேர்ந்தெடுக்கவும்'
      : 'Move the map or search above to set Drop location';
    setMapPickAddress(dropPoi ? (isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name) : nextHint);
  };

  const handleChangePickupFromDrop = () => {
    setStatusMessage(null);
    setSearchQuery('');
    setSearchFocused(false);
    setBookingStep('pickup');
    setMapPickCoords({ lat: pickupPoi.lat, lng: pickupPoi.lng });
    setMapPickAddress(isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name);
    if (olaMapInstanceRef.current) {
      flyMapTo(pickupPoi.lng, pickupPoi.lat, 15.2, 1.2);
    }
  };

  const handleConfirmDropAndShowVehicles = () => {
    setStatusMessage(null);

    let resolvedDrop = dropPoi;
    const center = olaMapInstanceRef.current?.getCenter?.();
    if (!resolvedDrop && center) {
      const dist = calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, center.lat, center.lng);
      if (dist >= 0.05) {
        const cleanAddr = mapPickAddress && !mapPickAddress.includes('Move the map') && !mapPickAddress.includes('நகர்த்தி')
          ? mapPickAddress
          : `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`;
        resolvedDrop = {
          name: cleanAddr,
          nameTa: cleanAddr,
          lat: center.lat,
          lng: center.lng,
        };
        setDropPoi(resolvedDrop);
      }
    }

    if (!resolvedDrop) {
      setStatusMessage(
        isTamil
          ? 'தயவுசெய்து வரைபடத்தை நகர்த்தி அல்லது தேடல் மூலம் டிராப் இடத்தைத் தேர்ந்தெடுக்கவும்.'
          : 'Please pan the map, tap a spot, or search to choose a Drop location away from Pickup.'
      );
      return;
    }

    const tripDistKm = calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, resolvedDrop.lat, resolvedDrop.lng);
    if (tripDistKm < 0.05) {
      setStatusMessage(
        isTamil
          ? 'பிக்கப் மற்றும் டிராப் ஒரே இடமாக இருக்கக்கூடாது. வேறு டிராப் இடத்தைத் தேர்ந்தெடுக்கவும்.'
          : 'Pickup and Drop cannot be at the exact same spot. Move the map or search another Drop.'
      );
      return;
    }

    setSearchFocused(false);
    setIsVehicleSelectedForConfirm(false);
    setBookingStep('vehicles');
  };

  // ── Zone Rules & Long-Distance Auto-Switch ──
  const isPickupInZone = isInsideServiceZone(pickupPoi.lat, pickupPoi.lng);
  const isDropAllowed = dropPoi
    ? isLongDistanceDropAllowed(selectedVehicle.id) || isInsideServiceZone(dropPoi.lat, dropPoi.lng)
    : true;

  useEffect(() => {
    if (dropPoi && !isInsideServiceZone(dropPoi.lat, dropPoi.lng) && selectedVehicle.id === 'taxi_bike') {
      const autoVehicle = ALL_VEHICLES.find((v) => v.id === 'taxi_auto') || ALL_VEHICLES[1];
      setSelectedVehicle(autoVehicle);
    }
  }, [dropPoi, selectedVehicle.id]);

  // ── Map Controls ──
  const handleMapZoomIn = () => olaMapInstanceRef.current?.zoomIn();
  const handleMapZoomOut = () => olaMapInstanceRef.current?.zoomOut();
  const handleMapRecenterGps = () => detectCurrentLocation(bookingStep === 'drop' ? 'drop' : 'pickup');

  // ── Ride Booking Execution ──
  const pickupPoint: LocationPoint = {
    address: isTamil ? pickupPoi.nameTa : pickupPoi.name,
    name: pickupPoi.name,
    nameTa: pickupPoi.nameTa,
    latitude: pickupPoi.lat,
    longitude: pickupPoi.lng,
  };

  const dropPoint: LocationPoint | null = dropPoi
    ? {
        address: isTamil ? dropPoi.nameTa : dropPoi.name,
        name: dropPoi.name,
        nameTa: dropPoi.nameTa,
        latitude: dropPoi.lat,
        longitude: dropPoi.lng,
      }
    : null;

  const handleBookRide = async () => {
    if (!user) {
      openAuthModal();
      return;
    }
    if (!dropPoi || !dropPoint) {
      setBookingStep('drop');
      return;
    }
    if (!isPickupInZone) {
      setStatusMessage(
        isTamil
          ? 'தொடக்க இடம் புஞ்சை புளியம்பட்டி 10 கி.மீ சேவை மண்டலத்திற்குள் இருக்க வேண்டும்.'
          : 'Pickup location must be within the 10 km Quickora service zone (Punjai Puliyampatti).'
      );
      return;
    }
    if (!isDropAllowed) {
      setStatusMessage(
        isTamil
          ? 'பைக் பயணம் 10 கி.மீ மண்டலத்திற்குள் மட்டுமே. நீண்ட தூரத்திற்கு ஆட்டோ அல்லது கேப் தேர்ந்தெடுக்கவும்.'
          : 'Bike rides are limited to the 10 km service zone. Please choose Auto, Cab, or Truck.'
      );
      return;
    }

    const isLogistics = selectedVehicle.category === 'logistics';
    if (isLogistics) {
      const cleanReceiver = receiverPhone.replace(/\D/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(cleanReceiver)) {
        setStatusMessage(
          isTamil
            ? 'சரக்கு சேவைக்கு பெறுநரின் சரியான 10 இலக்க கைபேசி எண்ணை உள்ளிடவும்'
            : 'Please enter a valid 10-digit recipient mobile number for logistics delivery'
        );
        return;
      }
    }

    const selectedFareEstimate = allFares[selectedVehicle.id];
    if (!selectedFareEstimate || !Number.isFinite(selectedFareEstimate.total)) {
      setStatusMessage(
        isTamil
          ? 'கட்டணம் கணக்கிடப்படுகிறது, சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.'
          : 'Calculating fare... Please wait a moment and try again.'
      );
      return;
    }

    const isTaxi = selectedVehicle.id.startsWith('taxi_');
    const cleanSenderPhone = isTaxi ? null : user.phone ? user.phone.replace(/\D/g, '').slice(-10) : null;
    const cleanReceiverPhone = isTaxi ? null : receiverPhone.replace(/\D/g, '').slice(-10);

    setBookingLoading(true);
    setStatusMessage(null);

    try {
      const ride = await RideService.createRide({
        userId: user.id,
        vehicleId: selectedVehicle.id,
        pickup: pickupPoint,
        drop: dropPoint,
        distanceKm: selectedFareEstimate.dist,
        senderPhone: cleanSenderPhone || undefined,
        receiverPhone: cleanReceiverPhone || undefined,
        details: logisticsDetails || undefined,
      });
      setActiveRide(ride);
    } catch (err: any) {
      setStatusMessage(err?.message || 'Booking could not be created. Please try again.');
    } finally {
      setBookingLoading(false);
    }
  };

  if (activeRide) {
    return <ActiveRideTracker ride={activeRide} onCancelled={() => setActiveRide(null)} />;
  }

  const selectedFare = allFares[selectedVehicle.id];
  const totalAmount = selectedFare?.total || selectedVehicle.baseFee;
  const tripDist = selectedFare?.dist || 0;
  const tripDur = selectedFare?.dur || 0;

  const visibleVehicles = ALL_VEHICLES.filter((v) =>
    vehicleTab === 'all' ? true : v.category === vehicleTab
  );

  const filteredLocalPois = pois.filter((poi) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return Boolean(
      (poi?.name && poi.name.toLowerCase().includes(q)) ||
        (poi?.nameTa && poi.nameTa.toLowerCase().includes(q))
    );
  });

  return (
    <div className="qride-fullscreen-shell">
      {/* ── FULL-PAGE INTERACTIVE MAP BACKGROUND ── */}
      <div ref={mapContainerRef} className="qride-map-canvas" />

      {/* ── TOP OVERLAY: SEARCH BAR (in Pickup/Drop steps) + ZONE STATUS ── */}
      <div className="qride-top-overlay">
        {(bookingStep === 'pickup' || bookingStep === 'drop') ? (
          <div className="qride-search-container">
            <div className="qride-search-bar">
              {(bookingStep === 'drop' || searchFocused) && (
                <button
                  type="button"
                  className="qride-search-back-btn"
                  onClick={() => {
                    if (searchFocused) {
                      setSearchFocused(false);
                    } else if (bookingStep === 'drop') {
                      handleChangePickupFromDrop();
                    }
                  }}
                  aria-label="Back"
                >
                  <ArrowLeft size={18} />
                </button>
              )}
              <Search size={17} className="qride-search-icon" />
              <input
                ref={searchInputRef}
                id="qride-location-search"
                name="qride-location-search"
                type="text"
                autoComplete="off"
                className="qride-search-input"
                placeholder={
                  bookingStep === 'pickup'
                    ? isTamil
                      ? 'பிக்கப் இடத்தைத் தேடுங்கள்...'
                      : 'Search pickup spot, street, landmark...'
                    : isTamil
                      ? 'டிராப் இடத்தைத் தேடுங்கள்...'
                      : 'Search drop destination, village, area...'
                }
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (!searchFocused) setSearchFocused(true);
                }}
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="qride-search-clear"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={15} />
                </button>
              ) : null}
            </div>

            {/* Inline Suggestions Dropdown on the SAME page (No modal/redirect!) */}
            {searchFocused && (
              <div className="qride-search-dropdown">
                <div className="qride-dropdown-header">
                  <span>
                    {bookingStep === 'pickup'
                      ? isTamil
                        ? 'பிக்கப் இடத்தைத் தேர்ந்தெடுக்கவும்'
                        : 'CHOOSE PICKUP LOCATION'
                      : isTamil
                        ? 'டிராப் இடத்தைத் தேர்ந்தெடுக்கவும்'
                        : 'CHOOSE DROP LOCATION'}
                  </span>
                  <button type="button" onClick={() => setSearchFocused(false)}>
                    {isTamil ? 'மூடு' : 'Close'}
                  </button>
                </div>

                {isSearchingPlaces && (
                  <div className="qride-dropdown-loading">
                    <div className="search-spinner" />
                    <span>{isTamil ? 'தேடுகிறது...' : 'Searching places...'}</span>
                  </div>
                )}

                {predictions.length > 0 && (
                  <div className="qride-dropdown-section">
                    {predictions.slice(0, 3).map((item) => (
                      <button
                        key={item.placeId}
                        type="button"
                        className="qride-dropdown-item"
                        onClick={() => handleSelectPrediction(item)}
                      >
                        <MapPin size={15} className="qride-item-pin" />
                        <div className="qride-item-text">
                          <span className="qride-item-title">{item.mainText}</span>
                          <span className="qride-item-sub">{item.secondaryText || item.description}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <div className="qride-dropdown-section">
                  <div className="qride-dropdown-sublabel">
                    {isTamil ? 'உள்ளூர் இடங்கள் (புஞ்சை புளியம்பட்டி)' : 'NEARBY QUICKORA SPOTS'}
                  </div>
                  {filteredLocalPois.slice(0, predictions.length > 0 ? 3 : 5).map((poi, idx) => (
                    <button
                      key={poi.id || idx}
                      type="button"
                      className="qride-dropdown-item"
                      onClick={() => applySelectedPoi(poi, 'search')}
                    >
                      <Landmark size={15} className="qride-item-pin local" />
                      <div className="qride-item-text">
                        <span className="qride-item-title">{isTamil && poi.nameTa ? poi.nameTa : poi.name}</span>
                        {poi.nameTa && !isTamil ? <span className="qride-item-sub">{poi.nameTa}</span> : null}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="qride-zone-badge-row">
            <div className="qride-zone-pill">
              <ShieldCheck size={15} color="#9E00B5" />
              <span>
                {isTamil ? 'சேவை பகுதி: புஞ்சை புளியம்பட்டி (10 கி.மீ)' : 'Service Zone: Punjai Puliyampatti (10 km)'}
              </span>
            </div>
          </div>
        )}

        {gpsNotice && bookingStep === 'pickup' && !searchFocused && (
          <div className="qride-gps-notice-pill">
            <Navigation size={13} />
            <span>{gpsNotice}</span>
          </div>
        )}
      </div>

      {/* ── FLOATING MAP ZOOM & GPS CONTROLS ── */}
      <div
        className="qride-map-controls"
        style={{ bottom: `${bottomSheetHeight + 18}px` }}
      >
        <button type="button" className="map-control-btn" onClick={handleMapZoomIn} title="Zoom in">
          <Plus size={18} />
        </button>
        <button type="button" className="map-control-btn" onClick={handleMapZoomOut} title="Zoom out">
          <Minus size={18} />
        </button>
        <button
          type="button"
          className="map-control-btn"
          onClick={handleMapRecenterGps}
          title={isTamil ? 'தற்போதைய இடம்' : 'My Location'}
        >
          <Crosshair size={18} color={isLocatingGps ? '#9E00B5' : undefined} />
        </button>
      </div>

      {/* ── CENTER CROSSHAIR PIN (Drops directly onto Pickup / Drop!) ── */}
      {isCrosshairActive && !searchFocused && (
        <div
          key={bookingStep}
          className="qride-center-pin-overlay"
          aria-hidden="true"
          style={{
            top: `calc((100% + ${topOverlaySafePad}px - ${bottomOverlaySafePad}px) / 2)`,
          }}
        >
          <div className={`qride-pin-badge ${bookingStep === 'pickup' ? 'pickup' : 'drop'}`}>
            {bookingStep === 'pickup'
              ? isTamil
                ? 'பிக்கப்'
                : 'PICKUP'
              : isTamil
                ? 'டிராப்'
                : 'DROP'}
          </div>
          <div className="qride-pin-head-wrap">
            <div className={`qride-pin-pulse ${bookingStep === 'pickup' ? 'pickup' : 'drop'}`} />
            <div className={`qride-pin-head ${bookingStep === 'pickup' ? 'pickup' : 'drop'}`}>
              <div className="qride-pin-inner-dot" />
            </div>
          </div>
          <div className="qride-pin-stem" />
          <div className="qride-pin-shadow" />
        </div>
      )}

      {/* ── BOTTOM GUIDED INTERACTION SHEET (NEVER REDIRECTS!) ── */}
      <div className="qride-bottom-sheet" ref={bottomSheetRef}>
        {statusMessage && (
          <div className="qride-inline-alert">
            <AlertTriangle size={16} />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Expandable 3-Step Walkthrough Assist Card (compact 3-column row so map stays wide!) */}
        {showStepGuide && bookingStep !== 'vehicles' && (
          <div className="qride-guide-popover">
            <div className="qride-guide-popover-head">
              <span>{isTamil ? 'சவாரி புக் செய்யும் 3 படிகள்' : 'How to book a ride in 3 steps'}</span>
              <button type="button" onClick={() => setShowStepGuide(false)} aria-label="Close guide">
                <X size={13} />
              </button>
            </div>
            <div className="qride-guide-list">
              <div className={`qride-guide-row ${bookingStep === 'pickup' ? 'current' : 'done'}`}>
                <span className="qride-guide-num">1</span>
                <span>{isTamil ? 'பிக்கப் இடத்தை நகர்த்து/தேடு' : 'Move / Search Pickup'}</span>
              </div>
              <div className={`qride-guide-row ${bookingStep === 'drop' ? 'current' : ''}`}>
                <span className="qride-guide-num">2</span>
                <span>{isTamil ? 'டிராப் இடத்தைத் தேர்வு செய்' : 'Set Drop Destination'}</span>
              </div>
              <div className="qride-guide-row">
                <span className="qride-guide-num">3</span>
                <span>{isTamil ? 'வாகனம் தேர்ந்து புக் செய்' : 'Tap Ride & Confirm'}</span>
              </div>
            </div>
          </div>
        )}

        {/* ───────── STEP 1: PICKUP SELECTION CARD ───────── */}
        {bookingStep === 'pickup' && (
          <div className="qride-step-card">
            <div className="qride-step-header">
              <div className="qride-stepper-bar" aria-label="Booking progress">
                <span className="qride-stepper-chip active pickup">1. {isTamil ? 'பிக்கப்' : 'Pickup'}</span>
                <span className="qride-stepper-arrow">→</span>
                <span className="qride-stepper-chip">2. {isTamil ? 'டிராப்' : 'Drop'}</span>
                <span className="qride-stepper-arrow">→</span>
                <span className="qride-stepper-chip">3. {isTamil ? 'வாகனம்' : 'Book'}</span>
              </div>
              <button
                type="button"
                className={`qride-guide-toggle-btn ${showStepGuide ? 'active' : ''}`}
                onClick={() => setShowStepGuide((prev) => !prev)}
              >
                <HelpCircle size={13} />
                <span>{isTamil ? 'உதவி' : 'Steps'}</span>
              </button>
            </div>

            <div className="qride-assist-strip pickup">
              <span className="qride-assist-beacon pickup" />
              <span className="qride-assist-text">
                {isReverseGeocoding
                  ? isTamil
                    ? 'பிக்கப் இடம் சரிபார்க்கப்படுகிறது...'
                    : 'Pinpointing pickup location...'
                  : isTamil
                    ? 'படி 1: பச்சை PICKUP கீழ் மேப்பை நகர்த்தவும் அல்லது மேலே தேடவும் → தொடரவும்'
                    : 'Step 1: Move map under PICKUP (or Search above) → tap Continue'}
              </span>
            </div>

            <div className="qride-selected-addr-box">
              <div className="concentric-green-pin" />
              <div className="qride-addr-text">
                <span className="qride-addr-label">{isTamil ? 'பிக்கப் இடம்' : 'PICKUP LOCATION'}</span>
                <span className="qride-addr-val">
                  {mapPickAddress || (isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name)}
                </span>
              </div>
            </div>

            {/* 3 Clear Options: Choose Current Location, Select on Map, Search */}
            <div className="qride-quick-options-row">
              <button
                type="button"
                className={`qride-option-chip ${pickupSource === 'current' ? 'active' : ''}`}
                onClick={handleChooseCurrentLocationAction}
              >
                <Crosshair size={14} />
                <span>{isTamil ? 'தற்போதைய இடம்' : 'Current Location'}</span>
              </button>
              <button
                type="button"
                className={`qride-option-chip ${inputMode === 'map' && !searchFocused ? 'active' : ''}`}
                onClick={handleSelectOnMapChip}
              >
                <MapIcon size={14} />
                <span>{isTamil ? 'மேப்பில் தேர்வு' : 'Select on Map'}</span>
              </button>
              <button
                type="button"
                className={`qride-option-chip ${searchFocused ? 'active' : ''}`}
                onClick={handleSearchChip}
              >
                <Search size={14} />
                <span>{isTamil ? 'தேடுக' : 'Search'}</span>
              </button>
            </div>

            <button
              type="button"
              className="qride-primary-btn"
              onClick={handleContinueToSelectDrop}
            >
              <span>{isTamil ? 'டிராப் இடத்தைத் தேர்ந்தெடுக்க தொடரவும்' : 'Continue to Select Drop'}</span>
              <ArrowRight size={18} />
            </button>
          </div>
        )}

        {/* ───────── STEP 2: DROP SELECTION CARD (Same Page & Map!) ───────── */}
        {bookingStep === 'drop' && (
          <div className="qride-step-card">
            <div className="qride-step-header">
              <div className="qride-stepper-bar" aria-label="Booking progress">
                <span className="qride-stepper-chip done">✓ {isTamil ? 'பிக்கப்' : 'Pickup'}</span>
                <span className="qride-stepper-arrow">→</span>
                <span className="qride-stepper-chip active drop">2. {isTamil ? 'டிராப்' : 'Drop'}</span>
                <span className="qride-stepper-arrow">→</span>
                <span className="qride-stepper-chip">3. {isTamil ? 'வாகனம்' : 'Book'}</span>
              </div>
              <button
                type="button"
                className={`qride-guide-toggle-btn ${showStepGuide ? 'active' : ''}`}
                onClick={() => setShowStepGuide((prev) => !prev)}
              >
                <HelpCircle size={13} />
                <span>{isTamil ? 'உதவி' : 'Steps'}</span>
              </button>
            </div>

            <div className="qride-assist-strip drop">
              <span className="qride-assist-beacon drop" />
              <span className="qride-assist-text">
                {isReverseGeocoding
                  ? isTamil
                    ? 'டிராப் இடம் சரிபார்க்கப்படுகிறது...'
                    : 'Pinpointing drop location...'
                  : isTamil
                    ? 'படி 2: ஊதா DROP கீழ் மேப்பை நகர்த்தவும் அல்லது மேலே தேடவும் → உறுதி செய்யவும்'
                    : 'Step 2: Pan map under DROP (or Search above) → tap Confirm & Show Vehicles'}
              </span>
            </div>

            <div className="qride-pickup-summary-mini">
              <span className="qride-mini-dot green" />
              <span className="qride-mini-text">
                <strong>{isTamil ? 'பிக்கப்:' : 'Pickup:'}</strong>{' '}
                {isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name}
              </span>
            </div>

            <div className="qride-selected-addr-box drop">
              <div className="concentric-purple-pin" />
              <div className="qride-addr-text">
                <span className="qride-addr-label">{isTamil ? 'டிராப் இடம்' : 'DROP DESTINATION'}</span>
                <span className="qride-addr-val">
                  {dropPoi
                    ? isTamil && dropPoi.nameTa
                      ? dropPoi.nameTa
                      : dropPoi.name
                    : mapPickAddress || (isTamil ? 'மேப்பை நகர்த்தி தேர்ந்தெடுக்கவும்' : 'Pan map or search drop...')}
                </span>
              </div>
            </div>

            {/* Drop Options: Select on Map, Search, Current Location (guarded!) */}
            <div className="qride-quick-options-row">
              <button
                type="button"
                className={`qride-option-chip ${inputMode === 'map' && !searchFocused ? 'active' : ''}`}
                onClick={handleSelectOnMapChip}
              >
                <MapIcon size={14} />
                <span>{isTamil ? 'மேப்பில் தேர்வு' : 'Select on Map'}</span>
              </button>
              <button
                type="button"
                className={`qride-option-chip ${searchFocused ? 'active' : ''}`}
                onClick={handleSearchChip}
              >
                <Search size={14} />
                <span>{isTamil ? 'தேடுக' : 'Search'}</span>
              </button>
              <button
                type="button"
                className="qride-option-chip"
                onClick={handleChooseCurrentLocationAction}
              >
                <Crosshair size={14} />
                <span>{isTamil ? 'தற்போதைய இடம்' : 'Current Location'}</span>
              </button>
            </div>

            {/* Two Buttons: Edit/Change Pickup & Confirm Drop */}
            <div className="qride-dual-actions-row">
              <button
                type="button"
                className="qride-secondary-btn"
                onClick={handleChangePickupFromDrop}
              >
                <Edit3 size={15} />
                <span>{isTamil ? 'பிக்கப் மாற்று' : 'Change Pickup'}</span>
              </button>
              <button
                type="button"
                className="qride-primary-btn flex-1"
                onClick={handleConfirmDropAndShowVehicles}
              >
                <span>{isTamil ? 'உறுதி & வாகனங்கள்' : 'Confirm & Show Vehicles'}</span>
                <ArrowRight size={17} />
              </button>
            </div>
          </div>
        )}

        {/* ───────── STEP 3: VEHICLES WITH CALCULATED PRICES + CONFIRM RIDE ───────── */}
        {bookingStep === 'vehicles' && (
          <div className="qride-vehicles-sheet">
            <div className="qride-step-header qride-step-header--compact">
              <div className="qride-stepper-bar" aria-label="Booking progress">
                <span className="qride-stepper-chip done">✓ {isTamil ? 'பிக்கப்' : 'Pickup'}</span>
                <span className="qride-stepper-arrow">→</span>
                <span className="qride-stepper-chip done">✓ {isTamil ? 'டிராப்' : 'Drop'}</span>
                <span className="qride-stepper-arrow">→</span>
                <span className="qride-stepper-chip active drop">3. {isTamil ? 'வாகனம்' : 'Choose Ride'}</span>
              </div>
              <button
                type="button"
                className={`qride-guide-toggle-btn ${showStepGuide ? 'active' : ''}`}
                onClick={() => setShowStepGuide((prev) => !prev)}
              >
                <HelpCircle size={13} />
                <span>{isTamil ? 'உதவி' : 'Steps'}</span>
              </button>
            </div>
            <div className="qride-route-bar">
              <div className="qride-route-endpoints">
                <div className="qride-endpoint-line">
                  <span className="qride-mini-dot green" />
                  <span>{isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name}</span>
                  <button
                    type="button"
                    className="qride-inline-edit-link"
                    onClick={handleChangePickupFromDrop}
                  >
                    {isTamil ? 'மாற்று' : 'Edit'}
                  </button>
                </div>
                <div className="qride-endpoint-line">
                  <span className="qride-mini-dot purple" />
                  <span>{dropPoi ? (isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name) : ''}</span>
                  <button
                    type="button"
                    className="qride-inline-edit-link"
                    onClick={() => {
                      setStatusMessage(null);
                      setBookingStep('drop');
                      if (dropPoi) {
                        setMapPickCoords({ lat: dropPoi.lat, lng: dropPoi.lng });
                        setMapPickAddress(isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name);
                        flyMapTo(dropPoi.lng, dropPoi.lat, 14.8, 1.2);
                      }
                    }}
                  >
                    {isTamil ? 'மாற்று' : 'Edit'}
                  </button>
                </div>
              </div>
              <div className="qride-route-badge">
                {calculating ? '...' : `${tripDist} km`}
              </div>
            </div>

            {/* All 5 Vehicles Together in ONE Card (Zero Scrolling!) */}
            <div className="qride-vehicles-grid">
              {ALL_VEHICLES.map((v) => {
                const f = allFares[v.id];
                const fareDisplay = f ? f.total : v.baseFee;
                const isSelected = isVehicleSelectedForConfirm && selectedVehicle.id === v.id;
                const isLongDropBlocked = Boolean(
                  dropPoi && v.id === 'taxi_bike' && !isInsideServiceZone(dropPoi.lat, dropPoi.lng)
                );

                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={isLongDropBlocked}
                    className={`qride-vehicle-tile ${isSelected ? 'selected' : ''} ${
                      isLongDropBlocked ? 'disabled' : ''
                    }`}
                    onClick={() => {
                      if (isLongDropBlocked) {
                        setStatusMessage(
                          isTamil
                            ? 'பைக் 10 கி.மீ வரை மட்டுமே. ஆட்டோ அல்லது கேப் தேர்ந்தெடுக்கவும்.'
                            : 'Bike is limited to 10 km. Please select Auto or Cab.'
                        );
                        return;
                      }
                      setStatusMessage(null);
                      setSelectedVehicle(v);
                      setIsVehicleSelectedForConfirm(true);
                    }}
                  >
                    <div className="qride-tile-top">
                      <div className="qride-tile-thumb">
                        {v.image ? (
                          <img
                            src={v.image}
                            alt={v.name}
                            onError={(e) => {
                              (e.currentTarget as HTMLElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <>
                            {v.id === 'taxi_bike' && <Bike size={18} />}
                            {v.id === 'taxi_car' && <Car size={18} />}
                            {v.category === 'logistics' && <Package size={17} />}
                          </>
                        )}
                      </div>
                      <span className="qride-tile-price">₹{fareDisplay}</span>
                    </div>
                    <span className="qride-tile-name">
                      {isTamil && v.nameTa ? v.nameTa : v.name}
                    </span>
                    <span className="qride-tile-meta">
                      {isLongDropBlocked
                        ? isTamil
                          ? '10கி.மீ வரை'
                          : 'Max 10km'
                        : `${v.category === 'logistics' ? 'Cargo • ' : ''}${f ? `${f.dur}m` : `${v.etaMins}m`}`}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Logistics Recipient Inputs when a Logistics Vehicle is Selected */}
            {isVehicleSelectedForConfirm && selectedVehicle.category === 'logistics' && (
              <div className="qride-logistics-box">
                <input
                  id="qride-recipient-phone"
                  name="recipientPhone"
                  type="tel"
                  placeholder={isTamil ? 'பெறுநரின் 10 இலக்க எண் *' : 'Recipient 10-digit mobile number *'}
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value.replace(/\D/g, ''))}
                  maxLength={10}
                />
                <input
                  id="qride-cargo-details"
                  name="cargoDetails"
                  type="text"
                  placeholder={isTamil ? 'பொருள் விவரம் (விருப்பம்)' : 'Package / cargo details (optional)'}
                  value={logisticsDetails}
                  onChange={(e) => setLogisticsDetails(e.target.value)}
                />
              </div>
            )}

            {/* Confirm Prompt After Vehicle Selection -> Instant Booking */}
            <div className="qride-confirm-footer">
              {!isVehicleSelectedForConfirm ? (
                <div className="qride-tap-vehicle-hint">
                  <Sparkles size={16} color="#9E00B5" />
                  <span>
                    {isTamil
                      ? 'புக் செய்ய மேலே உள்ள வாகனத்தைத் தேர்ந்தெடுக்கவும்'
                      : 'Tap any vehicle above to confirm & book your ride'}
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  className="qride-primary-btn confirm"
                  disabled={bookingLoading || !isPickupInZone || !isDropAllowed}
                  onClick={handleBookRide}
                >
                  <span>
                    {bookingLoading
                      ? isTamil
                        ? 'புக் செய்கிறது...'
                        : 'Booking Ride...'
                      : isTamil
                        ? `உறுதி செய்: ${selectedVehicle.nameTa || selectedVehicle.name} • ₹${totalAmount}`
                        : `Confirm ${selectedVehicle.name} • ₹${totalAmount}`}
                  </span>
                  <Check size={18} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
