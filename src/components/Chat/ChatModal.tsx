import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Send,
  Zap,
  MapPin,
  LocateFixed,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Mic,
  MicOff,
  RotateCcw,
  CheckCircle2,
  Navigation,
  ShoppingBag,
  Store as StoreIcon,
  Plus,
  Minus,
  Clock,
  Star,
  AlertCircle,
  Map as MapIcon,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { CatalogItem, Ride, Store } from '../../types';
import { CatalogService } from '../../services/catalogService';
import { GroceryCatalogService } from '../../services/groceryCatalogService';
import { useLocalPois } from '../../services/poiService';
import { RideService } from '../../services/rideService';
import { prefetchLiveLocation } from '../../utils/liveLocationCache';
import {
  AiDishMatch,
  AiHotelMatchGroup,
  AiLang,
  AiMultiStoreFeeSummary,
  AiResolvedPlace,
  AiRideProposal,
  analyzeUserMessage,
  autoResolveCurrentPickup,
  buildRideProposal,
  detectGpsPickup,
  detectMessageLanguage,
  fetchLiveMultiStoreSummary,
  getLiveGroupedCatalogForAi,
  getNearbyVillageSuggestions,
  normalizeVoiceAndTanglish,
  resolveNearbyPlaces,
  searchLiveDishes,
  shouldShowPlacePicker,
  toLocationPoint,
} from '../../services/quickoraAiService';
import { ZONE_RADIUS_KM } from '../../utils/serviceZone';
import { AiInlineMapPicker } from './AiInlineMapPicker';
import './ChatModal.css';

interface ChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectStore?: (store: Store) => void;
  onTrackRide?: () => void;
  openAuthModal?: () => void;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  hint?: string;
  timestamp: string;
  kind?:
    | 'welcome'
    | 'text'
    | 'place_picker'
    | 'ride_quote'
    | 'ride_booked'
    | 'dish_results'
    | 'store_list'
    | 'multi_store_info';
  pickerTarget?: 'pickup' | 'drop';
  pickerMode?: 'villages' | 'search_results';
  placeOptions?: AiResolvedPlace[];
  showLocationButtons?: boolean;
  rideProposal?: AiRideProposal;
  bookedRide?: Ride;
  dishMatches?: AiDishMatch[];
  hotelGroups?: AiHotelMatchGroup[];
  groceryMatches?: AiDishMatch[];
  dishQuery?: string;
  suggestedDishChips?: string[];
  storesList?: Store[];
  multiStoreSummary?: AiMultiStoreFeeSummary;
}

declare global {
  interface Window {
    webkitSpeechRecognition?: any;
    SpeechRecognition?: any;
  }
}

function nowLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function pickCopy(lang: AiLang, copy: { tanglish: string; ta: string; en: string }): string {
  return copy[lang];
}

/**
 * Premium 3D-Styled Composite Emblem for "Book Cab or Auto"
 * Uses Quickora's studio 3D Auto + Cab renders layered in a softly lit glass plinth.
 */
const PremiumRideEmblem: React.FC = () => (
  <span className="qai-premium-emblem ride" aria-hidden="true">
    <span className="qai-emblem-glow ride" />
    <img src="/assets/3d/Cab.png" alt="" className="qai-emblem-cab" width={46} height={46} />
    <img src="/assets/3d/Auto.png" alt="" className="qai-emblem-auto" width={42} height={42} />
  </span>
);

/**
 * Premium 3D-Styled Illustrated Emblem for "Order Food or Grocery"
 * Bespoke multi-layered shaded gourmet cloche bowl + fresh produce kraft grocery bag.
 */
const PremiumFoodEmblem: React.FC = () => (
  <span className="qai-premium-emblem food" aria-hidden="true">
    <span className="qai-emblem-glow food" />
    <svg viewBox="0 0 64 64" width="54" height="54" fill="none" className="qai-emblem-svg">
      <defs>
        <linearGradient id="qaiBagFront" x1="12" y1="14" x2="36" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F5C07A" />
          <stop offset="100%" stopColor="#D68B3C" />
        </linearGradient>
        <linearGradient id="qaiBagSide" x1="8" y1="18" x2="17" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C97D32" />
          <stop offset="100%" stopColor="#9E5A1B" />
        </linearGradient>
        <radialGradient id="qaiBowlDome" cx="35%" cy="28%" r="70%">
          <stop offset="0%" stopColor="#FF7A59" />
          <stop offset="65%" stopColor="#D9381E" />
          <stop offset="100%" stopColor="#9A1B0E" />
        </radialGradient>
        <linearGradient id="qaiBowlBase" x1="22" y1="44" x2="58" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#E4D7CE" />
        </linearGradient>
        <filter id="qaiSoftDrop" x="-10%" y="-10%" width="125%" height="130%">
          <feDropShadow dx="0" dy="3" stdDeviation="2.4" floodColor="#5C2D0C" floodOpacity="0.22" />
        </filter>
      </defs>

      {/* Ambient floor shadow */}
      <ellipse cx="32" cy="56" rx="22" ry="4.2" fill="#8C4A19" fillOpacity="0.16" />

      {/* Grocery Kraft Bag (Back-Left) with Fresh Greens & Baguette */}
      <g filter="url(#qaiSoftDrop)">
        {/* Fresh leafy greens peeking out */}
        <path d="M16 20 C13 11, 21 9, 23 18 Z" fill="#22C55E" />
        <path d="M22 19 C23 10, 31 11, 28 20 Z" fill="#16A34A" />
        <circle cx="29" cy="18" r="4.2" fill="#EF4444" />
        <circle cx="28" cy="16.8" r="1.2" fill="#FCA5A5" />
        {/* Bag body */}
        <path d="M11 21 L16 18 L16 50 L11 47 Z" fill="url(#qaiBagSide)" />
        <rect x="15" y="18" width="21" height="32" rx="3.5" fill="url(#qaiBagFront)" />
        {/* Folded cuff */}
        <path d="M15 18 H36 V23.5 H15 Z" fill="#E39D50" />
        {/* Quickora badge mark on bag */}
        <circle cx="25.5" cy="34" r="5" fill="#FFFFFF" fillOpacity="0.88" />
        <path d="M26.2 31 L23.5 34.4 H25.7 L24.9 37.3 L27.8 33.7 H25.6 Z" fill="#9E00B5" />
      </g>

      {/* Steaming Gourmet Food Dome & Bowl (Front-Right) */}
      <g filter="url(#qaiSoftDrop)">
        {/* Subtle steam */}
        <path d="M39 24 C38 21, 41 20, 40 17" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
        <path d="M45 23 C44 20, 47 19, 46 16" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
        {/* Cloche knob */}
        <circle cx="42" cy="27.5" r="2.6" fill="#FBBF24" />
        {/* Glossy cloche dome */}
        <path d="M26 44 C26 33.5, 33.2 28.5, 42 28.5 C50.8 28.5, 58 33.5, 58 44 Z" fill="url(#qaiBowlDome)" />
        {/* Specular highlight */}
        <path d="M31.5 38 C32.5 33.5, 36.2 31.2, 40.5 31" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" opacity="0.55" />
        {/* Rim & plate base */}
        <rect x="23" y="43.5" width="38" height="4.8" rx="2.4" fill="url(#qaiBowlBase)" />
        <path d="M28 48.3 H56 L53 52.5 C52.4 53.3, 51.4 53.8, 50.4 53.8 H33.6 C32.6 53.8, 31.6 53.3, 31 52.5 Z" fill="#EADCD2" />
      </g>
    </svg>
  </span>
);

