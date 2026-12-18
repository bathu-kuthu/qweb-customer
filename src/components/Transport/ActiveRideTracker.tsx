import React, { useEffect, useState, useRef } from 'react';
import { Ride } from '../../types';
import {
  RideService,
  CANCEL_REASONS,
  getRoute,
  setCachedActiveRide,
  clearCachedActiveRide,
} from '../../services/rideService';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import {
  ShieldCheck,
  Phone,
  Car,
  AlertTriangle,
  X,
  Star,
  MessageSquare,
} from 'lucide-react';
import { InRideChatModal } from '../Chat/InRideChatModal';
import { RideChatService } from '../../services/rideChatService';
import 'maplibre-gl/dist/maplibre-gl.css';
import { OLA_API_KEY, getOlaMapStyleConfig } from '../../services/olaMapsService';
import { QuickoraMapSdk, mountQuickoraEnrichedLayersDeferred } from '../../utils/quickoraMapStyle';

interface ActiveRideTrackerProps {
  ride: Ride;
  onCancelled: () => void;
}

const STATUS_MAP: Record<string, { label: string; labelTa: string; color: string }> = {
  pending: { label: 'SEARCHING FOR DRIVER', labelTa: 'டிரைவரைத் தேடுகிறது', color: '#9E00B5' },
  accepted: { label: 'DRIVER ASSIGNED', labelTa: 'டிரைவர் உறுதிசெய்யப்பட்டார்', color: '#9E00B5' },
  picked_up: { label: 'VERIFY OTP', labelTa: 'OTP சரிபார்க்கவும்', color: '#7C008E' },
  on_ride: { label: 'ON THE WAY', labelTa: 'பயணத்தில் உள்ளது', color: '#9E00B5' },
  payment_pending: { label: 'COLLECTING FARE', labelTa: 'கட்டணம் பெறப்படுகிறது', color: '#C028D7' },
  completed: { label: 'TRIP COMPLETED', labelTa: 'பயணம் முடிந்தது', color: '#7C008E' },
  cancelled: { label: 'TRIP CANCELLED', labelTa: 'பயணம் ரத்துசெய்யப்பட்டது', color: '#EF4444' },
};

