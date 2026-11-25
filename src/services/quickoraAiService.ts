import { supabase } from '../config/supabase';
import { CatalogItem, DeliveryFeeConfig, LocationPoint, Poi, Store, Vehicle } from '../types';
import { CatalogService } from './catalogService';
import { olaMapsService } from './olaMapsService';
import { fetchLocalPois, getClosestPoi, DEFAULT_PUNJAI_PULIYAMPATTI, FALLBACK_POIS } from './poiService';
import { ALL_VEHICLES, FeeConfigService, calculateDistanceKm, getRoute } from './rideService';
import { DEFAULT_MULTI_STORE_CONFIG } from '../utils/multiStoreFee';
import {
  ZONE_CENTER,
  ZONE_RADIUS_KM,
  distanceKm as haversineKm,
  isBikeVehicle,
  isInsideServiceZone,
  isLongDistanceDropAllowed,
} from '../utils/serviceZone';

export type AiLang = 'tanglish' | 'ta' | 'en';

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;

const TANGLISH_WORD_RE =
  /\b(vanakkam|enga|yenga|poganum|ponum|pokanum|poga|venum|vendum|vendam|pannunga|pannu|panna|pannalam|irukku|irukka|iruka|irundhu|irunthu|evlo|evvalavu|kadai|saapadu|sapadu|sapda|saapda|paaru|kelu|inga|anga|rendu|moonu|oru|podalam|podu|vaanga|sollunga|sollu|konjam|illa|illai|enna|epdi|eppadi|edhu|endha|entha|unga|namma|aagum|kudu|kudunga|varuma|kidaikuma|kidaikkuma|sari|seri|machan|anna|thambi|dhaan|dhan|madhiri|mattum|pakkathula|kitta|kulla|veliya|varaikkum|ore|ovvoru|la|ku|thaa|theriyuma|venumna)\b/i;

const ENGLISH_CONVERSATIONAL_RE =
  /\b(book|ride|cab|auto|bike|need|want|order|food|grocery|groceries|where|what|how|from|find|show|please|pls|hello|hi|hey|delivery|fee|price|charge|charges|pickup|drop|open|hotels|restaurants|restaurant|menu|help|can|could|get|give|take|go|going|nearby|current|location|map|select|two|three|stores|store|multi|check|cost|rate|cheap|fast|available|dish|dishes|eat|hungry)\b/i;

/**
 * Automatically detects the user's message language on EVERY turn:
 * - Tamil Unicode script -> 'ta'
 * - Tanglish phrasing -> 'tanglish'
 * - Clear English phrasing (without Tanglish words) -> 'en'
 * - Pure neutral place/dish noun (e.g. "Annur", "Kavilipalayam", "Biryani") -> keeps `currentLang`
 */
export function detectMessageLanguage(text: string, currentLang: AiLang = 'tanglish'): AiLang {
  const trimmed = text.trim();
  if (!trimmed) return currentLang;
  if (TAMIL_SCRIPT_RE.test(trimmed)) return 'ta';
  if (TANGLISH_WORD_RE.test(trimmed)) return 'tanglish';
  if (ENGLISH_CONVERSATIONAL_RE.test(trimmed)) return 'en';
  return currentLang;
}

export type AiIntent =
  | 'ride_booking'
  | 'set_pickup'
  | 'set_drop'
  | 'food_search'
  | 'restaurant_list'
  | 'multi_store_info'
  | 'order_status'
  | 'greeting'
  | 'general';

export interface AiResolvedPlace {
  name: string;
  nameTa?: string;
  subtitle?: string;
  address: string;
  lat: number;
  lng: number;
  distanceFromZoneKm: number;
  inZone: boolean;
  source: 'local_poi' | 'ola_maps' | 'gps';
}

export interface AiVehicleQuote {
  vehicle: Vehicle;
  fare: number;
  etaMins: number;
  allowed: boolean;
  disabledReason?: string;
}

export interface AiRideProposal {
  pickup: AiResolvedPlace;
  drop: AiResolvedPlace;
  distanceKm: number;
  durationMin: number;
  quotes: AiVehicleQuote[];
  selectedVehicleId: string;
}

export interface AiDishMatch {
  item: CatalogItem;
  store: Store;
  score: number;
}

export interface AiMultiStoreFeeSummary {
  baseFee: number;
  includedKm: number;
  extraStopFee: number;
  extraStopIncludedKm: number;
  perKmRate: number;
  maxStores: number;
  maxInterStoreKm: number;
  minExtraStoreSubtotal: number;
}

export interface AiIntentOutput {
  intent: AiIntent;
  reply: string;
  pickupQuery: string | null;
  dropQuery: string | null;
  dishQuery: string | null;
  vehicleHint: string | null;
  useGpsPickup: boolean;
  provider: 'groq' | 'gemini' | 'openrouter' | 'local';
}