export const ChatModal: React.FC<ChatModalProps> = ({
  isOpen,
  onClose,
  onSelectStore,
  onTrackRide,
  openAuthModal,
  initialPrompt,
  onConsumeInitialPrompt,
}) => {
  const { user } = useAuth();
  const {
    items: cartItems,
    stores: cartStores,
    addItem,
    updateQuantity,
    totalItems,
    total: cartTotal,
    setIsOpen: setCartOpen,
    deliveryLocation,
    hasConfirmedAddress,
    setIsLocationModalOpen,
  } = useCart();

  const pois = useLocalPois();

  // Starts in Tanglish; automatically mirrors whatever language (Tanglish / Tamil / English) the user types or speaks!
  const [aiLang, setAiLang] = useState<AiLang>('tanglish');
  // Voice recognizer locale: 'ta-IN' understands Tamil & Tanglish speech natively; 'en-IN' for English/Tanglish
  const [voiceLocale, setVoiceLocale] = useState<'ta-IN' | 'en-IN'>('ta-IN');

  const [liveStores, setLiveStores] = useState<Store[]>([]);
  const [liveItems, setLiveItems] = useState<CatalogItem[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);

  const [awaitingField, setAwaitingField] = useState<'pickup' | 'drop' | 'dish' | null>(null);
  const [ridePickup, setRidePickup] = useState<AiResolvedPlace | null>(null);
  const [rideDrop, setRideDrop] = useState<AiResolvedPlace | null>(null);
  const [preferredVehicleId, setPreferredVehicleId] = useState<string | null>(null);

  // Inline Quickora Map Pin Picker target ('pickup' | 'drop' | null)
  const [mapPickerTarget, setMapPickerTarget] = useState<'pickup' | 'drop' | null>(null);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [bookingMessageId, setBookingMessageId] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [expandedHotels, setExpandedHotels] = useState<Set<string>>(() => new Set());

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const handleSendRef = useRef<(rawText: string) => void>(() => {});
  const consumedPromptRef = useRef<string | null>(null);
  const lastUserIdRef = useRef<string | undefined>(user?.id);

  // Clean user session isolation: reset chat/ride draft whenever signed-in user changes
  useEffect(() => {
    if (lastUserIdRef.current !== user?.id) {
      lastUserIdRef.current = user?.id;
      consumedPromptRef.current = null;
      setAwaitingField(null);
      setRidePickup(null);
      setRideDrop(null);
      setPreferredVehicleId(null);
      setMapPickerTarget(null);
      setExpandedHotels(new Set());
      setMessages([]);
    }
  }, [user?.id]);

  const speechSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }, []);

  const firstName = user?.name?.trim().split(' ')[0] || '';

  const createWelcomeMessage = (lang: AiLang): AiChatMessage => ({
    id: uid('welcome'),
    role: 'assistant',
    kind: 'welcome',
    text: pickCopy(lang, {
      tanglish: 'Enna help venum?',
      ta: 'என்ன உதவி வேண்டும்?',
      en: 'How can I help today?',
    }),
    timestamp: nowLabel(),
  });

  useEffect(() => {
    if (!isOpen) return;

    if (messages.length === 0) {
      setMessages([createWelcomeMessage(aiLang)]);
    }

    if (!catalogLoaded) {
      Promise.all([
        CatalogService.fetchLiveStores(),
        CatalogService.fetchLiveItems(),
        GroceryCatalogService.fetchUnifiedCatalog(false).catch(() => null),
        prefetchLiveLocation(pois).catch(() => null),
      ])
        .then(([storesData, itemsData]) => {
          setLiveStores(storesData);
          setLiveItems(itemsData);
          setCatalogLoaded(true);
        })
        .catch(() => setCatalogLoaded(true));
    } else {
      void prefetchLiveLocation(pois).catch(() => null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isThinking, isOpen]);

  useEffect(() => {
    if (!isOpen && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      setIsListening(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      consumedPromptRef.current = null;
      return;
    }
    const cleanPrompt = initialPrompt?.trim();
    if (!cleanPrompt || consumedPromptRef.current === cleanPrompt) return;

    consumedPromptRef.current = cleanPrompt;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      handleSendRef.current(cleanPrompt);
      onConsumeInitialPrompt?.();
    }, 50);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, initialPrompt, onConsumeInitialPrompt]);

  if (!isOpen) return null;

  const appendMessages = (...newMsgs: AiChatMessage[]) => {
    setMessages((prev) => [...prev, ...newMsgs]);
  };

  const handleReset = () => {
    setAwaitingField(null);
    setRidePickup(null);
    setRideDrop(null);
    setPreferredVehicleId(null);
    setMapPickerTarget(null);
    setInputText('');
    setIsThinking(false);
    setMessages([createWelcomeMessage(aiLang)]);
  };

  const getSuggestedLiveDishNames = (itemsPool: CatalogItem[]): string[] => {
    const unique: string[] = [];
    for (const it of itemsPool) {
      const clean = it.name.trim();
      if (clean && !unique.includes(clean)) unique.push(clean);
      if (unique.length >= 5) break;
    }
    return unique;
  };

  const voiceTypeHint = (lang: AiLang) =>
    pickCopy(lang, {
      tanglish: 'Type illa voice-layum sollalam',
      ta: 'டைப் அல்லது வாய்ஸ் மூலமும் சொல்லலாம்',
      en: 'Or type / use voice below',
    });

  const promptForPickup = (lang: AiLang = aiLang, customReply?: string) => {
    const nearby = getNearbyVillageSuggestions(pois, rideDrop?.name, 4);
    setAwaitingField('pickup');
    appendMessages({
      id: uid('ask_pickup'),
      role: 'assistant',
      kind: 'place_picker',
      pickerTarget: 'pickup',
      pickerMode: 'villages',
      showLocationButtons: true,
      placeOptions: nearby,
      text:
        customReply ||
        pickCopy(lang, {
          tanglish: 'Enga pick pannanum?',
          ta: 'எங்க பிக்கப் பண்ணணும்?',
          en: 'Where should we pick you up?',
        }),
      hint: voiceTypeHint(lang),
      timestamp: nowLabel(),
    });
  };

  const promptForDrop = (pickupPlace: AiResolvedPlace, lang: AiLang = aiLang, customReply?: string) => {
    const nearby = getNearbyVillageSuggestions(pois, pickupPlace.name, 4);
    setAwaitingField('drop');
    appendMessages({
      id: uid('ask_drop'),
      role: 'assistant',
      kind: 'place_picker',
      pickerTarget: 'drop',
      pickerMode: 'villages',
      showLocationButtons: true,
      placeOptions: nearby,
      text:
        customReply ||
        pickCopy(lang, {
          tanglish: 'Enga poganum?',
          ta: 'எங்கே போகணும்?',
          en: 'Where are you heading?',
        }),
      hint: voiceTypeHint(lang),
      timestamp: nowLabel(),
    });
  };

  const finalizeRideProposal = async (
    pickup: AiResolvedPlace,
    drop: AiResolvedPlace,
    lang: AiLang = aiLang,
    vehicleHint?: string | null
  ) => {
    if (!pickup.inZone) {
      promptForPickup(
        lang,
        pickCopy(lang, {
          tanglish: `${pickup.name} ${ZONE_RADIUS_KM} km zone-ku veliya irukku. Nearby pickup select pannunga:`,
          ta: `${pickup.name} ${ZONE_RADIUS_KM} கி.மீ எல்லைக்கு வெளியே உள்ளது. உள்ளூர் பிக்கப் தேர்வு செய்:`,
          en: `${pickup.name} is outside our ${ZONE_RADIUS_KM} km pickup zone. Choose a nearby pickup:`,
        })
      );
      return;
    }

    setIsThinking(true);
    try {
      const proposal = await buildRideProposal(pickup, drop, vehicleHint || preferredVehicleId);
      const selectedQuote =
        proposal.quotes.find((q) => q.vehicle.id === proposal.selectedVehicleId && q.allowed) ||
        proposal.quotes.find((q) => q.allowed);
      setRidePickup(pickup);
      setRideDrop(drop);
      setAwaitingField(null);
      appendMessages({
        id: uid('ride_quote'),
        role: 'assistant',
        kind: 'ride_quote',
        rideProposal: proposal,
        text: selectedQuote
          ? pickCopy(lang, {
              tanglish: `${pickup.name} → ${drop.name} (${proposal.distanceKm} km) · ${selectedQuote.vehicle.name} ₹${selectedQuote.fare}. Confirm pannava?`,
              ta: `${pickup.name} → ${drop.name} (${proposal.distanceKm} கி.மீ) · ${selectedQuote.vehicle.nameTa} ₹${selectedQuote.fare}. புக் செய்யவா?`,
              en: `${pickup.name} → ${drop.name} (${proposal.distanceKm} km) · ${selectedQuote.vehicle.name} ₹${selectedQuote.fare}. Confirm booking?`,
            })
          : pickCopy(lang, {
              tanglish: `${pickup.name} → ${drop.name} · ${proposal.distanceKm} km (~${proposal.durationMin} min)`,
              ta: `${pickup.name} → ${drop.name} · ${proposal.distanceKm} கி.மீ (~${proposal.durationMin} நிமிடம்)`,
              en: `${pickup.name} → ${drop.name} · ${proposal.distanceKm} km (~${proposal.durationMin} min)`,
            }),
        timestamp: nowLabel(),
      });
    } finally {
      setIsThinking(false);
    }
  };

  const handleSelectPlaceOption = async (place: AiResolvedPlace, target: 'pickup' | 'drop', lang: AiLang = aiLang) => {
    appendMessages({
      id: uid('user_pick'),
      role: 'user',
      text: `${target === 'pickup' ? 'Pickup' : 'Drop'}: ${place.name}`,
      timestamp: nowLabel(),
    });

    if (target === 'pickup') {
      if (!place.inZone) {
        promptForPickup(
          lang,
          pickCopy(lang, {
            tanglish: `${place.name} ${ZONE_RADIUS_KM} km zone-ku veliya irukku. Vera pickup select pannunga:`,
            ta: `${place.name} ${ZONE_RADIUS_KM} கி.மீ எல்லைக்கு வெளியே உள்ளது. வேறு பிக்கப் தேர்வு செய்:`,
            en: `${place.name} is outside the ${ZONE_RADIUS_KM} km zone. Pick another spot:`,
          })
        );
        return;
      }
      setRidePickup(place);
      if (rideDrop) await finalizeRideProposal(place, rideDrop, lang, preferredVehicleId);
      else promptForDrop(place, lang);
    } else {
      setRideDrop(place);
      if (ridePickup) {
        await finalizeRideProposal(ridePickup, place, lang, preferredVehicleId);
      } else {
        setIsThinking(true);
        const autoPickup = await autoResolveCurrentPickup(pois, deliveryLocation);
        setIsThinking(false);
        await finalizeRideProposal(autoPickup, place, lang, preferredVehicleId);
      }
    }
  };

  const handleGpsLocation = async (target: 'pickup' | 'drop', lang: AiLang = aiLang) => {
    setIsLocatingGps(true);
    try {
      const gpsPlace = await detectGpsPickup(pois);
      if (target === 'pickup' && !gpsPlace.inZone) {
        promptForPickup(
          lang,
          pickCopy(lang, {
            tanglish: `Unga GPS (${gpsPlace.distanceFromZoneKm} km) zone-ku veliya irukku. Map-la select pannunga:`,
            ta: `உங்கள் GPS (${gpsPlace.distanceFromZoneKm} கி.மீ) எல்லைக்கு வெளியே உள்ளது. மேப்பில் தேர்வு செய்:`,
            en: `Your GPS (${gpsPlace.distanceFromZoneKm} km) is outside the ${ZONE_RADIUS_KM} km zone. Select on map:`,
          })
        );
        return;
      }

      if (
        target === 'drop' &&
        ridePickup &&
        Math.abs(ridePickup.lat - gpsPlace.lat) < 0.0008 &&
        Math.abs(ridePickup.lng - gpsPlace.lng) < 0.0008
      ) {
        promptForDrop(
          ridePickup,
          lang,
          pickCopy(lang, {
            tanglish: 'Pickup & Drop ore spot-aa irukka koodadhu. Vera drop sollunga:',
            ta: 'பிக்கப் & டிராப் ஒரே இடமாக இருக்கக்கூடாது. வேறு டிராப் சொல்லுங்கள்:',
            en: 'Drop cannot be the same as Pickup. Choose a different destination:',
          })
        );
        return;
      }

      appendMessages({
        id: uid('user_gps'),
        role: 'user',
        text: `GPS ${target === 'pickup' ? 'Pickup' : 'Drop'}: ${gpsPlace.name}`,
        timestamp: nowLabel(),
      });

      if (target === 'pickup') {
        setRidePickup(gpsPlace);
        if (rideDrop) await finalizeRideProposal(gpsPlace, rideDrop, lang, preferredVehicleId);
        else promptForDrop(gpsPlace, lang);
      } else {
        setRideDrop(gpsPlace);
        if (ridePickup) await finalizeRideProposal(ridePickup, gpsPlace, lang, preferredVehicleId);
        else promptForPickup(lang);
      }
    } catch {
      if (target === 'drop' && ridePickup) {
        promptForDrop(
          ridePickup,
          lang,
          pickCopy(lang, {
            tanglish: 'GPS off-la irukku. Map-la select pannunga illa type pannunga:',
            ta: 'GPS கிடைக்கவில்லை. மேப்பில் தேர்வு செய் அல்லது டைப் செய்:',
            en: 'GPS unavailable. Select on map or type your destination:',
          })
        );
      } else {
        promptForPickup(
          lang,
          pickCopy(lang, {
            tanglish: 'GPS off-la irukku. Map-la select pannunga illa type pannunga:',
            ta: 'GPS கிடைக்கவில்லை. மேப்பில் தேர்வு செய் அல்லது டைப் செய்:',
            en: 'GPS unavailable. Select on map or type your pickup:',
          })
        );
      }
    } finally {
      setIsLocatingGps(false);
    }
  };

  const handleSelectVehicleInMessage = (msgId: string, vehicleId: string) => {
    setPreferredVehicleId(vehicleId);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.rideProposal
          ? { ...m, rideProposal: { ...m.rideProposal, selectedVehicleId: vehicleId } }
          : m
      )
    );
  };

  const handleBookRideFromCard = async (msgId: string, proposal: AiRideProposal) => {
    if (!user?.id) {
      openAuthModal?.();
      return;
    }

    const chosenQuote =
      proposal.quotes.find((q) => q.vehicle.id === proposal.selectedVehicleId && q.allowed) ||
      proposal.quotes.find((q) => q.allowed);
    if (!chosenQuote) return;

    setBookingMessageId(msgId);
    try {
      const ride = await RideService.createRide({
        userId: user.id,
        vehicleId: chosenQuote.vehicle.id,
        pickup: toLocationPoint(proposal.pickup),
        drop: toLocationPoint(proposal.drop),
        distanceKm: proposal.distanceKm,
        fare: chosenQuote.fare,
        senderPhone: user.phone || undefined,
        details: 'Booked via Quickora Assistant',
      });

      setRidePickup(null);
      setRideDrop(null);
      setAwaitingField(null);

      appendMessages({
        id: uid('ride_booked'),
        role: 'assistant',
        kind: 'ride_booked',
        bookedRide: ride,
        text: pickCopy(aiLang, {
          tanglish: `${chosenQuote.vehicle.name} confirm aayiduchu! Driver-ah thedurom.`,
          ta: `${chosenQuote.vehicle.nameTa} புக் ஆகிவிட்டது! டிரைவரைத் தேடுகிறோம்.`,
          en: `${chosenQuote.vehicle.name} confirmed! Finding your driver.`,
        }),
        timestamp: nowLabel(),
      });
    } catch (err: any) {
      appendMessages({
        id: uid('ride_err'),
        role: 'assistant',
        kind: 'text',
        text:
          err?.message ||
          pickCopy(aiLang, {
            tanglish: 'Ride book aagala. Thirumba try pannunga.',
            ta: 'ரைடு புக் ஆகவில்லை. மீண்டும் முயற்சிக்கவும்.',
            en: 'Could not book right now. Please try again.',
          }),
        timestamp: nowLabel(),
      });
    } finally {
      setBookingMessageId(null);
    }
  };

  const showMultiStorePricing = async (lang: AiLang = aiLang) => {
    setIsThinking(true);
    try {
      const summary = await fetchLiveMultiStoreSummary();
      appendMessages({
        id: uid('ms_info'),
        role: 'assistant',
        kind: 'multi_store_info',
        multiStoreSummary: summary,
        text: pickCopy(lang, {
          tanglish: `Ore delivery-la ${summary.maxStores} stores varaikkum (+₹${summary.extraStopFee}/extra store):`,
          ta: `ஒரே டெலிவரியில் ${summary.maxStores} கடைகள் வரை (+₹${summary.extraStopFee}/கூடுதல் கடை):`,
          en: `Up to ${summary.maxStores} nearby stores in one delivery (+₹${summary.extraStopFee}/extra stop):`,
        }),
        timestamp: nowLabel(),
      });
    } finally {
      setIsThinking(false);
    }
  };

  const runLiveFoodSearch = async (
    query: string,
    lang: AiLang = aiLang,
    customIntro?: string,
    domainHint?: 'food' | 'grocery'
  ) => {
    setIsThinking(true);
    try {
      const {
        matches,
        hotelGroups,
        groceryMatches,
        liveStores: freshStores,
        liveItems: freshItems,
        cleanedQuery,
        isRelatedFallback,
      } = await searchLiveDishes(query, liveStores, liveItems, domainHint);
      if (freshStores.length > 0) setLiveStores(freshStores);
      if (freshItems.length > 0) setLiveItems(freshItems);
      setCatalogLoaded(true);

      // Never trap future messages in awaitingField === 'dish'
      setAwaitingField(null);

      const displayQuery = cleanedQuery || query;

      if ((hotelGroups.length > 0 || groceryMatches.length > 0 || matches.length > 0) && !isRelatedFallback) {
        const uniqueHotels = hotelGroups.length || new Set(matches.map((m) => m.store.name)).size;
        appendMessages({
          id: uid('dishes'),
          role: 'assistant',
          kind: 'dish_results',
          dishMatches: matches,
          hotelGroups,
          groceryMatches,
          dishQuery: displayQuery,
          text:
            customIntro ||
            pickCopy(lang, {
              tanglish: `"${displayQuery}" — ${uniqueHotels > 0 ? `${uniqueHotels} open ${uniqueHotels === 1 ? 'hotel' : 'hotels'}` : 'matching items'} idho:`,
              ta: `"${displayQuery}" — பொருந்தும் ${uniqueHotels > 0 ? 'ஹோட்டல்கள் & மளிகை' : 'பொருட்கள்'} இதோ:`,
              en: `Results for "${displayQuery}" (hotels grouped + matching groceries below):`,
            }),
          timestamp: nowLabel(),
        });
      } else if (hotelGroups.length > 0 || groceryMatches.length > 0 || matches.length > 0) {
        appendMessages({
          id: uid('dishes_related'),
          role: 'assistant',
          kind: 'dish_results',
          dishMatches: matches,
          hotelGroups,
          groceryMatches,
          dishQuery: displayQuery,
          text: pickCopy(lang, {
            tanglish: `"${displayQuery}" ippo menu-la illa — open hotels & matching groceries keela paaru:`,
            ta: `"${displayQuery}" தற்போது இல்லை — திறந்த ஹோட்டல்கள் & மளிகை பொருட்கள் இதோ:`,
            en: `"${displayQuery}" isn't on today's menu — browse open kitchens & groceries below:`,
          }),
          timestamp: nowLabel(),
        });
      } else {
        const suggested = getSuggestedLiveDishNames(freshItems);
        appendMessages({
          id: uid('dishes_empty'),
          role: 'assistant',
          kind: 'dish_results',
          dishMatches: [],
          dishQuery: displayQuery,
          suggestedDishChips: suggested,
          text:
            freshItems.length === 0
              ? pickCopy(lang, {
                  tanglish: 'Ippo open stores menu edhuvum illa.',
                  ta: 'தற்போது திறந்த கடைகள் எதுவும் இல்லை.',
                  en: 'No active store menus right now.',
                })
              : pickCopy(lang, {
                  tanglish: `"${displayQuery}" ippo illa. Live items keela paaru:`,
                  ta: `"${displayQuery}" தற்போது இல்லை. கிடைக்கும் உணவுகள்:`,
                  en: `"${displayQuery}" isn't available right now. Live items:`,
                }),
          timestamp: nowLabel(),
        });
      }
    } finally {
      setIsThinking(false);
    }
  };

  const showOpenHotels = async (lang: AiLang = aiLang) => {
    setIsThinking(true);
    try {
      const stores = liveStores.length > 0 ? liveStores : await CatalogService.fetchLiveStores();
      setLiveStores(stores);
      setCatalogLoaded(true);
      appendMessages({
        id: uid('stores_live'),
        role: 'assistant',
        kind: 'store_list',
        storesList: stores.slice(0, 6),
        text:
          stores.length > 0
            ? pickCopy(lang, {
                tanglish: `${stores.length} open ${stores.length === 1 ? 'store' : 'stores'} ippo live:`,
                ta: `தற்போது திறந்துள்ள ${stores.length} கடைகள்:`,
                en: `${stores.length} open ${stores.length === 1 ? 'store' : 'stores'} right now:`,
              })
            : pickCopy(lang, {
                tanglish: 'Ippo endha kadaiyum open-la illa.',
                ta: 'தற்போது திறந்த கடைகள் இல்லை.',
                en: 'No stores are open right now.',
              }),
        timestamp: nowLabel(),
      });
    } finally {
      setIsThinking(false);
    }
  };

  const handlePlaceResolution = async (
    query: string,
    target: 'pickup' | 'drop',
    lang: AiLang = aiLang,
    vehicleHint?: string | null
  ) => {
    const candidates = await resolveNearbyPlaces(query, pois);
    if (candidates.length === 0) {
      const nearby = getNearbyVillageSuggestions(pois, target === 'drop' ? ridePickup?.name : rideDrop?.name, 4);
      setAwaitingField(target);
      appendMessages({
        id: uid('place_not_found'),
        role: 'assistant',
        kind: 'place_picker',
        pickerTarget: target,
        pickerMode: 'villages',
        showLocationButtons: true,
        placeOptions: nearby,
        text: pickCopy(lang, {
          tanglish: `"${query}" kidaikkala. Map-la select pannunga:`,
          ta: `"${query}" கிடைக்கவில்லை. மேப்பில் தேர்வு செய்:`,
          en: `Couldn't find "${query}". Pick it on the map:`,
        }),
        timestamp: nowLabel(),
      });
      return;
    }

    const top = candidates[0];
    const needsDisambiguation = shouldShowPlacePicker(query, candidates);

    if (!needsDisambiguation) {
      if (target === 'pickup') {
        if (!top.inZone) {
          promptForPickup(
            lang,
            pickCopy(lang, {
              tanglish: `${top.name} (${top.distanceFromZoneKm} km) ${ZONE_RADIUS_KM} km zone-ku veliya irukku. Vera pickup select pannunga:`,
              ta: `${top.name} (${top.distanceFromZoneKm} கி.மீ) எல்லைக்கு வெளியே உள்ளது. வேறு பிக்கப் தேர்வு செய்:`,
              en: `${top.name} (${top.distanceFromZoneKm} km) is outside the ${ZONE_RADIUS_KM} km pickup zone. Choose nearby:`,
            })
          );
          return;
        }
        setRidePickup(top);
        if (rideDrop) await finalizeRideProposal(top, rideDrop, lang, vehicleHint);
        else promptForDrop(top, lang);
      } else {
        setRideDrop(top);
        if (ridePickup) {
          await finalizeRideProposal(ridePickup, top, lang, vehicleHint);
        } else {
          // 2-Step Magic: Auto-detect user's current pickup (GPS -> Saved Address -> Puliyampatti Hub)
          // and immediately calculate fare to confirm!
          setIsThinking(true);
          const autoPickup = await autoResolveCurrentPickup(pois, deliveryLocation);
          setIsThinking(false);
          await finalizeRideProposal(autoPickup, top, lang, vehicleHint);
        }
      }
      return;
    }

    setAwaitingField(target);
    appendMessages({
      id: uid('disambig'),
      role: 'assistant',
      kind: 'place_picker',
      pickerTarget: target,
      pickerMode: 'search_results',
      showLocationButtons: false,
      placeOptions: candidates,
      text: pickCopy(lang, {
        tanglish: `"${query}" — correct spot select pannunga:`,
        ta: `"${query}" — சரியான இடத்தைத் தேர்வு செய்:`,
        en: `Pick the exact spot for "${query}":`,
      }),
      timestamp: nowLabel(),
    });
  };

  const handleSend = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || isThinking) return;

    // Auto-detect & mirror the user's exact language (Tanglish / Tamil / English) on every turn!
    const detectedLang = detectMessageLanguage(clean, aiLang);
    if (detectedLang !== aiLang) {
      setAiLang(detectedLang);
    }

    setInputText('');
    appendMessages({
      id: uid('user'),
      role: 'user',
      text: clean,
      timestamp: nowLabel(),
    });

    setIsThinking(true);
    try {
      const history = messages
        .filter((m) => m.text)
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text }));

      const ai = await analyzeUserMessage({
        message: clean,
        lang: detectedLang,
        awaitingField,
        currentPickup: ridePickup?.name,
        currentDrop: rideDrop?.name,
        pois,
        liveStores,
        liveItems,
        history,
      });

      if (ai.vehicleHint) setPreferredVehicleId(ai.vehicleHint);

      // Ride cancellation request ("cancel my ride", "cancel ride")
      if (ai.intent === 'cancel_ride') {
        setRidePickup(null);
        setRideDrop(null);
        setAwaitingField(null);
        const activeRide = user?.id ? await RideService.getActiveRide(user.id).catch(() => null) : null;
        setIsThinking(false);
        if (activeRide) {
          appendMessages({
            id: uid('cancel_active_ride'),
            role: 'assistant',
            kind: 'ride_booked',
            bookedRide: activeRide,
            text: pickCopy(detectedLang, {
              tanglish: `Unga active ride #${activeRide.id.slice(0, 8)} live-aa irukku. Live tracker-la "Cancel Ride" tap panni reason select pannunga:`,
              ta: `உங்கள் செயலில் உள்ள ரைடு #${activeRide.id.slice(0, 8)} நேரலையில் உள்ளது. டிராக்கரில் சென்று ரத்து செய்யவும்:`,
              en: `Your active ride #${activeRide.id.slice(0, 8)} is currently live. Open the live tracker below to cancel it cleanly:`,
            }),
            timestamp: nowLabel(),
          });
        } else {
          appendMessages({
            id: uid('cancel_draft_ride'),
            role: 'assistant',
            kind: 'text',
            text: pickCopy(detectedLang, {
              tanglish: 'Ride quote cancel panniyachu. Vera route illa food order venuma?',
              ta: 'ரைடு கோரிக்கை ரத்து செய்யப்பட்டது. வேறு இடம் அல்லது உணவு வேண்டுமா?',
              en: 'Ride quote cancelled. Let me know if you want a different route or food/grocery order.',
            }),
            timestamp: nowLabel(),
          });
        }
        return;
      }

      // Instant voice/text Ride Confirmation ("ok", "confirm", "book pannu", "சரி")
      if (ai.intent === 'confirm_ride') {
        const latestQuoteMsg = [...messages].reverse().find((m) => m.kind === 'ride_quote' && m.rideProposal);
        if (latestQuoteMsg && latestQuoteMsg.rideProposal) {
          setIsThinking(false);
          await handleBookRideFromCard(latestQuoteMsg.id, latestQuoteMsg.rideProposal);
          return;
        }
      }

      if (ai.intent === 'multi_store_info') {
        setIsThinking(false);
        await showMultiStorePricing(detectedLang);
        return;
      }

      if (ai.useGpsPickup) {
        setIsThinking(false);
        await handleGpsLocation(awaitingField === 'drop' ? 'drop' : 'pickup', detectedLang);
        return;
      }

      // Single-message route ("Puliyampatti to Annur")
      if (ai.pickupQuery && ai.dropQuery) {
        const [pickupMatches, dropMatches] = await Promise.all([
          resolveNearbyPlaces(ai.pickupQuery, pois),
          resolveNearbyPlaces(ai.dropQuery, pois),
        ]);

        const bestPickup = pickupMatches[0];
        const bestDrop = dropMatches[0];

        if (bestPickup && bestDrop) {
          if (shouldShowPlacePicker(ai.dropQuery, dropMatches)) {
            setRidePickup(bestPickup);
            setAwaitingField('drop');
            setIsThinking(false);
            appendMessages({
              id: uid('route_drop_disambig'),
              role: 'assistant',
              kind: 'place_picker',
              pickerTarget: 'drop',
              pickerMode: 'search_results',
              showLocationButtons: false,
              placeOptions: dropMatches,
              text: pickCopy(detectedLang, {
                tanglish: `${ai.dropQuery} — correct drop select pannunga:`,
                ta: `${ai.dropQuery} — சரியான டிராப் இடத்தைத் தேர்வு செய்:`,
                en: `Pick the exact drop for "${ai.dropQuery}":`,
              }),
              timestamp: nowLabel(),
            });
            return;
          }
          setIsThinking(false);
          await finalizeRideProposal(bestPickup, bestDrop, detectedLang, ai.vehicleHint);
          return;
        }
        if (bestPickup && !bestDrop) {
          setRidePickup(bestPickup);
          setIsThinking(false);
          promptForDrop(
            bestPickup,
            detectedLang,
            pickCopy(detectedLang, {
              tanglish: `"${ai.dropQuery}" kidaikkala. Enga poganum?`,
              ta: `"${ai.dropQuery}" கிடைக்கவில்லை. எங்கே போகணும்?`,
              en: `Couldn't find "${ai.dropQuery}". Where are you heading?`,
            })
          );
          return;
        }
        if (!bestPickup && bestDrop) {
          setRideDrop(bestDrop);
          const autoPickup = await autoResolveCurrentPickup(pois, deliveryLocation);
          setIsThinking(false);
          await finalizeRideProposal(autoPickup, bestDrop, detectedLang, ai.vehicleHint);
          return;
        }
      }

      if (ai.intent === 'set_pickup' && ai.pickupQuery) {
        setIsThinking(false);
        await handlePlaceResolution(ai.pickupQuery, 'pickup', detectedLang, ai.vehicleHint);
        return;
      }

      if (ai.intent === 'set_drop' && ai.dropQuery) {
        setIsThinking(false);
        await handlePlaceResolution(ai.dropQuery, 'drop', detectedLang, ai.vehicleHint);
        return;
      }

      if (ai.intent === 'ride_booking') {
        setIsThinking(false);
        if (ridePickup && !rideDrop) promptForDrop(ridePickup, detectedLang);
        else handleStartRideFlow();
        return;
      }

      if (ai.intent === 'restaurant_list') {
        setIsThinking(false);
        await showOpenHotels(detectedLang);
        return;
      }

      if (ai.intent === 'food_search' || ai.intent === 'grocery_search') {
        const searchDomain = ai.intent === 'grocery_search' ? 'grocery' : ai.domainHint === 'grocery' ? 'grocery' : undefined;
        if (!ai.dishQuery) {
          setIsThinking(false);
          if (!hasConfirmedAddress) {
            setIsLocationModalOpen(true);
          }
          const suggested = getSuggestedLiveDishNames(liveItems);
          setAwaitingField(null);
          appendMessages({
            id: uid('ask_dish'),
            role: 'assistant',
            kind: 'dish_results',
            dishMatches: [],
            suggestedDishChips: suggested,
            text: pickCopy(detectedLang, {
              tanglish: searchDomain === 'grocery' ? 'Enna grocery / maligai venum?' : 'Enna food / grocery venum?',
              ta: searchDomain === 'grocery' ? 'என்ன மளிகைப் பொருட்கள் வேண்டும்?' : 'என்ன உணவு / மளிகை வேண்டும்?',
              en: searchDomain === 'grocery' ? 'Which grocery items would you like?' : 'What would you like to order?',
            }),
            hint: voiceTypeHint(detectedLang),
            timestamp: nowLabel(),
          });
          return;
        }
        setIsThinking(false);
        await runLiveFoodSearch(ai.dishQuery, detectedLang, undefined, searchDomain);
        return;
      }

      if (ai.intent === 'add_to_cart') {
        const requestedList =
          ai.orderItems && ai.orderItems.length > 0
            ? ai.orderItems
            : ai.dishQuery
            ? [{ query: ai.dishQuery, quantity: 1 }]
            : [];
        const searchDomain = ai.domainHint === 'grocery' ? 'grocery' : undefined;

        if (requestedList.length === 0) {
          setIsThinking(false);
          await handleStartFoodFlow();
          return;
        }

        const searchResults = await Promise.all(
          requestedList.map((req) => searchLiveDishes(req.query, liveStores, liveItems, searchDomain))
        );

        let latestStores = liveStores;
        let latestItems = liveItems;
        for (const res of searchResults) {
          if (res.liveStores.length > 0) latestStores = res.liveStores;
          if (res.liveItems.length > 0) latestItems = res.liveItems;
        }
        if (latestStores !== liveStores) setLiveStores(latestStores);
        if (latestItems !== liveItems) setLiveItems(latestItems);
        setCatalogLoaded(true);
        setIsThinking(false);

        const combinedMatches: AiDishMatch[] = [];
        const seenMatchIds = new Set<string>();
        const addedSummaries: string[] = [];

        for (let i = 0; i < requestedList.length; i++) {
          const req = requestedList[i];
          const res = searchResults[i];
          if (!res || res.matches.length === 0 || res.isRelatedFallback) continue;

          for (const m of res.matches.slice(0, 3)) {
            if (!seenMatchIds.has(m.item.id)) {
              seenMatchIds.add(m.item.id);
              combinedMatches.push(m);
            }
          }

          const topMatch = res.matches[0];
          const domainType: 'food' | 'grocery' =
            topMatch.store.category === 'grocery' ? 'grocery' : 'food';

          if (hasConfirmedAddress && topMatch.score >= 70) {
            addItem(
              topMatch.item,
              topMatch.store.name,
              domainType,
              {
                id: topMatch.store.id,
                name: topMatch.store.name,
                latitude: topMatch.store.latitude,
                longitude: topMatch.store.longitude,
                domain: domainType,
                address: topMatch.store.address,
                minOrder: topMatch.store.minOrder,
              },
              req.quantity
            );
            addedSummaries.push(
              `${req.quantity}x ${detectedLang === 'ta' && topMatch.item.nameTa ? topMatch.item.nameTa : topMatch.item.name}`
            );
          }
        }

        if (addedSummaries.length > 0) {
          appendMessages({
            id: uid('added_cart'),
            role: 'assistant',
            kind: 'dish_results',
            dishMatches: combinedMatches.slice(0, 6),
            dishQuery: requestedList.map((r) => r.query).join(', '),
            text: pickCopy(detectedLang, {
              tanglish: `${addedSummaries.join(' & ')} cart-la add panniyachu! Checkout pannalama?`,
              ta: `${addedSummaries.join(' & ')} கூடையில் சேர்க்கப்பட்டது!`,
              en: `Added ${addedSummaries.join(' and ')} to your cart!`,
            }),
            timestamp: nowLabel(),
          });
          return;
        }

        if (combinedMatches.length > 0) {
          if (!hasConfirmedAddress) {
            setIsLocationModalOpen(true);
          }
          const queryDisplay = requestedList.map((r) => r.query).join(', ');
          appendMessages({
            id: uid('add_pick'),
            role: 'assistant',
            kind: 'dish_results',
            dishMatches: combinedMatches.slice(0, 6),
            dishQuery: queryDisplay,
            text: pickCopy(detectedLang, {
              tanglish: `"${queryDisplay}" options idho — Add tap pannunga:`,
              ta: `"${queryDisplay}" இதோ — கூடையில் சேர்க்கவும்:`,
              en: `Here are live matches for "${queryDisplay}" — tap Add:`,
            }),
            timestamp: nowLabel(),
          });
          return;
        }

        await runLiveFoodSearch(requestedList[0].query, detectedLang, undefined, searchDomain);
        return;
      }

      if (ai.intent === 'view_cart' || ai.intent === 'checkout_order') {
        setIsThinking(false);
        if (totalItems === 0) {
          appendMessages({
            id: uid('cart_empty'),
            role: 'assistant',
            kind: 'text',
            text: pickCopy(detectedLang, {
              tanglish: 'Unga cart ippo empty-aa irukku. Food illa grocery search pannunga!',
              ta: 'உங்கள் கூடை காலியாக உள்ளது. உணவு அல்லது மளிகை தேடுங்கள்!',
              en: 'Your cart is currently empty. Ask me for biryani, dosa, rice, or groceries!',
            }),
            timestamp: nowLabel(),
          });
          return;
        }

        if (ai.intent === 'checkout_order') {
          onClose();
          setCartOpen(true);
          return;
        }

        appendMessages({
          id: uid('cart_view'),
          role: 'assistant',
          kind: 'text',
          text: pickCopy(detectedLang, {
            tanglish: `Unga cart-la ${totalItems} ${totalItems === 1 ? 'item' : 'items'} (₹${Math.round(cartTotal)}) irukku. Keela irukkara "Cart & Order" button tap pannunga.`,
            ta: `உங்கள் கூடையில் ${totalItems} பொருட்கள் (₹${Math.round(cartTotal)}) உள்ளன. கீழே உள்ள "கூடை & ஆர்டர்" பொத்தானைத் தட்டவும்.`,
            en: `You have ${totalItems} ${totalItems === 1 ? 'item' : 'items'} (₹${Math.round(cartTotal)}) in your cart. Tap "View Cart" below to checkout.`,
          }),
          timestamp: nowLabel(),
        });
        return;
      }

      if (ai.intent === 'landmark_info') {
        const candidates = ai.dropQuery
          ? await resolveNearbyPlaces(ai.dropQuery, pois)
          : getNearbyVillageSuggestions(pois, undefined, 6);
        setIsThinking(false);
        appendMessages({
          id: uid('landmark_res'),
          role: 'assistant',
          kind: 'place_picker',
          pickerTarget: 'drop',
          pickerMode: 'search_results',
          showLocationButtons: false,
          placeOptions: candidates,
          text: pickCopy(detectedLang, {
            tanglish: ai.dropQuery
              ? `"${ai.dropQuery}" — Punjai Puliyampatti 10 km area-la idho. Ride book panna tap pannunga:`
              : 'Punjai Puliyampatti 10 km zone villages & landmarks — ride book panna tap pannunga:',
            ta: ai.dropQuery
              ? `"${ai.dropQuery}" — அருகிலுள்ள இடங்கள் இதோ. ரைடு புக் செய்ய தட்டவும்:`
              : 'புஞ்சை புளியம்பட்டி 10 கி.மீ சுற்றளவு கிராமங்கள் — ரைடு புக் செய்ய தட்டவும்:',
            en: ai.dropQuery
              ? `Locations matching "${ai.dropQuery}" — tap any spot to quote a ride:`
              : 'Nearby villages & landmarks in our 10 km zone — tap any spot to book a ride:',
          }),
          timestamp: nowLabel(),
        });
        return;
      }

      if (ai.intent === 'order_status') {
        const activeOrd = user?.id ? await CatalogService.fetchActiveUserOrder(user.id).catch(() => null) : null;
        setIsThinking(false);
        if (!user?.id) {
          openAuthModal?.();
          appendMessages({
            id: uid('ord_auth'),
            role: 'assistant',
            kind: 'text',
            text: pickCopy(detectedLang, {
              tanglish: 'Unga live order status paarka first sign in pannunga.',
              ta: 'உங்கள் ஆர்டர் நிலையைப் பார்க்க முதலில் உள்நுழையவும்.',
              en: 'Please sign in to check your live order status.',
            }),
            timestamp: nowLabel(),
          });
          return;
        }
        appendMessages({
          id: uid('ord_stat'),
          role: 'assistant',
          kind: 'text',
          text: activeOrd
            ? pickCopy(detectedLang, {
                tanglish: `Unga order #${activeOrd.id.slice(0, 8)} ippo "${activeOrd.status}" stage-la irukku (Total: ₹${Math.round(Number(activeOrd.total || 0))}).`,
                ta: `உங்கள் ஆர்டர் #${activeOrd.id.slice(0, 8)} தற்போது "${activeOrd.status}" நிலையில் உள்ளது (மொத்தம்: ₹${Math.round(Number(activeOrd.total || 0))}).`,
                en: `Your order #${activeOrd.id.slice(0, 8)} is currently "${activeOrd.status}" (Total: ₹${Math.round(Number(activeOrd.total || 0))}).`,
              })
            : pickCopy(detectedLang, {
                tanglish: 'Ippo active delivery order edhuvum illa. Orders tab-la past orders paarkalam.',
                ta: 'தற்போது செயலில் உள்ள ஆர்டர்கள் எதுவும் இல்லை.',
                en: 'You have no active delivery order right now. Check the Orders tab for past orders.',
              }),
          timestamp: nowLabel(),
        });
        return;
      }

      if (ai.intent === 'greeting') {
        setIsThinking(false);
        appendMessages({
          id: uid('greet'),
          role: 'assistant',
          kind: 'welcome',
          text: pickCopy(detectedLang, {
            tanglish: 'Enna help venum?',
            ta: 'என்ன உதவி வேண்டும்?',
            en: 'How can I help today?',
          }),
          timestamp: nowLabel(),
        });
        return;
      }

      // General query -> check live places first if it matches a location, otherwise live dishes
      if (ai.dishQuery) {
        const placeCandidates = await resolveNearbyPlaces(ai.dishQuery, pois);
        if (placeCandidates.length > 0 && placeCandidates[0].inZone) {
          setIsThinking(false);
          await handlePlaceResolution(ai.dishQuery, 'drop', detectedLang, ai.vehicleHint);
          return;
        }

        const {
          matches,
          hotelGroups,
          groceryMatches,
          liveStores: freshStores,
          liveItems: freshItems,
          isRelatedFallback,
        } = await searchLiveDishes(ai.dishQuery, liveStores, liveItems);
        if (freshStores.length > 0) setLiveStores(freshStores);
        if (freshItems.length > 0) setLiveItems(freshItems);
        if ((matches.length > 0 || hotelGroups.length > 0 || groceryMatches.length > 0) && !isRelatedFallback) {
          setIsThinking(false);
          if (!hasConfirmedAddress) {
            setIsLocationModalOpen(true);
          }
          appendMessages({
            id: uid('gen_dish'),
            role: 'assistant',
            kind: 'dish_results',
            dishMatches: matches,
            hotelGroups,
            groceryMatches,
            dishQuery: ai.dishQuery,
            text: pickCopy(detectedLang, {
              tanglish: `"${ai.dishQuery}" live-aa irukku:`,
              ta: `"${ai.dishQuery}" இப்போது கிடைக்கிறது:`,
              en: `"${ai.dishQuery}" is available now:`,
            }),
            timestamp: nowLabel(),
          });
          return;
        }

        if (placeCandidates.length > 0) {
          setIsThinking(false);
          await handlePlaceResolution(ai.dishQuery, 'drop', detectedLang, ai.vehicleHint);
          return;
        }
      }

      setIsThinking(false);
      appendMessages({
        id: uid('guide'),
        role: 'assistant',
        kind: 'welcome',
        text: pickCopy(detectedLang, {
          tanglish: 'Ride route illa dish name sollunga.',
          ta: 'ரைடு இடம் அல்லது உணவு பெயரைச் சொல்லுங்கள்.',
          en: 'Tell me a destination or dish name.',
        }),
        timestamp: nowLabel(),
      });
    } catch {
      setIsThinking(false);
      appendMessages({
        id: uid('err'),
        role: 'assistant',
        kind: 'text',
        text: pickCopy(detectedLang, {
          tanglish: 'Chinna issue. Thirumba try pannunga.',
          ta: 'சிறிய சிக்கல். மீண்டும் முயற்சிக்கவும்.',
          en: 'Something went wrong. Please try again.',
        }),
        timestamp: nowLabel(),
      });
    }
  };

  handleSendRef.current = handleSend;

  const toggleVoiceInput = () => {
    if (!speechSupported) return;
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      setIsListening(false);
      return;
    }

    try {
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new SpeechRec();
      // 'ta-IN' natively recognizes Tamil & Tanglish speech in Tamil Nadu; 'en-IN' recognizes Indian English & Tanglish
      rec.lang = voiceLocale;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 5;

      let finalTranscript = '';

      rec.onstart = () => setIsListening(true);
      rec.onend = () => {
        setIsListening(false);
        if (finalTranscript.trim()) {
          const toSend = finalTranscript.trim();
          finalTranscript = '';
          handleSend(toSend);
        }
      };
      rec.onerror = () => setIsListening(false);
      rec.onresult = (event: any) => {
        let interim = '';
        for (let i = event.resultIndex || 0; i < (event.results?.length || 0); i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          if (res.isFinal) {
            finalTranscript += ' ' + text;
          } else {
            interim += ' ' + text;
          }
        }
        const livePreview = (finalTranscript || interim).trim();
        if (livePreview) {
          setInputText(livePreview);
        }
        if (finalTranscript.trim()) {
          const toSend = finalTranscript.trim();
          finalTranscript = '';
          try {
            rec.stop();
          } catch {}
          setIsListening(false);
          handleSend(toSend);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setIsListening(false);
    }
  };

  const handleStartRideFlow = () => {
    setRidePickup(null);
    setRideDrop(null);
    setAwaitingField('drop');
    const nearby = getNearbyVillageSuggestions(pois, undefined, 5);
    appendMessages({
      id: uid('ask_drop_direct'),
      role: 'assistant',
      kind: 'place_picker',
      pickerTarget: 'drop',
      pickerMode: 'villages',
      showLocationButtons: true,
      placeOptions: nearby,
      text: pickCopy(aiLang, {
        tanglish: 'Enga poganum sollunga (Doorstep GPS Pickup · Bike/Auto/Cab/Parcel instant OSRM fare & Live OTP tracking):',
        ta: 'எங்கே போகணும் சொல்லுங்கள் (GPS பிக்கப் · பைக்/ஆட்டோ/கேப்/பார்சல் நேரடி கட்டணம் & OTP டிராக்கிங்):',
        en: 'Where would you like to go? (Auto-GPS pickup · Instant Bike/Auto/Cab/Parcel fare & Live OTP tracking):',
      }),
      hint: pickCopy(aiLang, {
        tanglish: 'Base ₹30 · Road distance based fare · Pay cash/UPI after ride',
        ta: 'அடிப்படை ₹30 · சாலை தூரக் கட்டணம் · ரைடு முடிந்ததும் பணம்/UPI',
        en: 'Live road distance fare · Cash or UPI at drop',
      }),
      timestamp: nowLabel(),
    });
  };

  const handleStartFoodFlow = async () => {
    setIsThinking(true);
    try {
      const grouped = await getLiveGroupedCatalogForAi(
        liveStores.length > 0 ? liveStores : undefined,
        liveItems.length > 0 ? liveItems : undefined
      );
      if (grouped.liveStores.length > 0) setLiveStores(grouped.liveStores);
      if (grouped.liveItems.length > 0) setLiveItems(grouped.liveItems);
      setCatalogLoaded(true);
      const suggested = getSuggestedLiveDishNames(grouped.liveItems);
      setAwaitingField(null);
      appendMessages({
        id: uid('start_food'),
        role: 'assistant',
        kind: 'dish_results',
        dishMatches: [],
        hotelGroups: grouped.hotelGroups,
        groceryMatches: grouped.groceryMatches,
        suggestedDishChips: suggested,
        text: !hasConfirmedAddress
          ? pickCopy(aiLang, {
              tanglish: 'Hotel wise food items & keela matching groceries idho — Add panna munnadi mela Delivery Address set pannunga:',
              ta: 'ஹோட்டல் வாரியான உணவுகள் & கீழே மளிகைப் பொருட்கள் இதோ — மேலே டெலிவரி முகவரியை அமைக்கவும்:',
              en: 'Hotels grouped below with groceries underneath — set your Delivery Address above to add items:',
            })
          : pickCopy(aiLang, {
              tanglish: 'Open hotels-oda menu & keela available groceries idho. Each hotel-la "Show all" tap panni full menu add pannalam:',
              ta: 'திறந்த ஹோட்டல் உணவுகள் & கீழே மளிகைப் பொருட்கள் இதோ. "அனைத்தும் பார்" தட்டி முழு மெனுவும் சேர்க்கலாம்:',
              en: 'Open restaurants grouped first (tap "Show all" for full hotel menu), with matching groceries below:',
            }),
        hint: voiceTypeHint(aiLang),
        timestamp: nowLabel(),
      });
    } finally {
      setIsThinking(false);
    }
  };

  const toggleHotelExpand = (msgId: string, storeId: string) => {
    const key = `${msgId}::${storeId}`;
    setExpandedHotels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderDishMatchRow = ({ item, store }: AiDishMatch) => {
    const qty = getCartQty(item.id);
    const domainType: 'food' | 'grocery' = store.category === 'grocery' ? 'grocery' : 'food';
    return (
      <div key={`${store.id}_${item.id}`} className="qai-dish-row">
        <img
          src={item.imageUrl}
          alt={item.name}
          width={52}
          height={52}
          loading="lazy"
          className="qai-dish-thumb"
        />
        <div className="qai-dish-info">
          <div className="qai-dish-head">
            <span
              className={`qai-diet-dot ${item.isVeg ? 'veg' : 'nonveg'}`}
              aria-label={item.isVeg ? 'Vegetarian' : 'Non-vegetarian'}
            />
            <span className="qai-dish-name">
              {aiLang === 'ta' && item.nameTa ? item.nameTa : item.name}
            </span>
          </div>
          <div className="qai-dish-store-meta-line">
            <span>{domainType === 'grocery' ? store.name : `${store.deliveryTime || '15 mins'}`}</span>
            {item.unit && <span>· {item.unit}</span>}
          </div>
          <div className="qai-dish-price-row">
            <strong className="qai-dish-price">₹{item.price}</strong>
            {item.originalPrice && item.originalPrice > item.price && (
              <span className="qai-dish-mrp">₹{item.originalPrice}</span>
            )}
          </div>
        </div>

        <div className="qai-dish-actions">
          {qty > 0 ? (
            <div className="qai-qty-stepper" aria-label={`Quantity for ${item.name}`}>
              <button
                type="button"
                onClick={() => updateQuantity(item.id, -1)}
                aria-label={`Decrease ${item.name}`}
              >
                <Minus size={13} aria-hidden="true" />
              </button>
              <span>{qty}</span>
              <button
                type="button"
                onClick={() => updateQuantity(item.id, 1)}
                aria-label={`Increase ${item.name}`}
              >
                <Plus size={13} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="qai-add-btn"
              onClick={() =>
                addItem(item, store.name, domainType, {
                  id: store.id,
                  name: store.name,
                  latitude: store.latitude,
                  longitude: store.longitude,
                  domain: domainType,
                  address: store.address,
                  minOrder: store.minOrder,
                })
              }
            >
              <Plus size={14} aria-hidden="true" />
              <span>{aiLang === 'ta' ? 'சேர்' : 'Add'}</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  const getCartQty = (itemId: string): number => {
    const found = cartItems.find((ci) => ci.item.id === itemId);
    return found ? found.quantity : 0;
  };

  const inputPlaceholder =
    awaitingField === 'pickup'
      ? pickCopy(aiLang, {
          tanglish: 'Pickup spot type pannunga...',
          ta: 'பிக்கப் இடம்...',
          en: 'Type pickup spot...',
        })
      : awaitingField === 'drop'
      ? pickCopy(aiLang, {
          tanglish: 'Drop spot type pannunga...',
          ta: 'டிராப் இடம்...',
          en: 'Type drop destination...',
        })
      : awaitingField === 'dish'
      ? pickCopy(aiLang, {
          tanglish: 'Dish / item name...',
          ta: 'உணவு / பொருள் பெயர்...',
          en: 'Search dish or grocery...',
        })
      : pickCopy(aiLang, {
          tanglish: 'Ask in Tanglish / தமிழ் / Eng...',
          ta: 'தமிழ் / English-ல் கேளுங்கள்...',
          en: 'Ask Quickora AI...',
        });

  const showRideStepBar = Boolean(ridePickup || rideDrop || awaitingField === 'pickup' || awaitingField === 'drop');

  return (
    <div className="modal-backdrop qai-backdrop" onClick={onClose}>
      <div
        className="qai-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qai-sheet-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qai-ambient-glow" aria-hidden="true" />
        <div className="qai-grabber" aria-hidden="true" />

        {/* ── Frosted Concierge Header (NO language switcher clutter!) ── */}
        <header className="qai-header">
          <div className="qai-header-brand">
            <div className="qai-brand-mark" aria-hidden="true">
              <Zap size={17} strokeWidth={2.6} fill="#FFFFFF" />
            </div>
            <div className="qai-title-col">
              <h2 id="qai-sheet-title">Quickora Assistant</h2>
              <span className="qai-subtitle">
                <span className="qai-status-dot" aria-hidden="true" />
                {pickCopy(aiLang, {
                  tanglish: 'Puliyampatti · Live',
                  ta: 'புளியம்பட்டி · நேரலை',
                  en: 'Puliyampatti · Live',
                })}
              </span>
            </div>
          </div>

          <div className="qai-header-actions">
            <button
              type="button"
              className="qai-manual-exit-btn"
              onClick={onClose}
              title="Browse hotels & products manually"
            >
              {pickCopy(aiLang, {
                tanglish: 'Manual Order',
                ta: 'மேனுவல்',
                en: 'Manual',
              })}
            </button>
            <button
              type="button"
              className="qai-icon-btn"
              onClick={handleReset}
              aria-label="Start new conversation"
              title="New conversation"
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="qai-icon-btn"
              onClick={onClose}
              aria-label="Close Quickora Assistant"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* ── Persistent Live Delivery Address Strip (Covers complete address -> items -> cart in AI) ── */}
        <div className={`qai-address-strip ${hasConfirmedAddress ? 'confirmed' : 'missing'}`}>
          <div className="qai-address-strip-info">
            <MapPin size={14} aria-hidden="true" />
            <span className="qai-address-strip-text">
              {hasConfirmedAddress
                ? `${deliveryLocation.label ? `${deliveryLocation.label} · ` : ''}${deliveryLocation.address}`
                : pickCopy(aiLang, {
                    tanglish: 'Delivery address set pannunga (Map / GPS)',
                    ta: 'டெலிவரி முகவரியை (Map/GPS) அமைக்கவும்',
                    en: 'Set delivery address (Map / GPS) to order',
                  })}
            </span>
          </div>
          <button
            type="button"
            className="qai-address-strip-btn"
            onClick={() => setIsLocationModalOpen(true)}
          >
            {hasConfirmedAddress
              ? pickCopy(aiLang, { tanglish: 'Change', ta: 'மாற்று', en: 'Change' })
              : pickCopy(aiLang, { tanglish: 'Set Address', ta: 'முகவரி சேர்', en: 'Set Address' })}
          </button>
        </div>

        {/* ── Contextual Ride Route Stepper ── */}
        {showRideStepBar && (
          <div className="qai-ride-stepper" aria-label="Ride booking progress">
            <button
              type="button"
              className={`qai-step-chip ${ridePickup ? 'done' : awaitingField === 'pickup' ? 'active' : ''}`}
              onClick={() => promptForPickup(aiLang)}
            >
              <span className="qai-step-dot pickup" aria-hidden="true" />
              <span className="qai-step-text">
                {ridePickup ? ridePickup.name : pickCopy(aiLang, { tanglish: 'Pickup', ta: 'பிக்கப்', en: 'Pickup' })}
              </span>
            </button>
            <ArrowRight size={12} className="qai-step-arrow" aria-hidden="true" />
            <button
              type="button"
              className={`qai-step-chip ${rideDrop ? 'done' : awaitingField === 'drop' ? 'active' : ''}`}
              onClick={() => {
                if (ridePickup) promptForDrop(ridePickup, aiLang);
                else promptForPickup(aiLang);
              }}
            >
              <span className="qai-step-dot drop" aria-hidden="true" />
              <span className="qai-step-text">
                {rideDrop ? rideDrop.name : pickCopy(aiLang, { tanglish: 'Drop', ta: 'டிராப்', en: 'Drop' })}
              </span>
            </button>
          </div>
        )}

        {/* ── Conversation Viewport ── */}
        <div className="qai-messages" role="log" aria-live="polite">
          {messages.map((m) => (
            <div key={m.id} className={`qai-msg-group ${m.role}`}>
              {/* 1. Ultra-Crisp 2-Option Premium Launchpad */}
              {m.kind === 'welcome' ? (
                <div className="qai-launchpad">
                  <div className="qai-welcome-head">
                    <h3>
                      {pickCopy(aiLang, {
                        tanglish: firstName ? `Vanakkam, ${firstName}` : 'Vanakkam',
                        ta: firstName ? `வணக்கம், ${firstName}` : 'வணக்கம்',
                        en: firstName ? `Hi, ${firstName}` : 'Welcome to Quickora',
                      })}
                    </h3>
                    <p>{m.text}</p>
                  </div>

                  {/* ONLY 2 Rich Visual Premium-Icon Cards */}
                  <div className="qai-premium-grid">
                    <button type="button" className="qai-premium-card ride" onClick={handleStartRideFlow}>
                      <PremiumRideEmblem />
                      <span className="qai-premium-copy">
                        <strong>
                          {pickCopy(aiLang, {
                            tanglish: 'Book Cab or Auto',
                            ta: 'கேப் / ஆட்டோ புக்',
                            en: 'Book Cab or Auto',
                          })}
                        </strong>
                        <span>
                          {pickCopy(aiLang, {
                            tanglish: 'Bike (10km) · Auto (3) · Cab AC · Parcel',
                            ta: 'பைக் (10கிமீ) · ஆட்டோ (3) · கேப் AC · பார்சல்',
                            en: 'Bike (10km) · Auto (3) · Cab AC · Parcel',
                          })}
                        </span>
                      </span>
                      <span className="qai-premium-arrow" aria-hidden="true">
                        <ChevronRight size={17} />
                      </span>
                    </button>

                    <button type="button" className="qai-premium-card food" onClick={handleStartFoodFlow}>
                      <PremiumFoodEmblem />
                      <span className="qai-premium-copy">
                        <strong>
                          {pickCopy(aiLang, {
                            tanglish: 'Order Food or Grocery',
                            ta: 'உணவு / மளிகை ஆர்டர்',
                            en: 'Order Food or Grocery',
                          })}
                        </strong>
                        <span>
                          {pickCopy(aiLang, {
                            tanglish: '3 stores · +₹15/stop',
                            ta: '3 கடைகள் · +₹15/கடை',
                            en: 'Up to 3 stores · +₹15',
                          })}
                        </span>
                      </span>
                      <span className="qai-premium-arrow" aria-hidden="true">
                        <ChevronRight size={17} />
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className={`qai-bubble ${m.role}`}>
                  <p>{m.text}</p>
                  {m.hint && <span className="qai-bubble-hint">{m.hint}</span>}
                  <span className="qai-time">{m.timestamp}</span>
                </div>
              )}

              {/* 2. Crisp Pickup / Drop Action Card (GPS + Map Select + Compact Villages / Live Map Results) */}
              {m.kind === 'place_picker' && m.pickerTarget && (
                <div className="qai-card qai-place-card">
                  {m.showLocationButtons && (
                    <div className="qai-loc-btn-grid">
                      <button
                        type="button"
                        className="qai-loc-action-btn gps"
                        onClick={() => handleGpsLocation(m.pickerTarget!, aiLang)}
                        disabled={isLocatingGps}
                      >
                        <span className="qai-loc-action-ic gps" aria-hidden="true">
                          <LocateFixed size={16} />
                        </span>
                        <span>
                          {isLocatingGps
                            ? pickCopy(aiLang, { tanglish: 'GPS...', ta: 'GPS...', en: 'Locating...' })
                            : pickCopy(aiLang, {
                                tanglish: 'Unga GPS Location',
                                ta: 'என் GPS இடம்',
                                en: 'My GPS Location',
                              })}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="qai-loc-action-btn map"
                        onClick={() => setMapPickerTarget(m.pickerTarget!)}
                      >
                        <span className="qai-loc-action-ic map" aria-hidden="true">
                          <MapIcon size={16} />
                        </span>
                        <span>
                          {pickCopy(aiLang, {
                            tanglish: 'Map-la Select Pannu',
                            ta: 'மேப்பில் தேர்வு செய்',
                            en: 'Select on Map',
                          })}
                        </span>
                      </button>
                    </div>
                  )}

                  {m.placeOptions && m.placeOptions.length > 0 && (
                    m.pickerMode === 'search_results' ? (
                      <div className="qai-map-results-list">
                        {m.placeOptions.map((place) => (
                          <button
                            key={`${place.name}_${place.lat}_${place.lng}`}
                            type="button"
                            className="qai-map-result-row"
                            onClick={() => handleSelectPlaceOption(place, m.pickerTarget!, aiLang)}
                          >
                            <span className="qai-map-result-icon" aria-hidden="true">
                              <MapPin size={15} />
                            </span>
                            <span className="qai-map-result-copy">
                              <strong>{aiLang === 'ta' && place.nameTa ? place.nameTa : place.name}</strong>
                              <span>{place.subtitle || place.address}</span>
                            </span>
                            <span className="qai-map-result-meta">
                              <span className="qai-map-dist">{place.distanceFromZoneKm} km</span>
                              <span className={`qai-source-tag ${place.source === 'ola_maps' ? 'map' : 'local'}`}>
                                {place.source === 'ola_maps' ? 'Map' : 'Local'}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="qai-village-grid">
                        {m.placeOptions.map((place) => (
                          <button
                            key={`${place.name}_${place.lat}_${place.lng}`}
                            type="button"
                            className="qai-village-pill"
                            onClick={() => handleSelectPlaceOption(place, m.pickerTarget!, aiLang)}
                          >
                            <MapPin size={12} className="qai-village-pin" aria-hidden="true" />
                            <span>{aiLang === 'ta' && place.nameTa ? place.nameTa : place.name}</span>
                            <span className="qai-village-dist">{place.distanceFromZoneKm} km</span>
                          </button>
                        ))}
                      </div>
                    )
                  )}
                </div>
              )}

              {/* 3. Live 5-Vehicle Ride Fare & 1-Tap Booking Card */}
              {m.kind === 'ride_quote' && m.rideProposal && (() => {
                const proposal = m.rideProposal;
                const activeQuote =
                  proposal.quotes.find((q) => q.vehicle.id === proposal.selectedVehicleId && q.allowed) ||
                  proposal.quotes.find((q) => q.allowed);
                const isBookingThis = bookingMessageId === m.id;

                return (
                  <div className="qai-card qai-ride-card">
                    <div className="qai-route-summary">
                      <div className="qai-route-row">
                        <span className="qai-step-dot pickup" aria-hidden="true" />
                        <div className="qai-route-text-col">
                          <span className="qai-route-addr">{proposal.pickup.name}</span>
                          {proposal.pickup.subtitle && (
                            <span className="qai-route-sub">{proposal.pickup.subtitle}</span>
                          )}
                        </div>
                        <button type="button" className="qai-inline-edit" onClick={() => promptForPickup(aiLang)}>
                          {pickCopy(aiLang, { tanglish: 'Edit', ta: 'மாற்று', en: 'Edit' })}
                        </button>
                      </div>
                      <div className="qai-route-row">
                        <span className="qai-step-dot drop" aria-hidden="true" />
                        <div className="qai-route-text-col">
                          <span className="qai-route-addr">{proposal.drop.name}</span>
                          <span className="qai-route-sub">
                            {proposal.drop.subtitle || proposal.drop.address}
                            {proposal.drop.source === 'ola_maps' ? ' · Map Verified' : ''}
                          </span>
                        </div>
                        <button type="button" className="qai-inline-edit" onClick={() => promptForDrop(proposal.pickup, aiLang)}>
                          {pickCopy(aiLang, { tanglish: 'Edit', ta: 'மாற்று', en: 'Edit' })}
                        </button>
                      </div>
                      <div className="qai-route-meta">
                        <span>
                          <Navigation size={12} aria-hidden="true" /> {proposal.distanceKm} km
                        </span>
                        <span>
                          <Clock size={12} aria-hidden="true" /> ~{proposal.durationMin} min
                        </span>
                      </div>
                    </div>

                    <div className="qai-vehicles-grid" role="radiogroup" aria-label="Choose ride vehicle">
                      {proposal.quotes.map((q) => {
                        const selected = q.vehicle.id === activeQuote?.vehicle.id;
                        return (
                          <button
                            key={q.vehicle.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={!q.allowed}
                            className={`qai-vehicle-tile ${selected ? 'selected' : ''} ${!q.allowed ? 'disabled' : ''}`}
                            onClick={() => handleSelectVehicleInMessage(m.id, q.vehicle.id)}
                          >
                            <img
                              src={q.vehicle.image}
                              alt=""
                              aria-hidden="true"
                              width={36}
                              height={26}
                              className="qai-vehicle-img"
                            />
                            <span className="qai-vehicle-name">
                              {aiLang === 'ta' ? q.vehicle.nameTa : q.vehicle.name}
                            </span>
                            <span className="qai-vehicle-cap">{q.vehicle.capacity}</span>
                            {q.allowed ? (
                              <span className="qai-vehicle-fare">₹{q.fare}</span>
                            ) : (
                              <span className="qai-vehicle-limit">{q.disabledReason}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {activeQuote && (
                      <button
                        type="button"
                        className="qai-primary-btn"
                        disabled={isBookingThis}
                        onClick={() => handleBookRideFromCard(m.id, proposal)}
                      >
                        <span>
                          {isBookingThis
                            ? pickCopy(aiLang, {
                                tanglish: 'Booking...',
                                ta: 'புக் ஆகிறது...',
                                en: 'Booking...',
                              })
                            : pickCopy(aiLang, {
                                tanglish: `${activeQuote.vehicle.name} Book Pannu · ₹${activeQuote.fare}`,
                                ta: `${activeQuote.vehicle.nameTa} புக் செய் · ₹${activeQuote.fare}`,
                                en: `Book ${activeQuote.vehicle.name} · ₹${activeQuote.fare}`,
                              })}
                        </span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* 4. Booked Ride Confirmation + Live OTP */}
              {m.kind === 'ride_booked' && m.bookedRide && (
                <div className="qai-card qai-booked-card">
                  <div className="qai-booked-top">
                    <CheckCircle2 size={20} className="qai-booked-check" aria-hidden="true" />
                    <div>
                      <strong>
                        {pickCopy(aiLang, {
                          tanglish: 'Ride Confirmed',
                          ta: 'ரைடு உறுதி செய்யப்பட்டது',
                          en: 'Ride Confirmed',
                        })}
                      </strong>
                      <span>
                        {m.bookedRide.distance_km} km · ₹{Math.round(Number(m.bookedRide.fare || 0))}
                      </span>
                    </div>
                    {m.bookedRide.otp_code && (
                      <div className="qai-otp-pill">
                        <span>OTP</span>
                        <strong>{m.bookedRide.otp_code}</strong>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="qai-primary-btn"
                    onClick={() => {
                      onClose();
                      onTrackRide?.();
                    }}
                  >
                    <Navigation size={15} aria-hidden="true" />
                    <span>
                      {pickCopy(aiLang, {
                        tanglish: 'Live Track Pannu',
                        ta: 'லைவ் டிராக் செய்',
                        en: 'Track Live Ride',
                      })}
                    </span>
                  </button>
                </div>
              )}

              {/* 5. Multi-Store Delivery Fee Summary Card */}
              {m.kind === 'multi_store_info' && m.multiStoreSummary && (() => {
                const ms = m.multiStoreSummary;
                return (
                  <div className="qai-card qai-ms-card">
                    <div className="qai-ms-tiers">
                      <div className="qai-ms-tier">
                        <span className="qai-ms-tier-stops">1 Store</span>
                        <strong>₹{ms.baseFee}</strong>
                        <span>{ms.includedKm} km</span>
                      </div>
                      <div className="qai-ms-tier highlight">
                        <span className="qai-ms-tier-stops">2 Stores</span>
                        <strong>₹{ms.baseFee + ms.extraStopFee}</strong>
                        <span>{ms.includedKm + ms.extraStopIncludedKm} km</span>
                      </div>
                      <div className="qai-ms-tier">
                        <span className="qai-ms-tier-stops">3 Stores</span>
                        <strong>₹{ms.baseFee + ms.extraStopFee * 2}</strong>
                        <span>{ms.includedKm + ms.extraStopIncludedKm * 2} km</span>
                      </div>
                    </div>
                    <p className="qai-ms-footnote">
                      Extra km: ₹{ms.perKmRate}/km · Max {ms.maxInterStoreKm} km · Min ₹{ms.minExtraStoreSubtotal} extra store.
                    </p>
                    <button type="button" className="qai-secondary-btn" onClick={() => showOpenHotels(aiLang)}>
                      <StoreIcon size={14} aria-hidden="true" />
                      <span>
                        {pickCopy(aiLang, {
                          tanglish: 'Open Stores Paaru',
                          ta: 'திறந்த கடைகள்',
                          en: 'Browse Open Stores',
                        })}
                      </span>
                    </button>
                  </div>
                );
              })()}

              {/* 6. Live Dish Results Card (Hotel-wise Food + Bottom Matching Grocery Items) */}
              {m.kind === 'dish_results' && (() => {
                const hasHotelGroups = Boolean(m.hotelGroups && m.hotelGroups.length > 0);
                const hasGroceries = Boolean(m.groceryMatches && m.groceryMatches.length > 0);
                const hasFlatMatches = Boolean(m.dishMatches && m.dishMatches.length > 0);

                return (
                  <div className="qai-card qai-dishes-card">
                    {!hasConfirmedAddress && (
                      <div className="qai-inline-addr-warn">
                        <div className="qai-inline-addr-warn-copy">
                          <MapPin size={15} color="#D97706" style={{ flexShrink: 0 }} />
                          <span>
                            {pickCopy(aiLang, {
                              tanglish: 'Food add panna first Delivery Address (Map/GPS) set pannunga',
                              ta: 'உணவு சேர்க்க முதலில் டெலிவரி முகவரியை (Map/GPS) அமைக்கவும்',
                              en: 'Set your Delivery Address (Map/GPS) first to add food items',
                            })}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="qai-inline-addr-warn-btn"
                          onClick={() => setIsLocationModalOpen(true)}
                        >
                          {pickCopy(aiLang, { tanglish: 'Set Address', ta: 'முகவரி சேர்', en: 'Set Address' })}
                        </button>
                      </div>
                    )}

                    {/* Section A: Restaurant / Hotel-wise Food Items First */}
                    {hasHotelGroups && m.hotelGroups && (
                      <div className="qai-hotel-groups-list">
                        {m.hotelGroups.map((group) => {
                          const expandKey = `${m.id}::${group.store.id}`;
                          const isExpanded = expandedHotels.has(expandKey);
                          const visibleItems = isExpanded ? group.allStoreItems : group.matchedItems;
                          const hiddenCount = Math.max(0, group.allStoreItems.length - group.matchedItems.length);

                          return (
                            <div key={group.store.id} className="qai-hotel-group-card">
                              <div className="qai-hotel-group-head">
                                <button
                                  type="button"
                                  className="qai-hotel-head-btn"
                                  onClick={() => {
                                    onClose();
                                    onSelectStore?.(group.store);
                                  }}
                                >
                                  {group.store.imageUrl && (
                                    <img
                                      src={group.store.imageUrl}
                                      alt={group.store.name}
                                      width={38}
                                      height={38}
                                      className="qai-hotel-thumb"
                                    />
                                  )}
                                  <div className="qai-hotel-head-meta">
                                    <strong>
                                      {aiLang === 'ta' && group.store.nameTa ? group.store.nameTa : group.store.name}
                                    </strong>
                                    <span>
                                      <Star size={11} fill="#F59E0B" color="#F59E0B" aria-hidden="true" />{' '}
                                      {Number(group.store.rating || 4.8).toFixed(1)} · {group.store.deliveryTime || '15 mins'}
                                      {group.store.minOrder ? ` · Min ₹${group.store.minOrder}` : ''}
                                    </span>
                                  </div>
                                  <ChevronRight size={16} className="qai-hotel-nav-arrow" aria-hidden="true" />
                                </button>
                              </div>

                              <div className="qai-dish-list qai-dish-list--grouped">
                                {visibleItems.map((match) => renderDishMatchRow(match))}
                              </div>

                              <div className="qai-hotel-group-foot">
                                {hiddenCount > 0 ? (
                                  <button
                                    type="button"
                                    className="qai-hotel-show-all-btn"
                                    onClick={() => toggleHotelExpand(m.id, group.store.id)}
                                  >
                                    <UtensilsCrossed size={13} aria-hidden="true" />
                                    <span>
                                      {isExpanded
                                        ? pickCopy(aiLang, {
                                            tanglish: 'Show fewer items',
                                            ta: 'குறைவாக காட்டு',
                                            en: 'Show fewer dishes',
                                          })
                                        : pickCopy(aiLang, {
                                            tanglish: `Show all dishes (${group.allStoreItems.length})`,
                                            ta: `அனைத்து உணவுகளும் பார் (${group.allStoreItems.length})`,
                                            en: `Show all dishes (${group.allStoreItems.length})`,
                                          })}
                                    </span>
                                    {isExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="qai-hotel-show-all-btn"
                                    onClick={() => {
                                      onClose();
                                      onSelectStore?.(group.store);
                                    }}
                                  >
                                    <StoreIcon size={13} aria-hidden="true" />
                                    <span>
                                      {pickCopy(aiLang, {
                                        tanglish: `Full ${group.store.name} menu`,
                                        ta: `${group.store.name} முழு மெனு`,
                                        en: `Open ${group.store.name}`,
                                      })}
                                    </span>
                                    <ChevronRight size={15} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Section B: Backward-compatible flat dish list when ungrouped */}
                    {!hasHotelGroups && hasFlatMatches && m.dishMatches && (
                      <div className="qai-dish-list">
                        {m.dishMatches.map((match) => renderDishMatchRow(match))}
                      </div>
                    )}

                    {/* Section C: Bottom of Food Results -> Matching Grocery Items */}
                    {hasGroceries && m.groceryMatches && (
                      <div className="qai-grocery-bottom-section">
                        <div className="qai-grocery-section-head">
                          <ShoppingBag size={14} aria-hidden="true" />
                          <span>
                            {pickCopy(aiLang, {
                              tanglish: 'Matching Grocery Items',
                              ta: 'பொருந்தும் மளிகைப் பொருட்கள்',
                              en: 'Matching Grocery Items',
                            })}
                          </span>
                        </div>
                        <div className="qai-dish-list">
                          {m.groceryMatches.map((match) => renderDishMatchRow(match))}
                        </div>
                      </div>
                    )}

                    {!hasHotelGroups && !hasGroceries && !hasFlatMatches && m.suggestedDishChips && m.suggestedDishChips.length > 0 && (
                      <div className="qai-village-grid">
                        {m.suggestedDishChips.map((dishName) => (
                          <button
                            key={dishName}
                            type="button"
                            className="qai-chip"
                            onClick={() => handleSend(dishName)}
                          >
                            <UtensilsCrossed size={12} aria-hidden="true" />
                            <span>{dishName}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 7. Open Hotels / Stores List */}
              {m.kind === 'store_list' && m.storesList && m.storesList.length > 0 && (
                <div className="qai-card qai-stores-card">
                  {m.storesList.map((store) => (
                    <button
                      key={store.id}
                      type="button"
                      className="qai-store-row"
                      onClick={() => {
                        onClose();
                        onSelectStore?.(store);
                      }}
                    >
                      <img src={store.imageUrl} alt={store.name} width={44} height={44} className="qai-store-thumb" />
                      <div className="qai-store-meta">
                        <strong>{store.name}</strong>
                        <span>
                          <Star size={11} aria-hidden="true" /> {store.rating.toFixed(1)} · {store.deliveryTime} ·{' '}
                          {store.distanceKm} km
                        </span>
                      </div>
                      <ChevronRight size={16} className="qai-store-arrow" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          {isThinking && (
            <div className="qai-thinking-pill" role="status" aria-label="Searching live data">
              <span className="qai-dot-pulse" />
              <span className="qai-dot-pulse" />
              <span className="qai-dot-pulse" />
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* ── Live Cart Sticky Bar ── */}
        {totalItems > 0 && (
          <div className="qai-cart-bar">
            <div className="qai-cart-info" role="status" aria-atomic="true">
              <ShoppingBag size={15} aria-hidden="true" />
              <span>
                {totalItems} {totalItems === 1 ? 'item' : 'items'}
                {cartStores.length > 1 ? ` · ${cartStores.length} stores` : ''} · ₹{Math.round(cartTotal)}
              </span>
            </div>
            <button
              type="button"
              className="qai-cart-cta"
              onClick={() => {
                onClose();
                setCartOpen(true);
              }}
            >
              <span>{pickCopy(aiLang, { tanglish: 'Cart & Order', ta: 'கூடை & ஆர்டர்', en: 'View Cart' })}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* ── Minimal Architectural Composer ── */}
        <form
          className="qai-composer"
          onSubmit={(e) => {
            e.preventDefault();
            handleSend(inputText);
          }}
        >
          <label htmlFor="qai-chat-input" className="qai-sr-only">
            Message Quickora Assistant
          </label>
          <input
            id="qai-chat-input"
            name="qai-message"
            type="text"
            inputMode="search"
            enterKeyHint="send"
            placeholder={inputPlaceholder}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={isThinking}
          />

          {speechSupported && (
            <>
              <button
                type="button"
                onClick={() => setVoiceLocale((prev) => (prev === 'ta-IN' ? 'en-IN' : 'ta-IN'))}
                title={
                  voiceLocale === 'ta-IN'
                    ? 'Voice Mode: Tamil & Tanglish (Tap to switch to English)'
                    : 'Voice Mode: English & Tanglish (Tap to switch to Tamil)'
                }
                style={{
                  padding: '0 8px',
                  height: '32px',
                  borderRadius: '9px',
                  border: '1px solid rgba(158, 0, 181, 0.25)',
                  background: voiceLocale === 'ta-IN' ? '#FBF0FD' : '#F8FAFC',
                  color: '#7C008E',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                }}
              >
                {voiceLocale === 'ta-IN' ? '🎤 தமிழ்' : '🎤 EN'}
              </button>
              <button
                type="button"
                className={`qai-mic-btn ${isListening ? 'listening' : ''}`}
                onClick={toggleVoiceInput}
                aria-label={isListening ? 'Stop voice input' : 'Voice input'}
                aria-pressed={isListening}
              >
                {isListening ? <MicOff size={17} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}
              </button>
            </>
          )}

          <button
            type="submit"
            className="qai-send-btn"
            disabled={!inputText.trim() || isThinking}
            aria-label="Send message"
          >
            <Send size={17} aria-hidden="true" />
          </button>
        </form>

        {!user && (
          <div className="qai-auth-note">
            <AlertCircle size={13} aria-hidden="true" />
            <span>Sign in to confirm rides &amp; orders</span>
          </div>
        )}

        {/* ── Inline Full-Sheet Quickora Map Pin Picker ── */}
        {mapPickerTarget && (
          <AiInlineMapPicker
            target={mapPickerTarget}
            lang={aiLang}
            initialCoords={
              mapPickerTarget === 'pickup' && ridePickup
                ? { lat: ridePickup.lat, lng: ridePickup.lng }
                : mapPickerTarget === 'drop' && rideDrop
                ? { lat: rideDrop.lat, lng: rideDrop.lng }
                : ridePickup
                ? { lat: ridePickup.lat, lng: ridePickup.lng }
                : null
            }
            pois={pois}
            onCancel={() => setMapPickerTarget(null)}
            onConfirm={(place) => {
              const t = mapPickerTarget;
              setMapPickerTarget(null);
              handleSelectPlaceOption(place, t, aiLang);
            }}
          />
        )}
      </div>
    </div>
  );
};