export const ActiveRideTracker: React.FC<ActiveRideTrackerProps> = ({
  ride: initialRide,
  onCancelled,
}) => {
  const { lang } = useLanguage();
  const { user } = useAuth();
  const isTamil = lang === 'ta';

  const [currentRide, setCurrentRide] = useState<Ride>(initialRide);
  const [driverLocation, setDriverLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [selectedCancelReason, setSelectedCancelReason] = useState(CANCEL_REASONS[0]);
  const [cancelling, setCancelling] = useState(false);

  // Rating Modal state
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [selectedRating, setSelectedRating] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingSubmitting, setRatingSubmitting] = useState(false);

  // In-Ride Realtime Chat state
  const [showChatModal, setShowChatModal] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Subscribe to unread messages for this ride
  useEffect(() => {
    if (!currentRide?.id || !user?.id) return;
    const unsub = RideChatService.subscribeToUnreadCount(currentRide.id, user.id, count => {
      setUnreadCount(count);
    });
    return unsub;
  }, [currentRide?.id, user?.id]);

  // Map Refs
  const trackerMapRef = useRef<HTMLDivElement | null>(null);
  const olaMapInstanceRef = useRef<any>(null);
  const olaMapsSdkRef = useRef<any>(null);
  const driverMarkerRef = useRef<any>(null);
  const pickupMarkerRef = useRef<any>(null);
  const dropMarkerRef = useRef<any>(null);
  const isTamilRef = useRef(isTamil);
  isTamilRef.current = isTamil;
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [revealingOtp, setRevealingOtp] = useState(false);

  // Persist OTP & active ride snapshot locally while ride is active; purge once completed or cancelled
  useEffect(() => {
    if (!currentRide?.id || typeof window === 'undefined') return;
    if (currentRide.status === 'completed' || currentRide.status === 'cancelled') {
      RideService.clearCachedOtp(currentRide.id);
      clearCachedActiveRide(user?.id || currentRide.user_id);
      return;
    }
    if (user?.id || currentRide.user_id) {
      setCachedActiveRide(user?.id || currentRide.user_id, currentRide);
    }
    if (currentRide.otp_code) {
      try {
        localStorage.setItem(`@ride_otp_${currentRide.id}`, String(currentRide.otp_code));
      } catch {}
    }
  }, [currentRide, user?.id]);

  // 1. Initial full fetch & Real-time Supabase Subscription
  useEffect(() => {
    RideService.getRideById(initialRide.id, user?.id).then(r => {
      if (r) {
        setCurrentRide(r);
        if ((r as any).driver_lat != null && (r as any).driver_lng != null) {
          setDriverLocation({ lat: Number((r as any).driver_lat), lng: Number((r as any).driver_lng) });
        }
      }
    });

    const unsub = RideService.subscribeToRide(
      initialRide.id,
      updatedRide => {
        setCurrentRide(prev => ({ ...prev, ...updatedRide }));
      },
      coords => {
        setDriverLocation(coords);
      }
    );

    // 15s Fallback Polling (also refreshes live driver coordinates from users table)
    const pollInterval = setInterval(() => {
      RideService.getRideById(initialRide.id, user?.id).then(r => {
        if (r) {
          if ((r as any).driver_lat != null && (r as any).driver_lng != null) {
            setDriverLocation({ lat: Number((r as any).driver_lat), lng: Number((r as any).driver_lng) });
          }
          setCurrentRide(prev => {
            if (prev.status !== r.status || prev.driver_id !== r.driver_id || prev.otp_code !== r.otp_code) {
              return { ...prev, ...r };
            }
            return prev;
          });
        }
      });
    }, 15000);

    return () => {
      unsub();
      clearInterval(pollInterval);
    };
  }, [initialRide.id, user?.id]);

  // 2. Trigger Rating Modal on Ride Completion
  useEffect(() => {
    if (currentRide.status === 'completed' && !currentRide.is_reviewed) {
      setShowRatingModal(true);
    }
  }, [currentRide.status, currentRide.is_reviewed]);

  // 3. Genuine Ola Maps in Active Ride Tracker (does NOT tear down on language toggle)
  useEffect(() => {
    if (!trackerMapRef.current) return;

    let isMounted = true;
    const pLat = currentRide.pickup_location?.latitude || 11.3528;
    const pLng = currentRide.pickup_location?.longitude || 77.1686;
    const dLat = currentRide.drop_location?.latitude || 11.3761;
    const dLng = currentRide.drop_location?.longitude || 77.2091;

    const initMap = async () => {
      try {
        if (olaMapInstanceRef.current) {
          try { olaMapInstanceRef.current.remove(); } catch {}
          olaMapInstanceRef.current = null;
        }
        driverMarkerRef.current = null;
        pickupMarkerRef.current = null;
        dropMarkerRef.current = null;

        const olaMaps = new QuickoraMapSdk({ apiKey: OLA_API_KEY, mode: '2d' });
        olaMapsSdkRef.current = olaMaps;

        const map = await olaMaps.init({
          ...getOlaMapStyleConfig(),
          container: trackerMapRef.current,
          center: [(pLng + dLng) / 2, (pLat + dLat) / 2],
          zoom: 13,
          attributionControl: { compact: true },
        });

        if (!isMounted) {
          try { map.remove(); } catch {}
          return;
        }
        olaMapInstanceRef.current = map;

        map.on('load', async () => {
          if (!isMounted) return;
          mountQuickoraEnrichedLayersDeferred(map);

          // Pickup marker (DOM-safe, zero innerHTML)
          const pEl = document.createElement('div');
          pEl.className = 'ola-pill-marker-container';
          const pBadge = document.createElement('div');
          pBadge.className = 'ola-marker-pill-badge pickup-pill-color';
          pBadge.textContent = `● ${isTamilRef.current ? 'தொடக்க இடம்' : 'Pickup'}`;
          const pDot = document.createElement('div');
          pDot.className = 'ola-marker-pin-dot pickup-dot-color';
          pEl.append(pBadge, pDot);
          pickupMarkerRef.current = olaMaps.addMarker({ element: pEl, anchor: 'bottom' })
            .setLngLat([pLng, pLat])
            .addTo(map);

          // Drop marker (DOM-safe, zero innerHTML)
          const dEl = document.createElement('div');
          dEl.className = 'ola-pill-marker-container';
          const dBadge = document.createElement('div');
          dBadge.className = 'ola-marker-pill-badge drop-pill-color';
          dBadge.textContent = `● ${isTamilRef.current ? 'இலக்கு' : 'Drop'}`;
          const dDot = document.createElement('div');
          dDot.className = 'ola-marker-pin-dot drop-dot-color';
          dEl.append(dBadge, dDot);
          dropMarkerRef.current = olaMaps.addMarker({ element: dEl, anchor: 'bottom' })
            .setLngLat([dLng, dLat])
            .addTo(map);

          // Road route polyline
          try {
            const rt = await getRoute(pLat, pLng, dLat, dLng);
            if (!isMounted) return;

            const coords: [number, number][] = rt && rt.coords.length >= 2
              ? rt.coords
              : [[pLat, pLng], [dLat, dLng]];

            const geojson = {
              type: 'Feature' as const,
              geometry: {
                type: 'LineString' as const,
                coordinates: coords.map(([lat, lng]) => [lng, lat]),
              },
              properties: {},
            };

            map.addSource('tracker-route-line', {
              type: 'geojson',
              data: geojson,
            });

            map.addLayer({
              id: 'tracker-route-casing',
              type: 'line',
              source: 'tracker-route-line',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': '#C084FC',
                'line-width': 7,
                'line-opacity': 0.6,
              },
            });

            map.addLayer({
              id: 'tracker-route-core',
              type: 'line',
              source: 'tracker-route-line',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': '#9E00B5',
                'line-width': 4,
                'line-opacity': 1,
              },
            });

            // Fit bounds
            const minLng = Math.min(pLng, dLng);
            const maxLng = Math.max(pLng, dLng);
            const minLat = Math.min(pLat, dLat);
            const maxLat = Math.max(pLat, dLat);
            map.fitBounds([[minLng, minLat], [maxLng, maxLat]], {
              padding: { top: 40, bottom: 40, left: 40, right: 40 },
              maxZoom: 15,
            });
          } catch (e) {
            console.warn('[ActiveRideTracker] Route render error:', e);
          }
        });
      } catch (err) {
        console.warn('[ActiveRideTracker] Ola Maps init error:', err);
      }
    };

    initMap();

    return () => {
      isMounted = false;
      if (olaMapInstanceRef.current) {
        try { olaMapInstanceRef.current.remove(); } catch {}
        olaMapInstanceRef.current = null;
      }
    };
  }, [
    currentRide.id,
    currentRide.pickup_location?.latitude,
    currentRide.pickup_location?.longitude,
    currentRide.drop_location?.latitude,
    currentRide.drop_location?.longitude,
  ]);

  // Update marker labels in-place when language changes without rebuilding the map
  useEffect(() => {
    const pBadge = pickupMarkerRef.current?.getElement?.()?.querySelector?.('.ola-marker-pill-badge');
    if (pBadge) pBadge.textContent = `● ${isTamil ? 'தொடக்க இடம்' : 'Pickup'}`;
    const dBadge = dropMarkerRef.current?.getElement?.()?.querySelector?.('.ola-marker-pill-badge');
    if (dBadge) dBadge.textContent = `● ${isTamil ? 'இலக்கு' : 'Drop'}`;
  }, [isTamil]);

  // Update driver live marker on Ola Maps when driver coordinates change
  useEffect(() => {
    if (!olaMapInstanceRef.current || !olaMapsSdkRef.current || !driverLocation) return;
    const map = olaMapInstanceRef.current;
    const olaMaps = olaMapsSdkRef.current;

    if (!driverMarkerRef.current) {
      const driverEl = document.createElement('div');
      driverEl.className = 'ola-vehicle-route-marker';
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2.2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      const p1 = document.createElementNS(svgNS, 'path');
      p1.setAttribute('d', 'M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2');
      const c1 = document.createElementNS(svgNS, 'circle');
      c1.setAttribute('cx', '7');
      c1.setAttribute('cy', '17');
      c1.setAttribute('r', '2');
      const p2 = document.createElementNS(svgNS, 'path');
      p2.setAttribute('d', 'M9 17h6');
      const c2 = document.createElementNS(svgNS, 'circle');
      c2.setAttribute('cx', '17');
      c2.setAttribute('cy', '17');
      c2.setAttribute('r', '2');
      svg.append(p1, c1, p2, c2);
      driverEl.appendChild(svg);
      driverMarkerRef.current = olaMaps.addMarker({ element: driverEl, anchor: 'center' })
        .setLngLat([driverLocation.lng, driverLocation.lat])
        .addTo(map);
    } else {
      driverMarkerRef.current.setLngLat([driverLocation.lng, driverLocation.lat]);
    }
  }, [driverLocation]);

  const canCancelRide = ['pending', 'accepted', 'picked_up'].includes(currentRide.status);

  const handleCancelConfirm = async () => {
    if (cancelling) return;
    setCancelling(true);
    setCancelError(null);
    const res = await RideService.cancelRide(currentRide.id, selectedCancelReason, user?.id);
    setCancelling(false);
    if (!res.success) {
      setCancelError(
        res.error ||
          (isTamil
            ? 'பயணம் ஏற்கனவே தொடங்கிவிட்டதால் ரத்து செய்ய முடியாது.'
            : 'Ride cannot be cancelled once the trip is in progress.')
      );
      const fresh = await RideService.getRideById(currentRide.id, user?.id);
      if (fresh) setCurrentRide(prev => ({ ...prev, ...fresh }));
      return;
    }
    RideService.clearCachedOtp(currentRide.id);
    setShowCancelModal(false);
    onCancelled();
  };

  const handleRatingSubmit = async () => {
    if (ratingSubmitting) return;
    if (!currentRide.driver_id || !user?.id) {
      setShowRatingModal(false);
      return;
    }
    setRatingSubmitting(true);
    try {
      await RideService.rateTrip(currentRide.id, user.id, currentRide.driver_id, selectedRating, ratingComment);
      setShowRatingModal(false);
      setCurrentRide(prev => ({ ...prev, is_reviewed: true }));
    } finally {
      setRatingSubmitting(false);
    }
  };

  const handleRevealOtp = async () => {
    if (revealingOtp || !currentRide?.id) return;
    setRevealingOtp(true);
    try {
      const fresh = await RideService.getRideById(currentRide.id, user?.id);
      if (fresh?.otp_code) {
        setCurrentRide(prev => ({ ...prev, otp_code: fresh.otp_code }));
        try {
          localStorage.setItem(`@ride_otp_${currentRide.id}`, String(fresh.otp_code));
        } catch {}
      }
    } finally {
      setRevealingOtp(false);
    }
  };

  const statusInfo = (currentRide?.status && STATUS_MAP[currentRide.status]) || STATUS_MAP.pending;
  const localOtp = (typeof window !== 'undefined' && currentRide?.id) ? localStorage.getItem(`@ride_otp_${currentRide.id}`) : null;
  const resolvedOtp = String(currentRide?.otp_code || localOtp || '').trim();
  const otpDigits = resolvedOtp ? resolvedOtp.split('') : ['•', '•', '•', '•'];

  return (
    <div className="active-ride-container">
      <div className="active-ride-card">
        {/* Top Status Header */}
        <div className="active-header">
          <div className="status-badge-wrap" style={{ borderColor: statusInfo.color + '40' }}>
            <span className="status-dot" style={{ backgroundColor: statusInfo.color }} />
            <span className="status-label" style={{ color: statusInfo.color }}>
              {isTamil ? statusInfo.labelTa : statusInfo.label}
            </span>
          </div>
          <span className="ride-id-tag">Trip #{String(currentRide?.id || '').substring(0, 8)}</span>
        </div>

        {/* Embedded Live Ola Map Banner */}
        <div className="tracker-mini-map">
          <div ref={trackerMapRef} className="tracker-map-element" />
        </div>

        {/* Searching Radar State (when pending driver) */}
        {currentRide.status === 'pending' && (
          <div className="radar-search-container">
            <div className="radar-waves">
              <div className="wave wave-1" />
              <div className="wave wave-2" />
              <div className="wave wave-3" />
              <div className="wave-center">
                <Car size={22} color="#FFFFFF" />
              </div>
            </div>
            <div className="radar-text-block">
              <h4>{isTamil ? 'அருகிலுள்ள டிரைவர்கள் தொடர்பு கொள்ளப்படுகிறார்கள்...' : 'Connecting with Quickora drivers nearby...'}</h4>
              <p>{isTamil ? 'ஒரு சில நொடிகளில் உங்கள் டிரைவர் ஒதுக்கப்படுவார்' : 'Your ride will be confirmed automatically once a partner accepts.'}</p>
            </div>
          </div>
        )}

        {/* 4-Digit OTP Display Card (Android 1:1 Parity) */}
        {(resolvedOtp || ['pending', 'accepted', 'picked_up'].includes(currentRide.status)) &&
          currentRide.status !== 'completed' &&
          currentRide.status !== 'cancelled' && (
          <div className="otp-display-card">
            <div className="otp-header">
              <ShieldCheck size={18} color="#9E00B5" />
              <span>{isTamil ? 'பயண தொடக்க OTP எண்' : 'START TRIP OTP'}</span>
            </div>
            <div className="otp-boxes-row">
              {otpDigits.map((digit, idx) => (
                <div key={idx} className="otp-digit-box">
                  {digit}
                </div>
              ))}
            </div>
            {!resolvedOtp && (
              <button
                type="button"
                className="keep-ride-btn"
                style={{ marginTop: 8, padding: '6px 14px', fontSize: 12 }}
                onClick={handleRevealOtp}
                disabled={revealingOtp}
              >
                {revealingOtp
                  ? isTamil ? 'ஏற்றுகிறது...' : 'Loading OTP...'
                  : isTamil ? 'OTP எண்ணை காண்க' : 'Reveal OTP'}
              </button>
            )}
            <span className="otp-hint-text">
              {isTamil
                ? 'டிரைவர் வந்ததும், வாகனத்தில் ஏறிய பிறகு இந்த 4-இலக்க OTP எண்ணைக் கூறவும்.'
                : 'Share this 4-digit code with your driver only after you board the vehicle.'}
            </span>
          </div>
        )}

        {/* Driver Assigned Card */}
        {currentRide.driver_id && (
          <div className="driver-profile-card">
            <div className="driver-avatar-wrap">
              {currentRide.driver_avatar ? (
                <img src={currentRide.driver_avatar} alt="Driver" />
              ) : (
                <div className="driver-avatar-placeholder">
                  {(currentRide.driver_name || 'D')[0]}
                </div>
              )}
            </div>

            <div className="driver-meta">
              <div className="driver-name-line">
                <h4>{currentRide.driver_name || 'Quickora Partner'}</h4>
                <div className="rating-pill-sm">
                  <Star size={12} fill="#FFB800" color="#FFB800" />
                  <span>{currentRide.driver_rating ? Number(currentRide.driver_rating).toFixed(1) : '4.9'}</span>
                </div>
              </div>

              <div className="driver-vehicle-line">
                <span>{currentRide.driver_vehicle_type || 'Vehicle Partner'}</span>
                {currentRide.driver_vehicle_number && (
                  <>
                    <span className="bullet-sep">•</span>
                    <strong className="vehicle-no-badge">{currentRide.driver_vehicle_number}</strong>
                  </>
                )}
              </div>
            </div>

            <div className="driver-actions-group">
              <button
                type="button"
                className="message-driver-btn"
                onClick={() => setShowChatModal(true)}
                title={isTamil ? 'டிரைவருடன் அரட்டை' : 'Chat with Driver'}
                aria-label="Message Driver"
              >
                <MessageSquare size={18} color="#9E00B5" />
                {unreadCount > 0 && (
                  <span className="driver-chat-unread-badge">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {currentRide.driver_phone && (
                <a href={`tel:${currentRide.driver_phone}`} className="call-driver-btn" title="Call Driver">
                  <Phone size={18} color="#FFFFFF" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Route Details Box */}
        <div className="route-details-card">
          <div className="route-stop">
            <div className="stop-marker green" />
            <div className="stop-info">
              <label>{isTamil ? 'தொடக்க இடம்' : 'Pickup Location'}</label>
              <span>{currentRide.pickup_address}</span>
            </div>
          </div>

          <div className="route-connector-line" />

          <div className="route-stop">
            <div className="stop-marker red" />
            <div className="stop-info">
              <label>{isTamil ? 'இலக்கு இடம்' : 'Drop Destination'}</label>
              <span>{currentRide.drop_address}</span>
            </div>
          </div>
        </div>

        {/* Ride Fare & Action Bar */}
        <div className="active-ride-footer">
          <div className="footer-fare-block">
            <span className="fare-label">{isTamil ? 'மொத்த கட்டணம்' : 'Trip Total'}</span>
            <span className="fare-value">₹{currentRide.fare}</span>
          </div>

          {canCancelRide && (
            <button
              className="cancel-trigger-btn"
              onClick={() => {
                setCancelError(null);
                setShowCancelModal(true);
              }}
            >
              {isTamil ? 'பயணத்தை ரத்து செய்க' : 'Cancel Ride'}
            </button>
          )}

          {currentRide.status === 'completed' && (
            <button className="completed-home-btn" onClick={onCancelled}>
              {isTamil ? 'முகப்பு பக்கத்திற்கு செல்க' : 'Back to Home'}
            </button>
          )}
        </div>
      </div>

      {/* Cancel Confirmation Modal — 1:1 Matched to Android CANCEL_REASONS */}
      {showCancelModal && (
        <div className="modal-backdrop" onClick={() => setShowCancelModal(false)}>
          <div className="modal-card cancel-modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-top-bar">
              <div className="warning-icon-circle">
                <AlertTriangle size={20} color="#FFFFFF" />
              </div>
              <div className="title-text">
                <h3>{isTamil ? 'பயணத்தை ரத்து செய்யவா?' : 'Cancel Ride?'}</h3>
                <p>{isTamil ? 'ரத்து செய்வதற்கான காரணத்தைத் தேர்ந்தெடுக்கவும்' : 'Please select a reason for cancellation'}</p>
              </div>
              <button className="modal-close-icon" onClick={() => setShowCancelModal(false)}>
                <X size={18} />
              </button>
            </div>

            {cancelError && (
              <div className="alert-banner warning" style={{ margin: '8px 0' }}>
                <AlertTriangle size={16} />
                <span>{cancelError}</span>
              </div>
            )}

            <div className="cancel-reasons-list">
              {CANCEL_REASONS.map((reason, idx) => (
                <label key={idx} className="reason-item">
                  <input
                    type="radio"
                    name="cancel_reason"
                    checked={selectedCancelReason === reason}
                    onChange={() => setSelectedCancelReason(reason)}
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>

            <div className="modal-actions-row">
              <button className="keep-ride-btn" onClick={() => setShowCancelModal(false)}>
                {isTamil ? 'தொடர்க' : 'Keep Ride'}
              </button>
              <button className="confirm-cancel-btn" disabled={cancelling} onClick={handleCancelConfirm}>
                {cancelling ? (isTamil ? 'ரத்து செய்யப்படுகிறது...' : 'Cancelling...') : (isTamil ? 'ரத்து செய்க' : 'Yes, Cancel Ride')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Trip Rating Modal — Quickora Brand Modernized */}
      {showRatingModal && (
        <div className="modal-backdrop" onClick={() => setShowRatingModal(false)}>
          <div className="rating-modal-card" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="rating-modal-close-btn"
              onClick={() => setShowRatingModal(false)}
              aria-label="Close"
            >
              <X size={18} />
            </button>

            <div className="rating-modal-badge">
              <Star size={26} fill="#FFB800" color="#FFB800" />
            </div>

            <h3 className="rating-modal-title">
              {isTamil ? 'பயணம் எவ்வாறு இருந்தது?' : 'Rate Your Trip'}
            </h3>
            <p className="rating-modal-subtitle">
              {isTamil
                ? `${currentRide.driver_name || 'டிரைவர்'} பற்றிய உங்கள் அனுபவத்தை மதிப்பிடுங்கள்`
                : `How was your experience with ${currentRide.driver_name || 'your driver'}?`}
            </p>

            <div className="rating-stars-container">
              <div className="stars-interactive-row">
                {[1, 2, 3, 4, 5].map(star => (
                  <button
                    key={star}
                    type="button"
                    className={`star-btn ${star <= selectedRating ? 'active' : ''}`}
                    onClick={() => setSelectedRating(star)}
                    aria-label={`${star} Stars`}
                  >
                    <Star
                      size={36}
                      fill={star <= selectedRating ? '#FFB800' : 'none'}
                      color={star <= selectedRating ? '#FFB800' : '#CBD5E1'}
                    />
                  </button>
                ))}
              </div>
              <div className="rating-sentiment-tag">
                {selectedRating === 5 && (isTamil ? 'மிகச் சிறந்தது! 🌟' : 'Excellent! 🌟')}
                {selectedRating === 4 && (isTamil ? 'நன்று! 👍' : 'Good! 👍')}
                {selectedRating === 3 && (isTamil ? 'சராசரி 🙂' : 'Average 🙂')}
                {selectedRating === 2 && (isTamil ? 'மோசம் 😕' : 'Below Average 😕')}
                {selectedRating === 1 && (isTamil ? 'மிக மோசம் 😞' : 'Poor Experience 😞')}
              </div>
            </div>

            <div className="rating-textarea-wrap">
              <textarea
                className="rating-comment-box"
                placeholder={isTamil ? 'உங்கள் கருத்தை இங்கே எழுதவும் (விரும்பினால்)...' : 'Write a feedback or review (optional)...'}
                value={ratingComment}
                onChange={e => setRatingComment(e.target.value)}
                rows={3}
                maxLength={300}
              />
            </div>

            <div className="rating-actions-row">
              <button
                type="button"
                className="skip-rating-btn"
                onClick={() => setShowRatingModal(false)}
              >
                {isTamil ? 'பிறகு செய்' : 'Skip'}
              </button>
              <button
                type="button"
                className="submit-rating-btn"
                disabled={ratingSubmitting}
                onClick={handleRatingSubmit}
              >
                {ratingSubmitting ? (
                  isTamil ? 'பதிவாகிறது...' : 'Submitting...'
                ) : (
                  isTamil ? 'கருத்தை சமர்ப்பிக்க' : 'Submit Review'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-Ride Realtime Chat Modal */}
      {showChatModal && currentRide.id && user?.id && (
        <InRideChatModal
          isOpen={showChatModal}
          rideId={currentRide.id}
          otherPersonName={currentRide.driver_name || 'Driver'}
          otherPersonPhone={currentRide.driver_phone || undefined}
          rideStatus={currentRide.status}
          onClose={() => setShowChatModal(false)}
        />
      )}
    </div>
  );
};
