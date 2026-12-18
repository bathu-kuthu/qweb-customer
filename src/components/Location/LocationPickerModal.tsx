import React, { useState, useEffect, useRef, useCallback } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  X,
  ArrowLeft,
  MapPin,
  Search,
  Crosshair,
  Check,
  AlertTriangle,
  Loader2,
  Home,
  Briefcase,
  Plus,
  Edit2,
  CheckCircle2,
  User as UserIcon,
  Phone as PhoneIcon,
  Building,
  Navigation,
} from 'lucide-react';
import { useCart } from '../../context/CartContext';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { AddressService, FoodAddress } from '../../services/addressService';
import {
  ZONE_CENTER,
  isInsideServiceZone,
  distanceFromZoneCenter,
  distanceKm as haversineDistanceKm,
} from '../../utils/serviceZone';
import { olaMapsService, PlacePrediction, OLA_API_KEY, getOlaMapStyleConfig } from '../../services/olaMapsService';
import {
  QuickoraMapSdk,
  mountQuickoraEnrichedLayersDeferred,
  syncQuickoraPoiLabelsOnMap,
} from '../../utils/quickoraMapStyle';
import { useLocalPois, filterPois, getClosestPoi } from '../../services/poiService';
import { Poi } from '../../types';
import './LocationPickerModal.css';

interface LocationPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  openAuthModal?: () => void;
}

type ModalMode = 'list' | 'map' | 'details';

// 10 KM Service Zone Polygon Circle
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

