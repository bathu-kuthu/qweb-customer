import { supabase } from '../config/supabase';
import { CatalogItem, DeliveryFeeConfig, LocationPoint, Poi, Store, Vehicle } from '../types';
import { CatalogService } from './catalogService';
import { GroceryCatalogService, toCartCatalogItem } from './groceryCatalogService';
import { olaMapsService } from './olaMapsService';
import { getCachedLiveLocation, saveCachedLiveLocation } from '../utils/liveLocationCache';
import { fetchLocalPois, getClosestPoi, DEFAULT_PUNJAI_PULIYAMPATTI, FALLBACK_POIS } from './poiService';
import { ALL_VEHICLES, FeeConfigService, calculateDistanceKm, getRoute } from './rideService';
import { MULTI_STORE_RULE_DEFAULTS } from '../utils/multiStoreFee';
import aiNluCalibration from '../data/ai_nlu_calibration.json';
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
  | 'confirm_ride'
  | 'cancel_ride'
  | 'food_search'
  | 'grocery_search'
  | 'add_to_cart'
  | 'view_cart'
  | 'checkout_order'
  | 'restaurant_list'
  | 'multi_store_info'
  | 'landmark_info'
  | 'order_status'
  | 'greeting'
  | 'general';

export interface AiParsedOrderItem {
  query: string;
  quantity: number;
}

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

export interface AiHotelMatchGroup {
  store: Store;
  matchedItems: AiDishMatch[];
  allStoreItems: AiDishMatch[];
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
  confidence?: 'high' | 'low';
  orderItems?: AiParsedOrderItem[];
  checkoutReady?: boolean;
  domainHint?: 'food' | 'grocery' | 'transport';
}

const DISH_SYNONYMS: Record<string, string[]> = {
  paneer: ['panner', 'panneer', 'panir', 'pannir', 'pan ear', 'cottage cheese', 'பன்னீர்', 'பனீர்'],
  gravy: ['grevy', 'gravey', 'masala', 'curry', 'kulambu', 'kuzhambu', 'kurma', 'kuruma', 'chettinad', 'butter masala', 'கிரேவி', 'குழம்பு', 'மசாலா', 'குருமா'],
  biryani: ['briyani', 'biriyani', 'birani', 'biryani', 'பிரியாணி', 'பிரியானி'],
  chicken: ['chiken', 'chikken', 'chkn', 'kozhi', 'koli', 'சிக்கன்', 'கோழி'],
  mutton: ['muton', 'aatu', 'aattukkari', 'மட்டன்', 'ஆட்டுக்கறி'],
  parotta: ['parota', 'parata', 'barotta', 'porotta', 'பரோட்டா', 'புரோட்டா'],
  dosa: ['dosai', 'dhosa', 'roast', 'ghee roast', 'masala dosa', 'kal dosa', 'தோசை', 'ரோஸ்ட்'],
  idli: ['idly', 'iddli', 'itli', 'இட்லி'],
  meals: ['sapadu', 'saapadu', 'lunch', 'thali', 'full meals', 'சாப்பாடு', 'மீல்ஸ்'],
  rice: ['fried rice', 'arisi', 'ponni', 'sadham', 'sadam', 'சாதம்', 'அரிசி', 'பொன்னி', 'ஃப்ரைடு ரைஸ்'],
  noodles: ['noodle', 'hakka', 'maggi', 'maggie', 'நூடுல்ஸ்', 'மேகி'],
  soup: ['soop', 'சூப்'],
  grill: ['tandoori', 'bbq', 'shawarma', 'al faham', 'alfaham', 'கிரில்', 'தந்தூரி', 'ஷவர்மா'],
  chapati: ['chappathi', 'chapathi', 'roti', 'naan', 'phulka', 'சப்பாத்தி', 'ரொட்டி', 'நான்'],
  poori: ['puri', 'பூரி'],
  pongal: ['ven pongal', 'பொங்கல்'],
  vada: ['vadai', 'medhu vadai', 'வடை'],
  mushroom: ['kalan', 'kaalan', 'காளான்'],
  gobi: ['cauliflower', 'manchurian', 'gobi 65', 'கோபி', 'காலிஃபிளவர்'],
  milk: ['paal', 'pal', 'aavin', 'dairy', 'பால்', 'ஆவின்'],
  tomato: ['thakkali', 'takali', 'takkali', 'தக்காளி'],
  onion: ['vengayam', 'chinna vengayam', 'periya vengayam', 'வெங்காயம்'],
  potato: ['urulai', 'urulaikilangu', 'urulaikizhangu', 'உருளைக்கிழங்கு', 'உருளை'],
  egg: ['muttai', 'mutta', 'eggs', 'omelette', 'omlet', 'முட்டை', 'ஆம்லெட்'],
  oil: ['ennai', 'yennai', 'sunflower oil', 'gold winner', 'cooking oil', 'எண்ணெய்'],
  banana: ['vazhaipazham', 'valaipalam', 'yelakki', 'pazham', 'வாழைப்பழம்', 'பழம்'],
  apple: ['apples', 'fruit', 'fruits', 'ஆப்பிள்'],
  coffee: ['kaapi', 'kapi', 'filter coffee', 'காபி'],
  tea: ['chai', 'chaya', 'டீ'],
};

const TAMIL_WORD_TRANSLATIONS: Array<[RegExp, string]> = [
  [/பன்னீர்|பனீர்/g, ' paneer '],
  [/கிரேவி|குழம்பு|மசாலா|குருமா/g, ' gravy '],
  [/பிரியாணி|பிரியானி/g, ' biryani '],
  [/சிக்கன்|கோழி/g, ' chicken '],
  [/மட்டன்|ஆட்டுக்கறி/g, ' mutton '],
  [/பரோட்டா|புரோட்டா/g, ' parotta '],
  [/தோசை|ரோஸ்ட்/g, ' dosa '],
  [/இட்லி/g, ' idli '],
  [/சாப்பாடு|மீல்ஸ்/g, ' meals '],
  [/ஃப்ரைடு ரைஸ்/g, ' fried rice '],
  [/சாதம்|அரிசி|பொன்னி/g, ' rice '],
  [/நூடுல்ஸ்|மேகி/g, ' noodles '],
  [/சப்பாத்தி|ரொட்டி|நான்/g, ' chapati '],
  [/பூரி/g, ' poori '],
  [/பொங்கல்/g, ' pongal '],
  [/வடை/g, ' vada '],
  [/காளான்/g, ' mushroom '],
  [/காலிஃபிளவர்/g, ' gobi '],
  [/தக்காளி/g, ' tomato '],
  [/வெங்காயம்/g, ' onion '],
  [/உருளைக்கிழங்கு|உருளை/g, ' potato '],
  [/பால்|ஆவின்/g, ' milk '],
  [/முட்டை|ஆம்லெட்/g, ' egg '],
  [/எண்ணெய்/g, ' oil '],
  [/வாழைப்பழம்/g, ' banana '],
  [/ஆப்பிள்/g, ' apple '],
  [/காபி/g, ' coffee '],
  [/டீ/g, ' tea '],
  [/புஞ்சை புளியம்பட்டி|புளியம்பட்டி/g, ' punjai puliyampatti '],
  [/காவிலிபாளையம்|காவிலிப்பாளையம்/g, ' kavilipalayam '],
  [/டேம்சிட்டி|டேம் சிட்டி/g, ' damcity '],
  [/வடுகபாளையம்/g, ' vadugapalayam '],
  [/கொப்பம்பாளையம்/g, ' koppampalayam '],
  [/புங்கம்பள்ளி/g, ' pungampalli '],
  [/முதுதுறை/g, ' muduthurai '],
  [/நல்லூர்/g, ' nallur '],
  [/மாதம்பாளையம்/g, ' madhampalayam '],
  [/சத்தியமங்கலம்|சத்தி/g, ' sathyamangalam '],
  [/அன்னூர்/g, ' annur '],
  [/அவிநாசி/g, ' avinashi '],
  [/கோபிசெட்டிபாளையம்/g, ' gobichettipalayam '],
  [/மேட்டுப்பாளையம்/g, ' mettupalayam '],
  [/பவானிசாகர்/g, ' bhavanisagar '],
  [/பண்ணாரி/g, ' bannari '],
  [/சிறுமுகை/g, ' sirumugai '],
  [/கருமத்தம்பட்டி/g, ' karumathampatti '],
  [/திருப்பூர்/g, ' tiruppur '],
  [/ஈரோடு/g, ' erode '],
  [/கோயம்புத்தூர்|கோவை/g, ' coimbatore '],
  [/பஸ்\s*ஸ்டாண்ட்|பேருந்து\s*நிலையம்/g, ' bus stand '],
  [/பஸ்\s*ஸ்டாப்|பேருந்து\s*நிறுத்தம்/g, ' bus stop '],
  [/மருத்துவமனை|ஹாஸ்பிடல்|ஆஸ்பத்திரி/g, ' hospital '],
  [/கோவில்|கோயில்/g, ' temple '],
  [/பள்ளி|பள்ளிக்கூடம்/g, ' school '],
  [/கல்லூரி/g, ' college '],
  [/அரசு/g, ' government '],
  [/தெரு|வீதி/g, ' street '],
  [/சாலை|ரோடு/g, ' road '],
  [/நகர்/g, ' nagar '],
  [/ரேஷன்\s*கடை/g, ' ration shop '],
  [/பஞ்சாயத்து/g, ' panchayat '],
  [/தண்ணீர்\s*தொட்டி/g, ' water tank '],
  [/போகணும்|போகவேண்டும்|போகனும்|போனும்/g, ' poganum '],
  [/வேணும்|வேண்டும்/g, ' venum '],
  [/இருந்து/g, ' irundhu '],
  [/ஆட்டோ/g, ' auto '],
  [/பைக்/g, ' bike '],
  [/கார்|கேப்|டாக்ஸி/g, ' cab '],
];

