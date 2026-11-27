import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AddressService, FoodAddress } from '../../services/addressService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import 'maplibre-gl/dist/maplibre-gl.css';
import { QuickoraMapSdk, mountQuickoraEnrichedLayersDeferred } from '../../utils/quickoraMapStyle';
import { useCart } from '../../context/CartContext';
import {
  X,
  ArrowLeft,
  Home,
  Briefcase,
  MapPin,
  Edit2,
  Trash2,
  Check,
  Plus,
  Compass,
  ArrowRight,
  Crosshair,
  Loader2,
} from 'lucide-react';
import {
  isInsideServiceZone,
  ZONE_CENTER,
} from '../../utils/serviceZone';
import { useLocalPois } from '../../services/poiService';
import { OLA_API_KEY, getOlaMapStyleConfig } from '../../services/olaMapsService';
interface SavedAddressesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAddress?: (addr: FoodAddress) => void;
  selectedAddressId?: string | null;
}

const DEFAULT_LAT = ZONE_CENTER.lat;
const DEFAULT_LNG = ZONE_CENTER.lng;

async function reverseGeocode(lat: number, lng: number): Promise<string> {
  if (OLA_API_KEY) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(
        `https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${OLA_API_KEY}`,
        {
          headers: { 'X-Request-Id': `loc-${Date.now()}` },
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        const addr = json.results?.[0]?.formatted_address;
        if (addr && addr.length > 5) return addr;
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback to OpenStreetMap Nominatim
  try {
    const nomController = new AbortController();
    const nomTimer = setTimeout(() => nomController.abort(), 3000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`,
      {
        headers: { 'User-Agent': 'QuickoraApp/1.0' },
        signal: nomController.signal,
      }
    );
    clearTimeout(nomTimer);
    if (res.ok) {
      const json = await res.json();
      if (json.display_name) return json.display_name;
    }
  } catch {
    // Fallback to coordinates
  }

  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export const SavedAddressesModal: React.FC<SavedAddressesModalProps> = ({
  isOpen,
  onClose,
  onSelectAddress,
  selectedAddressId,
}) => {
  const { user } = useAuth();
  const { lang, t } = useLanguage();
  const { refreshSavedAddresses } = useCart();
  const localPois = useLocalPois();

  const [mode, setMode] = useState<'list' | 'map' | 'form'>('list');
  const [addresses, setAddresses] = useState<FoodAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  // Map state
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const [mapLat, setMapLat] = useState<number>(DEFAULT_LAT);
  const [mapLng, setMapLng] = useState<number>(DEFAULT_LNG);
  const [previewAddress, setPreviewAddress] = useState('Locating...');
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  // Form Fields matching Android form
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formSecondaryPhone, setFormSecondaryPhone] = useState('');
  const [formDoor, setFormDoor] = useState('');
  const [formStreet, setFormStreet] = useState('');
  const [formLandmark, setFormLandmark] = useState('');
  const [formCity, setFormCity] = useState('Punjai Puliyampatti');
  const [formLabel, setFormLabel] = useState<'home' | 'work' | 'other'>('home');
  const [formIsDefault, setFormIsDefault] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fetchAddresses = useCallback(async () => {
    setLoading(true);
    try {
      const list = await AddressService.list(true);
      if (isMountedRef.current) {
        setAddresses(list);
      }
    } catch {
      // Ignore
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    if (isOpen) {
      fetchAddresses();
      setMode('list');
    }
    return () => {
      isMountedRef.current = false;
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [isOpen, fetchAddresses]);

  // Handle Ola Maps (MapLibre GL) Initialization in 'map' mode
  useEffect(() => {
    if (mode !== 'map' || !mapContainerRef.current) {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      return;
    }

    const timer = setTimeout(() => {
      if (!mapContainerRef.current) return;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }

      const olaMaps = new QuickoraMapSdk({ apiKey: OLA_API_KEY, mode: '2d' });
      olaMaps.init({
        ...getOlaMapStyleConfig(),
        container: mapContainerRef.current,
        center: [mapLng, mapLat],
        zoom: 15,
        attributionControl: { compact: true },
      }).then((map: any) => {
        if (!mapContainerRef.current) return;
        try {
          map.addControl(olaMaps.addNavigationControls({ showCompass: false, showZoom: true }), 'top-right');
        } catch { }

        map.on('load', () => {
          mountQuickoraEnrichedLayersDeferred(map);
          try {
            // 10km Service Zone Circle GeoJSON (neutral dashed boundary, no pink fill)
            const points = 64;
            const coords = [];
            for (let i = 0; i <= points; i++) {
              const angle = (i / points) * 2 * Math.PI;
              const dLat = (10 / 6371) * (180 / Math.PI);
              const dLng = dLat / Math.cos((DEFAULT_LAT * Math.PI) / 180);
              coords.push([DEFAULT_LNG + dLng * Math.cos(angle), DEFAULT_LAT + dLat * Math.sin(angle)]);
            }
            map.addSource('zone', {
              type: 'geojson',
              data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [coords] }, properties: {} },
            });
            map.addLayer({
              id: 'zone-border',
              type: 'line',
              source: 'zone',
              paint: { 'line-color': '#64748B', 'line-width': 1.5, 'line-dasharray': [4, 4], 'line-opacity': 0.55 },
            });
          } catch { }
        });

        mapInstanceRef.current = map;

        // Initial reverse geocode
        setPreviewLoading(true);
        reverseGeocode(mapLat, mapLng).then((addr) => {
          if (isMountedRef.current) {
            setPreviewAddress(addr);
            setPreviewLoading(false);
          }
        });

        // Update on map move
        map.on('movestart', () => {
          setPreviewLoading(true);
        });

        map.on('moveend', () => {
          const c = map.getCenter();
          setMapLat(c.lat);
          setMapLng(c.lng);

          if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
          previewTimerRef.current = setTimeout(async () => {
            try {
              const addr = await reverseGeocode(c.lat, c.lng);
              if (isMountedRef.current) {
                setPreviewAddress(addr);
              }
            } catch {
              if (isMountedRef.current) {
                setPreviewAddress(`${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`);
              }
            } finally {
              if (isMountedRef.current) {
                setPreviewLoading(false);
              }
            }
          }, 500);
        });

        setTimeout(() => {
          if (mapInstanceRef.current) {
            mapInstanceRef.current.resize();
          }
        }, 250);
      });
    }, 100);

    return () => {
      clearTimeout(timer);
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    };
  }, [mode]);

  const handleLocateMe = () => {
    setFormError(null);
    if (!navigator.geolocation) {
      setFormError(lang === 'ta' ? 'ஜிபிஎஸ் ஆதரிக்கப்படவில்லை' : 'Geolocation is not supported by your browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setMapLat(latitude);
        setMapLng(longitude);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo({ center: [longitude, latitude], zoom: 16, duration: 800 });
        }
      },
      () => {
        setFormError(lang === 'ta' ? 'இருப்பிடத்தை பெற முடியவில்லை' : 'Unable to retrieve your current GPS location.');
      },
      { timeout: 7000 }
    );
  };

  const handleConfirmLocation = () => {
    setFormError(null);
    // Parse city from preview address
    let detectedCity = 'Punjai Puliyampatti';
    if (previewAddress && previewAddress !== 'Locating...') {
      const parts = previewAddress.split(',');
      if (parts.length > 1) {
        detectedCity = parts[parts.length - 2]?.trim() || detectedCity;
      }
      if (!editId) {
        setFormStreet(previewAddress.split(',')[0]?.trim() || '');
      }
    }
    setFormCity((prev) => prev || detectedCity);
    setMode('form');
  };

  const handleOpenAddForm = () => {
    setEditId(null);
    setFormError(null);
    setConfirmDeleteId(null);
    setFormName(user?.name || '');
    setFormPhone(user?.phone ? user.phone.replace(/\D/g, '').slice(-10) : '');
    setFormSecondaryPhone('');
    setFormDoor('');
    setFormStreet('');
    setFormLandmark('');
    setFormCity('Punjai Puliyampatti');
    setFormLabel('home');
    setFormIsDefault(addresses.length === 0);
    setMapLat(DEFAULT_LAT);
    setMapLng(DEFAULT_LNG);
    setPreviewAddress('Locating...');
    setMode('map');
  };

  const handleOpenEditForm = (addr: FoodAddress) => {
    setEditId(addr.id);
    setFormError(null);
    setConfirmDeleteId(null);
    setFormName(addr.name);
    setFormPhone(addr.phone);
    setFormSecondaryPhone(addr.secondary_phone || '');
    setFormDoor(addr.door_flat);
    setFormStreet(addr.street);
    setFormLandmark(addr.landmark || '');
    setFormCity(addr.city);
    setFormLabel((addr.label?.toLowerCase() as 'home' | 'work' | 'other') || 'home');
    setFormIsDefault(addr.is_default);
    setMapLat(addr.lat || DEFAULT_LAT);
    setMapLng(addr.lng || DEFAULT_LNG);
    setMode('form');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!formName.trim()) {
      setFormError(lang === 'ta' ? 'பெயரை உள்ளிடவும்' : 'Please enter your name.');
      return;
    }
    if (!formDoor.trim()) {
      setFormError(lang === 'ta' ? 'கதவு / பிளாட் எண்ணை உள்ளிடவும்' : 'Please enter door/flat number.');
      return;
    }
    if (!formStreet.trim()) {
      setFormError(lang === 'ta' ? 'தெரு பெயரை உள்ளிடவும்' : 'Please enter street name.');
      return;
    }
    if (!formCity.trim()) {
      setFormError(lang === 'ta' ? 'நகர பெயரை உள்ளிடவும்' : 'Please enter city name.');
      return;
    }

    const cleanPhone = (formPhone.trim() || user?.phone || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      setFormError(
        lang === 'ta'
          ? 'சரியான 10 இலக்க மொபைல் எண்ணை உள்ளிடவும்'
          : 'Please enter a valid 10-digit primary mobile number.'
      );
      return;
    }

    const cleanSecondary = formSecondaryPhone.replace(/\D/g, '').slice(-10);
    if (formSecondaryPhone.trim() && cleanSecondary.length !== 10) {
      setFormError(
        lang === 'ta'
          ? 'சரியான 10 இலக்க மாற்று எண்ணை உள்ளிடவும்'
          : 'Alternate mobile number must be 10 digits.'
      );
      return;
    }

    const safeLat = Number.isFinite(mapLat) && mapLat >= -90 && mapLat <= 90 ? mapLat : DEFAULT_LAT;
    const safeLng = Number.isFinite(mapLng) && mapLng >= -180 && mapLng <= 180 ? mapLng : DEFAULT_LNG;

    setSaving(true);
    try {
      const payload = {
        name: formName.trim().slice(0, 100),
        phone: cleanPhone,
        secondary_phone: cleanSecondary || undefined,
        door_flat: formDoor.trim().slice(0, 100),
        street: formStreet.trim().slice(0, 200),
        landmark: formLandmark.trim() ? formLandmark.trim().slice(0, 150) : undefined,
        city: formCity.trim().slice(0, 100),
        lat: safeLat,
        lng: safeLng,
        is_default: formIsDefault,
        label: formLabel,
      };

      let savedAddr: FoodAddress;
      if (editId) {
        savedAddr = await AddressService.update(editId, payload);
      } else {
        savedAddr = await AddressService.create(payload);
      }

      await fetchAddresses();
      await refreshSavedAddresses();

      if (onSelectAddress) {
        onSelectAddress(savedAddr);
      }

      setMode('list');
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save address.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFormError(null);
    try {
      await AddressService.remove(id);
      setConfirmDeleteId(null);
      await fetchAddresses();
      await refreshSavedAddresses();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to delete address.');
    }
  };

  const handleSetDefault = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFormError(null);
    try {
      await AddressService.setDefault(id);
      await fetchAddresses();
      await refreshSavedAddresses();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to set default address.');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`profile-modal-sheet address-modal-sheet ${mode === 'map' ? 'map-active-sheet' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="address-modal-header">
          {mode === 'form' ? (
            <button
              className="address-back-btn"
              onClick={() => (editId ? setMode('list') : setMode('map'))}
              aria-label="Back"
            >
              <ArrowLeft size={20} />
            </button>
          ) : mode === 'map' ? (
            <button
              className="address-back-btn"
              onClick={() => setMode('list')}
              aria-label="Back"
            >
              <ArrowLeft size={20} />
            </button>
          ) : (
            <div className="address-header-spacer" />
          )}

          <h3 className="address-modal-title">
            {mode === 'list'
              ? lang === 'ta'
                ? 'டெலிவரி முகவரிகள்'
                : t('address.title') || 'Delivery Addresses'
              : mode === 'map'
                ? lang === 'ta'
                  ? 'டெலிவரி இருப்பிடத்தை தேர்வுசெய்க'
                  : 'Select Delivery Location'
                : editId
                  ? lang === 'ta'
                    ? 'முகவரியைத் திருத்து'
                    : 'Edit Delivery Address'
                  : lang === 'ta'
                    ? 'புதிய முகவரி விவரங்கள்'
                    : 'Enter Address Details'}
          </h3>

          <button
            className="modal-close-icon"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {/* ── MAP MODE ── */}
        {mode === 'map' && (
          <>
            {/* Clean non-overlapping top strip above the map */}
            <div className="address-map-top-controls">
              <div className="address-floating-banner">
                <div className="floating-pin-icon-wrap">
                  <MapPin size={20} color="#FFFFFF" />
                </div>
                <div className="floating-address-info">
                  <div className="floating-banner-top-row">
                    <span className="floating-banner-label">
                      {lang === 'ta' ? 'டெலிவரி செய்யும் இடம்' : 'Delivering to'}
                    </span>
                    {isInsideServiceZone(mapLat, mapLng) ? (
                      <span className="zone-status-pill inside">
                        {lang === 'ta' ? '10 கி.மீ சேவை மண்டலம்' : '10 km Service Zone'}
                      </span>
                    ) : (
                      <span className="zone-status-pill outside">
                        {lang === 'ta' ? 'மண்டலத்திற்கு வெளியே' : 'Outside 10 km Zone'}
                      </span>
                    )}
                  </div>
                  {previewLoading ? (
                    <div className="floating-locating-row">
                      <Loader2 size={14} className="spin-icon" color="#9E00B5" />
                      <span>{lang === 'ta' ? 'கண்டறியப்படுகிறது...' : 'Locating...'}</span>
                    </div>
                  ) : (
                    <p className="floating-address-text">{previewAddress}</p>
                  )}
                </div>
              </div>

              {/* Quick POI Chips Bar from Supabase local_pois (74+ Locations) */}
              <div className="location-quick-chips-bar">
                <div className="quick-chips-scroll">
                  {localPois.slice(0, 16).map((poi, idx) => (
                    <button
                      key={`poi-chip-${poi.id || idx}`}
                      type="button"
                      className="quick-chip-btn"
                      onClick={() => {
                        setMapLat(poi.lat);
                        setMapLng(poi.lng);
                        setPreviewAddress(`${poi.name}, Punjai Puliyampatti`);
                        setFormStreet(poi.name);
                        if (mapInstanceRef.current) {
                          mapInstanceRef.current.flyTo({ center: [poi.lng, poi.lat], zoom: 16, duration: 800 });
                        }
                      }}
                    >
                      <span className="quick-chip-pin">📍</span>
                      <span>{lang === 'ta' && poi.nameTa ? poi.nameTa : poi.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {formError && (
                <div className="details-error-banner" role="alert">
                  <span>{formError}</span>
                </div>
              )}
            </div>

            <div className="address-map-viewport">

            {/* Map Container */}
            <div ref={mapContainerRef} className="address-leaflet-container" />

            {/* Center Fixed Pin matching Android st.centerPin */}
            <div className="address-center-pin" style={{ pointerEvents: 'none' }}>
              <div className="pin-head-shape">
                <div className="pin-center-dot" />
              </div>
              <div className="pin-tail-shape" />
              <div className="pin-shadow-ellipse" />
            </div>

            {/* Locate Me Button */}
            <button
              className="map-locate-btn"
              onClick={handleLocateMe}
              title={lang === 'ta' ? 'என் இருப்பிடம்' : 'Locate Me'}
            >
              <Crosshair size={18} color="#0F172A" />
            </button>

            {/* Confirm Location Bottom Button matching Android onConfirmPressMap */}
            <div className="map-bottom-confirm-row">
              <button
                className="map-confirm-btn"
                onClick={handleConfirmLocation}
                disabled={previewLoading}
              >
                <span>{lang === 'ta' ? 'இருப்பிடத்தை உறுதிசெய்' : 'Confirm Location'}</span>
                <ArrowRight size={18} />
              </button>
            </div>
          </div>
          </>
        )}

        {/* ── LIST MODE ── */}
        {mode === 'list' && (
          <div className="address-modal-body">
            {formError && (
              <div className="details-error-banner" role="alert" style={{ marginBottom: '10px' }}>
                <span>{formError}</span>
              </div>
            )}
            <div className="address-list-view">
              {loading ? (
                <div className="address-loading-box">
                  <div className="spinner" />
                  <p>
                    {lang === 'ta'
                      ? 'முகவரிகள் ஏற்றப்படுகின்றன...'
                      : 'Loading saved addresses...'}
                  </p>
                </div>
              ) : addresses.length === 0 ? (
                <div className="address-empty-state">
                  <div className="empty-icon-circle">
                    <MapPin size={36} color="#9E00B5" />
                  </div>
                  <h4>
                    {lang === 'ta'
                      ? 'சேமிக்கப்பட்ட முகவரிகள் இல்லை'
                      : 'No Saved Addresses Yet'}
                  </h4>
                  <p>
                    {lang === 'ta'
                      ? 'விரைவு டெலிவரிக்கு உங்கள் முகவரியைச் சேர்க்கவும்.'
                      : 'Add your home or work address for faster checkout.'}
                  </p>
                  <button
                    className="add-first-address-btn"
                    onClick={handleOpenAddForm}
                  >
                    <Plus size={18} />
                    <span>
                      {lang === 'ta' ? 'புதிய முகவரி சேர்' : t('address.add_new') || 'Add New Address'}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="address-card-list">
                  {addresses.map((addr) => {
                    const isSelected = selectedAddressId === addr.id;
                    const normLabel = addr.label?.toLowerCase() || 'other';

                    return (
                      <div
                        key={addr.id}
                        className={`address-item-card ${isSelected ? 'selected' : ''
                          }`}
                        onClick={() => onSelectAddress?.(addr)}
                        onKeyDown={(e) => {
                          if ((e.key === 'Enter' || e.key === ' ') && onSelectAddress) {
                            e.preventDefault();
                            onSelectAddress(addr);
                          }
                        }}
                        role={onSelectAddress ? 'button' : undefined}
                        tabIndex={onSelectAddress ? 0 : undefined}
                      >
                        <div className="addr-card-top">
                          <div className="addr-label-chip">
                            {normLabel === 'home' ? (
                              <Home size={15} color="#9E00B5" />
                            ) : normLabel === 'work' ? (
                              <Briefcase size={15} color="#059669" />
                            ) : (
                              <MapPin size={15} color="#7C3AED" />
                            )}
                            <span className="addr-label-text">
                              {normLabel === 'home'
                                ? lang === 'ta'
                                  ? 'வீடு'
                                  : 'HOME'
                                : normLabel === 'work'
                                  ? lang === 'ta'
                                    ? 'வேலை'
                                    : 'WORK'
                                  : lang === 'ta'
                                    ? 'பிற'
                                    : 'OTHER'}
                            </span>
                            {addr.is_default && (
                              <span className="default-pill">
                                {lang === 'ta' ? 'இயல்புநிலை' : 'Default'}
                              </span>
                            )}
                          </div>

                          <div className="addr-card-actions">
                            {!addr.is_default && (
                              <button
                                className="action-link-btn"
                                onClick={(e) => handleSetDefault(addr.id, e)}
                                title="Set as default"
                              >
                                {lang === 'ta'
                                  ? 'இயல்பாக்கு'
                                  : 'Set as Default'}
                              </button>
                            )}
                            <button
                              className="addr-icon-btn edit"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenEditForm(addr);
                              }}
                              title="Edit"
                            >
                              <Edit2 size={15} />
                            </button>
                            {confirmDeleteId === addr.id ? (
                              <div style={{ display: 'flex', gap: '4px' }} onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="action-link-btn"
                                  style={{ color: '#EF4444' }}
                                  onClick={(e) => handleConfirmDelete(addr.id, e)}
                                >
                                  {lang === 'ta' ? 'நீக்கு' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  className="action-link-btn"
                                  style={{ color: '#64748B' }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteId(null);
                                  }}
                                >
                                  {lang === 'ta' ? 'வேண்டாம்' : 'Cancel'}
                                </button>
                              </div>
                            ) : (
                              <button
                                className="addr-icon-btn delete"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteId(addr.id);
                                }}
                                title="Delete"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="addr-card-content">
                          <h4 className="addr-name-phone">
                            {addr.name}{' '}
                            <span className="addr-phone">
                              • +91 {addr.phone}
                            </span>
                          </h4>
                          <p className="addr-full-string">
                            {addr.door_flat}, {addr.street}
                            {addr.landmark ? `, ${addr.landmark}` : ''},{' '}
                            {addr.city}
                          </p>
                        </div>

                        {isSelected && (
                          <div className="selected-check-badge">
                            <Check size={14} color="#FFFFFF" />
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <button
                    className="add-address-row-btn"
                    onClick={handleOpenAddForm}
                  >
                    <Plus size={18} color="#9E00B5" />
                    <span>
                      {lang === 'ta' ? 'புதிய முகவரி சேர்' : t('address.add_new') || 'Add New Address'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── FORM MODE (ADD / EDIT) ── */}
        {mode === 'form' && (
          <div className="address-modal-body">
            <form className="address-form-view" onSubmit={handleSave}>
              {/* Pinned Location Mini Banner */}
              <div className="pinned-location-banner">
                <div className="pinned-coords-info">
                  <Compass size={16} color="#9E00B5" />
                  <span className="coords-text">
                    {mapLat.toFixed(4)}, {mapLng.toFixed(4)}
                  </span>
                </div>
                <button
                  type="button"
                  className="adjust-map-pill-btn"
                  onClick={() => setMode('map')}
                >
                  <MapPin size={13} />
                  <span>{lang === 'ta' ? 'வரைபடத்தில் மாற்று' : 'Adjust on Map'}</span>
                </button>
              </div>

              {/* Row 1: Name and Phone */}
              <div className="form-double-row">
                <div className="form-group">
                  <label>
                    {lang === 'ta' ? 'பெயர்' : "Receiver's Name"}{' '}
                    <span className="required">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Anand Kumar"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>
                    {lang === 'ta' ? 'மொபைல் எண்' : 'Mobile Number'}{' '}
                    <span className="required">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    placeholder="10-digit mobile"
                    value={formPhone}
                    onChange={(e) =>
                      setFormPhone(e.target.value.replace(/\D/g, ''))
                    }
                  />
                </div>
              </div>

              {/* Alternate Phone */}
              <div className="form-group">
                <label>
                  {lang === 'ta' ? 'மாற்று மொபைல் எண் (விருப்பம்)' : 'Alternate Mobile Number (Optional)'}
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="Optional 10-digit backup number"
                  value={formSecondaryPhone}
                  onChange={(e) =>
                    setFormSecondaryPhone(e.target.value.replace(/\D/g, ''))
                  }
                />
              </div>

              {/* Row 2: Door No and Street */}
              <div className="form-double-row">
                <div className="form-group flex-08">
                  <label>
                    {lang === 'ta' ? 'கதவு / பிளாட் எண்' : t('address.door_flat') || 'Door / Flat No.'}{' '}
                    <span className="required">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 10/1 A"
                    value={formDoor}
                    onChange={(e) => setFormDoor(e.target.value)}
                  />
                </div>
                <div className="form-group flex-12">
                  <label>
                    {lang === 'ta' ? 'தெரு / பகுதி' : t('address.street') || 'Street / Area'}{' '}
                    <span className="required">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Gandhi Nagar Main Road"
                    value={formStreet}
                    onChange={(e) => setFormStreet(e.target.value)}
                  />
                </div>
              </div>

              {/* Row 3: Landmark and City */}
              <div className="form-double-row">
                <div className="form-group">
                  <label>
                    {lang === 'ta' ? 'அடையாளம் (விருப்பத்தேர்வு)' : t('address.landmark') || 'Landmark (Optional)'}
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Near Bus Stand / Temple"
                    value={formLandmark}
                    onChange={(e) => setFormLandmark(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>
                    {lang === 'ta' ? 'நகரம்' : t('address.city') || 'City'}{' '}
                    <span className="required">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="City name"
                    value={formCity}
                    onChange={(e) => setFormCity(e.target.value)}
                  />
                </div>
              </div>

              {/* Save As Label Selector */}
              <div className="form-group">
                <label>{lang === 'ta' ? 'லேபிள்' : 'Save As'}</label>
                <div className="label-selector-pills">
                  {(['home', 'work', 'other'] as const).map((lbl) => (
                    <button
                      type="button"
                      key={lbl}
                      className={`label-pill-btn ${formLabel === lbl ? 'active' : ''
                        }`}
                      onClick={() => setFormLabel(lbl)}
                    >
                      {lbl === 'home' ? (
                        <Home size={15} />
                      ) : lbl === 'work' ? (
                        <Briefcase size={15} />
                      ) : (
                        <MapPin size={15} />
                      )}
                      <span>
                        {lbl === 'home'
                          ? lang === 'ta'
                            ? 'வீடு'
                            : 'Home'
                          : lbl === 'work'
                            ? lang === 'ta'
                              ? 'வேலை'
                              : 'Work'
                            : lang === 'ta'
                              ? 'பிற'
                              : 'Other'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Default Address Checkbox */}
              <label className="checkbox-label-row">
                <input
                  type="checkbox"
                  checked={formIsDefault}
                  onChange={(e) => setFormIsDefault(e.target.checked)}
                />
                <span>
                  {lang === 'ta'
                    ? 'இதை எனது இயல்புநிலை டெலிவரி முகவரியாக அமைக்கவும்'
                    : 'Set as my default delivery address'}
                </span>
              </label>

              {formError && (
                <div className="details-error-banner" role="alert">
                  <span>{formError}</span>
                </div>
              )}

              {/* Submit Buttons */}
              <div className="form-action-row">
                <button
                  type="button"
                  className="cancel-form-btn"
                  onClick={() => setMode('list')}
                  disabled={saving}
                >
                  {lang === 'ta' ? 'ரத்து செய்' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="save-address-btn"
                  disabled={saving}
                >
                  {saving ? (
                    <span className="btn-spinner" />
                  ) : editId ? (
                    lang === 'ta'
                      ? 'முகவரியைப் புதுப்பிக்கவும்'
                      : 'Update Address'
                  ) : lang === 'ta'
                    ? 'முகவரியைச் சேமிக்கவும்'
                    : t('address.save_address') || 'Save Address'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
