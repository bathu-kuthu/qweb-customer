import { supabase } from '../config/supabase';
import { getAppConfig } from '../config/appConfig';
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
  | 'confirm_ride'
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
  [/பஸ் ஸ்டாண்ட்|பேருந்து நிலையம்/g, ' bus stand '],
  [/மருத்துவமனை|ஹாஸ்பிடல்/g, ' hospital '],
  [/கோவில்/g, ' temple '],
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
    .replace(/\b(cavalry\s*palayam|kavali\s*palayam|kavili\s*palayam|kavilipalyam|kavilipalaiyam|kavilipalam)\b/gi, 'kavilipalayam')
    .replace(/\b(puliya\s*patti|puliampatti|puliyampati|puliyambatti)\b/gi, 'puliyampatti')
    .replace(/\b(vaduga\s*palayam|vadugapalyam)\b/gi, 'vadugapalayam')
    .replace(/\b(koppam\s*palayam|kopam\s*palayam|koppampalyam)\b/gi, 'koppampalayam')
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

let _edgeFunctionDisabled = !getAppConfig().enableAiEdgeFunction;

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
  const rawTrimmed = message.trim();
  const normalizedMsg = normalizeVoiceAndTanglish(rawTrimmed);
  const trimmed = normalizedMsg || rawTrimmed;
  const lower = trimmed.toLowerCase();
  const vehicleHint = detectVehicleHint(lower) || detectVehicleHint(rawTrimmed.toLowerCase());

  // 0a. Instant Ride Confirmation ("ok", "confirm", "book pannu", "yes", "sari", "சரி", "புக் பண்ணு")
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
    };
  }

  // 0b. Multi-store delivery fee / rules query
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

  // 4. Direct place name check (Check BEFORE food fallback so place names like "Kavilipalayam" or "Annur" are NEVER mistaken for dishes!)
  const strippedPlaceCandidate = stripVehicleAndFillerWords(trimmed).replace(/(?:ku|kku)$/i, '').trim();
  const directPoiHit = matchLocalPois([...FALLBACK_POIS, ...pois], strippedPlaceCandidate || trimmed, 1);
  const isKnownPlace =
    (directPoiHit.length > 0 && directPoiHit[0].score >= 0.74) ||
    EXTERNAL_TOWN_RE.test(lower) ||
    LOCAL_LANDMARK_RE.test(lower);

  const looksLikeFoodKeyword =
    /\b(food|dish|biryani|briyani|parotta|parota|dosa|dosai|idli|idly|meals|sapadu|saapadu|soup|hotel|restaurant|mess|menu|chicken|mutton|paneer|panner|gravy|masala|curry|kulambu|kuzhambu|chapati|roti|naan|poori|pongal|vada|vadai|mushroom|noodles|maggi|fried\s*rice|veg|egg|muttai|milk|paal|tomato|thakkali|onion|vengayam|potato|urulai|oil|banana|apple|grocery|groceries|snack|juice|coffee|tea|order\s+food|hungry|saapda|sapda)\b/i.test(
      lower
    ) ||
    /(பிரியாணி|பன்னீர்|கிரேவி|குழம்பு|மசாலா|தோசை|பரோட்டா|இட்லி|சாப்பாடு|சிக்கன்|மட்டன்|உணவு|ஹோட்டல்|மளிகை|தக்காளி|வெங்காயம்|பால்|முட்டை|அரிசி)/.test(
      rawTrimmed
    );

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
    };
  }

  // 8. Food / Dish / Grocery search
  const cleanedDishCandidate = stripDishFillerWords(trimmed);
  const searchDishStr = cleanedDishCandidate || trimmed;
  const matchesLiveDishOrStore =
    liveItems.some((item) => {
      const n = item.name.toLowerCase();
      return searchDishStr.length >= 3 && (n.includes(searchDishStr.toLowerCase()) || searchDishStr.toLowerCase().includes(n));
    }) || liveStores.some((s) => searchDishStr.length >= 3 && s.name.toLowerCase().includes(searchDishStr.toLowerCase()));

  if (looksLikeFoodKeyword || matchesLiveDishOrStore || awaitingField === 'dish') {
    if (!cleanedDishCandidate && /\b(food|dish|hungry|eat|order\s+food|sapadu|saapda|saapadu|grocery|groceries)\b/i.test(lower)) {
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
      dishQuery: cleanedDishCandidate || rawTrimmed,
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
    dishQuery: cleanedDishCandidate.length >= 2 ? cleanedDishCandidate : trimmed.length >= 2 ? trimmed : null,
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
  const normalizedQuery = normalizeVoiceAndTanglish(rawQuery);
  const cleanRaw = normalizeText(normalizedQuery || rawQuery);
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
 * Search LIVE active Supabase stores & available catalog items (ZERO mock data)
 * Supports Tanglish, Tamil script, spelling variations ("panner gravy" -> Paneer / Gravy), and multi-item voice queries.
 */
export async function searchLiveDishes(
  query: string,
  preloadedStores?: Store[],
  preloadedItems?: CatalogItem[]
): Promise<{
  matches: AiDishMatch[];
  liveStores: Store[];
  liveItems: CatalogItem[];
  cleanedQuery: string;
  isRelatedFallback?: boolean;
}> {
  const [liveStores, liveItems] = await Promise.all([
    preloadedStores && preloadedStores.length > 0 ? Promise.resolve(preloadedStores) : CatalogService.fetchLiveStores(),
    preloadedItems && preloadedItems.length > 0 ? Promise.resolve(preloadedItems) : CatalogService.fetchLiveItems(),
  ]);

  const storeMap = new Map<string, Store>();
  for (const s of liveStores) {
    storeMap.set(s.id, s);
  }

  const stripped = stripDishFillerWords(query);
  const cleanQuery = normalizeText(stripped || normalizeVoiceAndTanglish(query) || query);
  if (!cleanQuery) {
    return { matches: [], liveStores, liveItems, cleanedQuery: query.trim() };
  }

  const primaryTokens = cleanQuery.split(' ').filter((t) => t.length >= 2);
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
      matches.push({ item, store, score });
    }
  }

  matches.sort((a, b) => b.score - a.score || (b.item.orderCount || 0) - (a.item.orderCount || 0));

  if (matches.length > 0) {
    return {
      matches: matches.slice(0, 6),
      liveStores,
      liveItems,
      cleanedQuery: stripped || cleanQuery,
      isRelatedFallback: false,
    };
  }

  // Smart fallback: if exact dish isn't stocked today, return top popular live dishes from open stores
  // so the user always gets actionable 1-tap items instead of an empty dead-end!
  const popularFallback: AiDishMatch[] = [];
  for (const item of liveItems) {
    const store = storeMap.get(item.storeId);
    if (!store) continue;
    popularFallback.push({ item, store, score: item.orderCount || 10 });
  }
  popularFallback.sort((a, b) => b.score - a.score);

  return {
    matches: popularFallback.slice(0, 5),
    liveStores,
    liveItems,
    cleanedQuery: stripped || cleanQuery,
    isRelatedFallback: popularFallback.length > 0,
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
