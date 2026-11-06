import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import {
  ALL_VEHICLES,
  LOCAL_POIS,
  fetchPoisFromSupabase,
  useLocalPois,
  FeeConfigService,
  calculateDistanceKm,
  getRoute,
  RideService,
  RouteResult,
} from '../../services/rideService';
import { olaMapsService, PlacePrediction } from '../../services/olaMapsService';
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

const OLA_API_KEY = (
  import.meta.env.EXPO_PUBLIC_OLA_API_KEY ||
  import.meta.env.VITE_OLA_API_KEY ||
  ''
).trim();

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
}) => {
  const { lang, t } = useLanguage();
  const { user } = useAuth();
  const isTamil = lang === 'ta';

  // ── POIs State (Live Supabase 74+ local_pois) ──
  const pois = useLocalPois();

  // Default to Kavilipalayam -> Koppampalayam exactly matching the reference design
  const [pickupPoi, setPickupPoi] = useState<Poi>(LOCAL_POIS[0]);
  const [dropPoi, setDropPoi] = useState<Poi>(LOCAL_POIS[1]);

  // Selected vehicle from ALL_VEHICLES (Unified single list: Bike, Auto, Cab, Tata Ace, Truck)
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle>(ALL_VEHICLES[0]);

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
    lat: LOCAL_POIS[0].lat,
    lng: LOCAL_POIS[0].lng,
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

  const pickupPoint: LocationPoint = {
    address: isTamil ? pickupPoi.nameTa : pickupPoi.name,
    name: pickupPoi.name,
    nameTa: pickupPoi.nameTa,
    latitude: pickupPoi.lat,
    longitude: pickupPoi.lng,
  };

  const dropPoint: LocationPoint = {
    address: isTamil ? dropPoi.nameTa : dropPoi.name,
    name: dropPoi.name,
    nameTa: dropPoi.nameTa,
    latitude: dropPoi.lat,
    longitude: dropPoi.lng,
  };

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

  const calculateAllFares = useCallback(async (p: Poi, d: Poi, calcId: number) => {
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

    // 1. Instant Preliminary Fare
    const configs = await FeeConfigService.getAllTransportConfigs();
    const estDist = parseFloat((baseDist * 1.35).toFixed(2));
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

        const olaMaps = new OlaMaps({ apiKey: OLA_API_KEY });
        olaMapsSdkRef.current = olaMaps;

        const map = await olaMaps.init({
          style: 'https://api.olamaps.io/tiles/vector/v1/styles/default-light-standard/style.json',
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
            map.addSource('quickora-route-source', {
              type: 'geojson',
              data: {
                type: 'Feature',
                geometry: {
                  type: 'LineString',
                  coordinates: [[pickupPoi.lng, pickupPoi.lat], [dropPoi.lng, dropPoi.lat]],
                },
                properties: {},
              },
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

          // 3. Create Custom HTML Markers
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

          // Drop Marker (Magenta Pill)
          const dEl = document.createElement('div');
          dEl.className = 'ola-pill-marker-container';
          dEl.innerHTML = `
            <div class="ola-marker-pill-badge drop-pill-color">● ${dropPoi.name}</div>
            <div class="ola-marker-pin-dot drop-dot-color"></div>
          `;
          dropMarkerRef.current = olaMaps.addMarker({ element: dEl, anchor: 'bottom' })
            .setLngLat([dropPoi.lng, dropPoi.lat])
            .addTo(map);

          // Vehicle Midpoint Marker
          const vEl = document.createElement('div');
          vEl.className = 'ola-vehicle-route-marker';
          vEl.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9E00B5" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="18.5" cy="17.5" r="3.5"/>
              <circle cx="5.5" cy="17.5" r="3.5"/>
              <circle cx="15" cy="5" r="1"/>
              <path d="M12 17.5V14l-3-3 4-3 2 3h2"/>
            </svg>
          `;
          const midLng = (pickupPoi.lng + dropPoi.lng) / 2;
          const midLat = (pickupPoi.lat + dropPoi.lat) / 2;
          vehicleMarkerRef.current = olaMaps.addMarker({ element: vEl, anchor: 'center' })
            .setLngLat([midLng, midLat])
            .addTo(map);

          // Fit initial bounds to show route clearly
          map.fitBounds([
            [Math.min(pickupPoi.lng, dropPoi.lng), Math.min(pickupPoi.lat, dropPoi.lat)],
            [Math.max(pickupPoi.lng, dropPoi.lng), Math.max(pickupPoi.lat, dropPoi.lat)],
          ], { padding: { top: 60, bottom: 60, left: 60, right: 60 }, maxZoom: 14.5 });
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

    // 2. Update Drop Marker
    if (dropMarkerRef.current) {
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

    // 4. Update Midpoint Vehicle Marker
    if (vehicleMarkerRef.current) {
      const midIdx = Math.floor(geoCoords.length / 2);
      const midPoint = geoCoords[midIdx] || [(pickupPoi.lng + dropPoi.lng) / 2, (pickupPoi.lat + dropPoi.lat) / 2];
      vehicleMarkerRef.current.setLngLat(midPoint);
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
  }, [pickupPoi, dropPoi, routeData, isMapSelecting]);

  // ── Track Map Center during "Select on Map" mode ──
  useEffect(() => {
    const map = olaMapInstanceRef.current;
    if (!map || !isMapSelecting) return;

    let timer: any = null;
    const updateCenter = async () => {
      const center = map.getCenter();
      setMapPickCoords({ lat: center.lat, lng: center.lng });
      setIsReverseGeocoding(true);
      try {
        const addr = await olaMapsService.reverseGeocode(center.lat, center.lng);
        setMapPickAddress(addr || `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`);
      } catch {
        setMapPickAddress(`${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`);
      } finally {
        setIsReverseGeocoding(false);
      }
    };

    updateCenter();

    const onMove = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(updateCenter, 250);
    };

    map.on('moveend', onMove);
    return () => {
      if (timer) clearTimeout(timer);
      map.off('moveend', onMove);
    };
  }, [isMapSelecting]);

  // ── Service Zone Validation ──
  const isPickupInZone = isInsideServiceZone(pickupPoi.lat, pickupPoi.lng);
  const isDropAllowed = isLongDistanceDropAllowed(selectedVehicle.id) || isInsideServiceZone(dropPoi.lat, dropPoi.lng);
  const isRouteSelected = Boolean(pickupPoi?.name && dropPoi?.name);

  // ── Swap Locations ──
  const handleSwapLocations = () => {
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

  // Debounced search autocomplete
  useEffect(() => {
    if (!searchModalOpen || !searchQuery.trim() || searchQuery.trim().length < 2) {
      setPredictions([]);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true);
      try {
        const res = await olaMapsService.autocomplete(searchQuery);
        setPredictions(res);
      } catch (e) {
        console.warn('[TransportView] Autocomplete query error:', e);
      } finally {
        setIsSearchingPlaces(false);
      }
    }, 280);

    return () => clearTimeout(timer);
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
    setIsMapSelecting(true);

    // Center map on currently selected point
    const targetPoi = searchTarget === 'pickup' ? pickupPoi : dropPoi;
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
      if (cleanReceiver.length !== 10) {
        setStatusMessage(
          isTamil
            ? 'சரக்கு சேவைக்கு பெறுநரின் 10 இலக்க தொலைபேசி எண்ணை உள்ளிடவும்'
            : 'Please enter recipient 10-digit mobile number for logistics tracking'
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
                  <span className="location-row-value">{pickupPoi.name}</span>
                </div>
                <ChevronDown size={18} className="location-row-chevron" />
              </div>

              {/* Divider with Floating Swap Button */}
              <div className="locations-divider-connector">
                <button
                  type="button"
                  className="floating-swap-loc-btn"
                  onClick={e => {
                    e.stopPropagation();
                    handleSwapLocations();
                  }}
                  title="Swap Pickup & Drop Locations"
                  aria-label="Swap Locations"
                >
                  <ArrowUpDown size={15} />
                </button>
              </div>

              {/* Drop Location Row */}
              <div
                className="location-input-row"
                onClick={() => openSearchModal('drop')}
                title="Change drop destination"
              >
                <div className="location-row-indicator">
                  <div className="concentric-purple-pin" />
                </div>
                <div className="location-row-text-stack">
                  <span className="location-row-label">RIDE DROP</span>
                  <span className="location-row-value">{dropPoi.name}</span>
                </div>
                <ChevronDown size={18} className="location-row-chevron" />
              </div>
            </div>

            {/* ── Quick Spots Cluster ── */}
            <div className="quick-spots-cluster">
              <div className="quick-spots-top-row">
                <span className="quick-spots-header-label">QUICK SPOTS</span>
                <button
                  type="button"
                  className="quick-spots-recent-link"
                  onClick={() => openSearchModal('drop')}
                >
                  Recent Trips
                </button>
              </div>

              <div className="quick-spots-pills-row">
                {QUICK_SPOTS.map((spot, idx) => {
                  const isActive = dropPoi.name.toLowerCase() === spot.name.toLowerCase();
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`quick-spot-pill ${isActive ? 'active' : ''}`}
                      onClick={() => handleSelectQuickSpot(spot.name)}
                    >
                      <span>{spot.icon}</span>
                      <span>{spot.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ── Choose a Vehicle Section (Single unified list for all vehicles) ── */}
            {isRouteSelected ? (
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
                    const fareDisplay = f ? f.total : v.baseFee;
                    const isSelected = selectedVehicle.id === v.id;
                    const isLongDropBlocked = v.id === 'taxi_bike' && !isInsideServiceZone(dropPoi.lat, dropPoi.lng);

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
                          if (!isLongDropBlocked) setSelectedVehicle(v);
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
                              {isLongDropBlocked && <span className="vehicle-status-pill status-ac">Within 10km only</span>}
                            </div>
                            <span className="vehicle-capacity-eta">
                              {v.capacity} • <strong className="vehicle-eta-highlight">{f ? `${f.dur} mins away` : `${v.etaMins} mins away`}</strong>
                            </span>
                          </div>
                        </div>

                        <div className="vehicle-card-fare-col">
                          <span className="vehicle-fare-amount">₹{fareDisplay}</span>
                          <span className="vehicle-fare-label">{f ? 'FIXED FARE' : 'EST. FARE'}</span>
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

                  <div className="transport-trust-badge-line">
                    <ShieldCheck size={14} className="trust-shield-icon" />
                    <span>Pay after ride completion • Verified driver telemetry &amp; SOS enabled</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="select-locations-prompt-box">
                <Compass size={24} color="#9E00B5" />
                <p>Select pickup &amp; drop destinations to view available vehicles and fixed fares</p>
              </div>
            )}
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
                        return (
                          poi.name.toLowerCase().includes(q) ||
                          (poi.nameTa && poi.nameTa.toLowerCase().includes(q))
                        );
                      }).length
                    })`
                  : `QUICKORA LOCAL POIS (${pois.length} PUNJAI PULIYAMPATTI SPOTS)`}
              </span>
              {pois
                .filter(poi => {
                  if (!searchQuery.trim()) return true;
                  const q = searchQuery.toLowerCase();
                  return (
                    poi.name.toLowerCase().includes(q) ||
                    (poi.nameTa && poi.nameTa.toLowerCase().includes(q))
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