const TAMIL_VOWELS: Record<string, string> = {
  அ: 'a', ஆ: 'aa', இ: 'i', ஈ: 'ee', உ: 'u', ஊ: 'oo',
  எ: 'e', ஏ: 'e', ஐ: 'ai', ஒ: 'o', ஓ: 'o', ஔ: 'au',
};

const TAMIL_CONSONANTS: Record<string, string> = {
  க: 'k', ங: 'ng', ச: 's', ஞ: 'ny', ட: 't', ண: 'n',
  த: 'th', ந: 'n', ப: 'p', ம: 'm', ய: 'y', ர: 'r',
  ல: 'l', வ: 'v', ழ: 'zh', ள: 'l', ற: 'r', ன: 'n',
  ஜ: 'j', ஷ: 'sh', ஸ: 's', ஹ: 'h',
};

const TAMIL_MATRAS: Record<string, string> = {
  'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo',
  'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au',
};

/**
 * Converts Tamil script and speech-to-text Tanglish homophones into canonical searchable text
 * so Tamil voice (`ta-IN`), Tanglish voice (`ta-IN` / `en-IN`), and typed Tanglish all work seamlessly.
 */
export function normalizeVoiceAndTanglish(raw: string): string {
  if (!raw) return '';
  let text = raw.trim();

  // 1. Replace known Tamil words with canonical Latin tokens while keeping original words too
  for (const [pattern, replacement] of TAMIL_WORD_TRANSLATIONS) {
    text = text.replace(pattern, replacement);
  }

  // 2. Phonetic transliteration for any remaining Tamil Unicode characters
  if (TAMIL_SCRIPT_RE.test(text)) {
    let out = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (TAMIL_VOWELS[ch]) {
        out += TAMIL_VOWELS[ch];
      } else if (TAMIL_CONSONANTS[ch]) {
        const base = TAMIL_CONSONANTS[ch];
        if (next === '்') {
          out += base;
          i++;
        } else if (next && TAMIL_MATRAS[next]) {
          out += base + TAMIL_MATRAS[next];
          i++;
        } else {
          out += base + 'a';
        }
      } else if (!TAMIL_MATRAS[ch] && ch !== '்' && ch !== 'ஃ') {
        out += ch;
      }
    }
    text = out;
  }

  // 3. Fix common en-IN / ta-IN speech-to-text homophones for Tanglish
  text = text
    .replace(/\b(in a coup|in a ku|yenakku|enaku|ena ku)\b/gi, 'enakku')
    .replace(/\b(pan ear|panner|panneer|panir|pannir|funny)\b/gi, 'paneer')
    .replace(/\b(grevy|gravey|kirevi|kuzhambu|kulambu)\b/gi, 'gravy')
    .replace(/\b(venom|when um|veenum|venam\s+illa)\b/gi, 'venum')
    .replace(/\b(poga\s*num|poke\s*a\s*num|pokanum|poganam|ponum|po\s*num|bogano|boganum)\b/gi, 'poganum')
    .replace(/\b(cavalry\s*palayam|kavali\s*palayam|kavili\s*palayam|kavilipalyam|kavilipaalaiyam|kavilipalaiyam|kavilipalam)\b/gi, 'kavilipalayam')
    .replace(/\b(puliya\s*patti|puliampatti|puliyampati|puliyambatti)\b/gi, 'puliyampatti')
    .replace(/\b(vaduga\s*palayam|vadugapalyam|vadugapaalaiyam)\b/gi, 'vadugapalayam')
    .replace(/\b(koppam\s*palayam|kopam\s*palayam|koppampalyam|koppampaalaiyam)\b/gi, 'koppampalayam')
    .replace(/paalaiyam\b/gi, 'palayam')
    .replace(/palaiyam\b/gi, 'palayam')
    .replace(/\b(sathy\s*mangalam|sathymangalam|sathiyamangalam)\b/gi, 'sathyamangalam')
    .replace(/\b(briyani|biriyani|birani)\b/gi, 'biryani')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
}

const VEHICLE_KEYWORDS: Array<{ id: string; patterns: string[] }> = [
  { id: 'taxi_bike', patterns: ['bike', 'two wheeler', '2 wheeler', 'scooter', 'பைக்'] },
  { id: 'taxi_auto', patterns: ['auto', 'rickshaw', 'ஆட்டோ'] },
  { id: 'taxi_car', patterns: ['cab', 'car', 'taxi', 'ac car', 'sedan', 'கார்', 'கேப்', 'டாக்ஸி'] },
  { id: 'log_mini_auto', patterns: ['tata ace', 'mini truck', 'ace', 'cargo auto', 'டாடா ஏஸ்'] },
  { id: 'log_truck', patterns: ['pickup truck', 'lorry', 'truck', 'heavy', 'லாரி'] },
];

const CALIBRATION_DATA = aiNluCalibration as {
  intent_token_weights?: Record<string, Record<string, number>>;
  domain_token_weights?: Record<string, Record<string, number>>;
  poi_aliases?: Record<string, string>;
  grocery_keywords?: string[];
  vehicle_keywords?: Record<string, string[]>;
};

const CALIBRATED_GROCERY_TERMS: string[] = Array.isArray(CALIBRATION_DATA.grocery_keywords)
  ? CALIBRATION_DATA.grocery_keywords
    .map((s) => String(s).toLowerCase().trim())
    .filter((s) => s.length >= 3)
  : [];

