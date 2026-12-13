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

export const TransportView: React.FC<TransportViewProps> = ({
  openAuthModal,
  setDomain,
  initialVehicleCategory = 'taxi',
}) => {
  const { lang } = useLanguage();
  const { user } = useAuth();
  const isTamil = lang === 'ta';

  // ── POIs State (Live Supabase local_pois) ──
  const pois = useLocalPois();

  // ── Direct Map-First Booking State (Drops directly on Pickup Pin!) ──
  const [bookingStep, setBookingStep] = useState<BookingStep>('pickup');
  const [isDraggingMap, setIsDraggingMap] = useState(false);

  // Pickup & Drop Points
  const [pickupPoi, setPickupPoi] = useState<Poi>(DEFAULT_PUNJAI_PULIYAMPATTI);
  const [pickupSource, setPickupSource] = useState<'default' | 'current' | 'map' | 'search'>('default');
  const [dropPoi, setDropPoi] = useState<Poi | null>(null);
  const [, setDropSource] = useState<'map' | 'search' | 'current' | null>(null);

  // Current GPS Resolution State
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [gpsNoticeDismissed, setGpsNoticeDismissed] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [userGpsCoords, setUserGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Live Map Crosshair Selection State (for both Pickup & Drop steps on the SAME map)
  const [, setMapPickCoords] = useState<{ lat: number; lng: number }>({
    lat: DEFAULT_PUNJAI_PULIYAMPATTI.lat,
    lng: DEFAULT_PUNJAI_PULIYAMPATTI.lng,
  });
  const [mapPickAddress, setMapPickAddress] = useState<string>('');
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);

  // Clean Search Overlay State
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Selected Vehicle State
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle>(() => {
    if (initialVehicleCategory === 'logistics') {
      return ALL_VEHICLES.find((v) => v.category === 'logistics') || ALL_VEHICLES[0];
    }
    return ALL_VEHICLES.find((v) => v.id === 'taxi_auto') || ALL_VEHICLES[0];
  });

  useEffect(() => {
    if (initialVehicleCategory === 'logistics') {
      const logVeh = ALL_VEHICLES.find((v) => v.category === 'logistics');
      if (logVeh) setSelectedVehicle(logVeh);
    } else if (initialVehicleCategory === 'taxi') {
      const taxiVeh = ALL_VEHICLES.find((v) => v.id === 'taxi_auto') || ALL_VEHICLES[0];
      if (taxiVeh) setSelectedVehicle(taxiVeh);
    }
  }, [initialVehicleCategory]);

  // Auto-dismiss transient GPS notice toast so it never lingers over the map
  useEffect(() => {
    if (!gpsNotice) return;
    setGpsNoticeDismissed(false);
    const t = setTimeout(() => setGpsNoticeDismissed(true), 4500);
    return () => clearTimeout(t);
  }, [gpsNotice]);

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
  const mapStageRef = useRef<HTMLDivElement | null>(null);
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

  const [bottomSheetHeight, setBottomSheetHeight] = useState(190);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 : true
  );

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

  // ── Observe Map Stage & Bottom Sheet Resize so MapLibre Projection Stays Pin-Exact ──
  useEffect(() => {
    const stageEl = mapStageRef.current;
    const sheetEl = bottomSheetRef.current;

    const handleResize = () => {
      if (sheetEl) {
        setBottomSheetHeight(sheetEl.offsetHeight || 190);
      }
      if (olaMapInstanceRef.current && isMapLoadedRef.current) {
        try {
          programmaticMoveRef.current = true;
          olaMapInstanceRef.current.resize();
        } catch {}
      }
    };

    handleResize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(handleResize);
      if (stageEl) ro.observe(stageEl);
      if (sheetEl) ro.observe(sheetEl);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [bookingStep, statusMessage, searchFocused, activeRide, selectedVehicle.category]);

  const [viewportH, setViewportH] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844
  );

  useEffect(() => {
    const onResize = () => {
      setViewportH(window.innerHeight);
      setIsMobileViewport(window.innerWidth <= 900);
      if (olaMapInstanceRef.current && isMapLoadedRef.current) {
        try {
          programmaticMoveRef.current = true;
          olaMapInstanceRef.current.resize();
        } catch {}
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const topOverlaySafePad = isMobileViewport ? 0 : isCrosshairActive ? 74 : 56;
  const maxSafeBottomPad = Math.max(190, Math.round(viewportH * 0.36));
  const bottomOverlaySafePad = isMobileViewport ? 0 : Math.min(bottomSheetHeight + 16, maxSafeBottomPad);

  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapLoadedRef.current) return;
    if (bookingStep === 'vehicles') return;
    try {
      programmaticMoveRef.current = true;
      map.setPadding({
        top: topOverlaySafePad,
        bottom: bottomOverlaySafePad,
        left: isMobileViewport ? 0 : 16,
        right: isMobileViewport ? 0 : 16,
      });
    } catch {}
  }, [bookingStep, topOverlaySafePad, bottomOverlaySafePad, isMobileViewport]);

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

        const sheetH = bottomSheetRef.current?.offsetHeight || 260;
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 900;
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        map.fitBounds(
          [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
          {
            padding: isMobile
              ? { top: 64, bottom: 32, left: 40, right: 40 }
              : { top: 76, bottom: sheetH + 40, left: 48, right: 48 },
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
      setIsDraggingMap(true);
    };

    const onMoveEnd = () => {
      setIsDraggingMap(false);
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
      setIsDraggingMap(false);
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
        if (!controller.signal.aborted) {
          // Sort live map predictions nearest-first around Punjai Puliyampatti so local landmarks rank at the top
          const sorted = [...res].sort((a, b) => {
            const distA =
              a.lat != null && a.lng != null
                ? calculateDistanceKm(ZONE_CENTER.lat, ZONE_CENTER.lng, a.lat, a.lng)
                : 9999;
            const distB =
              b.lat != null && b.lng != null
                ? calculateDistanceKm(ZONE_CENTER.lat, ZONE_CENTER.lng, b.lat, b.lng)
                : 9999;
            return distA - distB;
          });
          setPredictions(sorted);
        }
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

  const openSearchOverlay = () => {
    setStatusMessage(null);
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
    if (center && mapPickAddress) {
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
    setBookingStep('drop');

    const nextHint = isTamil
      ? 'மேப்பை நகர்த்தவும் அல்லது தேடவும்'
      : 'Move map or tap to search drop';
    setMapPickAddress(dropPoi ? (isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name) : nextHint);
  };

  const handleChangePickupFromDrop = () => {
    setStatusMessage(null);
    setSearchQuery('');
    setSearchFocused(false);
    const savedPickup = pickupPoiRef.current;
    setBookingStep('pickup');
    setMapPickCoords({ lat: savedPickup.lat, lng: savedPickup.lng });
    setMapPickAddress(isTamil && savedPickup.nameTa ? savedPickup.nameTa : savedPickup.name);
    setTimeout(() => {
      if (olaMapInstanceRef.current) {
        flyMapTo(savedPickup.lng, savedPickup.lat, 15.2, 1.3);
      }
    }, 80);
  };

  const handleConfirmDropAndShowVehicles = () => {
    setStatusMessage(null);

    let resolvedDrop = dropPoi;
    const center = olaMapInstanceRef.current?.getCenter?.();
    if (!resolvedDrop && center) {
      const dist = calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, center.lat, center.lng);
      if (dist >= 0.05) {
        const cleanAddr =
          mapPickAddress && !mapPickAddress.includes('Move map') && !mapPickAddress.includes('நகர்த்த')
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
          ? 'மேப்பை நகர்த்தி அல்லது தேடல் மூலம் டிராப் இடத்தைத் தேர்ந்தெடுக்கவும்.'
          : 'Pan the map or tap search to select a Drop destination.'
      );
      return;
    }

    const tripDistKm = calculateDistanceKm(pickupPoi.lat, pickupPoi.lng, resolvedDrop.lat, resolvedDrop.lng);
    if (tripDistKm < 0.05) {
      setStatusMessage(
        isTamil
          ? 'பிக்கப் மற்றும் டிராப் ஒரே இடமாக இருக்கக்கூடாது.'
          : 'Pickup and Drop cannot be the same spot. Move the map or search another Drop.'
      );
      return;
    }

    setSearchFocused(false);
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
  const totalAmount = Math.round(selectedFare?.total || selectedVehicle.baseFee);
  const tripDist = selectedFare?.dist || 0;
  const tripDur = selectedFare?.dur || 0;

  const filteredLocalPois = pois.filter((poi) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return Boolean(
      (poi?.name && poi.name.toLowerCase().includes(q)) ||
        (poi?.nameTa && poi.nameTa.toLowerCase().includes(q))
    );
  });

  const handleTopBack = () => {
    if (searchFocused) {
      setSearchFocused(false);
      return;
    }
    if (bookingStep === 'vehicles') {
      setStatusMessage(null);
      setBookingStep('drop');
      if (dropPoi) {
        setMapPickCoords({ lat: dropPoi.lat, lng: dropPoi.lng });
        setMapPickAddress(isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name);
        flyMapTo(dropPoi.lng, dropPoi.lat, 14.8, 1.2);
      }
      return;
    }
    if (bookingStep === 'drop') {
      handleChangePickupFromDrop();
      return;
    }
    setDomain?.('home');
  };

  const pickupLabel = mapPickAddress || (isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name);
  const dropLabel = dropPoi
    ? isTamil && dropPoi.nameTa
      ? dropPoi.nameTa
      : dropPoi.name
    : mapPickAddress || (isTamil ? 'மேப்பை நகர்த்தவும் அல்லது தேடவும்' : 'Move map or tap to search drop');

  return (
    <div className={`qride-fullscreen-shell step-${bookingStep} ${searchFocused ? 'is-searching' : ''}`}>
      <h1 className="sr-only">
        {isTamil
          ? 'புஞ்சை புளியம்பட்டி டாக்ஸி, ஆட்டோ, பைக் & பார்சல் சேவைகள் — Quickora'
          : 'Quickora Rides — Auto, Bike Taxi, Cab & Parcel Delivery in Punjai Puliyampatti'}
      </h1>
      {/* ── TOP HALF (ALWAYS >= 52%–68% ON MOBILE): UNOBSTRUCTED INTERACTIVE MAP STAGE ── */}
      <div className="qride-map-stage" ref={mapStageRef}>
        <div ref={mapContainerRef} className="qride-map-canvas" />

        {/* Slim Floating Top Bar (Back + Compact Search Trigger OR Route Pill) */}
        <div className="qride-top-overlay">
          {(bookingStep === 'pickup' || bookingStep === 'drop') ? (
            <div className="qride-top-bar-row">
              <button
                type="button"
                className="qride-top-back-btn"
                onClick={handleTopBack}
                aria-label={bookingStep === 'drop' ? 'Back to pickup' : 'Back to home'}
              >
                <ArrowLeft size={19} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="qride-search-trigger-pill"
                onClick={openSearchOverlay}
                aria-label={bookingStep === 'pickup' ? 'Search pickup location' : 'Search drop location'}
              >
                <span className={`qride-trigger-dot ${bookingStep}`} aria-hidden="true" />
                <span className="qride-trigger-placeholder">
                  {bookingStep === 'pickup'
                    ? isTamil
                      ? 'பிக்கப் இடத்தைத் தேடுங்கள்...'
                      : 'Search pickup spot or landmark...'
                    : isTamil
                      ? 'எங்கே போக வேண்டும்? தேடுங்கள்...'
                      : 'Where to? Search village or map place...'}
                </span>
                <Search size={16} className="qride-search-icon" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="qride-top-bar-row qride-top-bar-row--vehicles">
              <button
                type="button"
                className="qride-top-back-btn"
                onClick={handleTopBack}
                aria-label="Back to drop selection"
              >
                <ArrowLeft size={19} aria-hidden="true" />
              </button>
              <div className="qride-zone-pill">
                <ShieldCheck size={14} color="#9E00B5" aria-hidden="true" />
                <span>
                  {calculating
                    ? isTamil
                      ? 'தூரம் கணக்கிடுகிறது...'
                      : 'Calculating route...'
                    : `${tripDist} km · ~${tripDur} min`}
                </span>
              </div>
            </div>
          )}

          {/* Auto-dismissing slim GPS notice toast (never permanently obscures map!) */}
          {gpsNotice && !gpsNoticeDismissed && bookingStep === 'pickup' && !searchFocused && (
            <div className="qride-gps-toast" role="status">
              <Navigation size={13} aria-hidden="true" />
              <span>{gpsNotice}</span>
              <button
                type="button"
                className="qride-toast-close"
                onClick={() => setGpsNoticeDismissed(true)}
                aria-label="Dismiss location notice"
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Center Crosshair Pin — ALWAYS dead-center inside unobstructed `.qride-map-stage` */}
        {isCrosshairActive && !searchFocused && (
          <div
            key={bookingStep}
            className={`qride-center-pin-overlay ${isDraggingMap ? 'lifted' : ''}`}
            aria-hidden="true"
            style={
              isMobileViewport
                ? undefined
                : { top: `calc((100% + ${topOverlaySafePad}px - ${bottomOverlaySafePad}px) / 2)` }
            }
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

        {/* Map Zoom & GPS Controls — cleanly anchored inside bottom-right of map stage */}
        {!searchFocused && (
          <div
            className="qride-map-controls"
            style={isMobileViewport ? undefined : { bottom: `${bottomSheetHeight + 18}px` }}
          >
            <button type="button" className="map-control-btn" onClick={handleMapZoomIn} aria-label="Zoom in">
              <Plus size={18} aria-hidden="true" />
            </button>
            <button type="button" className="map-control-btn" onClick={handleMapZoomOut} aria-label="Zoom out">
              <Minus size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`map-control-btn gps-btn ${isLocatingGps ? 'locating' : ''}`}
              onClick={handleMapRecenterGps}
              aria-label={isTamil ? 'தற்போதைய இடம்' : 'Center on my GPS location'}
            >
              <Crosshair size={18} color={isLocatingGps ? '#9E00B5' : undefined} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* ── BOTTOM DOCKED CONTROL SHEET (COMPACT, <= 46dvh ON MOBILE, ZERO MAP INTERRUPTION!) ── */}
      {!searchFocused && (
        <div className="qride-bottom-sheet" ref={bottomSheetRef}>
          {statusMessage && (
            <div className="qride-inline-alert" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{statusMessage}</span>
              <button
                type="button"
                className="qride-alert-close"
                onClick={() => setStatusMessage(null)}
                aria-label="Close message"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* ───────── STEP 1: COMPACT PICKUP SHEET ───────── */}
          {bookingStep === 'pickup' && (
            <div className="qride-step-card">
              <div className="qride-step-header">
                <div className="qride-stepper-bar" aria-label="Booking progress">
                  <span className="qride-stepper-chip active pickup">1. {isTamil ? 'பிக்கப்' : 'Pickup'}</span>
                  <span className="qride-stepper-arrow" aria-hidden="true">→</span>
                  <span className="qride-stepper-chip">2. {isTamil ? 'டிராப்' : 'Drop'}</span>
                  <span className="qride-stepper-arrow" aria-hidden="true">→</span>
                  <span className="qride-stepper-chip">3. {isTamil ? 'வாகனம்' : 'Ride'}</span>
                </div>
                <button
                  type="button"
                  className={`qride-inline-gps-btn ${pickupSource === 'current' ? 'active' : ''}`}
                  onClick={handleChooseCurrentLocationAction}
                >
                  <Crosshair size={13} aria-hidden="true" />
                  <span>{isTamil ? 'GPS' : 'Use GPS'}</span>
                </button>
              </div>

              <button
                type="button"
                className="qride-selected-addr-box qride-addr-clickable"
                onClick={openSearchOverlay}
              >
                <div className="concentric-green-pin" aria-hidden="true" />
                <div className="qride-addr-text">
                  <span className="qride-addr-label">
                    {isReverseGeocoding
                      ? isTamil
                        ? 'இடம் கண்டறிகிறது...'
                        : 'PINPOINTING PICKUP...'
                      : isTamil
                        ? 'பிக்கப் இடம்'
                        : 'PICKUP LOCATION'}
                  </span>
                  <span className="qride-addr-val">{pickupLabel}</span>
                </div>
                <span className="qride-addr-action-icon" aria-hidden="true">
                  <Search size={15} />
                </span>
              </button>

              <button
                type="button"
                className="qride-primary-btn"
                onClick={handleContinueToSelectDrop}
              >
                <span>{isTamil ? 'பிக்கப் உறுதி செய் · டிராப் தேர்வு' : 'Confirm Pickup'}</span>
                <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* ───────── STEP 2: COMPACT DROP SHEET ───────── */}
          {bookingStep === 'drop' && (
            <div className="qride-step-card">
              <div className="qride-step-header">
                <div className="qride-stepper-bar" aria-label="Booking progress">
                  <button type="button" className="qride-stepper-chip done clickable" onClick={handleChangePickupFromDrop}>
                    ✓ {isTamil ? 'பிக்கப்' : 'Pickup'}
                  </button>
                  <span className="qride-stepper-arrow" aria-hidden="true">→</span>
                  <span className="qride-stepper-chip active drop">2. {isTamil ? 'டிராப்' : 'Drop'}</span>
                  <span className="qride-stepper-arrow" aria-hidden="true">→</span>
                  <span className="qride-stepper-chip">3. {isTamil ? 'வாகனம்' : 'Ride'}</span>
                </div>
                <button
                  type="button"
                  className="qride-inline-gps-btn"
                  onClick={openSearchOverlay}
                >
                  <Search size={13} aria-hidden="true" />
                  <span>{isTamil ? 'தேடுக' : 'Search'}</span>
                </button>
              </div>

              <div className="qride-connected-route-box">
                <div className="qride-connected-pickup-row">
                  <span className="qride-mini-dot green" aria-hidden="true" />
                  <span className="qride-connected-pickup-name">
                    {isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name}
                  </span>
                  <button
                    type="button"
                    className="qride-inline-edit-link"
                    onClick={handleChangePickupFromDrop}
                  >
                    {isTamil ? 'மாற்று' : 'Change'}
                  </button>
                </div>

                <button
                  type="button"
                  className="qride-selected-addr-box drop qride-addr-clickable"
                  onClick={openSearchOverlay}
                >
                  <div className="concentric-purple-pin" aria-hidden="true" />
                  <div className="qride-addr-text">
                    <span className="qride-addr-label">
                      {isReverseGeocoding
                        ? isTamil
                          ? 'டிராப் கண்டறிகிறது...'
                          : 'PINPOINTING DROP...'
                        : isTamil
                          ? 'டிராப் இடம்'
                          : 'DROP DESTINATION'}
                    </span>
                    <span className="qride-addr-val">{dropLabel}</span>
                  </div>
                  <span className="qride-addr-action-icon" aria-hidden="true">
                    <Search size={15} />
                  </span>
                </button>
              </div>

              <button
                type="button"
                className="qride-primary-btn"
                onClick={handleConfirmDropAndShowVehicles}
              >
                <span>{isTamil ? 'டிராப் உறுதி & வாகனங்கள்' : 'Confirm Drop & View Rides'}</span>
                <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* ───────── STEP 3: COMPACT 5-VEHICLE SHEET (MAP STILL >= 50%!) ───────── */}
          {bookingStep === 'vehicles' && (
            <div className="qride-vehicles-sheet">
              <div className="qride-route-bar">
                <div className="qride-route-compact-line">
                  <span className="qride-mini-dot green" aria-hidden="true" />
                  <button
                    type="button"
                    className="qride-route-stop-btn"
                    onClick={handleChangePickupFromDrop}
                    title="Edit pickup"
                  >
                    {isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name}
                  </button>
                  <ArrowRight size={12} className="qride-route-sep" aria-hidden="true" />
                  <span className="qride-mini-dot purple" aria-hidden="true" />
                  <button
                    type="button"
                    className="qride-route-stop-btn"
                    onClick={() => {
                      setStatusMessage(null);
                      setBookingStep('drop');
                      if (dropPoi) {
                        setMapPickCoords({ lat: dropPoi.lat, lng: dropPoi.lng });
                        setMapPickAddress(isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name);
                        flyMapTo(dropPoi.lng, dropPoi.lat, 14.8, 1.2);
                      }
                    }}
                    title="Edit drop"
                  >
                    {dropPoi ? (isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name) : ''}
                  </button>
                </div>
                <div className="qride-route-badge">
                  {calculating ? '...' : `${tripDist} km`}
                </div>
              </div>

              {/* All 5 Vehicles in 1 Crisp Single Row (Zero Scroll, Compact Height!) */}
              <div className="qride-vehicles-grid" role="radiogroup" aria-label="Choose ride vehicle">
                {ALL_VEHICLES.map((v) => {
                  const f = allFares[v.id];
                  const fareDisplay = Math.round(f ? f.total : v.baseFee);
                  const isSelected = selectedVehicle.id === v.id;
                  const isLongDropBlocked = Boolean(
                    dropPoi && v.id === 'taxi_bike' && !isInsideServiceZone(dropPoi.lat, dropPoi.lng)
                  );

                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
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
                      }}
                    >
                      <div className="qride-tile-thumb">
                        {v.image ? (
                          <img
                            src={v.image}
                            alt=""
                            aria-hidden="true"
                            onError={(e) => {
                              (e.currentTarget as HTMLElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <>
                            {v.id === 'taxi_bike' && <Bike size={18} aria-hidden="true" />}
                            {v.id === 'taxi_car' && <Car size={18} aria-hidden="true" />}
                            {v.category === 'logistics' && <Package size={17} aria-hidden="true" />}
                          </>
                        )}
                      </div>
                      <span className="qride-tile-name">
                        {isTamil && v.nameTa ? v.nameTa : v.name}
                      </span>
                      {isLongDropBlocked ? (
                        <span className="qride-tile-limit">{isTamil ? '>10கி.மீ' : '> 10 km'}</span>
                      ) : (
                        <span className="qride-tile-price">₹{fareDisplay}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Logistics Recipient Inputs when Tata Ace / Pickup Truck is Selected */}
              {selectedVehicle.category === 'logistics' && (
                <div className="qride-logistics-box">
                  <input
                    id="qride-recipient-phone"
                    name="recipientPhone"
                    type="tel"
                    inputMode="numeric"
                    placeholder={isTamil ? 'பெறுநரின் 10 இலக்க எண் *' : 'Recipient 10-digit phone *'}
                    value={receiverPhone}
                    onChange={(e) => setReceiverPhone(e.target.value.replace(/\D/g, ''))}
                    maxLength={10}
                  />
                  <input
                    id="qride-cargo-details"
                    name="cargoDetails"
                    type="text"
                    placeholder={isTamil ? 'பொருள் விவரம் (விருப்பம்)' : 'Cargo note (optional)'}
                    value={logisticsDetails}
                    onChange={(e) => setLogisticsDetails(e.target.value)}
                  />
                </div>
              )}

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
                      ? `உறுதி செய்: ${selectedVehicle.nameTa || selectedVehicle.name} · ₹${totalAmount}`
                      : `Book ${selectedVehicle.name} · ₹${totalAmount}`}
                </span>
                <Check size={18} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── ZERO-INTERRUPTION FULL-SHELL SEARCH OVERLAY (ONLY WHEN USER TAPS SEARCH) ── */}
      {searchFocused && (
        <div className="qride-search-overlay" role="dialog" aria-modal="true" aria-label="Search ride location">
          <div className="qride-search-overlay-head">
            <button
              type="button"
              className="qride-search-back-btn"
              onClick={() => setSearchFocused(false)}
              aria-label="Close search"
            >
              <ArrowLeft size={19} aria-hidden="true" />
            </button>
            <div className="qride-search-overlay-input-wrap">
              <Search size={16} className="qride-search-icon" aria-hidden="true" />
              <input
                ref={searchInputRef}
                id="qride-location-search"
                name="qride-location-search"
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                className="qride-search-input"
                placeholder={
                  bookingStep === 'pickup'
                    ? isTamil
                      ? 'பிக்கப் ஊர் / இடத்தைத் தேடுங்கள்...'
                      : 'Search pickup spot, village, landmark...'
                    : isTamil
                      ? 'டிராப் ஊர் / மேப் இடத்தைத் தேடுங்கள்...'
                      : 'Search drop village, town, hospital, dam...'
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="qride-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="qride-search-overlay-body">
            {/* Quick 1-Tap Actions (Current GPS & Choose on Map) */}
            <div className="qride-search-quick-actions">
              <button
                type="button"
                className="qride-search-action-row"
                onClick={async () => {
                  setSearchFocused(false);
                  await handleChooseCurrentLocationAction();
                }}
              >
                <span className="qride-search-action-icon gps" aria-hidden="true">
                  <Crosshair size={16} />
                </span>
                <span className="qride-search-action-copy">
                  <strong>{isTamil ? 'தற்போதைய GPS இடம்' : 'Use Current GPS Location'}</strong>
                  <span>{isTamil ? 'நேரடி இருப்பிடத்தைக் கண்டறியவும்' : 'Auto-detect live location'}</span>
                </span>
              </button>

              <button
                type="button"
                className="qride-search-action-row"
                onClick={() => setSearchFocused(false)}
              >
                <span className="qride-search-action-icon map" aria-hidden="true">
                  <MapIcon size={16} />
                </span>
                <span className="qride-search-action-copy">
                  <strong>{isTamil ? 'மேப்பில் பின் நகர்த்தி தேர்வு' : 'Set Location on Map'}</strong>
                  <span>{isTamil ? 'வரைபடத்தை நகர்த்தி துல்லியமாக தேர்வு செய்' : 'Drag map pin directly without interruption'}</span>
                </span>
              </button>
            </div>

            {isSearchingPlaces && (
              <div className="qride-dropdown-loading">
                <div className="search-spinner" />
                <span>{isTamil ? 'மேப் இடங்களைத் தேடுகிறது...' : 'Searching live map places...'}</span>
              </div>
            )}

            {predictions.length > 0 && (
              <div className="qride-dropdown-section">
                <div className="qride-dropdown-sublabel">
                  {isTamil ? 'மேப் தேடல் முடிவுகள்' : 'LIVE MAP RESULTS'}
                </div>
                {predictions.slice(0, 6).map((item) => {
                  const distKm =
                    item.lat != null && item.lng != null
                      ? calculateDistanceKm(ZONE_CENTER.lat, ZONE_CENTER.lng, item.lat, item.lng).toFixed(1)
                      : null;
                  return (
                    <button
                      key={item.placeId}
                      type="button"
                      className="qride-dropdown-item"
                      onClick={() => handleSelectPrediction(item)}
                    >
                      <MapPin size={16} className="qride-item-pin" aria-hidden="true" />
                      <div className="qride-item-text">
                        <span className="qride-item-title">{item.mainText}</span>
                        <span className="qride-item-sub">{item.secondaryText || item.description}</span>
                      </div>
                      {distKm && <span className="qride-item-dist">{distKm} km</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {filteredLocalPois.length > 0 && (
              <div className="qride-dropdown-section">
                <div className="qride-dropdown-sublabel">
                  {isTamil ? 'அருகிலுள்ள ஊர்கள் (புஞ்சை புளியம்பட்டி)' : 'NEARBY QUICKORA VILLAGES'}
                </div>
                {filteredLocalPois.slice(0, predictions.length > 0 ? 4 : 10).map((poi, idx) => {
                  const distKm = calculateDistanceKm(ZONE_CENTER.lat, ZONE_CENTER.lng, poi.lat, poi.lng).toFixed(1);
                  return (
                    <button
                      key={poi.id || idx}
                      type="button"
                      className="qride-dropdown-item"
                      onClick={() => applySelectedPoi(poi, 'search')}
                    >
                      <Landmark size={16} className="qride-item-pin local" aria-hidden="true" />
                      <div className="qride-item-text">
                        <span className="qride-item-title">{isTamil && poi.nameTa ? poi.nameTa : poi.name}</span>
                        {poi.nameTa && !isTamil ? <span className="qride-item-sub">{poi.nameTa}</span> : null}
                      </div>
                      <span className="qride-item-dist">{distKm} km</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