const DISH_SYNONYMS: Record<string, string[]> = {
  biryani: ['briyani', 'biriyani', 'birani', 'பிரியாணி'],
  chicken: ['chiken', 'chikken', 'chkn', 'சிக்கன்', 'கோழி'],
  mutton: ['muton', 'மட்டன்', 'ஆட்டுக்கறி'],
  parotta: ['parota', 'parata', 'barotta', 'பரோட்டா'],
  dosa: ['dosai', 'dhosa', 'roast', 'தோசை', 'ரோஸ்ட்'],
  idli: ['idly', 'iddli', 'இட்லி'],
  meals: ['sapadu', 'saapadu', 'lunch', 'thali', 'சாப்பாடு', 'மீல்ஸ்'],
  rice: ['fried rice', 'arisi', 'சாதம்', 'அரிசி'],
  noodles: ['noodle', 'hakka', 'நூடுல்ஸ்'],
  soup: ['soop', 'சூப்'],
  grill: ['tandoori', 'bbq', 'shawarma', 'al faham', 'கிரில்'],
  chapati: ['chappathi', 'roti', 'சப்பாத்தி'],
  poori: ['puri', 'பூரி'],
  pongal: ['பொங்கல்'],
  vada: ['vadai', 'வடை'],
  milk: ['paal', 'aavin', 'பால்'],
  tomato: ['thakkali', 'தக்காளி'],
  onion: ['vengayam', 'வெங்காயம்'],
  egg: ['muttai', 'eggs', 'முட்டை'],
  coffee: ['kaapi', 'காபி'],
  tea: ['chai', 'டீ'],
};

const VEHICLE_KEYWORDS: Array<{ id: string; patterns: string[] }> = [
  { id: 'taxi_bike', patterns: ['bike', 'two wheeler', '2 wheeler', 'scooter', 'பைக்'] },
  { id: 'taxi_auto', patterns: ['auto', 'rickshaw', 'ஆட்டோ'] },
  { id: 'taxi_car', patterns: ['cab', 'car', 'taxi', 'ac car', 'sedan', 'கார்', 'கேப்', 'டாக்ஸி'] },
  { id: 'log_mini_auto', patterns: ['tata ace', 'mini truck', 'ace', 'cargo auto', 'டாடா ஏஸ்'] },
  { id: 'log_truck', patterns: ['pickup truck', 'lorry', 'truck', 'heavy', 'லாரி'] },
];

// Regional shortcuts & common spelling corrections (both local POIs & nearby non-POI Tamil Nadu towns)
const PLACE_ALIASES: Record<string, string> = {
  sathy: 'Sathyamangalam',
  sathymangalam: 'Sathyamangalam',
  puliyampatti: 'Punjai Puliyampatti',
  puliampatti: 'Punjai Puliyampatti',
  pp: 'Punjai Puliyampatti',
  'dam city': 'Damcity',
  kavilipalyam: 'Kavilipalayam',
  vadugapalyam: 'Vadugapalayam',
  koppampalyam: 'Koppampalayam',
  pungampali: 'Pungampalli',
  gobi: 'Gobichettipalayam',
  gobichettipalyam: 'Gobichettipalayam',
  mettu: 'Mettupalayam',
  mettupalyam: 'Mettupalayam',
  annur: 'Annur',
  avinashi: 'Avinashi',
  bhavanisagar: 'Bhavanisagar',
  'bhavanisagar dam': 'Bhavanisagar Dam',
  bannari: 'Bannari Amman Temple',
  sirumugai: 'Sirumugai',
  karumathampatti: 'Karumathampatti',
  tiruppur: 'Tiruppur',
  tirupur: 'Tiruppur',
  erode: 'Erode',
  coimbatore: 'Coimbatore',
  kovai: 'Coimbatore',
  gandhipuram: 'Gandhipuram, Coimbatore',
  ukadam: 'Ukkadam, Coimbatore',
};

// Generic landmark terms that can match multiple distinct places (hospital, bus stand, temple, etc.)
export const LOCAL_LANDMARK_RE =
  /\b(bus\s*stand|hospital|gh|govt|government|school|college|bank|sbi|atm|temple|kovil|church|mosque|petrol|bunk|bazaar|market|stand|theatre|theater|cinema|post\s*office|police|panchayat|court|office|street|road|nagar|colony|stop|dam|reservoir|station)\b/i;

// Known regional/external Tamil Nadu towns outside the 10 km local_pois table
const EXTERNAL_TOWN_RE =
  /\b(sathyamangalam|sathy|annur|avinashi|gobichettipalayam|gobi|mettupalayam|bhavanisagar|bannari|sirumugai|karumathampatti|coimbatore|kovai|erode|tiruppur|tirupur|pollachi|salem|ooty|kotagiri|coonoor|gandhipuram|saravanampatti|sulur|palladam|perundurai|nambiyur|anthiyur|tamil\s*nadu)\b/i;

let _edgeFunctionDisabled = import.meta.env.VITE_ENABLE_AI_EDGE_FUNCTION !== 'true';

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

function detectVehicleHint(text: string): string | null {
  const lower = text.toLowerCase();
  for (const entry of VEHICLE_KEYWORDS) {
    if (entry.patterns.some((p) => lower.includes(p))) {
      return entry.id;
    }
  }
  return null;
}