const PLACE_ALIASES: Record<string, string> = {
  ...(Object.fromEntries(
    Object.entries(CALIBRATION_DATA.poi_aliases || {}).filter(([k]) => k !== 'town')
  )),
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

const EDGE_FUNCTION_ENABLED = import.meta.env.VITE_ENABLE_AI_EDGE_FUNCTION === 'true';
const EDGE_COOLDOWN_MS = 60_000; // 60s backoff on transient Edge Function errors (never latches permanently)
const DAILY_LLM_QUOTA_KEY = 'qkr_ai_llm_daily_v1';
const DAILY_LLM_MAX_CALLS = 25;

let _edgeFunctionCooldownUntilMs = 0;
let _aiRouterTelemetry = { localHandled: 0, llmEscalated: 0, quotaFallback: 0 };

export function getAiRouterStats() {
  return { ..._aiRouterTelemetry };
}

function consumeDailyLlmQuota(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = localStorage.getItem(DAILY_LLM_QUOTA_KEY);
    let count = 0;
    if (raw) {
      const parsed = JSON.parse(raw) as { date?: string; count?: number };
      if (parsed?.date === today && typeof parsed.count === 'number') {
        count = parsed.count;
      }
    }
    if (count >= DAILY_LLM_MAX_CALLS) {
      return false;
    }
    localStorage.setItem(DAILY_LLM_QUOTA_KEY, JSON.stringify({ date: today, count: count + 1 }));
    return true;
  } catch {
    return true;
  }
}

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSlot(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPatternToken(textLower: string, pattern: string): boolean {
  const p = pattern.toLowerCase().trim();
  if (!p) return false;
  if (/^[a-z0-9\s]+$/.test(p)) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(p)}(?:$|[^a-z0-9])`, 'i');
    return re.test(textLower);
  }
  return textLower.includes(p);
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
  const calibratedVehicles = CALIBRATION_DATA.vehicle_keywords;
  if (calibratedVehicles) {
    for (const [id, patterns] of Object.entries(calibratedVehicles)) {
      if (Array.isArray(patterns) && patterns.some((p) => matchesPatternToken(lower, p))) {
        return id;
      }
    }
  }
  for (const entry of VEHICLE_KEYWORDS) {
    if (entry.patterns.some((p) => matchesPatternToken(lower, p))) {
      return entry.id;
    }
  }
  return null;
}

function stripVehicleAndFillerWords(raw: string): string {
  const normalized = normalizeVoiceAndTanglish(raw);
  return normalized
    .replace(
      /\b(enakku|enaku|yenakku|naa|naan|ipo|ippo|book|need|want|venum|vendum|please|pls|la|ku|irundhu|irunthu|from|to|poganum|ponum|pokanum|poga|drop|pickup|pick up|pick|ride|bike|auto|cab|car|taxi|tata ace|truck|nearby|near|place|location|spot|go|going|want to go|send|me|a|an|the|for|at|in|on|oru)\b/gi,
      ' '
    )
    .replace(/(எனக்கு|நான்|இப்போ|இருந்து|போகணும்|போகவேண்டும்|ஆட்டோ|பைக்|கார்|வேண்டும்|வேணும்|டிராப்|பிக்கப்)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripDishFillerWords(raw: string): string {
  const normalized = normalizeVoiceAndTanglish(raw);
  return normalized
    .replace(
      /\b(enakku|enaku|yenakku|naa|naan|oru|rendu|moonu|konjam|find|search|show|where|is|can|i|get|want|need|venum|vendum|vaanganum|vanganum|kudu|kudunga|enga|irukku|iruka|irukka|endha|entha|hotel|restaurant|shop|kadai|la|irundhu|order|book|pannu|pannunga|pannanum|dish|food|grocery|groceries|eat|hungry|saapda|sapda|sapadu|saapadu|me|a|an|the|some|please|pls|add|to|cart)\b/gi,
      ' '
    )
    .replace(/(எனக்கு|நான்|ஒரு|இரண்டு|கொஞ்சம்|எங்க|இருக்கு|எந்த|ஹோட்டல்|கடை|வேணும்|வேண்டும்|வாங்கணும்|கொடு|கொடுங்க|ஆர்டர்|பண்ணு|பண்ணுங்க|உணவு|மளிகை|சாப்பிட)/g, ' ')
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

const GROCERY_KEYWORD_RE =
  /\b(grocery|groceries|maligai|supermarket|ponni|rice|arisi|dal|paruppu|toor|urad|moong|oil|ennai|sunflower|gingelly|milk|paal|aavin|curd|thayir|butter|ghee|tomato|thakkali|onion|vengayam|potato|urulai|carrot|beans|egg|muttai|sugar|sakkarai|jaggery|vellam|salt|uppu|atta|maida|rava|soap|shampoo|detergent|biscuit|tea|banana|apple|vegetables|veggies|fruits|kg|kgs|gm|gms|ltr|litre|litres|ml)\b/i;

const GROCERY_TAMIL_RE =
  /(மளிகை|அரிசி|பொன்னி|பருப்பு|எண்ணெய்|பால்|தயிர்|தக்காளி|வெங்காயம்|உருளை|முட்டை|சர்க்கரை|உப்பு|காய்கறி|பழம்|பிஸ்கட்)/;

const FOOD_DISH_GUARD_RE =
  /\b(biryani|briyani|parotta|parota|dosa|dosai|masala\s+dosa|idli|idly|meals|sapadu|saapadu|filter\s+coffee|chicken\s+biryani|chicken\s+65|chicken\s+fried\s+rice|chicken\s+gravy|mutton|paneer|tandoori|shawarma|gravy|chapati|roti|naan|poori|pongal|vada|noodles|fried\s+rice)\b/i;

const PACK_UNIT_FOLLOWING_RE = /^(?:kg|kgs|g|gm|gms|grams?|l|ltr|ltrs|litre|litres|ml)\b/i;

const QUANTITY_ITEM_RE =
  /\b(\d{1,2})\s*(?:x|nos?|plates?|packets?|packs?|pcs?)?\s+(?!kg\b|kgs\b|g\b|gm\b|gms\b|grams?\b|l\b|ltr\b|ltrs\b|litres?\b|ml\b)([a-z0-9][a-z0-9\s]{1,40})/i;

const EXPLICIT_ORDER_VERB_RE =
  /\b(add|add\s+pannu|add\s+pannunga|add\s+to\s+cart|cart[\s-]*(?:la|il)?\s*podu|podu\s+cart|order|buy|want|give|pack|kodu|kudunga|pannu|pannunga|podu|venum|vendum|vaanganum|vanganum)\b/i;

const EXPLICIT_ORDER_TAMIL_RE = /(சேர்|வாங்க|ஆர்டர்|கொடு|கொடுங்க|வேணும்|வேண்டும்|பண்ணு|போடு)/;

const NON_UNIT_QTY_ITEM_RE =
  /\b([1-9]|1\d|20)\s+(?!kg\b|kgs\b|g\b|gm\b|gms\b|grams?\b|l\b|ltr\b|ltrs\b|litres?\b|ml\b|km\b|mins?\b)[a-z]/i;

const ADD_TO_CART_RE =
  /\b(add\s+pannu|add\s+pannunga|add\s+to\s+cart|cart[\s-]*(?:la|il)?\s*podu|podu\s+cart|order\s+pannu|pack\s+pannu)\b/i;

function extractOrderItems(raw: string): AiParsedOrderItem[] {
  const sanitized = sanitizeSlot(raw) || '';
  const normalized = normalizeVoiceAndTanglish(sanitized);
  const parts = normalized.split(/\s*(?:,|&|\band\b|\baprom\b|\bplus\b)\s*/i);
  const items: AiParsedOrderItem[] = [];

  for (const part of parts) {
    const cleanPart = part.trim();
    if (!cleanPart) continue;
    const m = cleanPart.match(QUANTITY_ITEM_RE);
    if (m) {
      const restTrimmed = m[2].trim();
      if (!PACK_UNIT_FOLLOWING_RE.test(restTrimmed)) {
        const qty = Math.max(1, Math.min(20, parseInt(m[1], 10) || 1));
        const itemText = sanitizeSlot(stripDishFillerWords(restTrimmed) || restTrimmed);
        if (itemText && itemText.length >= 2 && !/^(km|min|mins|rupees|rs|stores?)$/i.test(itemText)) {
          items.push({ query: itemText, quantity: qty });
          continue;
        }
      }
    }
    const stripped = sanitizeSlot(stripDishFillerWords(cleanPart));
    if (stripped && stripped.length >= 2) {
      items.push({ query: stripped, quantity: 1 });
    }
  }

  return items.slice(0, 4);
}

function scoreCalibratedKeywords(lowerText: string): {
  bestIntent: AiIntent | null;
  bestScore: number;
  domainHint: 'food' | 'grocery' | 'transport' | undefined;
} {
  const padded = ` ${lowerText} `;
  const intentWeights = CALIBRATION_DATA.intent_token_weights || {};
  let bestIntent: AiIntent | null = null;
  let bestScore = 0;

  for (const [intent, tokenMap] of Object.entries(intentWeights)) {
    if (!tokenMap || typeof tokenMap !== 'object') continue;
    let score = 0;
    for (const [tok, weight] of Object.entries(tokenMap)) {
      const t = String(tok).toLowerCase().trim();
      if (!t || t.length < 2) continue;
      if (lowerText === t || padded.includes(` ${t} `)) {
        score += Number(weight) || 0;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIntent = intent as AiIntent;
    }
  }

  const domWeights = CALIBRATION_DATA.domain_token_weights || {};
  let bestDomain: 'food' | 'grocery' | 'transport' | undefined;
  let bestDomScore = 0;
  for (const dom of ['food', 'grocery', 'transport'] as const) {
    const tokenMap = domWeights[dom];
    if (!tokenMap) continue;
    let s = 0;
    for (const [term, w] of Object.entries(tokenMap)) {
      const t = String(term).toLowerCase().trim();
      if (!t || t.length < 2) continue;
      if (padded.includes(` ${t} `)) s += Number(w) || 0;
    }
    if (s > bestDomScore) {
      bestDomScore = s;
      bestDomain = dom;
    }
  }

  return {
    bestIntent: bestScore >= 0.85 ? bestIntent : null,
    bestScore,
    domainHint: bestDomScore >= 0.6 ? bestDomain : undefined,
  };
}

/**
 * Local zero-latency NLU parser (Tanglish + Tamil + English)
 * Trained on Rides (local + external map places), Live Food/Grocery search, Cart/Checkout actions, and Multi-Store Delivery Rules.
 */
export function parseIntentLocally(
  message: string,
  awaitingField: 'pickup' | 'drop' | 'dish' | null,
  pois: Poi[],
  liveItems: CatalogItem[],
  liveStores: Store[],
  lang: AiLang
): AiIntentOutput {
  const rawTrimmed = sanitizeSlot(message) || message.trim();
  const normalizedMsg = normalizeVoiceAndTanglish(rawTrimmed);
  const trimmed = sanitizeSlot(normalizedMsg) || rawTrimmed;
  const lower = trimmed.toLowerCase();
  const vehicleHint = detectVehicleHint(lower) || detectVehicleHint(rawTrimmed.toLowerCase());
  const calibration = scoreCalibratedKeywords(lower);

  // 0. Ride cancellation ("cancel my ride", "cancel ride", "ride cancel pannu", "ரைடு ரத்து")
  if (
    /\b(cancel\s+(?:my\s+|the\s+|this\s+)?(?:ride|cab|auto|bike|booking|trip)|ride\s+cancel(?:\s+pannu|\s+pannunga)?|drop\s+cancel)\b/i.test(
      lower
    ) ||
    /(ரைடு\s*ரத்து|பயணம்\s*ரத்து|கேன்சல்)/.test(rawTrimmed)
  ) {
    return {
      intent: 'cancel_ride',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
      domainHint: 'transport',
    };
  }

  // 0a. Explicit Checkout / View Cart / Order Status intents
  if (
    /\b(checkout|place\s+order|confirm\s+order|pay\s+now|checkout\s+pannu|order\s+confirm\s+pannu)\b/i.test(lower) ||
    /(செக்அவுட்|ஆர்டர்\s*உறுதி)/.test(rawTrimmed)
  ) {
    return {
      intent: 'checkout_order',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
      checkoutReady: true,
    };
  }

  if (
    /\b(view\s+cart|open\s+cart|show\s+cart|my\s+cart|cart\s+kaattu|cart\s+paaru)\b/i.test(lower) ||
    /^(cart|koodai)$/i.test(lower) ||
    /(கூடையை\s*காட்டு|கார்ட்)/.test(rawTrimmed)
  ) {
    return {
      intent: 'view_cart',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  if (
    /\b(order\s+status|track\s+(?:my\s+)?order|where\s+is\s+(?:my\s+)?order|order\s+enga|delivery\s+status)\b/i.test(lower) ||
    /(ஆர்டர்\s*நிலை|என்\s*ஆர்டர்)/.test(rawTrimmed)
  ) {
    return {
      intent: 'order_status',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  // 0b. Instant Ride Confirmation ("ok", "confirm", "book pannu", "yes", "sari", "சரி", "புக் பண்ணு")
  if (
    /^(ok|okay|yes|confirm|book|sari|seri|done|sure|go ahead|book\s+pannu|book\s+pannunga|confirm\s+pannu|confirm\s+pannunga|ride\s+confirm|auto\s+book\s+pannu|cab\s+book\s+pannu|சரி|ஓகே|புக்|புக்\s*பண்ணு|புக்\s*செய்|உறுதி|போலாம்)$/i.test(
      rawTrimmed
    ) ||
    /^(ok|okay|yes|confirm|book|sari|seri|done|sure|book\s+pannu|book\s+pannunga|confirm\s+pannu|confirm\s+pannunga)$/i.test(
      lower
    )
  ) {
    return {
      intent: 'confirm_ride',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  // 0c. Multi-store delivery fee / rules query
  const isMultiStoreQuery =
    /\b(multi[\s-]?store|2\s*stores?|3\s*stores?|two\s*stores?|three\s*stores?|rendu\s*(?:kadai|hotel|shop|store)|moonu\s*(?:kadai|hotel|shop|store)|extra\s*stop|extra\s*store|delivery\s*(?:charge|fee)|base\s*fee|combine\s*order|same\s*cart)\b/i.test(
      lower
    ) || /(இரண்டு\s*கடை|மூன்று\s*கடை|டெலிவரி\s*கட்டணம்|கூட்டு\s*ஆர்டர்)/.test(rawTrimmed);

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
      confidence: 'high',
    };
  }

  const isGpsPhrase =
    /\b(gps|current location|my location|live location|here|near me|ippo irukka|en location)\b/i.test(lower) ||
    /(என் இடம்|தற்போதைய இடம்)/.test(rawTrimmed);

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
      confidence: 'high',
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
        confidence: 'high',
      };
    }
  }

  // 3. Explicit "Y poganum" / "Y ku poganum" / "drop Y" / "go to Y"
  const dropPhrase =
    trimmed.match(/(.+?)(?:ku|kku)?\s+(?:poganum|ponum|pokanum|poga\s+venum|poga|drop\s+venum|போகணும்|போகவேண்டும்)/i) ||
    trimmed.match(/(?:drop\s+(?:at|to|is)?|going\s+to|go\s+to|ride\s+to|auto\s+to|cab\s+to|bike\s+to)\s+(.+)/i);
  if (dropPhrase) {
    const dClean = stripVehicleAndFillerWords(dropPhrase[1]).replace(/(?:ku|kku)$/i, '').trim();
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
        confidence: 'high',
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
        confidence: 'high',
      };
    }
  }

  // 4. Direct place name check (Check BEFORE food fallback so place names like "Kavilipalayam" or "Annur" are NEVER mistaken for dishes!)
  const strippedPlaceCandidate = sanitizeSlot(stripVehicleAndFillerWords(trimmed).replace(/(?:ku|kku)$/i, '')) || '';
  const directPoiHit = matchLocalPois([...FALLBACK_POIS, ...pois], rawTrimmed, 1);
  const isKnownPlace =
    (directPoiHit.length > 0 && directPoiHit[0].score >= 0.74) ||
    EXTERNAL_TOWN_RE.test(lower) ||
    LOCAL_LANDMARK_RE.test(lower);

  const hasCalibratedGroceryPhrase =
    lower.length >= 4 &&
    CALIBRATED_GROCERY_TERMS.some((kw) => matchesPatternToken(lower, kw));

  const isFoodDishGuard = FOOD_DISH_GUARD_RE.test(lower);

  const isGroceryContext =
    GROCERY_KEYWORD_RE.test(lower) ||
    GROCERY_TAMIL_RE.test(rawTrimmed) ||
    (!isFoodDishGuard && (calibration.domainHint === 'grocery' || hasCalibratedGroceryPhrase));

  const looksLikeFoodKeyword =
    isGroceryContext ||
    /\b(food|dish|biryani|briyani|parotta|parota|dosa|dosai|idli|idly|meals|sapadu|saapadu|soup|hotel|restaurant|mess|menu|chicken|mutton|paneer|panner|gravy|masala|curry|kulambu|kuzhambu|chapati|roti|naan|poori|pongal|vada|vadai|mushroom|noodles|maggi|fried\s*rice|veg|snack|juice|order\s+food|hungry|saapda|sapda)\b/i.test(
      lower
    ) ||
    /(பிரியாணி|பன்னீர்|கிரேவி|குழம்பு|மசாலா|தோசை|பரோட்டா|இட்லி|சாப்பாடு|சிக்கன்|மட்டன்|உணவு|ஹோட்டல்|மளிகை|தக்காளி|வெங்காயம்|பால்|முட்டை|அரிசி)/.test(
      rawTrimmed
    );

  // 4b. Landmark / local village info query ("where is kavilipalayam", "nearby villages", "bus stand enga irukku")
  if (
    !looksLikeFoodKeyword &&
    (/\b(where\s+is|how\s+far|evlo\s+km|distance\s+to|nearby\s+villages?|nearby\s+landmarks?|which\s+villages?|service\s+area|enga\s+irukku)\b/i.test(
      lower
    ) ||
      /(எங்கே\s*இருக்கு|அருகிலுள்ள\s*கிராமம்|எத்தனை\s*கி\.மீ)/.test(rawTrimmed))
  ) {
    const cleanedLandmark = stripVehicleAndFillerWords(trimmed)
      .replace(/\b(where|is|how|far|evlo|km|distance|nearby|villages?|landmarks?|which|service|area|enga|irukku)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      intent: 'landmark_info',
      reply: '',
      pickupQuery: null,
      dropQuery: cleanedLandmark.length >= 2 ? cleanedLandmark : null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
      domainHint: 'transport',
    };
  }

  const looksLikeRideKeyword =
    Boolean(vehicleHint) ||
    /\b(ride|book\s+ride|drop|pickup|travel|poganum|ponum|transport|parcel|village)\b/i.test(lower) ||
    /(பயணம்|ரைடு|டிராப்|பிக்கப்|போகணும்)/.test(rawTrimmed);

  if (awaitingField === 'pickup' && !looksLikeFoodKeyword) {
    const cleaned = strippedPlaceCandidate || trimmed;
    return {
      intent: 'set_pickup',
      reply: '',
      pickupQuery: cleaned,
      dropQuery: null,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  if (awaitingField === 'drop' && !looksLikeFoodKeyword) {
    const cleaned = strippedPlaceCandidate || trimmed;
    return {
      intent: 'set_drop',
      reply: '',
      pickupQuery: null,
      dropQuery: cleaned,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  // If user mentioned a known place (and not a food dish like "gobi manchurian"), treat as set_drop immediately!
  if (isKnownPlace && !looksLikeFoodKeyword) {
    return {
      intent: 'set_drop',
      reply: '',
      pickupQuery: null,
      dropQuery: strippedPlaceCandidate || trimmed,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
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
      confidence: 'high',
    };
  }

  // 6. Greeting (checked before awaitingField === 'dish' so "hi" / "vanakkam" never triggers dish not found)
  if (/^(hi|hello|hey|vanakkam|வணக்கம்|good\s+(morning|afternoon|evening))\b/i.test(lower)) {
    return {
      intent: 'greeting',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  // 7. General Ride intent (checked before awaitingField === 'dish' so "auto venum" / "ride book pannu" works anytime)
  if (looksLikeRideKeyword && !looksLikeFoodKeyword) {
    return {
      intent: 'ride_booking',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: null,
      vehicleHint,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
    };
  }

  // 8. Food / Dish / Grocery search & Direct Add-to-Cart
  const cleanedDishCandidate = sanitizeSlot(stripDishFillerWords(trimmed)) || '';
  const searchDishStr = cleanedDishCandidate || trimmed;
  const matchesLiveDishOrStore =
    liveItems.some((item) => {
      const n = item.name.toLowerCase();
      return searchDishStr.length >= 3 && (n.includes(searchDishStr.toLowerCase()) || searchDishStr.toLowerCase().includes(n));
    }) || liveStores.some((s) => searchDishStr.length >= 3 && s.name.toLowerCase().includes(searchDishStr.toLowerCase()));

  const extractedOrderItems = extractOrderItems(rawTrimmed);
  const hasOrderVerb = EXPLICIT_ORDER_VERB_RE.test(lower) || EXPLICIT_ORDER_TAMIL_RE.test(rawTrimmed);
  const hasNonUnitCount = NON_UNIT_QTY_ITEM_RE.test(lower);
  const hasExplicitQtyOrAdd =
    ADD_TO_CART_RE.test(lower) ||
    ((hasOrderVerb || hasNonUnitCount) && (looksLikeFoodKeyword || matchesLiveDishOrStore) && extractedOrderItems.length > 0);

  if (hasExplicitQtyOrAdd && (looksLikeFoodKeyword || matchesLiveDishOrStore || extractedOrderItems.length > 0)) {
    const primaryDish = sanitizeSlot(extractedOrderItems[0]?.query || cleanedDishCandidate || rawTrimmed);
    return {
      intent: 'add_to_cart',
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: primaryDish,
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: 'high',
      orderItems:
        extractedOrderItems.length > 0
          ? extractedOrderItems
          : primaryDish
            ? [{ query: primaryDish, quantity: 1 }]
            : [],
      domainHint: isGroceryContext ? 'grocery' : 'food',
    };
  }

  if (looksLikeFoodKeyword || matchesLiveDishOrStore || awaitingField === 'dish' || calibration.bestIntent === 'grocery_search' || calibration.bestIntent === 'food_search') {
    const resolvedIntent: AiIntent = isGroceryContext || (!isFoodDishGuard && calibration.bestIntent === 'grocery_search')
      ? 'grocery_search'
      : 'food_search';
    const isHighConfFood = Boolean(looksLikeFoodKeyword || matchesLiveDishOrStore || calibration.bestScore >= 1.2);

    if (!cleanedDishCandidate && /\b(food|dish|hungry|eat|order\s+food|sapadu|saapda|saapadu|grocery|groceries|maligai)\b/i.test(lower)) {
      return {
        intent: resolvedIntent,
        reply: '',
        pickupQuery: null,
        dropQuery: null,
        dishQuery: null,
        vehicleHint: null,
        useGpsPickup: false,
        provider: 'local',
        confidence: 'high',
        domainHint: resolvedIntent === 'grocery_search' ? 'grocery' : 'food',
      };
    }

    return {
      intent: resolvedIntent,
      reply: '',
      pickupQuery: null,
      dropQuery: null,
      dishQuery: sanitizeSlot(cleanedDishCandidate || rawTrimmed),
      vehicleHint: null,
      useGpsPickup: false,
      provider: 'local',
      confidence: isHighConfFood ? 'high' : 'low',
      domainHint: resolvedIntent === 'grocery_search' ? 'grocery' : 'food',
    };
  }

  return {
    intent: 'general',
    reply: '',
    pickupQuery: null,
    dropQuery: null,
    dishQuery: sanitizeSlot(cleanedDishCandidate.length >= 2 ? cleanedDishCandidate : trimmed.length >= 2 ? trimmed : null),
    vehicleHint,
    useGpsPickup: false,
    provider: 'local',
    confidence: 'low',
    domainHint: calibration.domainHint,
  };
}

/**
 * Fuzzy-match Punjai Puliyampatti & nearby villages from merged curated + live Supabase `local_pois`
 */
function phoneticLatinKey(value: string): string {
  return value
    .replace(/paalaiyam/g, 'palayam')
    .replace(/palaiyam/g, 'palayam')
    .replace(/aa/g, 'a')
    .replace(/ee/g, 'e')
    .replace(/oo/g, 'u')
    .replace(/aiy/g, 'ay');
}

export function matchLocalPois(
  pois: Poi[],
  rawQuery: string,
  limit = 5
): Array<{ poi: Poi; score: number; distFromZoneKm: number }> {
  const rawTaClean = normalizeText(rawQuery);
  const normalizedQuery = normalizeVoiceAndTanglish(rawQuery);
  const cleanRaw = normalizeText(normalizedQuery || rawQuery);
  if (!cleanRaw && !rawTaClean) return [];
  const aliased = PLACE_ALIASES[cleanRaw] ? normalizeText(PLACE_ALIASES[cleanRaw]) : cleanRaw;
  const cleanPhonetic = phoneticLatinKey(cleanRaw);
  const aliasedPhonetic = phoneticLatinKey(aliased);

  const scored: Array<{ poi: Poi; score: number; distFromZoneKm: number }> = [];
  const seen = new Set<string>();

  for (const poi of pois) {
    const en = normalizeText(poi.name);
    if (!en || seen.has(en)) continue;
    seen.add(en);

    const ta = normalizeText(poi.nameTa || '');
    const parentNorm = normalizeText(poi.parentLocality || '');
    const aliasNorms = Array.isArray(poi.searchAliases)
      ? poi.searchAliases.map((a) => normalizeText(a)).filter(Boolean)
      : [];
    const distFromZoneKm = Number(haversineKm(poi.lat, poi.lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));

    let score = 0;
    const enPhonetic = phoneticLatinKey(en);
    if (
      en === aliased ||
      en === cleanRaw ||
      enPhonetic === aliasedPhonetic ||
      enPhonetic === cleanPhonetic ||
      (ta && (ta === rawTaClean || ta === aliased || ta === cleanRaw)) ||
      aliasNorms.some((a) => a === aliased || a === cleanRaw || a === rawTaClean)
    ) {
      score = 1.0;
    } else if (
      en.startsWith(aliased) ||
      en.startsWith(cleanRaw) ||
      (ta && (ta.startsWith(rawTaClean) || ta.startsWith(cleanRaw))) ||
      aliasNorms.some((a) => a.startsWith(cleanRaw) || a.startsWith(rawTaClean))
    ) {
      score = 0.93;
    } else if (
      en.includes(cleanRaw) ||
      (cleanRaw.length >= 5 && cleanRaw.includes(en)) ||
      (ta && rawTaClean.length >= 3 && (ta.includes(rawTaClean) || rawTaClean.includes(ta))) ||
      (ta && cleanRaw.length >= 3 && (ta.includes(cleanRaw) || cleanRaw.includes(ta))) ||
      aliasNorms.some((a) => a.includes(cleanRaw) || a.includes(rawTaClean)) ||
      (parentNorm && (parentNorm.includes(cleanRaw) || (rawTaClean && parentNorm.includes(rawTaClean))))
    ) {
      // Reward higher specificity when query has extra tokens (e.g., "Kavilipalayam Bus Stop" > "Kavilipalayam")
      const specificityRatio = Math.min(
        1,
        Math.max(
          en.length / Math.max(1, cleanRaw.length),
          ta && rawTaClean ? ta.length / Math.max(1, rawTaClean.length) : 0
        )
      );
      score = 0.78 + 0.14 * specificityRatio;
    } else {
      const fullSim = similarity(cleanRaw, en);
      const wordSims = en.split(' ').map((w) => similarity(cleanRaw, w));
      const taSim = ta && rawTaClean ? similarity(rawTaClean, ta) : 0;
      const aliasSims = aliasNorms.map((a) => similarity(cleanRaw, a));
      const best = Math.max(fullSim, taSim, ...wordSims, ...aliasSims);
      if (best >= 0.7) {
        score = best;
      }
    }

    if (score >= 0.7) {
      const zoneBonus = distFromZoneKm <= ZONE_RADIUS_KM ? 0.03 : 0;
      const tierBonus =
        poi.zoomTier === 1 && cleanRaw.split(' ').length === 1 && rawTaClean.split(' ').length === 1 ? 0.01 : 0;
      scored.push({ poi, score: Math.min(1, score + zoneBonus + tierBonus), distFromZoneKm });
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
  const results: AiResolvedPlace[] = localHits.map(({ poi, distFromZoneKm }) => {
    const localityLabel =
      poi.parentLocality && poi.parentLocality.toLowerCase() !== poi.name.toLowerCase()
        ? poi.parentLocality
        : 'Punjai Puliyampatti';
    return {
      name: poi.name.charAt(0).toUpperCase() + poi.name.slice(1),
      nameTa: poi.nameTa,
      subtitle: poi.nameTa ? `${poi.nameTa} · ${localityLabel}` : `${localityLabel} Zone`,
      address: poi.nameTa ? `${poi.name} (${poi.nameTa}), ${localityLabel}` : `${poi.name}, ${localityLabel}`,
      lat: poi.lat,
      lng: poi.lng,
      distanceFromZoneKm: distFromZoneKm,
      inZone: distFromZoneKm <= ZONE_RADIUS_KM,
      source: 'local_poi',
    };
  });

  // Return immediately on exact curated local POI match (score >= 0.98, even if landmark keyword)
  // or strong local village hit when user isn't searching an external town or generic landmark.
  if (
    !isExternalTownQuery &&
    localHits.length > 0 &&
    (localHits[0].score >= 0.92 || (!isLocalLandmarkQuery && localHits[0].score >= 0.85))
  ) {
    olaMapsService.recordLocalShortCircuit();
    return results;
  }

  const autocompleteBounded = (q: string) =>
    Promise.race([
      olaMapsService.autocomplete(q).catch(() => []),
      new Promise<Awaited<ReturnType<typeof olaMapsService.autocomplete>>>((resolve) =>
        setTimeout(() => resolve([]), 3500)
      ),
    ]);

  // Single cost-controlled Ola Maps / Photon Autocomplete call (no multi-query fan-out!)
  try {
    const primaryQuery = isExternalTownQuery
      ? /tamil\s*nadu/i.test(canonicalQuery)
        ? canonicalQuery
        : `${canonicalQuery}, Tamil Nadu`
      : `${canonicalQuery}, Punjai Puliyampatti`;

    let flatPredictions = await autocompleteBounded(primaryQuery);

    // At most 1 fallback query if primary returned 0 matches
    if (flatPredictions.length === 0) {
      const stripped = canonicalQuery
        .replace(/\b(dam|reservoir|bus\s*stand|stop|junction|nagar|colony|road|street)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const fallbackQuery =
        stripped.length >= 3 && stripped.toLowerCase() !== canonicalQuery.toLowerCase()
          ? stripped
          : canonicalQuery;
      if (fallbackQuery.toLowerCase() !== primaryQuery.toLowerCase()) {
        flatPredictions = await autocompleteBounded(fallbackQuery);
      }
    }

    // Cap getPlaceDetails lookups to at most 3 predictions that lack coordinates
    let detailsLookups = 0;
    for (const pred of flatPredictions.slice(0, 12)) {
      let lat = pred.lat;
      let lng = pred.lng;
      let address = pred.description || pred.mainText;

      if ((lat == null || lng == null) && pred.placeId && detailsLookups < 3) {
        detailsLookups++;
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

  // Exact unique local POI match (English, aliased, phonetic Tamil transliteration, or Tamil nameTa) auto-selects cleanly
  const aliasedNorm = normalizeText(PLACE_ALIASES[cleanQ] || query);
  const topTaNorm = top.nameTa ? normalizeText(top.nameTa) : '';
  const cleanPhonetic = phoneticLatinKey(cleanQ);
  const topPhonetic = phoneticLatinKey(topNorm);
  const isExactTop =
    topNorm === cleanQ ||
    topNorm === aliasedNorm ||
    topPhonetic === cleanPhonetic ||
    (topTaNorm.length > 0 && topTaNorm === cleanQ);
  if (isExactTop && top.source === 'local_poi') return false;

  // Generic local landmarks without a specific town qualifier (e.g. "Government Hospital", "Bus Stand", "SBI Bank")
  const hasTownQualifier = EXTERNAL_TOWN_RE.test(query) || /puliyampatti|puliampatti/i.test(query);
  if (LOCAL_LANDMARK_RE.test(query) && !hasTownQualifier) {
    return true;
  }

  // Strong unique local village or unique external town match -> auto-select directly!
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
  const cachedGps = getCachedLiveLocation();
  if (cachedGps) {
    const distFromZoneKm = Number(
      haversineKm(cachedGps.lat, cachedGps.lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1)
    );
    const closest = getClosestPoi([...FALLBACK_POIS, ...pois], cachedGps.lat, cachedGps.lng);
    const shortName =
      closest && haversineKm(cachedGps.lat, cachedGps.lng, closest.lat, closest.lng) <= 2.5
        ? `${closest.name} (GPS)`
        : cachedGps.shortName || 'Current Location';
    return {
      name: shortName,
      subtitle: 'Live GPS Location',
      address: closest ? `Near ${closest.name}, Punjai Puliyampatti` : cachedGps.shortName,
      lat: cachedGps.lat,
      lng: cachedGps.lng,
      distanceFromZoneKm: distFromZoneKm,
      inZone: cachedGps.inZone,
      source: 'gps',
    };
  }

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
  const accuracy = Math.round(pos.coords.accuracy ?? 999);
  const distFromZoneKm = Number(haversineKm(lat, lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
  const closest = getClosestPoi([...FALLBACK_POIS, ...pois], lat, lng);

  let address = closest ? `Near ${closest.name}, Punjai Puliyampatti` : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  try {
    const rev = await olaMapsService.reverseGeocode(lat, lng);
    if (rev && rev.trim()) {
      address = rev.trim();
    }
  } catch { }

  const inZone = isInsideServiceZone(lat, lng);
  const shortName =
    closest && haversineKm(lat, lng, closest.lat, closest.lng) <= 2.5
      ? `${closest.name} (GPS)`
      : address.split(',')[0].trim() || 'Current Location';

  if (accuracy <= 60) {
    saveCachedLiveLocation({
      lat,
      lng,
      accuracy,
      inZone,
      shortName: address.split(',')[0].trim() || shortName,
      ts: Date.now(),
    });
  }

  return {
    name: shortName,
    subtitle: 'Live GPS Location',
    address,
    lat,
    lng,
    distanceFromZoneKm: distFromZoneKm,
    inZone,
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

  const quotes: AiVehicleQuote[] = ALL_VEHICLES.flatMap((vehicle) => {
    const cfg = configs.find((c) => c.vehicle_type === vehicle.id) || FeeConfigService.getSyncConfig(vehicle.id);
    if (!cfg) return [];
    const calc = FeeConfigService.computeFare(cfg, distanceKm, 0);
    const allowed = dropInsideZone || isLongDistanceDropAllowed(vehicle.id);
    return [{
      vehicle,
      fare: Math.round(calc.total),
      etaMins: vehicle.etaMins,
      allowed,
      disabledReason: !allowed && isBikeVehicle(vehicle.id) ? `> ${ZONE_RADIUS_KM} km` : undefined,
    }];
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
    baseFee: Number(cfg.base_fee ?? 0),
    includedKm: Number(cfg.included_km ?? 0),
    extraStopFee: Number(cfg.extra_stop_fee ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_fee),
    extraStopIncludedKm: Number(cfg.extra_stop_included_km ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_included_km),
    perKmRate: Number(cfg.extra_stop_per_km ?? cfg.fee_per_km ?? 0),
    maxStores: Number(cfg.max_stores_per_order ?? MULTI_STORE_RULE_DEFAULTS.max_stores_per_order),
    maxInterStoreKm: Number(cfg.max_inter_store_km ?? MULTI_STORE_RULE_DEFAULTS.max_inter_store_km),
    minExtraStoreSubtotal: Number(cfg.min_extra_store_subtotal ?? MULTI_STORE_RULE_DEFAULTS.min_extra_store_subtotal),
  };
}

/**
 * Automatically detect user's current pickup location in < 2.5 seconds for 2-step instant ride quotes:
 * 1) Saved/confirmed deliveryLocation if inside the 10 km service zone
 * 2) Browser live GPS (with a fast 2.4s timeout race) if inside the 10 km service zone
 * 3) Default Punjai Puliyampatti hub so the user gets an instant fare calculation to confirm!
 */
export async function autoResolveCurrentPickup(
  pois: Poi[],
  savedLocation?: { lat?: number; lng?: number; address?: string; label?: string; addressId?: string } | null
): Promise<AiResolvedPlace> {
  // 1. Try fast live GPS first (2.4s max wait)
  try {
    const gpsPromise = detectGpsPickup(pois);
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2400));
    const gpsPlace = await Promise.race([gpsPromise, timeoutPromise]);
    if (gpsPlace && gpsPlace.inZone) {
      return gpsPlace;
    }
  } catch {
    // Fall through to savedLocation or Puliyampatti hub
  }

  // 2. Try user's saved deliveryLocation if inside 10 km service zone
  if (
    savedLocation &&
    typeof savedLocation.lat === 'number' &&
    typeof savedLocation.lng === 'number' &&
    Number.isFinite(savedLocation.lat) &&
    Number.isFinite(savedLocation.lng) &&
    isInsideServiceZone(savedLocation.lat, savedLocation.lng)
  ) {
    const dist = Number(haversineKm(savedLocation.lat, savedLocation.lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
    const closest = getClosestPoi([...FALLBACK_POIS, ...pois], savedLocation.lat, savedLocation.lng);
    const cleanAddr = savedLocation.address?.trim() || closest?.name || 'Punjai Puliyampatti';
    const shortName =
      savedLocation.addressId && cleanAddr
        ? cleanAddr.split(',')[0].trim()
        : closest?.name || 'Punjai Puliyampatti';
    return {
      name: shortName,
      nameTa: closest?.nameTa,
      subtitle: savedLocation.addressId ? 'Your Saved Location' : 'Current Area',
      address: cleanAddr,
      lat: savedLocation.lat,
      lng: savedLocation.lng,
      distanceFromZoneKm: dist,
      inZone: true,
      source: 'local_poi',
    };
  }

  // 3. Fallback to Punjai Puliyampatti center hub
  return {
    name: DEFAULT_PUNJAI_PULIYAMPATTI.name,
    nameTa: DEFAULT_PUNJAI_PULIYAMPATTI.nameTa,
    subtitle: 'Punjai Puliyampatti Hub',
    address: 'Punjai Puliyampatti, Tamil Nadu',
    lat: DEFAULT_PUNJAI_PULIYAMPATTI.lat,
    lng: DEFAULT_PUNJAI_PULIYAMPATTI.lng,
    distanceFromZoneKm: 0,
    inZone: true,
    source: 'local_poi',
  };
}

/**
 * Build canonical hotel-wise food groups + strictly separated bottom grocery items
 * from live stores & catalog items (never mixes stores or categories).
 */
function buildGroupedCatalogResults(
  foodMatches: AiDishMatch[],
  groceryMatchesList: AiDishMatch[],
  combinedItems: CatalogItem[],
  storeMap: Map<string, Store>
): { hotelGroups: AiHotelMatchGroup[]; groceryMatches: AiDishMatch[] } {
  const allFoodByStore = new Map<string, AiDishMatch[]>();
  for (const it of combinedItems) {
    const st = storeMap.get(it.storeId);
    if (!st || st.category === 'grocery') continue;
    const arr = allFoodByStore.get(st.id) || [];
    arr.push({ item: it, store: st, score: it.orderCount || 1 });
    allFoodByStore.set(st.id, arr);
  }
  for (const arr of allFoodByStore.values()) {
    arr.sort((a, b) => (b.item.orderCount || 0) - (a.item.orderCount || 0) || a.item.name.localeCompare(b.item.name));
  }

  const groupMap = new Map<
    string,
    { store: Store; matchedItems: AiDishMatch[]; topScore: number }
  >();

  for (const m of foodMatches) {
    if (m.store.category === 'grocery') continue;
    let grp = groupMap.get(m.store.id);
    if (!grp) {
      grp = { store: m.store, matchedItems: [], topScore: m.score };
      groupMap.set(m.store.id, grp);
    } else if (m.score > grp.topScore) {
      grp.topScore = m.score;
    }
    if (!grp.matchedItems.some((x) => x.item.id === m.item.id)) {
      grp.matchedItems.push(m);
    }
  }

  const hotelGroups: AiHotelMatchGroup[] = Array.from(groupMap.values())
    .sort((a, b) => b.topScore - a.topScore || (b.store.rating || 0) - (a.store.rating || 0))
    .map((grp) => {
      const matchedIds = new Set(grp.matchedItems.map((m) => m.item.id));
      const fullMenu = allFoodByStore.get(grp.store.id) || grp.matchedItems;
      const mergedFull: AiDishMatch[] = [
        ...grp.matchedItems,
        ...fullMenu.filter((m) => !matchedIds.has(m.item.id)),
      ];
      return {
        store: grp.store,
        matchedItems: grp.matchedItems.slice(0, 4),
        allStoreItems: mergedFull,
      };
    });

  const seenGroceryIds = new Set<string>();
  const dedupedGroceries: AiDishMatch[] = [];
  for (const g of groceryMatchesList) {
    if (g.store.category !== 'grocery' || seenGroceryIds.has(g.item.id)) continue;
    seenGroceryIds.add(g.item.id);
    dedupedGroceries.push(g);
    if (dedupedGroceries.length >= 6) break;
  }

  return {
    hotelGroups,
    groceryMatches: dedupedGroceries,
  };
}

/**
 * Fetch all live restaurants (with initial top dishes + full expandable menu)
 * followed strictly by live available grocery items at the bottom.
 */
export async function getLiveGroupedCatalogForAi(
  preloadedStores?: Store[],
  preloadedItems?: CatalogItem[]
): Promise<{
  hotelGroups: AiHotelMatchGroup[];
  groceryMatches: AiDishMatch[];
  liveStores: Store[];
  liveItems: CatalogItem[];
}> {
  const [liveStores, liveItems, grocerySnapshot] = await Promise.all([
    preloadedStores && preloadedStores.length > 0 ? Promise.resolve(preloadedStores) : CatalogService.fetchLiveStores(),
    preloadedItems && preloadedItems.length > 0 ? Promise.resolve(preloadedItems) : CatalogService.fetchLiveItems(),
    GroceryCatalogService.fetchUnifiedCatalog(false).catch(() => null),
  ]);

  const storeMap = new Map<string, Store>();
  for (const s of liveStores) {
    storeMap.set(s.id, s);
  }

  const combinedItems: CatalogItem[] = [...liveItems];
  const seenItemIds = new Set(liveItems.map((it) => it.id));
  if (grocerySnapshot?.products) {
    for (const gp of grocerySnapshot.products) {
      if (!gp.inStock || seenItemIds.has(gp.id)) continue;
      if (gp.fulfillingStoreDetails && !storeMap.has(gp.fulfillingStoreDetails.id)) {
        storeMap.set(gp.fulfillingStoreDetails.id, gp.fulfillingStoreDetails);
      }
      const cartItem = toCartCatalogItem(gp);
      if (!storeMap.has(cartItem.storeId)) {
        storeMap.set(cartItem.storeId, {
          id: cartItem.storeId,
          name: 'Grocery Store',
          category: 'grocery',
          rating: 4.8,
          deliveryTimeMins: 15,
          deliveryTime: '15 mins',
          cuisine: 'Fresh Groceries & Daily Essentials',
          imageUrl: cartItem.imageUrl,
          is_active: true,
          isActive: true,
        });
      }
      combinedItems.push(cartItem);
      seenItemIds.add(gp.id);
    }
  }

  const foodPool: AiDishMatch[] = [];
  const groceryPool: AiDishMatch[] = [];
  for (const item of combinedItems) {
    const store = storeMap.get(item.storeId);
    if (!store) continue;
    const match: AiDishMatch = { item, store, score: (item.orderCount || 5) + (store.rating || 4.5) };
    if (store.category === 'grocery') groceryPool.push(match);
    else foodPool.push(match);
  }
  foodPool.sort((a, b) => b.score - a.score);
  groceryPool.sort((a, b) => b.score - a.score);

  const grouped = buildGroupedCatalogResults(foodPool, groceryPool, combinedItems, storeMap);
  return {
    ...grouped,
    liveStores,
    liveItems,
  };
}

/**
 * Search LIVE active Supabase stores & available catalog items (ZERO mock data)
 * Supports Tanglish, Tamil script, spelling variations ("panner gravy" -> Paneer / Gravy), and multi-item voice queries.
 */
export async function searchLiveDishes(
  query: string,
  preloadedStores?: Store[],
  preloadedItems?: CatalogItem[],
  domainHint?: 'food' | 'grocery'
): Promise<{
  matches: AiDishMatch[];
  hotelGroups: AiHotelMatchGroup[];
  groceryMatches: AiDishMatch[];
  liveStores: Store[];
  liveItems: CatalogItem[];
  cleanedQuery: string;
  isRelatedFallback?: boolean;
}> {
  const [liveStores, liveItems, grocerySnapshot] = await Promise.all([
    preloadedStores && preloadedStores.length > 0 ? Promise.resolve(preloadedStores) : CatalogService.fetchLiveStores(),
    preloadedItems && preloadedItems.length > 0 ? Promise.resolve(preloadedItems) : CatalogService.fetchLiveItems(),
    GroceryCatalogService.fetchUnifiedCatalog(false).catch(() => null),
  ]);

  const storeMap = new Map<string, Store>();
  for (const s of liveStores) {
    storeMap.set(s.id, s);
  }

  // Merge live catalog_items + unified grocery catalog items (deduplicated by ID)
  const combinedItems: CatalogItem[] = [...liveItems];
  const seenItemIds = new Set(liveItems.map((it) => it.id));
  if (grocerySnapshot?.products) {
    for (const gp of grocerySnapshot.products) {
      if (!gp.inStock || seenItemIds.has(gp.id)) continue;
      if (gp.fulfillingStoreDetails && !storeMap.has(gp.fulfillingStoreDetails.id)) {
        storeMap.set(gp.fulfillingStoreDetails.id, gp.fulfillingStoreDetails);
      }
      const cartItem = toCartCatalogItem(gp);
      if (!storeMap.has(cartItem.storeId)) {
        storeMap.set(cartItem.storeId, {
          id: cartItem.storeId,
          name: 'Grocery Store',
          category: 'grocery',
          rating: 4.8,
          deliveryTimeMins: 15,
          deliveryTime: '15 mins',
          cuisine: 'Fresh Groceries & Daily Essentials',
          imageUrl: cartItem.imageUrl,
          is_active: true,
          isActive: true,
        });
      }
      combinedItems.push(cartItem);
      seenItemIds.add(gp.id);
    }
  }

  const packMatch = query.match(/\b(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|l|ltr|litre|ml)\b/i);
  const requestedPackNorm = packMatch
    ? `${packMatch[1]}${packMatch[2].toLowerCase().replace(/^kgs$/, 'kg').replace(/^gms?$/, 'g').replace(/^ltr$/, 'l').replace(/^litre$/, 'l')}`
    : null;

  const stripped = stripDishFillerWords(query);
  const cleanQuery = normalizeText(stripped || normalizeVoiceAndTanglish(query) || query);
  if (!cleanQuery) {
    return { matches: [], hotelGroups: [], groceryMatches: [], liveStores, liveItems, cleanedQuery: query.trim() };
  }

  const primaryTokens = cleanQuery.split(' ').filter((t) => t.length >= 2);
  const tokens = expandDishTokens(cleanQuery);
  const matches: AiDishMatch[] = [];

  for (const item of combinedItems) {
    const store = storeMap.get(item.storeId);
    if (!store) continue;

    const hayName = normalizeText(item.name);
    const hayTa = normalizeText(item.nameTa || '');
    const hayCat = normalizeText(item.category || '');
    const hayDesc = normalizeText(item.description || '');
    const hayStore = normalizeText(store.name);
    const hayUnitNorm = (item.unit || '').toLowerCase().replace(/\s+/g, '').replace(/^gms?$/, 'g').replace(/^ltr$/, 'l');

    let score = 0;

    if (hayName === cleanQuery || (hayTa && hayTa === cleanQuery)) {
      score = 100;
    } else if (hayName.includes(cleanQuery) || (hayTa && hayTa.includes(cleanQuery))) {
      score = 90;
    } else {
      let tokenHits = 0;
      for (const t of tokens) {
        const isPrimary = primaryTokens.includes(t);
        const weight = isPrimary ? 1.25 : 1.0;
        if (hayName.includes(t) || (hayTa && hayTa.includes(t))) {
          score += Math.round(36 * weight);
          tokenHits++;
        } else if (hayCat.includes(t) || hayStore.includes(t)) {
          score += Math.round(22 * weight);
          tokenHits++;
        } else if (hayDesc.includes(t)) {
          score += Math.round(14 * weight);
          tokenHits++;
        } else {
          const words = hayName.split(' ');
          if (words.some((w) => w.length >= 3 && similarity(t, w) >= 0.7)) {
            score += Math.round(28 * weight);
            tokenHits++;
          }
        }
      }
      if (tokenHits === 0) score = 0;
    }

    if (score >= 18) {
      const domainBoost = domainHint && store.category === domainHint ? 8 : 0;
      const packBoost = requestedPackNorm && hayUnitNorm === requestedPackNorm ? 24 : 0;
      matches.push({ item, store, score: score + domainBoost + packBoost });
    }
  }

  matches.sort((a, b) => b.score - a.score || (b.item.orderCount || 0) - (a.item.orderCount || 0));

  if (matches.length > 0) {
    const foodMatched = matches.filter((m) => m.store.category !== 'grocery');
    const groceryMatched = matches.filter((m) => m.store.category === 'grocery');
    const grouped = buildGroupedCatalogResults(foodMatched, groceryMatched, combinedItems, storeMap);
    const orderedMatches = [...foodMatched, ...groceryMatched].slice(0, 8);
    return {
      matches: orderedMatches,
      hotelGroups: grouped.hotelGroups,
      groceryMatches: grouped.groceryMatches,
      liveStores,
      liveItems,
      cleanedQuery: stripped || cleanQuery,
      isRelatedFallback: false,
    };
  }

  // Smart fallback: if exact dish isn't stocked today, return top popular live items from open stores
  const popularFood: AiDishMatch[] = [];
  const popularGrocery: AiDishMatch[] = [];
  for (const item of combinedItems) {
    const store = storeMap.get(item.storeId);
    if (!store) continue;
    const m: AiDishMatch = { item, store, score: item.orderCount || 10 };
    if (store.category === 'grocery') popularGrocery.push(m);
    else popularFood.push(m);
  }
  popularFood.sort((a, b) => b.score - a.score);
  popularGrocery.sort((a, b) => b.score - a.score);

  const groupedFallback = buildGroupedCatalogResults(popularFood, popularGrocery, combinedItems, storeMap);
  const flatFallback = [...popularFood, ...popularGrocery];

  return {
    matches: flatFallback.slice(0, 6),
    hotelGroups: groupedFallback.hotelGroups,
    groceryMatches: groupedFallback.groceryMatches,
    liveStores,
    liveItems,
    cleanedQuery: stripped || cleanQuery,
    isRelatedFallback: flatFallback.length > 0,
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

  // Local-first hybrid router: 85–90% of deterministic food/grocery/ride/cart turns resolve locally at ₹0 & 0ms!
  if (localResult.confidence === 'high') {
    _aiRouterTelemetry.localHandled += 1;
    return localResult;
  }

  // Only escalate ambiguous / open-ended natural-language turns to Edge Function + free LLM (Groq/Gemini)
  if (EDGE_FUNCTION_ENABLED && Date.now() >= _edgeFunctionCooldownUntilMs) {
    if (!consumeDailyLlmQuota()) {
      _aiRouterTelemetry.quotaFallback += 1;
      return localResult;
    }

    try {
      _aiRouterTelemetry.llmEscalated += 1;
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
        _edgeFunctionCooldownUntilMs = Date.now() + EDGE_COOLDOWN_MS;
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
          confidence: 'high',
          orderItems: Array.isArray(data.orderItems) ? data.orderItems : localResult.orderItems,
          checkoutReady: Boolean(data.checkoutReady ?? localResult.checkoutReady),
          domainHint: data.domainHint || localResult.domainHint,
        };
      }
    } catch {
      _edgeFunctionCooldownUntilMs = Date.now() + EDGE_COOLDOWN_MS;
    }
  }

  _aiRouterTelemetry.localHandled += 1;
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