export const LocationPickerModal: React.FC<LocationPickerModalProps> = ({
  isOpen,
  onClose,
  openAuthModal,
}) => {
  const {
    deliveryLocation,
    setDeliveryLocation,
    customerPhone,
    setCustomerPhone,
    secondaryPhone,
    setSecondaryPhone,
    refreshSavedAddresses,
  } = useCart();
  const { user } = useAuth();
  const { lang } = useLanguage();
  const localPois = useLocalPois();

  // Mode: 'list' (Saved Addresses First), 'map' (Real Ola Maps), 'details' (Address Form)
  const [mode, setMode] = useState<ModalMode>('list');

  // Saved addresses list from `public.food_addresses` table
  const [savedAddresses, setSavedAddresses] = useState<FoodAddress[]>([]);
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  // Address being viewed/edited
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(deliveryLocation?.addressId || null);
  const [editAddressId, setEditAddressId] = useState<string | null>(null);
  const [hasMarkerMoved, setHasMarkerMoved] = useState(false);

  // Map state
  const [mapLat, setMapLat] = useState<number>(deliveryLocation?.lat || ZONE_CENTER.lat);
  const [mapLng, setMapLng] = useState<number>(deliveryLocation?.lng || ZONE_CENTER.lng);
  const [previewAddress, setPreviewAddress] = useState<string>(
    deliveryLocation?.address || 'Punjai Puliyampatti, Tamil Nadu'
  );
  const [isMapMoving, setIsMapMoving] = useState(false);
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);

  // Place Autocomplete search state
  const [searchQuery, setSearchQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  // Address Details Form State
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formSecondaryPhone, setFormSecondaryPhone] = useState('');
  const [formDoor, setFormDoor] = useState('');
  const [formStreet, setFormStreet] = useState('');
  const [formLandmark, setFormLandmark] = useState('');
  const [formCity, setFormCity] = useState('Punjai Puliyampatti');
  const [formLabel, setFormLabel] = useState<'home' | 'work' | 'other'>('home');
  const [formIsDefault, setFormIsDefault] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reverseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prevIsOpenRef = useRef(false);
  const backdropMouseDownRef = useRef(false);
  const isMapLoadedRef = useRef(false);
  const localPoisRef = useRef(localPois);
  localPoisRef.current = localPois;
  const selectedAddressIdRef = useRef(deliveryLocation?.addressId);
  selectedAddressIdRef.current = deliveryLocation?.addressId;

  const inZone = isInsideServiceZone(mapLat, mapLng);
  const distFromCenter = distanceFromZoneCenter(mapLat, mapLng);

  // Modal UX inline alerts (avoid blocking window.alert / confirm)
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // 1. Fetch saved addresses from `food_addresses` table on open
  const userId = user?.id;
  const loadSavedAddresses = useCallback(async () => {
    if (!userId) {
      setSavedAddresses([]);
      setLoadingAddresses(false);
      return;
    }
    setLoadingAddresses(true);
    try {
      const list = await AddressService.list(true);
      setSavedAddresses(list);

      // If user has no saved addresses yet, open Map/GPS selector directly so they can pin or fetch GPS in 1 tap!
      if (list.length === 0) {
        setEditAddressId(null);
        setFormName(user?.name || '');
        const fallbackPhone = user?.phone ? user.phone.replace(/\D/g, '').slice(-10) : customerPhone || '';
        setFormPhone(fallbackPhone);
        setFormSecondaryPhone(secondaryPhone || '');
        setFormDoor('');
        setFormStreet('');
        setFormLandmark('');
        setFormCity('Punjai Puliyampatti');
        setFormLabel('home');
        setFormIsDefault(true);
        setMode('map');
      } else if (!selectedAddressIdRef.current) {
        const def = list.find(a => a.is_default) || list[0];
        setSelectedAddressId(def.id);
      }
    } catch (err) {
      console.warn('[LocationPickerModal] Error loading addresses:', err);
    } finally {
      setLoadingAddresses(false);
    }
  }, [userId]);

  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;
    if (justOpened) {
      setMode('list');
      setEditAddressId(null);
      setHasMarkerMoved(false);
      setFormError(null);
      setMapNotice(null);
      setConfirmDeleteId(null);
      loadSavedAddresses();
    }
  }, [isOpen, loadSavedAddresses]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isMapLoadedRef.current || !isOpen || mode !== 'map') return;
    try {
      syncQuickoraPoiLabelsOnMap(map, localPois, lang === 'ta');
    } catch {}
  }, [localPois, lang, isOpen, mode]);

  // 2. Initialize Fast Vector MapLibre SDK when in 'map' mode
  useEffect(() => {
    if (!isOpen || mode !== 'map' || !mapContainerRef.current) {
      isMapLoadedRef.current = false;
      if (mapInstanceRef.current) {
        try { mapInstanceRef.current.remove(); } catch {}
        mapInstanceRef.current = null;
      }
      return;
    }

    let isMounted = true;
    const initTimer = setTimeout(async () => {
      if (!mapContainerRef.current || !isMounted) return;

      if (mapInstanceRef.current) {
        try { mapInstanceRef.current.remove(); } catch {}
        mapInstanceRef.current = null;
      }

      try {
        const olaMaps = new QuickoraMapSdk({
          apiKey: OLA_API_KEY,
          mode: '2d',
        });

        const map = await olaMaps.init({
          ...getOlaMapStyleConfig(),
          container: mapContainerRef.current,
          center: [mapLng, mapLat],
          zoom: 15,
          attributionControl: { compact: true },
        });

        if (!isMounted) return;
        mapInstanceRef.current = map;

        // Add navigation controls (zoom in/out)
        try {
          map.addControl(olaMaps.addNavigationControls({ showCompass: false, showZoom: true }), 'top-right');
        } catch {}

        // Add subtle neutral 10 KM boundary line + deferred Overture houses + crisp POI labels
        map.on('load', () => {
          if (!isMounted) return;
          isMapLoadedRef.current = true;
          try {
            const zonePolygon = buildZoneCircle(ZONE_CENTER.lng, ZONE_CENTER.lat, 10);
            map.addSource('quickora-zone-boundary', {
              type: 'geojson',
              data: zonePolygon,
            });

            map.addLayer({
              id: 'quickora-zone-line',
              type: 'line',
              source: 'quickora-zone-boundary',
              paint: {
                'line-color': '#64748B',
                'line-width': 1.5,
                'line-dasharray': [4, 4],
                'line-opacity': 0.55,
              },
            });
          } catch (e) {
            console.warn('[LocationPickerModal] Service zone layer note:', e);
          }

          try {
            mountQuickoraEnrichedLayersDeferred(map);
          } catch {}

          try {
            syncQuickoraPoiLabelsOnMap(map, localPoisRef.current, lang === 'ta');
          } catch {}

          // If editing an existing address, place a marker at its saved coordinates
          if (editAddressId) {
            try {
              const m = olaMaps.addMarker({ color: '#9e00b5', draggable: false })
                .setLngLat([mapLng, mapLat])
                .addTo(map);
              markerRef.current = m;
            } catch {}
          }
        });

        let lastRevLat = NaN;
        let lastRevLng = NaN;

        // Map pan & drag listeners (700ms debounce, 35m move threshold & <250m local POI short-circuit)
        map.on('movestart', () => {
          if (isMounted) setIsMapMoving(true);
          if (reverseTimerRef.current) clearTimeout(reverseTimerRef.current);
        });

        map.on('moveend', () => {
          if (!isMounted) return;
          setIsMapMoving(false);
          setHasMarkerMoved(true);

          const center = map.getCenter();
          setMapLat(center.lat);
          setMapLng(center.lng);

          if (
            !isNaN(lastRevLat) &&
            !isNaN(lastRevLng) &&
            haversineDistanceKm(lastRevLat, lastRevLng, center.lat, center.lng) < 0.035
          ) {
            return;
          }

          if (reverseTimerRef.current) clearTimeout(reverseTimerRef.current);
          reverseTimerRef.current = setTimeout(async () => {
            if (!isMounted) return;
            const closest = getClosestPoi(localPoisRef.current, center.lat, center.lng);
            if (closest && haversineDistanceKm(center.lat, center.lng, closest.lat, closest.lng) < 0.25) {
              lastRevLat = center.lat;
              lastRevLng = center.lng;
              olaMapsService.recordLocalShortCircuit();
              const label = `${closest.name}, Punjai Puliyampatti`;
              setPreviewAddress(label);
              setFormStreet(closest.name);
              setIsReverseGeocoding(false);
              return;
            }

            setIsReverseGeocoding(true);
            try {
              const addr = await olaMapsService.reverseGeocode(center.lat, center.lng);
              if (isMounted && addr && addr.length > 3) {
                lastRevLat = center.lat;
                lastRevLng = center.lng;
                setPreviewAddress(addr);
                setFormStreet(addr.split(',')[0]?.trim() || addr);
              }
            } catch {
              // Keep current preview
            } finally {
              if (isMounted) setIsReverseGeocoding(false);
            }
          }, 700);
        });

        // Ensure canvas matches modal dimensions
        setTimeout(() => {
          if (isMounted && mapInstanceRef.current) {
            try { mapInstanceRef.current.resize(); } catch {}
          }
        }, 200);
      } catch (err) {
        console.error('[LocationPickerModal] Ola Maps init error:', err);
      }
    }, 120);

    return () => {
      isMounted = false;
      clearTimeout(initTimer);
      if (reverseTimerRef.current) clearTimeout(reverseTimerRef.current);
      if (mapInstanceRef.current) {
        try { mapInstanceRef.current.remove(); } catch {}
        mapInstanceRef.current = null;
      }
    };
  }, [mode, isOpen, editAddressId]);

  // 3. Handle Autocomplete Search (local POIs first; >=3 chars + 450ms debounce)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed || trimmed.length < 3) {
      setPredictions([]);
      setIsSearching(false);
      return;
    }

    const localHits = filterPois(localPoisRef.current, trimmed);
    if (localHits.length >= 2) {
      olaMapsService.recordLocalShortCircuit();
      setPredictions([]);
      setIsSearching(false);
      return;
    }

    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (abortControllerRef.current) abortControllerRef.current.abort();

    searchTimerRef.current = setTimeout(async () => {
      setIsSearching(true);
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const results = await olaMapsService.autocomplete(trimmed, controller.signal);
        setPredictions(results);
      } catch (e: any) {
        if (e.name !== 'AbortError') {
          setPredictions([]);
        }
      } finally {
        setIsSearching(false);
      }
    }, 450);

    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [searchQuery]);

  // Handle selecting a place prediction from search
  const handleSelectPrediction = async (item: PlacePrediction) => {
    setPredictions([]);
    setSearchQuery('');
    setHasMarkerMoved(true);

    if (item.lat && item.lng) {
      setMapLat(item.lat);
      setMapLng(item.lng);
      setPreviewAddress(item.description);
      setFormStreet(item.description.split(',')[0]?.trim() || item.description);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.flyTo({ center: [item.lng, item.lat], zoom: 16, duration: 800 });
      }
      return;
    }

    // Resolve via placeId
    setIsReverseGeocoding(true);
    try {
      const details = await olaMapsService.getPlaceDetails(item.placeId);
      if (details) {
        setMapLat(details.lat);
        setMapLng(details.lng);
        const resolved = details.address || item.description;
        setPreviewAddress(resolved);
        setFormStreet(resolved.split(',')[0]?.trim() || resolved);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo({ center: [details.lng, details.lat], zoom: 16, duration: 800 });
        }
      } else {
        setPreviewAddress(item.description);
      }
    } catch {
      setPreviewAddress(item.description);
    } finally {
      setIsReverseGeocoding(false);
    }
  };

  // GPS Locate Me (fetches live GPS + reverse geocodes street & locality automatically)
  const handleLocateMe = () => {
    setMapNotice(null);
    if (!navigator.geolocation) {
      setMapNotice(lang === 'ta' ? 'ஜிபிஎஸ் ஆதரிக்கப்படவில்லை' : 'Geolocation is not supported by your browser.');
      return;
    }

    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const { latitude, longitude } = pos.coords;
        setMapLat(latitude);
        setMapLng(longitude);
        setHasMarkerMoved(true);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo({ center: [longitude, latitude], zoom: 16, duration: 800 });
        }
        try {
          setIsReverseGeocoding(true);
          const addr = await olaMapsService.reverseGeocode(latitude, longitude);
          if (addr && addr.length > 3) {
            setPreviewAddress(addr);
            setFormStreet(addr.split(',')[0]?.trim() || addr);
          }
        } catch {
          // Keep current preview
        } finally {
          setIsReverseGeocoding(false);
          setIsLocatingGps(false);
        }
      },
      () => {
        setIsLocatingGps(false);
        setMapNotice(
          lang === 'ta'
            ? 'இருப்பிடத்தை பெற முடியவில்லை. வரைபடத்தில் தேடவும்.'
            : 'Unable to retrieve your current GPS location. Please pan the map or search your area.'
        );
      },
      { timeout: 8000, enableHighAccuracy: true }
    );
  };

  // Handle selecting a verified local POI landmark (from 74+ Supabase local_pois)
  const handleSelectLocalPoi = (poi: Poi) => {
    setPredictions([]);
    setSearchQuery('');
    setMapNotice(null);
    setHasMarkerMoved(true);
    setMapLat(poi.lat);
    setMapLng(poi.lng);
    const cleanName = poi.name;
    const formatted = `${cleanName}, Punjai Puliyampatti`;
    setPreviewAddress(formatted);
    setFormStreet(cleanName);
    if (!formLandmark) setFormLandmark(`Near ${cleanName}`);
    if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo({ center: [poi.lng, poi.lat], zoom: 16, duration: 800 });
    }
  };

  // Pre-populate state for editing an existing saved address (opens Details or Map consistently)
  const populateFromSavedAddress = (addr: FoodAddress) => {
    setEditAddressId(addr.id);
    setSelectedAddressId(addr.id);
    setMapLat(addr.lat);
    setMapLng(addr.lng);
    setHasMarkerMoved(false);
    setFormError(null);
    setMapNotice(null);

    setFormName(addr.name || user?.name || '');
    setFormPhone(addr.phone || user?.phone || '');
    setFormSecondaryPhone(addr.secondary_phone || secondaryPhone || '');
    setFormDoor(addr.door_flat || '');
    setFormStreet(addr.street || '');
    setFormLandmark(addr.landmark || '');
    setFormCity(addr.city || 'Punjai Puliyampatti');
    const safeLbl = (addr.label || '').toLowerCase();
    setFormLabel(safeLbl === 'work' ? 'work' : safeLbl === 'other' ? 'other' : 'home');
    setFormIsDefault(addr.is_default);

    const formatted = `${addr.door_flat ? addr.door_flat + ', ' : ''}${addr.street}, ${addr.city}`;
    setPreviewAddress(formatted);
  };

  // Handle clicking "Edit" on an existing saved address card -> opens Details with option to adjust pin on map
  const handleEditAddressClick = (addr: FoodAddress, startMode: 'details' | 'map' = 'details') => {
    populateFromSavedAddress(addr);
    setMode(startMode);
  };

  // Handle deleting a saved address cleanly inline
  const handleDeleteAddress = async (addrId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await AddressService.remove(addrId);
      setConfirmDeleteId(null);
      await loadSavedAddresses();
      await refreshSavedAddresses();
    } catch (err: any) {
      setMapNotice(err?.message || 'Failed to delete address.');
    }
  };

  // Quick 1-tap "Deliver Here" or card tap from saved address card
  const handleDeliverDirectly = (addr: FoodAddress, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const formatted = `${addr.door_flat ? addr.door_flat + ', ' : ''}${addr.street}${
      addr.landmark ? `, ${addr.landmark}` : ''
    }, ${addr.city}`;

    const finalLocation = {
      lat: addr.lat,
      lng: addr.lng,
      address: formatted,
      label: addr.label || 'Home',
      addressId: addr.id,
      recipientName: addr.name,
      primaryPhone: addr.phone,
      secondaryPhone: addr.secondary_phone || undefined,
      doorFlat: addr.door_flat,
      street: addr.street,
      landmark: addr.landmark || undefined,
    };

    if (addr.phone) setCustomerPhone(addr.phone);
    if (addr.secondary_phone) setSecondaryPhone(addr.secondary_phone);
    setDeliveryLocation(finalLocation);
    try {
      localStorage.setItem('quickora_web_delivery_location', JSON.stringify(finalLocation));
    } catch {}

    onClose();
  };

  // Handle clicking "+ Add New Address" at bottom of list
  const handleAddNewAddressClick = () => {
    if (!user && openAuthModal) {
      onClose();
      openAuthModal();
      return;
    }
    setEditAddressId(null);
    setHasMarkerMoved(false);
    setFormError(null);
    setMapNotice(null);
    setMapLat(deliveryLocation?.lat || ZONE_CENTER.lat);
    setMapLng(deliveryLocation?.lng || ZONE_CENTER.lng);
    setPreviewAddress(deliveryLocation?.address || 'Punjai Puliyampatti, Tamil Nadu');

    setFormName(user?.name || '');
    const fallbackPhone = user?.phone ? user.phone.replace(/\D/g, '').slice(-10) : (customerPhone || '');
    setFormPhone(fallbackPhone);
    setFormSecondaryPhone(secondaryPhone || '');
    setFormDoor('');
    setFormStreet('');
    setFormLandmark('');
    setFormCity('Punjai Puliyampatti');
    setFormLabel('home');
    setFormIsDefault(savedAddresses.length === 0);

    setMode('map');
  };

  // Handle confirming location in 'map' mode -> unified transition to Details form for both New & Edit!
  const handleConfirmMapLocation = () => {
    setFormError(null);
    setMapNotice(null);
    if (hasMarkerMoved && previewAddress && !previewAddress.includes('Fetching')) {
      const detectedStreet = previewAddress.split(',')[0]?.trim();
      if (detectedStreet && !editAddressId) {
        setFormStreet(detectedStreet);
      }
    }
    setMode('details');
  };

  // Handle saving new or edited address form
  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!user) {
      if (openAuthModal) {
        openAuthModal();
      } else {
        setFormError('Please sign in to save an address.');
      }
      return;
    }

    if (!formName.trim()) {
      setFormError('Please enter recipient full name.');
      return;
    }

    if (!formDoor.trim()) {
      setFormError('Please enter house / flat / door number.');
      return;
    }

    if (!formStreet.trim()) {
      setFormError('Please enter street or locality.');
      return;
    }

    if (!formLandmark.trim()) {
      setFormError('Please enter a nearby landmark (e.g. Near Bus Stand / Temple).');
      return;
    }

    if (!formCity.trim()) {
      setFormError('Please enter city or town name.');
      return;
    }

    const cleanPhone = formPhone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      setFormError('Please enter a valid 10-digit primary mobile number.');
      return;
    }

    const cleanSecondary = formSecondaryPhone.replace(/\D/g, '').slice(-10);
    if (!cleanSecondary || cleanSecondary.length !== 10) {
      setFormError('Please enter a valid 10-digit secondary / alternate mobile number.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        name: formName.trim() || user.name || 'Quickora Customer',
        phone: cleanPhone,
        secondary_phone: cleanSecondary,
        door_flat: formDoor.trim(),
        street: formStreet.trim(),
        landmark: formLandmark.trim(),
        city: formCity.trim(),
        lat: mapLat,
        lng: mapLng,
        is_default: formIsDefault,
        label: formLabel,
      };

      const savedAddr = editAddressId
        ? await AddressService.update(editAddressId, payload)
        : await AddressService.create(payload);

      const formatted = `${savedAddr.door_flat}, ${savedAddr.street}${
        savedAddr.landmark ? `, ${savedAddr.landmark}` : ''
      }, ${savedAddr.city}`;

      const finalLocation = {
        lat: savedAddr.lat,
        lng: savedAddr.lng,
        address: formatted,
        label: savedAddr.label ? savedAddr.label.toUpperCase() : 'HOME',
        addressId: savedAddr.id,
        recipientName: savedAddr.name,
        primaryPhone: cleanPhone,
        secondaryPhone: cleanSecondary,
        doorFlat: savedAddr.door_flat,
        street: savedAddr.street,
        landmark: savedAddr.landmark || formLandmark.trim(),
      };

      setCustomerPhone(cleanPhone);
      setSecondaryPhone(cleanSecondary);
      setDeliveryLocation(finalLocation);
      await loadSavedAddresses();
      await refreshSavedAddresses();
      try {
        localStorage.setItem('quickora_web_delivery_location', JSON.stringify(finalLocation));
      } catch {}

      onClose();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save address.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="location-picker-overlay"
      onMouseDown={e => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={e => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="location-picker-modal" onClick={e => e.stopPropagation()}>
        {/* ── Modal Header ── */}
        <div className="location-modal-header">
          <div className="location-modal-header-left">
            {mode !== 'list' && (
              <button
                type="button"
                className="location-modal-back-btn"
                onClick={() => {
                  if (mode === 'details') setMode('map');
                  else setMode('list');
                }}
                aria-label="Back"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div className="location-modal-title-stack">
              <h3 className="location-modal-title">
                {mode === 'list'
                  ? lang === 'ta'
                    ? 'டெலிவரி முகவரியை தேர்ந்தெடுக்கவும்'
                    : 'Select Delivery Address'
                  : mode === 'map'
                  ? editAddressId
                    ? lang === 'ta'
                      ? 'முகவரி இருப்பிடத்தை திருத்தவும்'
                      : 'Edit Address Location'
                    : lang === 'ta'
                    ? 'வரைபடத்தில் இடத்தை தேர்வு செய்யவும்'
                    : 'Select Location on Map'
                  : lang === 'ta'
                  ? 'முகவரி விவரங்களை உள்ளிடவும்'
                  : 'Enter Address Details'}
              </h3>
              <span className="location-modal-sub">
                {mode === 'list'
                  ? lang === 'ta'
                    ? 'சேமிக்கப்பட்ட முகவரிகள் & புதிய முகவரி'
                    : 'Saved Addresses & Universal Delivery'
                  : lang === 'ta'
                  ? 'நேரலை ஓலா வரைபடம் & 10 கிமீ சேவை மண்டலம்'
                  : 'Genuine Ola Maps & 10 KM Service Zone'}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="location-modal-close-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* ==================================================================
            MODE 1: SAVED ADDRESSES FIRST (REQUIREMENT 1)
           ================================================================== */}
        {mode === 'list' && (
          <div className="address-list-viewport">
            {loadingAddresses ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3">
                <Loader2 size={32} className="animate-spin text-[#9e00b5]" />
                <span className="text-xs font-semibold text-slate-500">Loading your saved addresses...</span>
              </div>
            ) : (
              <>
                {/* Saved Address Cards */}
                {savedAddresses.map(addr => {
                  const isHome = (addr.label || '').toLowerCase() === 'home';
                  const isWork = (addr.label || '').toLowerCase() === 'work';
                  const isSelected = deliveryLocation?.addressId === addr.id || selectedAddressId === addr.id;

                  return (
                    <div
                      key={addr.id}
                      className={`saved-address-card ${isSelected ? 'selected-active' : ''}`}
                      onClick={(e) => handleDeliverDirectly(addr, e)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleDeliverDirectly(addr);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="card-top-row">
                        <div className="card-label-stack">
                          <div className="card-label-icon">
                            {isHome ? <Home size={15} /> : isWork ? <Briefcase size={15} /> : <MapPin size={15} />}
                          </div>
                          <span className="card-label-text">
                            {addr.label ? addr.label.toUpperCase() : 'OTHER'}
                          </span>
                        </div>

                        <div className="card-badges-row">
                          {addr.is_default && <span className="badge-default">DEFAULT</span>}
                          {isSelected && <span className="badge-active">ACTIVE</span>}
                        </div>
                      </div>

                      <p className="card-recipient-txt">
                        {addr.name} • +91 {addr.phone}
                        {addr.secondary_phone ? ` / Alt: +91 ${addr.secondary_phone}` : ''}
                      </p>

                      <p className="card-full-address-txt">
                        {addr.door_flat}, {addr.street}
                        {addr.landmark ? `, ${addr.landmark}` : ''}, {addr.city}
                      </p>

                      <div className="card-actions-row">
                        <button
                          type="button"
                          className="card-edit-map-btn"
                          onClick={e => {
                            e.stopPropagation();
                            handleEditAddressClick(addr, 'details');
                          }}
                        >
                          <Edit2 size={12} />
                          <span>Edit Details</span>
                        </button>

                        {confirmDeleteId === addr.id ? (
                          <div style={{ display: 'flex', gap: '6px' }} onClick={e => e.stopPropagation()}>
                            <button
                              type="button"
                              className="card-edit-map-btn"
                              style={{ borderColor: '#FECDD3', color: '#E11D48', background: '#FFF1F2' }}
                              onClick={e => handleDeleteAddress(addr.id, e)}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="card-edit-map-btn"
                              onClick={e => {
                                e.stopPropagation();
                                setConfirmDeleteId(null);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="card-deliver-here-btn"
                            onClick={e => handleDeliverDirectly(addr, e)}
                          >
                            Deliver Here
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Empty State if no saved addresses */}
                {savedAddresses.length === 0 && (
                  <div className="empty-addresses-box">
                    <div className="empty-addresses-icon">
                      <Building size={24} />
                    </div>
                    <h4 className="empty-addresses-title">
                      {user ? 'No saved addresses yet' : 'Sign in to view saved addresses'}
                    </h4>
                    <p className="empty-addresses-sub">
                      {user
                        ? 'Add your home or work address for seamless 15-minute ultra-fast food and grocery delivery.'
                        : 'Sign in to access your personal address book or proceed to pick a location on the map.'}
                    </p>
                    {!user && openAuthModal && (
                      <button
                        type="button"
                        className="card-deliver-here-btn mt-2"
                        onClick={() => {
                          onClose();
                          openAuthModal();
                        }}
                      >
                        Sign In / Register
                      </button>
                    )}
                  </div>
                )}

                {/* + Add New Address CTA Card (At bottom of saved-address list) */}
                <div
                  className="add-new-address-cta-card"
                  onClick={handleAddNewAddressClick}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleAddNewAddressClick();
                    }
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <div className="add-new-address-icon-wrap">
                    <Plus size={18} />
                  </div>
                  <span>{lang === 'ta' ? '+ புதிய முகவரியை சேர்க்க' : '+ Add New Address'}</span>
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================================================================
            MODE 2: REAL OLA MAPS SELECTION (REQUIREMENT 2 & REQUIREMENT 3A/B)
           ================================================================== */}
        {mode === 'map' && (
          <>
            {/* Search Bar via Ola Maps Places API & Supabase Local POIs */}
            <div className="location-search-container">
              <div className="location-search-input-box">
                {isSearching ? (
                  <Loader2 size={18} className="search-icon-left animate-spin text-[#9e00b5]" />
                ) : (
                  <Search size={18} className="search-icon-left" />
                )}
                <input
                  type="text"
                  className="location-search-input"
                  placeholder={
                    lang === 'ta'
                      ? 'தெரு, கட்டிடம், அல்லது இடத்தை தேடவும்...'
                      : 'Search street, landmark, area, or building...'
                  }
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="search-clear-btn"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {/* Predictions & Local POIs Dropdown */}
              {(() => {
                const matchingLocalPois = searchQuery.trim() ? filterPois(localPois, searchQuery, 8) : [];
                if (matchingLocalPois.length === 0 && predictions.length === 0) return null;

                return (
                  <div className="autocomplete-results-dropdown">
                    {matchingLocalPois.length > 0 && (
                      <div className="local-pois-results-group">
                        <div className="results-group-header">
                          <span>QUICKORA LOCAL SPOTS ({matchingLocalPois.length})</span>
                        </div>
                        {matchingLocalPois.map((poi, idx) => (
                          <div
                            key={`local-${poi.id || idx}`}
                            className="autocomplete-item-row local-poi-row"
                            onClick={() => handleSelectLocalPoi(poi)}
                          >
                            <div className="local-poi-icon-box">
                              <MapPin size={15} />
                            </div>
                            <div className="autocomplete-item-texts">
                              <span className="autocomplete-main-text">
                                {lang === 'ta' && poi.nameTa ? poi.nameTa : poi.name}
                              </span>
                              <span className="autocomplete-sub-text">
                                {poi.nameTa && lang !== 'ta' ? `${poi.nameTa} • ` : ''}10 KM Quickora Zone
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {predictions.length > 0 && (
                      <div className="ola-predictions-group">
                        {matchingLocalPois.length > 0 && (
                          <div className="results-group-header">
                            <span>OLA MAPS PLACES</span>
                          </div>
                        )}
                        {predictions.map(pred => (
                          <div
                            key={pred.placeId}
                            className="autocomplete-item-row"
                            onClick={() => handleSelectPrediction(pred)}
                          >
                            <MapPin size={16} className="autocomplete-item-pin" />
                            <div className="autocomplete-item-texts">
                              <span className="autocomplete-main-text">{pred.mainText}</span>
                              <span className="autocomplete-sub-text">{pred.description}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Prominent 1-Tap Live GPS Bar + Quick POI Chips Bar */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleLocateMe}
                  disabled={isLocatingGps}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '7px 13px',
                    borderRadius: '9999px',
                    background: 'linear-gradient(135deg, #9E00B5 0%, #7C008E 100%)',
                    color: '#FFFFFF',
                    border: 'none',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    boxShadow: '0 4px 12px rgba(158, 0, 181, 0.22)',
                    flexShrink: 0,
                  }}
                >
                  {isLocatingGps ? <Loader2 size={14} className="animate-spin" /> : <Crosshair size={14} />}
                  <span>
                    {isLocatingGps
                      ? lang === 'ta'
                        ? 'GPS கண்டறிகிறது...'
                        : 'Fetching GPS...'
                      : lang === 'ta'
                      ? 'என் தற்போதைய GPS இடம்'
                      : 'Use My Live GPS Location'}
                  </span>
                </button>
                <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600 }}>
                  {lang === 'ta'
                    ? 'அல்லது மேப்பில் பின்னை நகர்த்தி இடத்தை தேர்வு செய்யவும்'
                    : 'or drag the map pin to your exact doorstep'}
                </span>
              </div>

              <div className="location-quick-chips-bar">
                <span className="quick-chips-label">Popular Local Spots:</span>
                <div className="quick-chips-scroll">
                  {localPois.slice(0, 16).map((poi, idx) => (
                    <button
                      key={`chip-${poi.id || idx}`}
                      type="button"
                      className="quick-chip-btn"
                      onClick={() => handleSelectLocalPoi(poi)}
                    >
                      <span className="quick-chip-pin">📍</span>
                      <span>{lang === 'ta' && poi.nameTa ? poi.nameTa : poi.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Map Viewport Container */}
            <div className={`map-viewport-wrapper ${isMapMoving ? 'map-moving' : ''}`}>
              <div ref={mapContainerRef} className="olamaps-map-canvas" />

              {/* Center Pin */}
              <div className="map-center-pin-container">
                <svg
                  className="map-center-pin-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M12 2C7.58172 2 4 5.58172 4 10C4 15.25 12 22 12 22C12 22 20 15.25 20 10C20 5.58172 16.4183 2 12 2Z"
                    fill="#9e00b5"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                  <circle cx="12" cy="10" r="3" fill="#FFFFFF" />
                </svg>
                <div className="map-pin-shadow" />
              </div>

              {/* Service Zone Badge */}
              <div
                className={`map-zone-info-badge ${
                  inZone ? 'zone-badge-green' : 'zone-badge-amber'
                }`}
              >
                {inZone ? (
                  <>
                    <Check size={14} />
                    <span>{`Within 10 KM Zone (~${distFromCenter} km)`}</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={14} />
                    <span>{`Outside 10 KM Zone (~${distFromCenter} km)`}</span>
                  </>
                )}
              </div>

              {/* GPS Locate Me Button */}
              <button
                type="button"
                className="map-gps-locate-btn"
                onClick={handleLocateMe}
                title={lang === 'ta' ? 'என் இருப்பிடம்' : 'Locate Me'}
                aria-label="Locate Me"
              >
                <Crosshair size={20} />
              </button>
            </div>

            {/* Map Footer: Current Coordinates & CTA */}
            <div className="map-footer-container">
              <div className="selected-address-summary-box">
                <div className="selected-address-pin-icon">
                  {isReverseGeocoding ? (
                    <Loader2 size={18} className="animate-spin text-[#9e00b5]" />
                  ) : (
                    <MapPin size={18} />
                  )}
                </div>
                <div className="selected-address-text-col">
                  <span className="selected-address-label">
                    {editAddressId ? `EDITING: ${formLabel.toUpperCase()}` : 'DELIVERY PIN LOCATION'}
                  </span>
                  <span className="selected-address-string">{previewAddress}</span>
                  <span
                    className={`selected-address-zone-tag ${
                      inZone ? 'in-zone' : 'out-zone'
                    }`}
                  >
                    {inZone
                      ? `✓ Available for fast instant delivery (~${distFromCenter} km from hub)`
                      : `⚠ Outside 10 km zone (~${distFromCenter} km from hub)`}
                  </span>
                </div>
              </div>

              {mapNotice && (
                <div className="details-error-banner" role="alert">
                  <AlertTriangle size={15} />
                  <span>{mapNotice}</span>
                </div>
              )}

              <button
                type="button"
                className="confirm-location-cta-btn"
                onClick={handleConfirmMapLocation}
                disabled={isSaving}
              >
                {isSaving ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Navigation size={18} />
                )}
                <span>
                  {editAddressId
                    ? hasMarkerMoved
                      ? 'Confirm Pin & Review Details'
                      : 'Continue to Address Details'
                    : 'DONE – Enter Address Details'}
                </span>
              </button>
            </div>
          </>
        )}

        {/* ==================================================================
            MODE 3: ENTER ADDRESS DETAILS FORM (REQUIREMENT 3C/D)
           ================================================================== */}
        {mode === 'details' && (
          <form className="address-details-viewport" onSubmit={handleSaveDetails}>
            {/* Location preview banner + Change Pin button */}
            <div className="location-preview-strip" style={{ justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                <MapPin size={18} className="text-[#9e00b5] shrink-0" />
                <p className="location-preview-strip-text">{previewAddress}</p>
              </div>
              <button
                type="button"
                className="card-edit-map-btn"
                style={{ flex: 'none', padding: '6px 10px' }}
                onClick={() => setMode('map')}
              >
                <Edit2 size={12} />
                <span>{lang === 'ta' ? 'வரைபடம்' : 'Change Pin'}</span>
              </button>
            </div>

            {/* Tag Selection */}
            <div>
              <div className="details-form-section-title">Save Address As</div>
              <div className="details-tag-pills-row">
                {(['home', 'work', 'other'] as const).map(tag => (
                  <button
                    key={tag}
                    type="button"
                    className={`details-tag-pill ${formLabel === tag ? 'active' : ''}`}
                    onClick={() => setFormLabel(tag)}
                  >
                    {tag === 'home' && <Home size={14} />}
                    {tag === 'work' && <Briefcase size={14} />}
                    {tag === 'other' && <MapPin size={14} />}
                    <span>{tag.toUpperCase()}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Form Fields: Name, Primary Phone (already added), Secondary Phone, Door, Street, Landmark, City */}
            <div className="details-form-grid">
              <div className="details-input-wrap full-width">
                <label className="details-input-label">
                  {lang === 'ta' ? 'முழு பெயர் (Full Name)' : 'Your Full Name'} <span>*</span>
                </label>
                <input
                  type="text"
                  className="details-input-field"
                  placeholder={lang === 'ta' ? 'உங்கள் பெயர்' : 'Enter your full name'}
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  required
                />
              </div>

              <div className="details-input-wrap">
                <label className="details-input-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                  <span>
                    {lang === 'ta' ? 'முதன்மை போன் எண்' : 'Primary Phone No.'} <span>*</span>
                  </span>
                  {formPhone.length === 10 && (
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 800,
                        color: '#15803D',
                        background: '#DCFCE7',
                        padding: '1px 6px',
                        borderRadius: '9999px',
                      }}
                    >
                      {lang === 'ta' ? 'சேர்க்கப்பட்டது' : 'ADDED'}
                    </span>
                  )}
                </label>
                <input
                  type="tel"
                  className="details-input-field"
                  placeholder="10-digit primary phone"
                  maxLength={10}
                  value={formPhone}
                  onChange={e => setFormPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  required
                />
              </div>

              <div className="details-input-wrap">
                <label className="details-input-label">
                  {lang === 'ta' ? 'இரண்டாம் போன் எண் (Secondary)' : 'Secondary Phone No.'} <span>*</span>
                </label>
                <input
                  type="tel"
                  className="details-input-field"
                  placeholder="10-digit alternate number"
                  maxLength={10}
                  value={formSecondaryPhone}
                  onChange={e => setFormSecondaryPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  required
                />
              </div>

              <div className="details-input-wrap">
                <label className="details-input-label">
                  {lang === 'ta' ? 'வீட்டு எண் / கதவு எண் (Door No.)' : 'Door / Flat / House No.'} <span>*</span>
                </label>
                <input
                  type="text"
                  className="details-input-field"
                  placeholder="e.g. Door 12, Flat 2A"
                  value={formDoor}
                  onChange={e => setFormDoor(e.target.value)}
                  required
                />
              </div>

              <div className="details-input-wrap">
                <label className="details-input-label">
                  {lang === 'ta' ? 'அடையாளம் (Landmark)' : 'Landmark'} <span>*</span>
                </label>
                <input
                  type="text"
                  className="details-input-field"
                  placeholder="e.g. Near Bus Stand / Temple"
                  value={formLandmark}
                  onChange={e => setFormLandmark(e.target.value)}
                  required
                />
              </div>

              <div className="details-input-wrap">
                <label className="details-input-label">
                  {lang === 'ta' ? 'தெரு / பகுதி (Street)' : 'Street / Area / Locality'} <span>*</span>
                </label>
                <input
                  type="text"
                  className="details-input-field"
                  placeholder="e.g. Gandhi Nagar 2nd Street"
                  value={formStreet}
                  onChange={e => setFormStreet(e.target.value)}
                  required
                />
              </div>

              <div className="details-input-wrap">
                <label className="details-input-label">
                  {lang === 'ta' ? 'ஊர் / நகரம் (City)' : 'City / Town'} <span>*</span>
                </label>
                <input
                  type="text"
                  className="details-input-field"
                  value={formCity}
                  onChange={e => setFormCity(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* Checkbox: Make default */}
            <label className="details-checkbox-label">
              <input
                type="checkbox"
                checked={formIsDefault}
                onChange={e => setFormIsDefault(e.target.checked)}
              />
              <span>Set as my default delivery address</span>
            </label>

            {formError && (
              <div className="details-error-banner">
                <AlertTriangle size={15} />
                <span>{formError}</span>
              </div>
            )}

            {/* Save Button */}
            <button
              type="submit"
              className="save-address-cta-btn"
              disabled={isSaving}
            >
              {isSaving ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <CheckCircle2 size={18} />
              )}
              <span>{isSaving ? 'Saving Address...' : 'SAVE & DELIVER HERE'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default LocationPickerModal;