function stripVehicleAndFillerWords(raw: string): string {
  return raw
    .replace(
      /\b(book|need|want|venum|vendum|please|pls|la|irundhu|irunthu|from|to|poganum|ponum|pokanum|drop|pickup|pick up|pick|ride|bike|auto|cab|car|taxi|tata ace|truck|nearby|near|place|location|spot|go|going|want to go|send|me|a|an|the|for|at|in|on)\b/gi,
      ' '
    )
    .replace(/(இருந்து|போகணும்|போகவேண்டும்|ஆட்டோ|பைக்|கார்|வேண்டும்|வேணும்|டிராப்|பிக்கப்)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandDishTokens(query: string): string[] {
  const clean = normalizeText(query);
  const rawTokens = clean.split(' ').filter((t) => t.length >= 2);
  const expanded = new Set<string>(rawTokens);
  for (const [canonical, aliases] of Object.entries(DISH_SYNONYMS)) {
    if (clean.includes(canonical) || aliases.some((alias) => clean.includes(alias.toLowerCase()))) {
      expanded.add(canonical);
      for (const alias of aliases) expanded.add(alias.toLowerCase());
    }
  }
  return Array.from(expanded);
}

/**
 * Local zero-latency NLU parser (Tanglish + Tamil + English)
 * Trained on Rides (local + external map places), Live Food/Grocery search, and Multi-Store Delivery Rules.
 */
function parseIntentLocally(
  message: string,
  awaitingField: 'pickup' | 'drop' | 'dish' | null,
  pois: Poi[],
  liveItems: CatalogItem[],
  liveStores: Store[],
  lang: AiLang
): AiIntentOutput {
  const trimmed = message.trim();
  const lower = trimmed.toLowerCase();
  const vehicleHint = detectVehicleHint(lower);

  // 0. Multi-store delivery fee / rules query
  const isMultiStoreQuery =
    /\b(multi[\s-]?store|2\s*stores?|3\s*stores?|two\s*stores?|three\s*stores?|rendu\s*(?:kadai|hotel|shop|store)|moonu\s*(?:kadai|hotel|shop|store)|extra\s*stop|extra\s*store|delivery\s*(?:charge|fee)|base\s*fee|combine\s*order|same\s*cart)\b/i.test(
      lower
    ) || /(இரண்டு\s*கடை|மூன்று\s*கடை|டெலிவரி\s*கட்டணம்|கூட்டு\s*ஆர்டர்)/.test(trimmed);

  if (isMultiStoreQuery) {
    return {
      intent: 'multi_store_info',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  const isGpsPhrase =
    /\b(gps|current location|my location|live location|here|near me|ippo irukka|en location)\b/i.test(lower) ||
    /(என் இடம்|தற்போதைய இடம்)/.test(trimmed);

  // 1. Direct GPS request
  if (isGpsPhrase && (awaitingField === 'pickup' || !awaitingField || /pickup|ride|book/i.test(lower))) {
    return {
      intent: 'set_pickup',
      reply:
        lang === 'ta'
          ? 'உங்கள் தற்போதைய GPS இடத்தைக் கண்டறிகிறேன்...'
          : lang === 'en'
          ? 'Detecting your live GPS location for pickup...'
          : 'Unga live GPS location detect pandren...',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: true,
      provider: 'local',
    };
  }

  // 2. Explicit "X to Y" / "X -> Y" / "X la irundhu Y" route extraction
  const routeMatch =
    trimmed.match(/^(.+?)\s+(?:to|->|→)\s+(.+)$/i) ||
    trimmed.match(/from\s+(.+?)\s+to\s+(.+)/i) ||
    trimmed.match(
      /(.+?)\s+(?:la\s+irundhu|la\s+irunthu|irundhu|irunthu|இருந்து)\s+(.+?)(?:\s+(?:poganum|ponum|pokanum|drop|venum|auto|bike|cab|car|போகணும்).*)?$/i
    );

  if (routeMatch) {
    const pClean = stripVehicleAndFillerWords(routeMatch[1]);
    const dClean = stripVehicleAndFillerWords(routeMatch[2]);
    if (pClean.length >= 2 && dClean.length >= 2) {
      return {
        intent: 'ride_booking',
        reply: '',
        pickupQuery: pClean,
        dropQuery: dClean,
        dishQuery: null,
        vehicleHint,
        useGpsPickup: false,
        provider: 'local',
      };
    }
  }

  // 3. Explicit "Y poganum" / "drop Y"
  const dropPhrase =
    trimmed.match(/(.+?)\s+(?:poganum|ponum|pokanum|poga\s+venum|drop\s+venum|போகணும்|போகவேண்டும்)/i) ||
    trimmed.match(/(?:drop\s+(?:at|to|is)?|going\s+to|go\s+to)\s+(.+)/i);
  if (dropPhrase) {
    const dClean = stripVehicleAndFillerWords(dropPhrase[1]);
    if (dClean.length >= 2) {
      return {
        intent: 'set_drop',
        reply: '',
        pickupQuery: null,
        dropQuery: dClean,
        dishQuery: null,
        vehicleHint,
        useGpsPickup: false,
        provider: 'local',
      };
    }
  }

  const pickupPhrase = trimmed.match(/(?:pickup\s+(?:from|at|is)?|pick\s+me\s+(?:up\s+)?(?:from|at))\s+(.+)/i);
  if (pickupPhrase) {
    const pClean = stripVehicleAndFillerWords(pickupPhrase[1]);
    if (pClean.length >= 2) {
      return {
        intent: 'set_pickup',
        reply: '',
        pickupQuery: pClean,
        dropQuery: null,
        dishQuery: null,
        vehicleHint,
        useGpsPickup: false,
        provider: 'local',
      };
    }
  }

  // 4. Context-aware reply when waiting for Pickup or Drop
  const looksLikeFoodKeyword =
    /\b(food|dish|biryani|briyani|parotta|parota|dosa|dosai|idli|idly|meals|sapadu|soup|hotel|restaurant|mess|menu|chicken|mutton|veg|egg|milk|paal|tomato|onion|grocery|groceries|snack|juice|coffee|tea|order\s+food|hungry|saapda)\b/i.test(
      lower
    ) || /(பிரியாணி|தோசை|பரோட்டா|இட்லி|சாப்பாடு|சிக்கன்|உணவு|ஹோட்டல்|மளிகை)/.test(trimmed);

  const looksLikeRideKeyword =
    Boolean(vehicleHint) ||
    /\b(ride|book\s+ride|drop|pickup|travel|poganum|ponum|transport|parcel|village)\b/i.test(lower) ||
    /(பயணம்|ரைடு|டிராப்|பிக்கப்)/.test(trimmed);

  if (awaitingField === 'pickup' && !looksLikeFoodKeyword) {
    const cleaned = stripVehicleAndFillerWords(trimmed) || trimmed;
    return {
      intent: 'set_pickup',
      reply: '',
      pickupQuery: cleaned,
      dropQuery: null,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  if (awaitingField === 'drop' && !looksLikeFoodKeyword) {
    const cleaned = stripVehicleAndFillerWords(trimmed) || trimmed;
    return {
      intent: 'set_drop',
      reply: '',
      pickupQuery: null,
      dropQuery: cleaned,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  // 5. Open hotels / stores list
  if (
    /\b(open\s+hotels?|all\s+hotels?|restaurants?|hotel\s+list|shops?\s+open|stores?\s+open|show\s+hotels?|open\s+stores?|hotels\s+paaru)\b/i.test(
      lower
    ) &&
    !Object.keys(DISH_SYNONYMS).some((k) => lower.includes(k))
  ) {
    return {
      intent: 'restaurant_list',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  // 6. Food / Dish search (also match live Supabase dish/store names)
  const matchesLiveDishOrStore =
    liveItems.some((item) => {
      const n = item.name.toLowerCase();
      return lower.length >= 3 && (n.includes(lower) || lower.includes(n));
    }) || liveStores.some((s) => lower.length >= 3 && s.name.toLowerCase().includes(lower));

  if (awaitingField === 'dish' || looksLikeFoodKeyword || matchesLiveDishOrStore) {
    const cleanedDish = trimmed
      .replace(
        /\b(find|search|show|where|is|can|i|get|want|need|venum|vendum|enga|irukku|iruka|irukka|endha|entha|hotel|restaurant|shop|la|order|book|dish|food|eat|hungry|saapda|me|a|some|please|pls)\b/gi,
        ' '
      )
      .replace(/(எங்க|இருக்கு|எந்த|ஹோட்டல்|வேணும்|வேண்டும்|உணவு)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanedDish && /\b(food|dish|hungry|eat|order\s+food|sapadu|saapda)\b/i.test(lower)) {
      return {
        intent: 'food_search',
        reply: '',
        pickupQuery: null,
        dropQuery: null,
        dishQuery: null,
        vehicleHint: null,
        useGpsPickup: false,
        provider: 'local',
      };
    }

    return {
      intent: 'food_search',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: cleanedDish || trimmed,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  // 7. Direct place name typed (either local POI or known external Tamil Nadu town/landmark!)
  const directPoiHit = matchLocalPois([...FALLBACK_POIS, ...pois], trimmed, 1);
  if ((directPoiHit.length > 0 && directPoiHit[0].score >= 0.72) || EXTERNAL_TOWN_RE.test(lower) || LOCAL_LANDMARK_RE.test(lower)) {
    return {
      intent: 'set_drop',
      reply: '',
      pickupQuery: null,
      dropQuery: trimmed,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  // 8. General Ride intent
  if (looksLikeRideKeyword) {
    return {
      intent: 'ride_booking',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  // 9. Greeting
  if (/^(hi|hello|hey|vanakkam|வணக்கம்|good\s+(morning|afternoon|evening))\b/i.test(lower)) {
    return {
      intent: 'greeting',
      reply:
        lang === 'ta'
          ? 'வணக்கம்! பிக்கப் & டிராப் சொல்லி ரைடு புக் பண்ணலாம், அல்லது ஒரே டெலிவரியில் 3 கடைகளில் உணவு/மளிகை ஆர்டர் செய்யலாம்.'
          : lang === 'en'
          ? 'Hello! Book a ride around Punjai Puliyampatti or order from up to 3 nearby stores in one delivery.'
          : 'Vanakkam! Enga poganum-nu sonna udane ride book pannalam, illa 3 stores varaikkum ore delivery-la food & grocery order pannalam.',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
    };
  }

  return {
    intent: 'general',
    reply: '',
    pickupQuery: null,
    dropQuery: null,
    dishQuery: trimmed.length >= 2 ? trimmed : null,
    vehicleHint,
    useGpsPickup: false,
    provider: 'local',
  };
}

/**
 * Fuzzy-match Punjai Puliyampatti & nearby villages from merged curated + live Supabase `local_pois`
 */
export function matchLocalPois(
  pois: Poi[],
  rawQuery: string,
  limit = 5
): Array<{ poi: Poi; score: number; distFromZoneKm: number }> {
  const cleanRaw = normalizeText(rawQuery);
  if (!cleanRaw) return [];
  const aliased = PLACE_ALIASES[cleanRaw] ? normalizeText(PLACE_ALIASES[cleanRaw]) : cleanRaw;

  const scored: Array<{ poi: Poi; score: number; distFromZoneKm: number }> = [];
  const seen = new Set<string>();

  for (const poi of pois) {
    const en = normalizeText(poi.name);
    if (!en || seen.has(en)) continue;
    seen.add(en);

    const ta = normalizeText(poi.nameTa || '');
    const distFromZoneKm = Number(haversineKm(poi.lat, poi.lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));

    let score = 0;
    if (en === aliased || en === cleanRaw || (ta && (ta === aliased || ta === cleanRaw))) {
      score = 1.0;
    } else if (en.startsWith(aliased) || en.startsWith(cleanRaw) || (ta && ta.startsWith(cleanRaw))) {
      score = 0.92;
    } else if (en.includes(cleanRaw) || (cleanRaw.length >= 5 && cleanRaw.includes(en)) || (ta && ta.includes(cleanRaw))) {
      score = 0.84;
    } else {
      const fullSim = similarity(cleanRaw, en);
      const wordSims = en.split(' ').map((w) => similarity(cleanRaw, w));
      const best = Math.max(fullSim, ...wordSims);
      if (best >= 0.7) {
        score = best;
      }
    }

    if (score >= 0.7) {
      const zoneBonus = distFromZoneKm <= ZONE_RADIUS_KM ? 0.04 : 0;
      scored.push({ poi, score: Math.min(1, score + zoneBonus), distFromZoneKm });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.distFromZoneKm - b.distFromZoneKm)
    .slice(0, limit);
}

/**
 * 3-Tier Map Location Resolution:
 * 1) Local Supabase `local_pois` + curated Puliyampatti surrounding villages
 * 2) Local-scoped Ola Maps / Nominatim search (for hospitals, bus stands, temples, schools inside Puliyampatti)
 * 3) Regional Tamil Nadu Ola Maps / Nominatim search (for external towns & landmarks like Annur, Sathyamangalam,
 *    Bhavanisagar Dam, Gobichettipalayam, Mettupalayam, Avinashi, Bannari Amman Temple, Coimbatore)
 */
export async function resolveNearbyPlaces(
  query: string,
  poisInput?: Poi[]
): Promise<AiResolvedPlace[]> {
  const livePois = poisInput && poisInput.length > 0 ? poisInput : await fetchLocalPois();
  const mergedPois: Poi[] = [...FALLBACK_POIS, ...livePois];
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const normalized = normalizeText(cleanQuery);
  const canonicalQuery = PLACE_ALIASES[normalized] || cleanQuery;
  const isExternalTownQuery = EXTERNAL_TOWN_RE.test(canonicalQuery) || EXTERNAL_TOWN_RE.test(cleanQuery);
  const isLocalLandmarkQuery = LOCAL_LANDMARK_RE.test(cleanQuery) && !isExternalTownQuery;

  const localHits = matchLocalPois(mergedPois, cleanQuery, 5);
  const results: AiResolvedPlace[] = localHits.map(({ poi, distFromZoneKm }) => ({
    name: poi.name.charAt(0).toUpperCase() + poi.name.slice(1),
    nameTa: poi.nameTa,
    subtitle: poi.nameTa ? `${poi.nameTa} · Punjai Puliyampatti` : 'Punjai Puliyampatti Zone',
    address: poi.nameTa ? `${poi.name} (${poi.nameTa}), Punjai Puliyampatti` : `${poi.name}, Punjai Puliyampatti`,
    lat: poi.lat,
    lng: poi.lng,
    distanceFromZoneKm: distFromZoneKm,
    inZone: distFromZoneKm <= ZONE_RADIUS_KM,
    source: 'local_poi',
  }));

  // Return immediately ONLY on exact/near-exact local village hit when user isn't searching an external town or landmark
  if (!isExternalTownQuery && !isLocalLandmarkQuery && localHits.length > 0 && localHits[0].score >= 0.92) {
    return results;
  }

  // External / Map Search via Ola Maps + Komoot Photon + OSM Nominatim (parallel local & regional queries)
  try {
    const queriesToRun: string[] = [];
    if (isExternalTownQuery) {
      // Run both raw (best for Photon + landmark names like "Bhavanisagar Dam") and Tamil Nadu scoped
      queriesToRun.push(canonicalQuery);
      if (!/tamil\s*nadu/i.test(canonicalQuery)) {
        queriesToRun.push(`${canonicalQuery}, Tamil Nadu`);
      }
    } else if (isLocalLandmarkQuery) {
      // Query local Puliyampatti, raw proximity-biased (Photon), and Erode district so nearest landmark ranks #1
      queriesToRun.push(`${canonicalQuery}, Punjai Puliyampatti`);
      queriesToRun.push(canonicalQuery);
      queriesToRun.push(`${canonicalQuery}, Erode, Tamil Nadu`);
    } else {
      queriesToRun.push(`${canonicalQuery}, Punjai Puliyampatti`);
      queriesToRun.push(canonicalQuery);
    }

    const predictionSets = await Promise.all(
      queriesToRun.map((q) => olaMapsService.autocomplete(q).catch(() => []))
    );

    let flatPredictions = predictionSets.flat();

    // Graceful retry for multi-word landmarks (e.g. "Bhavanisagar Dam" -> "Bhavanisagar Reservoir" / "Bhavanisagar")
    if (flatPredictions.length === 0 && canonicalQuery.includes(' ')) {
      const stripped = canonicalQuery
        .replace(/\b(dam|reservoir|bus\s*stand|stop|junction|nagar|colony|road|street)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped.length >= 3 && stripped.toLowerCase() !== canonicalQuery.toLowerCase()) {
        const retrySets = await Promise.all([
          olaMapsService.autocomplete(stripped).catch(() => []),
          olaMapsService.autocomplete(`${stripped}, Erode, Tamil Nadu`).catch(() => []),
        ]);
        flatPredictions = retrySets.flat();
      }
    }

    // Process up to 24 predictions BEFORE distance sorting so nearby matches aren't truncated early!
    for (const pred of flatPredictions.slice(0, 24)) {
      let lat = pred.lat;
      let lng = pred.lng;
      let address = pred.description || pred.mainText;

      if ((lat == null || lng == null) && pred.placeId) {
        const details = await olaMapsService.getPlaceDetails(pred.placeId).catch(() => null);
        if (details) {
          lat = details.lat;
          lng = details.lng;
          address = details.address || address;
        }
      }

      if (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
        const distFromZoneKm = Number(haversineKm(lat, lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
        // Filter out unrelated far-away places (> 160 km) unless user explicitly searched a distant city
        if (distFromZoneKm > 160 && !/\b(chennai|madurai|bangalore|bengaluru|trichy|hosur)\b/i.test(cleanQuery)) {
          continue;
        }

        // Deduplicate ONLY by physical coordinate proximity (< 250 m), NEVER by name alone —
        // two different "Government Hospital" or "Bus Stand" locations in Puliyampatti vs Erode must both be preserved!
        const duplicate = results.some((r) => haversineKm(r.lat, r.lng, lat!, lng!) < 0.25);

        if (!duplicate) {
          const shortSub =
            pred.secondaryText ||
            address
              .split(',')
              .slice(1, 4)
              .map((s) => s.trim())
              .filter((s) => s && !/^\d{6}$/.test(s) && s.toLowerCase() !== 'india')
              .slice(0, 2)
              .join(', ');

          results.push({
            name: pred.mainText,
            subtitle: shortSub || 'Tamil Nadu',
            address,
            lat,
            lng,
            distanceFromZoneKm: distFromZoneKm,
            inZone: distFromZoneKm <= ZONE_RADIUS_KM,
            source: 'ola_maps',
          });
        }
      }
    }
  } catch (err) {
    console.warn('[quickoraAiService] Map place lookup notice:', err);
  }

  const canonicalNorm = normalizeText(canonicalQuery);
  return results
    .sort((a, b) => {
      const aNorm = normalizeText(a.name);
      const bNorm = normalizeText(b.name);
      const aExact = aNorm === normalized || aNorm === canonicalNorm ? 2 : aNorm.startsWith(normalized) || aNorm.includes(normalized) ? 1 : 0;
      const bExact = bNorm === normalized || bNorm === canonicalNorm ? 2 : bNorm.startsWith(normalized) || bNorm.includes(normalized) ? 1 : 0;
      // For generic landmarks (hospital, bus stand, etc.), proximity to Puliyampatti ALWAYS beats far-away results!
      if (isLocalLandmarkQuery && aExact === bExact) {
        return a.distanceFromZoneKm - b.distanceFromZoneKm;
      }
      if (isLocalLandmarkQuery) {
        // Still prioritize nearby (< 35 km) matching landmarks over distant ones
        const aNear = a.distanceFromZoneKm <= 35 ? 1 : 0;
        const bNear = b.distanceFromZoneKm <= 35 ? 1 : 0;
        if (aNear !== bNear) return bNear - aNear;
      }
      if (aExact !== bExact) return bExact - aExact;
      return a.distanceFromZoneKm - b.distanceFromZoneKm;
    })
    .slice(0, 6);
}

/**
 * Decide whether a place query is unambiguous enough to auto-select candidate #0,
 * or whether we should show the structured Map Search Results picker so the user picks the exact spot.
 */
export function shouldShowPlacePicker(query: string, candidates: AiResolvedPlace[]): boolean {
  if (candidates.length <= 1) return false;

  const cleanQ = normalizeText(query);
  const top = candidates[0];
  const topNorm = normalizeText(top.name);

  // If 2+ distinct map locations share the exact same name (e.g. multiple "Government Hospital" / "Bus Stand"), ALWAYS let the user pick!
  const sameNameCount = candidates.filter((c) => normalizeText(c.name) === topNorm).length;
  if (sameNameCount > 1) return true;

  // Generic local landmarks without a specific town qualifier (e.g. "Government Hospital", "Bus Stand", "SBI Bank")
  const hasTownQualifier = EXTERNAL_TOWN_RE.test(query) || /puliyampatti|puliampatti/i.test(query);
  if (LOCAL_LANDMARK_RE.test(query) && !hasTownQualifier) {
    return true;
  }

  // Strong unique local village or unique external town match -> auto-select directly!
  const aliasedNorm = normalizeText(PLACE_ALIASES[cleanQ] || query);
  const isExactTop = topNorm === cleanQ || topNorm === aliasedNorm;
  if (isExactTop) return false;
  if (top.source === 'local_poi' && topNorm.startsWith(cleanQ)) return false;

  // Check if top is a clear unique match (e.g. "Bhavanisagar Dam" matching "Bhavanisagar Dam / Reservoir")
  if (topNorm.includes(cleanQ) && !candidates.slice(1).some((c) => normalizeText(c.name).includes(cleanQ))) {
    return false;
  }

  return true;
}

/**
 * Resolve current browser GPS coordinates into an AiResolvedPlace
 */
export async function detectGpsPickup(pois: Poi[]): Promise<AiResolvedPlace> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('GPS is not supported on this browser.');
  }

  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 30000,
    });
  });

  const lat = pos.coords.latitude;
  const lng = pos.coords.longitude;
  const distFromZoneKm = Number(haversineKm(lat, lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
  const closest = getClosestPoi([...FALLBACK_POIS, ...pois], lat, lng);

  let address = closest ? `Near ${closest.name}, Punjai Puliyampatti` : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  try {
    const rev = await olaMapsService.reverseGeocode(lat, lng);
    if (rev && rev.trim()) {
      address = rev.trim();
    }
  } catch {}

  const shortName =
    closest && haversineKm(lat, lng, closest.lat, closest.lng) <= 2.5
      ? `${closest.name} (GPS)`
      : address.split(',')[0].trim() || 'Current Location';

  return {
    name: shortName,
    subtitle: 'Live GPS Location',
    address,
    lat,
    lng,
    distanceFromZoneKm: distFromZoneKm,
    inZone: isInsideServiceZone(lat, lng),
    source: 'gps',
  };
}

/**
 * Compute real road route distance (OSRM) and authoritative live Supabase fares for all 5 vehicles
 */
export async function buildRideProposal(
  pickup: AiResolvedPlace,
  drop: AiResolvedPlace,
  preferredVehicleId?: string | null
): Promise<AiRideProposal> {
  const [configs, route] = await Promise.all([
    FeeConfigService.getAllTransportConfigs(false, false),
    getRoute(pickup.lat, pickup.lng, drop.lat, drop.lng),
  ]);

  const distanceKm =
    route && Number.isFinite(route.distanceKm) && route.distanceKm > 0
      ? route.distanceKm
      : calculateDistanceKm(pickup.lat, pickup.lng, drop.lat, drop.lng);

  const durationMin =
    route && route.durationMin > 0 ? route.durationMin : Math.max(4, Math.round(distanceKm * 2.5));

  const dropInsideZone = isInsideServiceZone(drop.lat, drop.lng);

  const quotes: AiVehicleQuote[] = ALL_VEHICLES.map((vehicle) => {
    const cfg = configs.find((c) => c.vehicle_type === vehicle.id) || FeeConfigService.getSyncConfig(vehicle.id);
    const calc = FeeConfigService.computeFare(cfg, distanceKm, 0);
    const allowed = dropInsideZone || isLongDistanceDropAllowed(vehicle.id);
    return {
      vehicle,
      fare: Math.round(calc.total),
      etaMins: vehicle.etaMins,
      allowed,
      disabledReason: !allowed && isBikeVehicle(vehicle.id) ? `> ${ZONE_RADIUS_KM} km` : undefined,
    };
  });

  const preferredQuote = preferredVehicleId
    ? quotes.find((q) => q.vehicle.id === preferredVehicleId && q.allowed)
    : undefined;
  const defaultQuote =
    preferredQuote ||
    quotes.find((q) => q.vehicle.id === 'taxi_auto' && q.allowed) ||
    quotes.find((q) => q.allowed) ||
    quotes[0];

  return {
    pickup,
    drop,
    distanceKm,
    durationMin,
    quotes,
    selectedVehicleId: defaultQuote.vehicle.id,
  };
}

/**
 * Fetch live Multi-Store Delivery fee rules directly from Supabase `delivery_fee_config`
 */
export async function fetchLiveMultiStoreSummary(): Promise<AiMultiStoreFeeSummary> {
  const cfg: Partial<DeliveryFeeConfig> = await CatalogService.fetchDeliveryFeeConfig('food', false);
  return {
    baseFee: Number(cfg.base_fee ?? DEFAULT_MULTI_STORE_CONFIG.base_fee),
    includedKm: Number(cfg.included_km ?? DEFAULT_MULTI_STORE_CONFIG.included_km),
    extraStopFee: Number(cfg.extra_stop_fee ?? DEFAULT_MULTI_STORE_CONFIG.extra_stop_fee),
    extraStopIncludedKm: Number(cfg.extra_stop_included_km ?? DEFAULT_MULTI_STORE_CONFIG.extra_stop_included_km),
    perKmRate: Number(cfg.extra_stop_per_km ?? cfg.fee_per_km ?? DEFAULT_MULTI_STORE_CONFIG.fee_per_km),
    maxStores: Number(cfg.max_stores_per_order ?? DEFAULT_MULTI_STORE_CONFIG.max_stores_per_order),
    maxInterStoreKm: Number(cfg.max_inter_store_km ?? DEFAULT_MULTI_STORE_CONFIG.max_inter_store_km),
    minExtraStoreSubtotal: Number(cfg.min_extra_store_subtotal ?? DEFAULT_MULTI_STORE_CONFIG.min_extra_store_subtotal),
  };
}

/**
 * Search LIVE active Supabase stores & available catalog items (ZERO mock data)
 */
export async function searchLiveDishes(
  query: string,
  preloadedStores?: Store[],
  preloadedItems?: CatalogItem[]
): Promise<{ matches: AiDishMatch[]; liveStores: Store[]; liveItems: CatalogItem[] }> {
  const [liveStores, liveItems] = await Promise.all([
    preloadedStores && preloadedStores.length > 0 ? Promise.resolve(preloadedStores) : CatalogService.fetchLiveStores(),
    preloadedItems && preloadedItems.length > 0 ? Promise.resolve(preloadedItems) : CatalogService.fetchLiveItems(),
  ]);

  const storeMap = new Map<string, Store>();
  for (const s of liveStores) {
    storeMap.set(s.id, s);
  }

  const cleanQuery = normalizeText(query);
  if (!cleanQuery) {
    return { matches: [], liveStores, liveItems };
  }

  const tokens = expandDishTokens(cleanQuery);
  const matches: AiDishMatch[] = [];

  for (const item of liveItems) {
    const store = storeMap.get(item.storeId);
    if (!store) continue;

    const hayName = normalizeText(item.name);
    const hayTa = normalizeText(item.nameTa || '');
    const hayCat = normalizeText(item.category || '');
    const hayDesc = normalizeText(item.description || '');
    const hayStore = normalizeText(store.name);

    let score = 0;

    if (hayName === cleanQuery || (hayTa && hayTa === cleanQuery)) {
      score = 100;
    } else if (hayName.includes(cleanQuery) || (hayTa && hayTa.includes(cleanQuery))) {
      score = 88;
    } else {
      let tokenHits = 0;
      for (const t of tokens) {
        if (hayName.includes(t) || (hayTa && hayTa.includes(t))) {
          score += 36;
          tokenHits++;
        } else if (hayCat.includes(t) || hayStore.includes(t)) {
          score += 22;
          tokenHits++;
        } else if (hayDesc.includes(t)) {
          score += 12;
          tokenHits++;
        } else {
          const words = hayName.split(' ');
          if (words.some((w) => w.length >= 4 && similarity(t, w) >= 0.72)) {
            score += 26;
            tokenHits++;
          }
        }
      }
      if (tokenHits === 0) score = 0;
    }

    if (score >= 22) {
      matches.push({ item, store, score });
    }
  }

  matches.sort((a, b) => b.score - a.score || (b.item.orderCount || 0) - (a.item.orderCount || 0));

  return {
    matches: matches.slice(0, 6),
    liveStores,
    liveItems,
  };
}

/**
 * Top nearby villages around Punjai Puliyampatti for 1-tap quick chips.
 */
export function getNearbyVillageSuggestions(pois: Poi[], excludeName?: string | null, limit = 7): AiResolvedPlace[] {
  const normalizedExclude = excludeName ? normalizeText(excludeName) : '';
  const majorVillageNames = new Set(FALLBACK_POIS.map((p) => normalizeText(p.name)));

  const seen = new Set<string>();
  const combined: Poi[] = [];
  for (const p of [...FALLBACK_POIS, ...(pois || [DEFAULT_PUNJAI_PULIYAMPATTI])]) {
    const key = normalizeText(p.name);
    if (!key || seen.has(key)) continue;
    if (/^\d/.test(p.name.trim())) continue;
    seen.add(key);
    combined.push(p);
  }

  const list = combined
    .map((p) => {
      const dist = Number(haversineKm(p.lat, p.lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
      const cleanName = p.name.charAt(0).toUpperCase() + p.name.slice(1);
      return {
        name: cleanName,
        nameTa: p.nameTa,
        subtitle: p.nameTa ? `${p.nameTa} · Local Village` : 'Punjai Puliyampatti Zone',
        address: p.nameTa ? `${cleanName} (${p.nameTa}), Punjai Puliyampatti` : `${cleanName}, Punjai Puliyampatti`,
        lat: p.lat,
        lng: p.lng,
        distanceFromZoneKm: dist,
        inZone: dist <= ZONE_RADIUS_KM,
        source: 'local_poi' as const,
        isMajor: majorVillageNames.has(normalizeText(p.name)),
      };
    })
    .filter((p) => p.inZone && normalizeText(p.name) !== normalizedExclude)
    .sort((a, b) => Number(b.isMajor) - Number(a.isMajor) || a.distanceFromZoneKm - b.distanceFromZoneKm);

  return list.slice(0, limit).map(({ isMajor: _m, ...rest }) => rest);
}

/**
 * Unified Free AI Analyzer (Tanglish / Tamil / English)
 */
export async function analyzeUserMessage(params: {
  message: string;
  lang: AiLang;
  awaitingField: 'pickup' | 'drop' | 'dish' | null;
  currentPickup?: string | null;
  currentDrop?: string | null;
  pois: Poi[];
  liveStores: Store[];
  liveItems: CatalogItem[];
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<AiIntentOutput> {
  const { message, lang, awaitingField, currentPickup, currentDrop, pois, liveStores, liveItems, history } = params;

  const localResult = parseIntentLocally(message, awaitingField, pois, liveItems, liveStores, lang);

  if (!_edgeFunctionDisabled) {
    try {
      const { data, error } = await supabase.functions.invoke('quickora-ai', {
        body: {
          message,
          lang,
          awaitingField,
          currentPickup: currentPickup || null,
          currentDrop: currentDrop || null,
          nearbyVillages: pois.slice(0, 35).map((p) => p.name),
          liveStoreNames: liveStores.slice(0, 20).map((s) => s.name),
          liveDishSamples: liveItems.slice(0, 25).map((i) => i.name),
          history: history.slice(-6),
        },
      });

      if (error || data?.fallback) {
        _edgeFunctionDisabled = true;
      } else if (data && typeof data.intent === 'string') {
        return {
          intent: data.intent as AiIntent,
          reply: typeof data.reply === 'string' ? data.reply : localResult.reply,
          pickupQuery: data.pickupQuery || localResult.pickupQuery,
          dropQuery: data.dropQuery || localResult.dropQuery,
          dishQuery: data.dishQuery || localResult.dishQuery,
          vehicleHint: data.vehicleHint || localResult.vehicleHint,
          useGpsPickup: Boolean(data.useGpsPickup || localResult.useGpsPickup),
          provider: data.provider || 'groq',
        };
      }
    } catch {
      _edgeFunctionDisabled = true;
    }
  }

  return localResult;
}

export function toLocationPoint(place: AiResolvedPlace): LocationPoint {
  return {
    latitude: place.lat,
    longitude: place.lng,
    address: place.address,
    name: place.name,
  };
}
