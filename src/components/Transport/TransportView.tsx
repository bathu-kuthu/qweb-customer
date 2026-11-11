import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import {
  ALL_VEHICLES,
  LOCAL_POIS,
  DEFAULT_PUNJAI_PULIYAMPATTI,
  fetchPoisFromSupabase,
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
import { ActiveRideTracker } from './ActiveRideTracker';
import {
  ArrowUpDown,
  AlertTriangle,
  Sparkles,
  ShieldCheck,
  Bike,
  Car,
  Package,
  ChevronDown,
  Bell,
  User,
  Plus,
  Minus,
  Crosshair,
  Search,
  X,
  MapPin,
  Landmark,
  Compass,
  Home,
  UtensilsCrossed,
  Clock,
  Map as MapIcon,
  Check,
} from 'lucide-react';
import { OlaMaps } from 'olamaps-web-sdk';
import 'maplibre-gl/dist/maplibre-gl.css';
import './TransportView.css';

export interface TransportViewProps {
  openAuthModal: () => void;
  openNotifications?: () => void;
  openProfile?: () => void;
  setDomain?: (d: DomainType) => void;
  initialVehicleCategory?: 'taxi' | 'logistics';
}

// ── Built-in Quick Spots from Android Puliyampatti Territory ──
const QUICK_SPOTS = [
  { name: '1st St', icon: '📍', lat: 11.3535, lng: 77.1695 },
  { name: 'Arulmigu Annamalaiyar Kovil St', icon: '🏛️', lat: 11.3562, lng: 77.1712 },
  { name: 'Bus Stand', icon: '🚌', lat: 11.3528, lng: 77.1686 },
  { name: 'Government Hospital', icon: '🏥', lat: 11.3541, lng: 77.1738 },
  { name: 'Gandhi Kalaimandram', icon: '🏫', lat: 11.3512, lng: 77.1664 },
  { name: 'Kovai Main Road', icon: '🛣️', lat: 11.3498, lng: 77.1645 },
  { name: 'Koppampalayam', icon: '📍', lat: 11.376162, lng: 77.209192 },
  { name: 'Kavilipalayam', icon: '📍', lat: 11.383202, lng: 77.225543 },
];

function buildZoneCircle(centerLng: number, centerLat: number, radiusKm: number) {
  const points = 64;
  const coords = [];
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
    properties: {},
  };
}

export const TransportView: React.FC<TransportViewProps> = ({
  openAuthModal,
  openNotifications,
  openProfile,
  setDomain,
  initialVehicleCategory = 'taxi',
}) => {
  const { lang, t } = useLanguage();
  const { user } = useAuth();
  const isTamil = lang === 'ta';

  // ── POIs State (Live Supabase 74+ local_pois) ──
  const pois = useLocalPois();

  // Default pickup to Punjai Puliyampatti (11.3528, 77.1686), Drop starts empty (null)
  const [pickupPoi, setPickupPoi] = useState<Poi>(DEFAULT_PUNJAI_PULIYAMPATTI);
  const [dropPoi, setDropPoi] = useState<Poi | null>(null);

  // Selected vehicle from ALL_VEHICLES (respects initialVehicleCategory from Home Page)
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle>(() => {
    if (initialVehicleCategory === 'logistics') {
      return ALL_VEHICLES.find(v => v.category === 'logistics') || ALL_VEHICLES[0];
    }
    return ALL_VEHICLES[0];
  });

  useEffect(() => {
    if (initialVehicleCategory === 'logistics') {
      const logVeh = ALL_VEHICLES.find(v => v.category === 'logistics');
      if (logVeh) setSelectedVehicle(logVeh);
    } else if (initialVehicleCategory === 'taxi') {
      const taxiVeh = ALL_VEHICLES.find(v => v.category === 'taxi');
      if (taxiVeh) setSelectedVehicle(taxiVeh);
    }
  }, [initialVehicleCategory]);

  const [allFares, setAllFares] = useState<Record<string, FareState>>({});
  const [calculating, setCalculating] = useState(false);
  const [routeData, setRouteData] = useState<RouteResult | null>(null);

  // Logistics Extra Info (for Tata Ace & Truck)
  const [receiverPhone, setReceiverPhone] = useState('');
  const [logisticsDetails, setLogisticsDetails] = useState('');
  const [bookingLoading, setBookingLoading] = useState(false);
  const [activeRide, setActiveRide] = useState<Ride | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Location Search Modal State
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [searchTarget, setSearchTarget] = useState<'pickup' | 'drop'>('pickup');
  const [searchQuery, setSearchQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);

  // ── Interactive "Select on Map" State ──
  const [isMapSelecting, setIsMapSelecting] = useState(false);
  const [mapSelectTarget, setMapSelectTarget] = useState<'pickup' | 'drop'>('pickup');
  const [mapPickCoords, setMapPickCoords] = useState<{ lat: number; lng: number }>({
    lat: DEFAULT_PUNJAI_PULIYAMPATTI.lat,
    lng: DEFAULT_PUNJAI_PULIYAMPATTI.lng,
  });
  const [mapPickAddress, setMapPickAddress] = useState<string>('');
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);

  // Ola Maps SDK & MapLibre Instances
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const olaMapInstanceRef = useRef<any>(null);
  const olaMapsSdkRef = useRef<any>(null);
  const pickupMarkerRef = useRef<any>(null);
  const dropMarkerRef = useRef<any>(null);
  const vehicleMarkerRef = useRef<any>(null);
  const isMapLoadedRef = useRef(false);
  const hasFetchedGpsRef = useRef(false);
  const resolvedGpsRef = useRef<{ lat: number; lng: number; fallbackName: string } | null>(null);
  const mapSelectStateRef = useRef<{ isSelecting: boolean; target: 'pickup' | 'drop' }>({
    isSelecting: false,
    target: 'pickup',
  });
  mapSelectStateRef.current = { isSelecting: isMapSelecting, target: mapSelectTarget };

  // ── Auto-Fetch Live Browser Geolocation on Mount ──
  useEffect(() => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) return;
    if (hasFetchedGpsRef.current) return;
    hasFetchedGpsRef.current = true;

    navigator.geolocation.getCurrentPosition(
      async pos => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!lat || !lng) return;

        try {
          const addr = await olaMapsService.reverseGeocode(lat, lng);
          const shortName = typeof addr === 'string' && addr.trim() ? addr.split(',')[0].trim() : 'Current Location';
          resolvedGpsRef.current = { lat, lng, fallbackName: shortName };
          const closest = getClosestPoi(pois, lat, lng);
          const isVeryClose = closest && calculateDistanceKm(lat, lng, closest.lat, closest.lng) < 0.2;
          const name = isVeryClose ? closest.name : shortName;
          const nameTa = isVeryClose ? (closest.nameTa || closest.name) : shortName;

          const livePoi: Poi = {
            name,
            nameTa,
            lat,
            lng,
          };
          setPickupPoi(livePoi);

          if (olaMapInstanceRef.current) {
            olaMapInstanceRef.current.flyTo({
              center: [lng, lat],
              zoom: 14.5,
              speed: 1.2,
            });
          }
        } catch {
          resolvedGpsRef.current = { lat, lng, fallbackName: 'Current Location' };
          setPickupPoi({
            name: 'Current Location',
            nameTa: 'தற்போதைய இடம்',
            lat,
            lng,
          });
          if (olaMapInstanceRef.current) {
            olaMapInstanceRef.current.flyTo({
              center: [lng, lat],
              zoom: 14.5,
              speed: 1.2,
            });
          }
        }
      },
      err => {
        console.warn('[TransportView] Geolocation denied or unavailable, defaulting to Punjai Puliyampatti:', err.message);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-snap GPS pickup to closest named POI once live Supabase POIs finish loading
  useEffect(() => {
    const gps = resolvedGpsRef.current;
    if (!gps || pois.length === 0) return;
    const closest = getClosestPoi(pois, gps.lat, gps.lng);
    if (closest && calculateDistanceKm(gps.lat, gps.lng, closest.lat, closest.lng) < 0.2) {
      setPickupPoi(prev => {
        if (Math.abs(prev.lat - gps.lat) < 0.0001 && Math.abs(prev.lng - gps.lng) < 0.0001 && prev.name !== closest.name) {
          return {
            name: closest.name,
            nameTa: closest.nameTa || closest.name,
            lat: gps.lat,
            lng: gps.lng,
          };
        }
        return prev;
      });
    }
  }, [pois]);

  const pickupPoint: LocationPoint = {
    address: isTamil ? pickupPoi.nameTa : pickupPoi.name,
    name: pickupPoi.name,
    nameTa: pickupPoi.nameTa,
    latitude: pickupPoi.lat,
    longitude: pickupPoi.lng,
  };

  const dropPoint: LocationPoint | null = dropPoi ? {
    address: isTamil ? dropPoi.nameTa : dropPoi.name,
    name: dropPoi.name,
    nameTa: dropPoi.nameTa,
    latitude: dropPoi.lat,
    longitude: dropPoi.lng,
  } : null;

  // Check active ride for authenticated user on mount
  useEffect(() => {
    if (user?.id) {
      RideService.getActiveRide(user.id).then(r => {
        if (r) setActiveRide(r);
      });
    }
  }, [user?.id]);

  // ── Fare & Road Route Calculation Pipeline ──
  const calcIdRef = useRef(0);

  const calculateAllFares = useCallback(async (p: Poi, d: Poi | null, calcId: number) => {
    if (!d) {
      setCalculating(false);
      setAllFares({});
      setRouteData(null);
      return;
    }

    setCalculating(true);
    setStatusMessage(null);

    const baseDist = calculateDistanceKm(p.lat, p.lng, d.lat, d.lng);
    if (baseDist < 0.05) {
      if (calcIdRef.current === calcId) {
        setCalculating(false);
        setStatusMessage(isTamil ? 'தொடக்கமும் இலக்கும் ஒன்றாக இருக்கக்கூடாது' : 'Pickup and drop locations cannot be identical.');
      }
      return;
    }

    // 1. Instant Preliminary Fare (baseDist already includes 1.4x road curvature factor)
    const configs = await FeeConfigService.getAllTransportConfigs();
    const estDist = parseFloat(baseDist.toFixed(2));
    const estDur = Math.max(2, Math.round(estDist * 2.5));
    const initialFaresMap: Record<string, FareState> = {};

    for (const v of ALL_VEHICLES) {
      const cfg = configs.find(c => c.vehicle_type === v.id) || FeeConfigService.getSyncConfig(v.id);
      const details = FeeConfigService.computeFare(cfg, estDist, 0);
      initialFaresMap[v.id] = {
        total: details.total,
        dist: estDist,
        dur: estDur,
        coords: [[p.lat, p.lng], [d.lat, d.lng]],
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

    // 2. Asynchronous Road Route Refinement via OSRM / Ola Road API
    try {
      const route = await getRoute(p.lat, p.lng, d.lat, d.lng);
      if (calcIdRef.current === calcId) {
        if (route) {
          setRouteData(route);
          const finalDist = route.distanceKm;
          const dur = route.durationMin;
          const updatedFaresMap: Record<string, FareState> = {};

          for (const v of ALL_VEHICLES) {
            const cfg = configs.find(c => c.vehicle_type === v.id) || FeeConfigService.getSyncConfig(v.id);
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
      }
    } catch {
      // Preliminary fares stay active
    } finally {
      if (calcIdRef.current === calcId) setCalculating(false);
    }
  }, [isTamil]);

  useEffect(() => {
    calcIdRef.current++;
    calculateAllFares(pickupPoi, dropPoi, calcIdRef.current);
  }, [pickupPoi, dropPoi, calculateAllFares]);

  // ── Live Sync: Update Local POIs on Ola Map whenever Supabase table adds/changes rows ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapLoadedRef.current) return;

    try {
      const source = map.getSource('quickora-local-pois-source');
      if (source) {
        source.setData({
          type: 'FeatureCollection',
          features: pois.map(p => ({
            type: 'Feature',
            id: p.id || p.name,
            geometry: {
              type: 'Point',
              coordinates: [p.lng, p.lat],
            },
            properties: {
              id: p.id,
              name: p.name,
              nameTa: p.nameTa || p.name,
              lat: p.lat,
              lng: p.lng,
            },
          })),
        });
      }

      if (map.getLayer('quickora-poi-labels')) {
        map.setLayoutProperty('quickora-poi-labels', 'text-field', ['get', isTamil ? 'nameTa' : 'name']);
      }
    } catch (err) {
      console.warn('[TransportView] Error updating local POIs source:', err);
    }
  }, [pois, isTamil]);

  // ── Real Ola Maps Web SDK Integration ──
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (activeRide) return;

    let isMounted = true;

    const initOlaMap = async () => {
      try {
        if (olaMapInstanceRef.current) {
          try { olaMapInstanceRef.current.remove(); } catch { }
          olaMapInstanceRef.current = null;
          isMapLoadedRef.current = false;
        }

        const olaMaps = new OlaMaps({ apiKey: OLA_API_KEY, mode: '2d' });
        olaMapsSdkRef.current = olaMaps;

        const map = await olaMaps.init({
          ...getOlaMapStyleConfig(),
          container: mapContainerRef.current,
          center: [ZONE_CENTER.lng, ZONE_CENTER.lat],
          zoom: 12.5,
          attributionControl: false,
        });

        if (!isMounted) return;
        olaMapInstanceRef.current = map;

        map.on('load', () => {
          if (!isMounted) return;
          isMapLoadedRef.current = true;

          // 1. Add 10 KM Quickora Service Zone Polygon
          try {
            const zonePolygon = buildZoneCircle(ZONE_CENTER.lng, ZONE_CENTER.lat, ZONE_RADIUS_KM);
            map.addSource('quickora-zone-polygon', {
              type: 'geojson',
              data: zonePolygon,
            });

            map.addLayer({
              id: 'quickora-zone-fill',
              type: 'fill',
              source: 'quickora-zone-polygon',
              paint: {
                'fill-color': '#9E00B5',
                'fill-opacity': 0.04,
              },
            });

            map.addLayer({
              id: 'quickora-zone-boundary-line',
              type: 'line',
              source: 'quickora-zone-polygon',
              paint: {
                'line-color': '#9E00B5',
                'line-width': 1.5,
                'line-dasharray': [4, 4],
                'line-opacity': 0.6,
              },
            });
          } catch (e) {
            console.warn('[TransportView] Service zone overlay note:', e);
          }

          // 2. Initialize Route Source & Layers
          try {
            const initialCoords = dropPoi
              ? [[pickupPoi.lng, pickupPoi.lat], [dropPoi.lng, dropPoi.lat]]
              : [];
            const initialRouteGeo = initialCoords.length >= 2
              ? {
                  type: 'Feature' as const,
                  geometry: {
                    type: 'LineString' as const,
                    coordinates: initialCoords,
                  },
                  properties: {},
                }
              : {
                  type: 'FeatureCollection' as const,
                  features: [],
                };

            map.addSource('quickora-route-source', {
              type: 'geojson',
              data: initialRouteGeo,
            });

            // Glowing underlay
            map.addLayer({
              id: 'quickora-route-casing',
              type: 'line',
              source: 'quickora-route-source',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': '#F3E8FF',
                'line-width': 8,
                'line-opacity': 0.7,
              },
            });

            // Deep magenta-purple primary route line (#9E00B5)
            map.addLayer({
              id: 'quickora-route-core',
              type: 'line',
              source: 'quickora-route-source',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': '#9E00B5',
                'line-width': 4.5,
                'line-opacity': 1.0,
              },
            });
          } catch (e) {
            console.warn('[TransportView] Route layers init note:', e);
          }

          // 3. Add Quickora Local POIs Source & Layers (74+ Places from Supabase public.local_pois)
          try {
            const poiFeatures = pois.map(p => ({
              type: 'Feature' as const,
              id: p.id || p.name,
              geometry: {
                type: 'Point' as const,
                coordinates: [p.lng, p.lat],
              },
              properties: {
                id: p.id,
                name: p.name,
                nameTa: p.nameTa || p.name,
                lat: p.lat,
                lng: p.lng,
              },
            }));

            map.addSource('quickora-local-pois-source', {
              type: 'geojson',
              data: {
                type: 'FeatureCollection',
                features: poiFeatures,
              },
            });

            // Layer A: POI Glow Outer Ring
            map.addLayer({
              id: 'quickora-poi-glow',
              type: 'circle',
              source: 'quickora-local-pois-source',
              paint: {
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 4, 14, 8, 17, 12],
                'circle-color': '#9E00B5',
                'circle-opacity': 0.18,
              },
            });

            // Layer B: POI Pin Dot (inner solid dot)
            map.addLayer({
              id: 'quickora-poi-dots',
              type: 'circle',
              source: 'quickora-local-pois-source',
              paint: {
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 14, 5.5, 17, 8],
                'circle-color': '#9E00B5',
                'circle-stroke-width': 1.8,
                'circle-stroke-color': '#FFFFFF',
              },
            });

            // Layer C: POI Text Label (Clean vector typography, zero overlap clutter)
            map.addLayer({
              id: 'quickora-poi-labels',
              type: 'symbol',
              source: 'quickora-local-pois-source',
              layout: {
                'text-field': ['get', isTamil ? 'nameTa' : 'name'],
                'text-font': ['Noto Sans Bold', 'Gentona Semi Bold'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 14, 11.5, 17, 13],
                'text-offset': [0, 0.95],
                'text-anchor': 'top',
                'text-optional': true,
                'text-padding': 4,
                'symbol-placement': 'point',
              },
              paint: {
                'text-color': '#0F172A',
                'text-halo-color': '#FFFFFF',
                'text-halo-width': 2.5,
                'text-halo-blur': 0.5,
              },
            });

            // Click handling for POI dots and labels
            const onPoiClick = (e: any) => {
              if (!e.features || !e.features.length) return;
              const feat = e.features[0];
              const coords = feat.geometry?.coordinates;
              const props = feat.properties;
              if (!coords || !props) return;

              const clickedPoi: Poi = {
                id: props.id,
                name: props.name,
                nameTa: props.nameTa || props.name,
                lat: Number(props.lat) || coords[1],
                lng: Number(props.lng) || coords[0],
              };

              if (mapSelectStateRef.current.isSelecting && mapSelectStateRef.current.target === 'pickup') {
                setPickupPoi(clickedPoi);
                setIsMapSelecting(false);
              } else {
                setDropPoi(clickedPoi);
                if (mapSelectStateRef.current.isSelecting) setIsMapSelecting(false);
              }
            };

            map.on('click', 'quickora-poi-dots', onPoiClick);
            map.on('click', 'quickora-poi-labels', onPoiClick);

            map.on('mouseenter', 'quickora-poi-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
            map.on('mouseleave', 'quickora-poi-dots', () => { map.getCanvas().style.cursor = ''; });
            map.on('mouseenter', 'quickora-poi-labels', () => { map.getCanvas().style.cursor = 'pointer'; });
            map.on('mouseleave', 'quickora-poi-labels', () => { map.getCanvas().style.cursor = ''; });

          } catch (e) {
            console.warn('[TransportView] Local POIs layer note:', e);
          }

          // 4. Create Custom HTML Markers for Active Route (Pickup & Drop)
          try {
            // Pickup Marker (Green Pill)
            const pEl = document.createElement('div');
            pEl.className = 'ola-pill-marker-container';
            pEl.innerHTML = `
              <div class="ola-marker-pill-badge pickup-pill-color">● ${pickupPoi.name}</div>
              <div class="ola-marker-pin-dot pickup-dot-color"></div>
            `;
            pickupMarkerRef.current = olaMaps.addMarker({ element: pEl, anchor: 'bottom' })
              .setLngLat([pickupPoi.lng, pickupPoi.lat])
              .addTo(map);

            // Drop Marker & Vehicle Marker if dropPoi is already set
            if (dropPoi) {
              const dEl = document.createElement('div');
              dEl.className = 'ola-pill-marker-container';
              dEl.innerHTML = `
                <div class="ola-marker-pill-badge drop-pill-color">● ${dropPoi.name}</div>
                <div class="ola-marker-pin-dot drop-dot-color"></div>
              `;
              dropMarkerRef.current = olaMaps.addMarker({ element: dEl, anchor: 'bottom' })
                .setLngLat([dropPoi.lng, dropPoi.lat])
                .addTo(map);

              const routePts = routeData && routeData.coords.length >= 2
                ? routeData.coords
                : [[pickupPoi.lat, pickupPoi.lng], [dropPoi.lat, dropPoi.lng]];
              const midIdx = Math.floor(routePts.length / 2);
              const midCoord = routePts[midIdx] || [(pickupPoi.lat + dropPoi.lat) / 2, (pickupPoi.lng + dropPoi.lng) / 2];
              const prevCoord = routePts[Math.max(0, midIdx - 1)] || [pickupPoi.lat, pickupPoi.lng];
              const nextCoord = routePts[Math.min(routePts.length - 1, midIdx + 1)] || [dropPoi.lat, dropPoi.lng];
              const bearingDeg = Math.round((Math.atan2(nextCoord[1] - prevCoord[1], nextCoord[0] - prevCoord[0]) * 180) / Math.PI - 90);

              const vEl = document.createElement('div');
              vEl.className = 'ola-vehicle-route-marker';
              vEl.innerHTML = `
                <svg class="ola-vehicle-route-svg" style="transform: rotate(${bearingDeg}deg)" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9E00B5" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="18.5" cy="17.5" r="3.5"/>
                  <circle cx="5.5" cy="17.5" r="3.5"/>
                  <circle cx="15" cy="5" r="1"/>
                  <path d="M12 17.5V14l-3-3 4-3 2 3h2"/>
                </svg>
              `;
              vehicleMarkerRef.current = olaMaps.addMarker({ element: vEl, anchor: 'center' })
                .setLngLat([midCoord[1], midCoord[0]])
                .addTo(map);

              map.fitBounds([
                [Math.min(pickupPoi.lng, dropPoi.lng), Math.min(pickupPoi.lat, dropPoi.lat)],
                [Math.max(pickupPoi.lng, dropPoi.lng), Math.max(pickupPoi.lat, dropPoi.lat)],
              ], { padding: { top: 60, bottom: 60, left: 60, right: 60 }, maxZoom: 14.5 });
            } else {
              map.flyTo({
                center: [pickupPoi.lng, pickupPoi.lat],
                zoom: 13.5,
                speed: 1.0,
              });
            }
          } catch (e) {
            console.warn('[TransportView] Route markers note:', e);
          }
        });
      } catch (err) {
        console.warn('[TransportView] Ola Maps setup error:', err);
      }
    };

    initOlaMap();

    return () => {
      isMounted = false;
      if (olaMapInstanceRef.current) {
        try { olaMapInstanceRef.current.remove(); } catch { }
        olaMapInstanceRef.current = null;
        isMapLoadedRef.current = false;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRide]);

  // ── Update Route, Markers & Bounds when Points change ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapLoadedRef.current || isMapSelecting) return;

    // 1. Update Pickup Marker
    if (pickupMarkerRef.current) {
      pickupMarkerRef.current.setLngLat([pickupPoi.lng, pickupPoi.lat]);
      const pBadge = pickupMarkerRef.current.getElement()?.querySelector('.ola-marker-pill-badge');
      if (pBadge) pBadge.textContent = `● ${pickupPoi.name}`;
    }

    if (dropPoi) {
      // 2. Update or Create Drop Marker
      if (!dropMarkerRef.current && olaMapsSdkRef.current) {
        const dEl = document.createElement('div');
        dEl.className = 'ola-pill-marker-container';
        dEl.innerHTML = `
          <div class="ola-marker-pill-badge drop-pill-color">● ${dropPoi.name}</div>
          <div class="ola-marker-pin-dot drop-dot-color"></div>
        `;
        dropMarkerRef.current = olaMapsSdkRef.current.addMarker({ element: dEl, anchor: 'bottom' })
          .setLngLat([dropPoi.lng, dropPoi.lat])
          .addTo(map);
      } else if (dropMarkerRef.current) {
        dropMarkerRef.current.setLngLat([dropPoi.lng, dropPoi.lat]);
        const dBadge = dropMarkerRef.current.getElement()?.querySelector('.ola-marker-pill-badge');
        if (dBadge) dBadge.textContent = `● ${dropPoi.name}`;
      }

      // 3. Update Route Coordinates
      const coords: [number, number][] =
        routeData && routeData.coords.length >= 2
          ? routeData.coords
          : [[pickupPoi.lat, pickupPoi.lng], [dropPoi.lat, dropPoi.lng]];

      const geoCoords = coords.map(([lat, lng]) => [lng, lat]);

      try {
        const source = map.getSource('quickora-route-source');
        if (source) {
          source.setData({
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: geoCoords,
            },
            properties: {},
          });
        }
      } catch { }

      // 4. Update Midpoint Vehicle Marker along actual road polyline & orient to road bearing
      const midIdx = Math.floor(geoCoords.length / 2);
      const midPoint = geoCoords[midIdx] || [(pickupPoi.lng + dropPoi.lng) / 2, (pickupPoi.lat + dropPoi.lat) / 2];
      const prevPt = geoCoords[Math.max(0, midIdx - 1)] || [pickupPoi.lng, pickupPoi.lat];
      const nextPt = geoCoords[Math.min(geoCoords.length - 1, midIdx + 1)] || [dropPoi.lng, dropPoi.lat];
      const bearingDeg = Math.round((Math.atan2(nextPt[0] - prevPt[0], nextPt[1] - prevPt[1]) * 180) / Math.PI - 90);

      if (!vehicleMarkerRef.current && olaMapsSdkRef.current) {
        const vEl = document.createElement('div');
        vEl.className = 'ola-vehicle-route-marker';
        vEl.innerHTML = `
          <svg class="ola-vehicle-route-svg" style="transform: rotate(${bearingDeg}deg)" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9E00B5" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18.5" cy="17.5" r="3.5"/>
            <circle cx="5.5" cy="17.5" r="3.5"/>
            <circle cx="15" cy="5" r="1"/>
            <path d="M12 17.5V14l-3-3 4-3 2 3h2"/>
          </svg>
        `;
        vehicleMarkerRef.current = olaMapsSdkRef.current.addMarker({ element: vEl, anchor: 'center' })
          .setLngLat(midPoint)
          .addTo(map);
      } else if (vehicleMarkerRef.current) {
        vehicleMarkerRef.current.setLngLat(midPoint);
        const svgEl = vehicleMarkerRef.current.getElement?.()?.querySelector?.('svg');
        if (svgEl) {
          (svgEl as HTMLElement).style.transform = `rotate(${bearingDeg}deg)`;
        }
      }

      // 5. Smoothly fit map view to route bounds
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

        map.fitBounds([
          [minLng, minLat],
          [maxLng, maxLat],
        ], {
          padding: { top: 60, bottom: 60, left: 60, right: 60 },
          maxZoom: 15,
          duration: 700,
        });
      } catch { }
    } else {
      // Clear route line and remove markers when drop is null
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
          source.setData({
            type: 'FeatureCollection',
            features: [],
          });
        }
      } catch {}

      try {
        map.flyTo({
          center: [pickupPoi.lng, pickupPoi.lat],
          zoom: 13.5,
          speed: 1.0,
        });
      } catch {}
    }
  }, [pickupPoi, dropPoi, routeData, isMapSelecting]);

  // ── Track Map Center during "Select on Map" mode with settle debounce & coordinate threshold ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapSelecting) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeAbortController: AbortController | null = null;
    let lastResolvedLat = NaN;
    let lastResolvedLng = NaN;

    const updateCenter = async () => {
      const center = map.getCenter();
      setMapPickCoords({ lat: center.lat, lng: center.lng });

      // Skip reverse geocode if movement delta is < 0.00005 deg (~5.5m)
      if (
        !isNaN(lastResolvedLat) &&
        !isNaN(lastResolvedLng) &&
        Math.abs(center.lat - lastResolvedLat) < 0.00005 &&
        Math.abs(center.lng - lastResolvedLng) < 0.00005
      ) {
        return;
      }

      if (activeAbortController) {
        activeAbortController.abort();
      }
      const controller = new AbortController();
      activeAbortController = controller;

      setIsReverseGeocoding(true);
      try {
        const addr = await olaMapsService.reverseGeocode(center.lat, center.lng, controller.signal);
        if (!controller.signal.aborted) {
          lastResolvedLat = center.lat;
          lastResolvedLng = center.lng;
          setMapPickAddress(addr || `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setMapPickAddress(`${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`);
        }
      } finally {
        if (activeAbortController === controller && !controller.signal.aborted) {
          setIsReverseGeocoding(false);
        }
      }
    };

    const scheduleUpdate = (delayMs = 350) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(updateCenter, delayMs);
    };

    // Debounce initial settle after flyTo animation begins
    scheduleUpdate(250);

    const onMove = () => {
      scheduleUpdate(350);
    };

    map.on('moveend', onMove);
    return () => {
      if (timer) clearTimeout(timer);
      if (activeAbortController) activeAbortController.abort();
      setIsReverseGeocoding(false);
      map.off('moveend', onMove);
    };
  }, [isMapSelecting]);

  // ── Service Zone Validation ──
  const isPickupInZone = isInsideServiceZone(pickupPoi.lat, pickupPoi.lng);
  const isDropAllowed = dropPoi
    ? (isLongDistanceDropAllowed(selectedVehicle.id) || isInsideServiceZone(dropPoi.lat, dropPoi.lng))
    : true;
  const isRouteSelected = Boolean(pickupPoi?.name && dropPoi?.name);

  // ── Long-Distance Drop Auto-Switch (Auto / Cab for 30km - 100km drops) ──
  useEffect(() => {
    if (dropPoi && !isInsideServiceZone(dropPoi.lat, dropPoi.lng)) {
      if (selectedVehicle.id === 'taxi_bike') {
        const autoVehicle = ALL_VEHICLES.find(v => v.id === 'taxi_auto') || ALL_VEHICLES[1];
        setSelectedVehicle(autoVehicle);
        setStatusMessage(
          isTamil
            ? 'இலக்கு 10 கி.மீ-க்கு மேல் உள்ளதால், தானாகவே ஆட்டோ தேர்ந்தெடுக்கப்பட்டுள்ளது (பைக் 10 கி.மீ வரை மட்டுமே).'
            : 'Drop is beyond 10km. Auto selected for long-distance ride (Bike is limited to 10km).'
        );
      }
    }
  }, [dropPoi, selectedVehicle.id, isTamil]);

  // ── Swap Locations ──
  const handleSwapLocations = () => {
    if (!dropPoi) return;
    const temp = pickupPoi;
    setPickupPoi(dropPoi);
    setDropPoi(temp);
  };

  // ── Handle Quick Spot Click ──
  const handleSelectQuickSpot = (spotName: string) => {
    const matchedPoi = pois.find(p => p.name.toLowerCase() === spotName.toLowerCase());
    if (matchedPoi) {
      setDropPoi(matchedPoi);
      return;
    }
    const matchedDefault = QUICK_SPOTS.find(q => q.name.toLowerCase() === spotName.toLowerCase());
    if (matchedDefault) {
      setDropPoi({
        name: matchedDefault.name,
        nameTa: matchedDefault.name,
        lat: matchedDefault.lat,
        lng: matchedDefault.lng,
      });
    }
  };

  // ── Location Search Handling ──
  const openSearchModal = (target: 'pickup' | 'drop') => {
    setSearchTarget(target);
    setSearchQuery('');
    setPredictions([]);
    setSearchModalOpen(true);
  };

  // Debounced search autocomplete with AbortController cancellation
  useEffect(() => {
    if (!searchModalOpen || !searchQuery.trim() || searchQuery.trim().length < 2) {
      setPredictions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true);
      try {
        const res = await olaMapsService.autocomplete(searchQuery, controller.signal);
        if (!controller.signal.aborted) {
          setPredictions(res);
        }
      } catch (e: any) {
        if (e?.name !== 'AbortError') {
          console.warn('[TransportView] Autocomplete query error:', e);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingPlaces(false);
        }
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, searchModalOpen]);

  const handleSelectSearchResult = async (item: PlacePrediction) => {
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
      } catch { }
    }

    if (lat && lng) {
      const newPoi: Poi = {
        name,
        nameTa: name,
        lat,
        lng,
      };
      if (searchTarget === 'pickup') {
        setPickupPoi(newPoi);
      } else {
        setDropPoi(newPoi);
      }
    }
    setSearchModalOpen(false);
  };

  const handleSelectPoiFromList = (poi: Poi) => {
    if (searchTarget === 'pickup') {
      setPickupPoi(poi);
    } else {
      setDropPoi(poi);
    }
    setSearchModalOpen(false);
  };

  const handleUseCurrentGpsLocation = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        try {
          const addr = await olaMapsService.reverseGeocode(lat, lng);
          const shortName = typeof addr === 'string' && addr.trim() ? addr.split(',')[0].trim() : 'Current Location';
          const newPoi: Poi = {
            name: shortName,
            nameTa: shortName,
            lat,
            lng,
          };
          if (searchTarget === 'pickup') {
            setPickupPoi(newPoi);
          } else {
            setDropPoi(newPoi);
          }
          setSearchModalOpen(false);
        } catch {
          const fallbackPoi: Poi = {
            name: 'Current GPS Location',
            nameTa: 'தற்போதைய இடம்',
            lat,
            lng,
          };
          if (searchTarget === 'pickup') {
            setPickupPoi(fallbackPoi);
          } else {
            setDropPoi(fallbackPoi);
          }
          setSearchModalOpen(false);
        }
      },
      err => {
        alert('Could not access current location: ' + err.message);
      },
      { timeout: 8000 }
    );
  };

  // ── "Select on Map" Trigger ──
  const handleOpenMapSelect = () => {
    setSearchModalOpen(false);
    setMapSelectTarget(searchTarget);

    // Center map on currently selected point and pre-seed address immediately
    const targetPoi = searchTarget === 'pickup' ? pickupPoi : (dropPoi || pickupPoi);
    if (targetPoi) {
      setMapPickCoords({ lat: targetPoi.lat, lng: targetPoi.lng });
      setMapPickAddress(isTamil && targetPoi.nameTa ? targetPoi.nameTa : targetPoi.name);
    }
    setIsMapSelecting(true);

    if (olaMapInstanceRef.current && targetPoi) {
      olaMapInstanceRef.current.flyTo({
        center: [targetPoi.lng, targetPoi.lat],
        zoom: 15,
        speed: 1.2,
      });
    }
  };

  const handleConfirmMapPick = () => {
    const shortName = mapPickAddress.split(',')[0].trim() || (mapSelectTarget === 'pickup' ? 'Pickup Spot' : 'Drop Destination');
    const newPoi: Poi = {
      name: shortName,
      nameTa: shortName,
      lat: mapPickCoords.lat,
      lng: mapPickCoords.lng,
    };
    if (mapSelectTarget === 'pickup') {
      setPickupPoi(newPoi);
    } else {
      setDropPoi(newPoi);
    }
    setIsMapSelecting(false);
  };

  // ── Map Floating Zoom / Center Controls ──
  const handleMapZoomIn = () => {
    olaMapInstanceRef.current?.zoomIn();
  };

  const handleMapZoomOut = () => {
    olaMapInstanceRef.current?.zoomOut();
  };

  const handleMapLocateCenter = () => {
    if (olaMapInstanceRef.current) {
      olaMapInstanceRef.current.flyTo({
        center: [pickupPoi.lng, pickupPoi.lat],
        zoom: 14,
        speed: 1.2,
      });
    }
  };

  // ── Ride Booking Execution with Android Parity ──
  const handleBookRide = async () => {
    if (!user) {
      openAuthModal();
      return;
    }

    if (!dropPoi || !dropPoint) {
      openSearchModal('drop');
      return;
    }

    if (!isPickupInZone) {
      setStatusMessage(
        isTamil
          ? 'தொடக்க இடம் புஞ்சை புளியம்பட்டி 10 கி.மீ சேவை மண்டலத்திற்குள் இருக்க வேண்டும்.'
          : 'Pickup location must be within the 10km Quickora service zone (Punjai Puliyampatti).'
      );
      return;
    }

    if (!isDropAllowed) {
      setStatusMessage(
        isTamil
          ? 'பைக் பயணம் 10 கி.மீ மண்டலத்திற்குள் மட்டுமே. நீண்ட தூரத்திற்கு ஆட்டோ அல்லது கேப் தேர்ந்தெடுக்கவும்.'
          : 'Bike rides are limited to the 10km local service zone. Please select Auto, Cab, or Truck for longer trips.'
      );
      return;
    }

    const isLogistics = selectedVehicle.category === 'logistics';
    if (isLogistics) {
      const cleanReceiver = receiverPhone.replace(/\D/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(cleanReceiver)) {
        setStatusMessage(
          isTamil
            ? 'சரக்கு சேவைக்கு பெறுநரின் சரியான 10 இலக்க கைபேசி எண்ணை (6-9 இல் தொடங்கும்) உள்ளிடவும்'
            : 'Please enter a valid 10-digit Indian mobile number (starting with 6–9) for logistics tracking'
        );
        return;
      }
    }

    const currentFare = allFares[selectedVehicle.id]?.total || selectedVehicle.baseFee;
    const currentDist = allFares[selectedVehicle.id]?.dist || 2.4;

    // Strict Android parity: for taxi rides, sender_phone and receiver_phone are null!
    // For logistics, sender is cleaned to 10 digits or null, receiver is 10 digits.
    const isTaxi = selectedVehicle.id.startsWith('taxi_');
    const cleanSenderPhone = isTaxi ? null : (user.phone ? user.phone.replace(/\D/g, '').slice(-10) : null);
    const cleanReceiverPhone = isTaxi ? null : receiverPhone.replace(/\D/g, '').slice(-10);

    setBookingLoading(true);
    setStatusMessage(null);

    try {
      const ride = await RideService.createRide({
        userId: user.id,
        vehicleId: selectedVehicle.id,
        pickup: pickupPoint,
        drop: dropPoint,
        distanceKm: currentDist,
        fare: currentFare,
        senderPhone: cleanSenderPhone || undefined,
        receiverPhone: cleanReceiverPhone || undefined,
        details: logisticsDetails || undefined,
      });

      setActiveRide(ride);
    } catch (err: any) {
      setStatusMessage(err.message || 'Booking could not be created. Please try again.');
    } finally {
      setBookingLoading(false);
    }
  };

  // ── Active Ride Tracking View ──
  if (activeRide) {
    return <ActiveRideTracker ride={activeRide} onCancelled={() => setActiveRide(null)} />;
  }

  const selectedFare = allFares[selectedVehicle.id];
  const totalAmount = selectedFare?.total || selectedVehicle.baseFee;
  const tripDist = selectedFare?.dist || 2.4;
  const tripDur = selectedFare?.dur || 6;

  return (
    <div className={`transport-portal-page ${isMapSelecting ? 'map-selecting-mode' : ''}`}>
      {/* ── Main Layout: Map Viewport (Top/Background on Mobile) + Sidebar Panel ── */}
      <div className="transport-main-container">
        {/* Ola Maps Canvas with Live Route Preview */}
        <div className="transport-map-viewport">
          <div ref={mapContainerRef} className="ola-map-target-canvas" />

          {/* Floating Zoom & Center Controls */}
          <div className="map-floating-controls-cluster">
            <button type="button" className="map-control-btn" onClick={handleMapZoomIn} title="Zoom in">
              <Plus size={18} />
            </button>
            <button type="button" className="map-control-btn" onClick={handleMapZoomOut} title="Zoom out">
              <Minus size={18} />
            </button>
            <button type="button" className="map-control-btn" onClick={handleMapLocateCenter} title="Center on Pickup">
              <Crosshair size={18} />
            </button>
          </div>

          {/* 10km Zone Active Overlay Pill */}
          <div className="map-zone-overlay-pill">
            <ShieldCheck size={16} className="map-zone-target-icon" />
            <span>Local Zone: Punjai Puliyampatti</span>
          </div>

          {/* Route Stats Overlay Pill */}
          {isRouteSelected && (
            <div className="map-route-stats-pill">
              <span>Route:</span>
              <span className="route-stat-bold">{tripDist} km</span>
              <span>•</span>
              <span className="route-stat-bold">~{tripDur} mins</span>
            </div>
          )}

          {/* Center Pin overlay when in "Select on Map" mode */}
          {isMapSelecting && (
            <div className="map-center-picker-overlay">
              <div className="map-picker-pin-wrapper">
                <div className="map-picker-instruction-badge">
                  Set {mapSelectTarget === 'pickup' ? 'Pickup' : 'Drop'} Pin
                </div>
                <div className="map-picker-center-dot" />
                <div className="map-picker-pin-shadow" />
              </div>

              {/* Bottom confirmation sheet on map */}
              <div className="map-picker-bottom-confirm-card">
                <div className="map-picker-card-title-row">
                  <span className="picker-target-tag">
                    {mapSelectTarget === 'pickup' ? 'PICKUP LOCATION' : 'DROP DESTINATION'}
                  </span>
                  {isReverseGeocoding && <span className="picker-geocoding-spinner">Locating...</span>}
                </div>
                <p className="map-picker-resolved-address">
                  {mapPickAddress || 'Pan the map to pinpoint exact location...'}
                </p>
                <div className="map-picker-actions-row">
                  <button
                    type="button"
                    className="map-picker-cancel-btn"
                    onClick={() => setIsMapSelecting(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="map-picker-confirm-btn"
                    onClick={handleConfirmMapPick}
                  >
                    <Check size={16} />
                    <span>Confirm Location</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Booking Sidebar / Mobile Bottom Sheet */}
        {!isMapSelecting && (
          <div className="transport-sidebar-panel">
            <div className="mobile-drag-handle-bar" />

            {/* Heading & Live Status */}
            <div className="transport-header-block">
              <div className="transport-title-row">
                <h1 className="transport-main-title">{isTamil ? 'பயணம் மற்றும் டாக்ஸி' : 'Taxi & Rides'}</h1>
                <div className="live-status-indicator-badge">
                  <span className="live-pulsing-dot" />
                  <span>• LIVE</span>
                </div>
              </div>
              <p className="transport-subtitle-text">
                {isTamil
                  ? 'புஞ்சை புளியம்பட்டி & சுற்றுவட்டார பகுதிகளுக்கான விரைவு சேவை'
                  : 'Instant on-demand transit across Puliyampatti & nearby spots'}
              </p>
            </div>

            {/* Status Message / Alerts */}
            {statusMessage && (
              <div className="alert-banner warning">
                <AlertTriangle size={18} />
                <span>{statusMessage}</span>
              </div>
            )}

            {!isPickupInZone && (
              <div className="alert-banner warning">
                <AlertTriangle size={18} />
                <span>
                  {isTamil
                    ? 'தொடக்க இடம் 10 கி.மீ சேவை எல்லைக்கு வெளியே உள்ளது'
                    : 'Pickup location is outside the 10km Quickora service zone'}
                </span>
              </div>
            )}

            {/* ── Connected Pickup & Drop Card ── */}
            <div className="pickup-drop-connected-card">
              {/* Pickup Location Row */}
              <div
                className="location-input-row"
                onClick={() => openSearchModal('pickup')}
                title="Change pickup location"
              >
                <div className="location-row-indicator">
                  <div className="concentric-green-pin" />
                </div>
                <div className="location-row-text-stack">
                  <span className="location-row-label">RIDE PICKUP</span>
                  <span className="location-row-value">{isTamil && pickupPoi.nameTa ? pickupPoi.nameTa : pickupPoi.name}</span>
                </div>
                <ChevronDown size={18} className="location-row-chevron" />
              </div>

              {/* Divider with Floating Swap Button */}
              <div className="locations-divider-connector">
                <button
                  type="button"
                  className={`floating-swap-loc-btn ${!dropPoi ? 'disabled' : ''}`}
                  onClick={e => {
                    e.stopPropagation();
                    handleSwapLocations();
                  }}
                  title="Swap Pickup & Drop Locations"
                  aria-label="Swap Locations"
                  disabled={!dropPoi}
                >
                  <ArrowUpDown size={15} />
                </button>
              </div>

              {/* Drop Location Row */}
              <div
                className={`location-input-row drop-row ${!dropPoi ? 'empty-drop' : ''}`}
                onClick={() => openSearchModal('drop')}
                title="Change drop destination"
              >
                <div className="location-row-indicator">
                  <div className="concentric-purple-pin" />
                </div>
                <div className="location-row-text-stack">
                  <span className="location-row-label">RIDE DROP</span>
                  <span className={`location-row-value ${!dropPoi ? 'placeholder-prompt' : ''}`}>
                    {dropPoi
                      ? (isTamil && dropPoi.nameTa ? dropPoi.nameTa : dropPoi.name)
                      : (isTamil ? 'சேருமிடத்தைத் தேர்ந்தெடுக்கவும் (எங்கு செல்ல வேண்டும்?)' : 'Where to? (Select drop location)')}
                  </span>
                </div>
                <ChevronDown size={18} className="location-row-chevron" />
              </div>
            </div>

            {/* ── Quick Spots Cluster (74+ Local Verified Supabase POIs) ── */}
            <div className="quick-spots-cluster">
              <div className="quick-spots-top-row">
                <span className="quick-spots-header-label">
                  {isTamil ? `உள்ளூர் இடங்கள் (${pois.length})` : `LOCAL VERIFIED SPOTS (${pois.length})`}
                </span>
                <button
                  type="button"
                  className="quick-spots-recent-link"
                  onClick={() => openSearchModal('drop')}
                >
                  {isTamil ? 'அனைத்தும் பார்க்க' : 'View All'}
                </button>
              </div>

              <div className="quick-spots-pills-row">
                {pois.slice(0, 16).map((poi, idx) => {
                  const isActive = Boolean(dropPoi?.name && poi?.name && dropPoi.name.toLowerCase() === poi.name.toLowerCase());
                  return (
                    <button
                      key={poi.id || idx}
                      type="button"
                      className={`quick-spot-pill ${isActive ? 'active' : ''}`}
                      onClick={() => setDropPoi(poi)}
                    >
                      <span className="quick-spot-dot" />
                      <span>{isTamil && poi?.nameTa ? poi.nameTa : (poi?.name || '')}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ── Choose a Vehicle Section (Always visible with proper Picture Card scaling) ── */}
            <div className="choose-vehicle-section">
              <div className="choose-vehicle-header-row">
                <h2 className="choose-vehicle-heading">{isTamil ? 'வாகனத்தைத் தேர்ந்தெடுக்கவும்' : 'Choose a Vehicle'}</h2>
                <span className="fastest-pickup-tag">
                  <Sparkles size={14} />
                  <span>Fastest Pickup</span>
                </span>
              </div>

              <div className="vehicle-cards-column">
                {ALL_VEHICLES.map(v => {
                  const f = allFares[v.id];
                  const fareDisplay = f ? f.total : null;
                  const isSelected = selectedVehicle.id === v.id;
                  const isLongDropBlocked = Boolean(dropPoi && v.id === 'taxi_bike' && !isInsideServiceZone(dropPoi.lat, dropPoi.lng));

                  // Squircles
                  let squircleClass = 'squircle-bike';
                  if (v.id === 'taxi_auto') squircleClass = 'squircle-auto';
                  if (v.id === 'taxi_car') squircleClass = 'squircle-cab';
                  if (v.category === 'logistics') squircleClass = 'squircle-truck';

                  // Badges
                  let statusBadge = v.badge || (v.id === 'taxi_bike' ? 'FASTEST' : v.id === 'taxi_auto' ? 'POPULAR' : v.id === 'taxi_car' ? 'AC' : 'CARGO');
                  let statusBadgeClass = 'status-fastest';
                  if (statusBadge === 'POPULAR') statusBadgeClass = 'status-popular';
                  if (statusBadge === 'AC') statusBadgeClass = 'status-ac';
                  if (v.category === 'logistics') statusBadgeClass = 'status-cargo';

                  return (
                    <div
                      key={v.id}
                      className={`transport-vehicle-card ${isSelected ? 'selected' : ''} ${isLongDropBlocked ? 'disabled' : ''}`}
                      onClick={() => {
                        if (isLongDropBlocked) {
                          setStatusMessage(
                            isTamil
                              ? 'பைக் பயணம் 10 கி.மீ மண்டலத்திற்குள் மட்டுமே. 30 முதல் 100 கி.மீ பயணங்களுக்கு ஆட்டோ, கேப் அல்லது டாடா ஏஸ் தேர்ந்தெடுக்கவும்.'
                              : 'Bike rides are limited to the 10km local circle. For 30km to 100km drops, please choose Auto, Cab, or Tata Ace.'
                          );
                          return;
                        }
                        setSelectedVehicle(v);
                        if (!dropPoi) {
                          openSearchModal('drop');
                        }
                      }}
                    >
                      <div className="vehicle-card-left-group">
                        <div className={`vehicle-squircle-icon-box ${squircleClass}`}>
                          {v.image ? (
                            <img
                              src={v.image}
                              alt={v.name}
                              className="vehicle-3d-img"
                              loading="eager"
                              onError={(e) => {
                                // Fallback gracefully to icon if image fails
                                (e.currentTarget as HTMLElement).style.display = 'none';
                              }}
                            />
                          ) : null}
                          {!v.image && (
                            <>
                              {v.id === 'taxi_bike' && <Bike size={24} />}
                              {v.id === 'taxi_auto' && (
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M4 17h16" />
                                  <circle cx="6.5" cy="17.5" r="2.5" />
                                  <circle cx="17.5" cy="17.5" r="2.5" />
                                  <path d="M5 15l2-8h7l4 8" />
                                  <path d="M9 7v8" />
                                  <path d="M14 11h4" />
                                </svg>
                              )}
                              {v.id === 'taxi_car' && <Car size={24} />}
                              {v.category === 'logistics' && <Package size={22} />}
                            </>
                          )}
                        </div>

                        <div className="vehicle-meta-stack">
                          <div className="vehicle-name-badge-row">
                            <h3 className="vehicle-title-name">{v.name}</h3>
                            {statusBadge && <span className={`vehicle-status-pill ${statusBadgeClass}`}>{statusBadge}</span>}
                            {isLongDropBlocked && (
                              <span className="vehicle-status-pill status-ac">
                                {isTamil ? '10 கி.மீ வரை மட்டும்' : 'Within 10km only'}
                              </span>
                            )}
                            {!isLongDropBlocked && dropPoi && !isInsideServiceZone(dropPoi.lat, dropPoi.lng) && (
                              <span className="vehicle-status-pill status-popular">
                                {isTamil ? 'நீண்ட தூரம் (30-100 கி.மீ)' : 'Long Distance (30-100 km)'}
                              </span>
                            )}
                          </div>
                          <span className="vehicle-capacity-eta">
                            {v.capacity} • <strong className="vehicle-eta-highlight">{f ? `${f.dur} mins away` : `${v.etaMins} mins away`}</strong>
                          </span>
                        </div>
                      </div>

                      <div className="vehicle-card-fare-col">
                        {dropPoi && fareDisplay !== null ? (
                          <>
                            <span className="vehicle-fare-amount">₹{fareDisplay}</span>
                            <span className="vehicle-fare-label">FIXED FARE</span>
                          </>
                        ) : (
                          <>
                            <span className="vehicle-fare-prompt-pill">{isTamil ? 'இலக்கு தேர்வு' : 'Select Drop'}</span>
                            <span className="vehicle-fare-label">{isTamil ? 'கட்டணம் பார்க்க' : 'To see fare'}</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Logistics Recipient Phone (Only when logistics vehicle is selected) */}
              {selectedVehicle.category === 'logistics' && (
                <div className="logistics-details-card">
                  <h4>{isTamil ? 'சரக்கு விவரங்கள்' : 'Logistics Delivery Details'}</h4>
                  <div className="form-group">
                    <label>{isTamil ? 'பெறுநரின் கைபேசி எண் (10 இலக்கம்)' : 'Recipient Mobile Number (10 Digits)'}</label>
                    <input
                      type="tel"
                      placeholder="Enter 10-digit mobile number"
                      value={receiverPhone}
                      onChange={e => setReceiverPhone(e.target.value.replace(/\D/g, ''))}
                      maxLength={10}
                    />
                  </div>
                  <div className="form-group">
                    <label>{isTamil ? 'பொருட்கள் பற்றிய குறிப்பு (விருப்பத்தேர்வு)' : 'Cargo Details (Optional)'}</label>
                    <input
                      type="text"
                      placeholder="e.g. Agricultural produce, parcels, hardware"
                      value={logisticsDetails}
                      onChange={e => setLogisticsDetails(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* ── Booking Action CTA Button (Payment is at ride completion) ── */}
              <div className="transport-cta-wrap">
                {!dropPoi ? (
                  <button
                    type="button"
                    className="transport-book-cta-btn prompt-drop-btn"
                    onClick={() => openSearchModal('drop')}
                  >
                    <div className="cta-left-text">
                      <MapPin size={18} />
                      <span>{isTamil ? 'சேருமிடத்தைத் தேர்ந்தெடுக்கவும்' : 'Select Drop Location'}</span>
                    </div>
                    <div className="cta-right-fare-arrow">
                      <span>→</span>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="transport-book-cta-btn"
                    disabled={bookingLoading || !isPickupInZone || !isDropAllowed}
                    onClick={handleBookRide}
                  >
                    <div className="cta-left-text">
                      <Sparkles size={18} />
                      <span>Book {selectedVehicle.name}</span>
                    </div>
                    <div className="cta-right-fare-arrow">
                      <span>₹{totalAmount}</span>
                      <span>→</span>
                    </div>
                  </button>
                )}

                <div className="transport-trust-badge-line">
                  <ShieldCheck size={14} className="trust-shield-icon" />
                  <span>Pay after ride completion • Verified driver telemetry &amp; SOS enabled</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Modal: Location Search Drawer with "Select on Map" ── */}
      {searchModalOpen && (
        <div className="transport-modal-backdrop" onClick={() => setSearchModalOpen(false)}>
          <div className="transport-search-modal-box" onClick={e => e.stopPropagation()}>
            <div className="search-modal-header">
              <h3 className="search-modal-title">
                {searchTarget === 'pickup' ? 'Select Pickup Location' : 'Select Drop Destination'}
              </h3>
              <button
                type="button"
                className="search-modal-close-btn"
                onClick={() => setSearchModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            {/* Live Search Input */}
            <div className="search-modal-input-wrap">
              <Search size={18} className="search-modal-icon" />
              <input
                type="text"
                className="search-modal-input"
                placeholder={searchTarget === 'pickup' ? 'Search pickup spot, landmark...' : 'Search destination, street...'}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-modal-clear-btn"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Quick Action Rows: "Select on Map" & "Use GPS" */}
            <div className="search-quick-actions-row">
              {/* Select on Map Option */}
              <button
                type="button"
                className="quick-action-loc-btn select-on-map"
                onClick={handleOpenMapSelect}
              >
                <MapIcon size={18} className="quick-action-icon" />
                <div className="quick-action-text">
                  <span className="action-main-title">Select on Map</span>
                  <span className="action-sub-title">Pinpoint exact spot with interactive map</span>
                </div>
              </button>

              {/* GPS Locate Me Option */}
              <button
                type="button"
                className="quick-action-loc-btn use-gps"
                onClick={handleUseCurrentGpsLocation}
              >
                <Crosshair size={18} className="quick-action-icon" />
                <div className="quick-action-text">
                  <span className="action-main-title">Use my current GPS location</span>
                  <span className="action-sub-title">Detect current spot automatically</span>
                </div>
              </button>
            </div>

            {/* Autocomplete Predictions List */}
            {isSearchingPlaces && (
              <div className="search-loading-state">
                <div className="search-spinner" />
                <span>Searching Ola Maps Places...</span>
              </div>
            )}

            {predictions.length > 0 && (
              <div className="search-results-list">
                <span className="results-group-label">SEARCH RESULTS</span>
                {predictions.map(item => (
                  <div
                    key={item.placeId}
                    className="search-result-item"
                    onClick={() => handleSelectSearchResult(item)}
                  >
                    <div className="result-item-icon">
                      <MapPin size={16} />
                    </div>
                    <div className="result-item-info">
                      <span className="result-item-main">{item.mainText}</span>
                      <span className="result-item-sub">{item.secondaryText || item.description}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Quickora Territory POIs List (74+ Local Verified Spots from Supabase) */}
            <div className="search-results-list">
              <span className="results-group-label">
                {searchQuery
                  ? `MATCHING LOCAL SPOTS (${
                      pois.filter(poi => {
                        const q = searchQuery.toLowerCase();
                        return Boolean(
                          (poi?.name && poi.name.toLowerCase().includes(q)) ||
                          (poi?.nameTa && poi.nameTa.toLowerCase().includes(q))
                        );
                      }).length
                    })`
                  : `QUICKORA LOCAL POIS (${pois.length} PUNJAI PULIYAMPATTI SPOTS)`}
              </span>
              {pois
                .filter(poi => {
                  if (!searchQuery.trim()) return true;
                  const q = searchQuery.toLowerCase();
                  return Boolean(
                    (poi?.name && poi.name.toLowerCase().includes(q)) ||
                    (poi?.nameTa && poi.nameTa.toLowerCase().includes(q))
                  );
                })
                .map((poi, idx) => (
                  <div
                    key={poi.id || idx}
                    className="search-result-item"
                    onClick={() => handleSelectPoiFromList(poi)}
                  >
                    <div className="result-item-icon local">
                      <Landmark size={16} />
                    </div>
                    <div className="result-item-info">
                      <span className="result-item-main">{isTamil && poi.nameTa ? poi.nameTa : poi.name}</span>
                      <span className="result-item-sub">
                        {poi.nameTa && !isTamil ? `${poi.nameTa} • ` : ''}10 KM Quickora Zone
                      </span>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Mobile Bottom Navigation Bar ── */}
      <div className="transport-mobile-bottom-nav">
        <button
          type="button"
          className="mobile-nav-item"
          onClick={() => setDomain?.('home')}
        >
          <Home size={20} />
          <span>Home</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item active-rides"
          onClick={() => setDomain?.('transport')}
        >
          <div className="active-rides-pill">
            <Car size={18} />
          </div>
          <span>Rides</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item"
          onClick={() => setDomain?.('food')}
        >
          <UtensilsCrossed size={20} />
          <span>Food</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item"
          onClick={() => setDomain?.('orders')}
        >
          <Clock size={20} />
          <span>Orders</span>
        </button>

        <button
          type="button"
          className="mobile-nav-item"
          onClick={user ? openProfile : openAuthModal}
        >
          <User size={20} />
          <span>Profile</span>
        </button>
      </div>
    </div>
  );
};
