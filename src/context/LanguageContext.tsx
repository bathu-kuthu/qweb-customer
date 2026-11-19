import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase } from '../config/supabase';
import enTranslations from '../locales/en.json';
import taTranslations from '../locales/ta.json';

export type Language = 'en' | 'ta';

export const LANGUAGE_STORAGE_KEY = '@quickora_language';

interface LanguageContextType {
  lang: Language;
  setLang: (l: Language) => Promise<void>;
  toggleLanguage: () => Promise<void>;
  t: (key: string, params?: Record<string, string | number>) => string;
}

// Additional web-specific keys merged with Android locales
const webExtraTranslations: Record<string, Record<Language, string>> = {
  'nav.transport': { en: 'Taxi & Rides', ta: 'டாக்ஸி & ரைட்ஸ்' },
  'nav.food': { en: 'Food Delivery', ta: 'உணவு ஆர்டர்' },
  'nav.grocery': { en: 'Groceries', ta: 'மளிகை பொருட்கள்' },
  'nav.orders': { en: 'My Activity', ta: 'என் ஆர்டர்கள்' },
  'nav.login': { en: 'Sign In', ta: 'உள்நுழைக' },
  'nav.cart': { en: 'Cart', ta: 'கார்ட்' },
  'cart.cod': { en: 'Cash on Delivery', ta: 'டெலிவரியில் பணம் செலுத்துக' },
  'profile.addresses': { en: 'Saved Addresses', ta: 'சேமிக்கப்பட்ட முகவரிகள்' },
  'profile.addresses_sub': { en: 'Home, Work, Other', ta: 'வீடு, அலுவலகம், பிற' },
  'chat.placeholder': { en: 'Type a message...', ta: 'செய்தியை உள்ளிடுக...' },
  'chat.no_messages': { en: 'No messages yet. Say hello!', ta: 'செய்திகள் எதுவும் இல்லை. வணக்கம் சொல்லுங்கள்!' },
  'chat.trip_ended': { en: 'Trip ended. Chat is closed.', ta: 'பயணம் முடிந்தது. அரட்டை மூடப்பட்டது.' },
  'chat.replies.arriving': { en: "I'm arriving now", ta: 'நான் வந்து கொண்டிருக்கிறேன்' },
  'chat.replies.where_are_you': { en: 'Where are you?', ta: 'நீங்கள் எங்கே இருக்கிறீர்கள்?' },
  'chat.replies.im_here': { en: "I'm here", ta: 'நான் வந்துவிட்டேன்' },
  'chat.replies.five_mins': { en: 'Be there in 5 mins', ta: '5 நிமிடத்தில் வந்துவிடுவேன்' },
  'chat.replies.ok': { en: 'OK, got it', ta: 'சரி, புரிந்தது' },
  'chat.replies.on_the_way': { en: 'On the way', ta: 'வழியில் வருகிறேன்' },
};

function getNestedValue(obj: any, path: string): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined;
    current = current[part];
  }
  return typeof current === 'string' ? current : undefined;
}

const LanguageContext = createContext<LanguageContextType>({
  lang: 'en',
  setLang: async () => {},
  toggleLanguage: async () => {},
  t: (k) => k,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    try {
      const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY) || localStorage.getItem('quickora_lang');
      if (stored === 'en' || stored === 'ta') return stored;
    } catch {}
    return 'en';
  });

  // Sync saved language from authenticated user in Supabase
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user?.id) {
        supabase
          .from('users')
          .select('preferred_language')
          .eq('id', session.user.id)
          .maybeSingle()
          .then(({ data }) => {
            if (data?.preferred_language === 'en' || data?.preferred_language === 'ta') {
              setLangState(data.preferred_language);
              try {
                localStorage.setItem(LANGUAGE_STORAGE_KEY, data.preferred_language);
                localStorage.setItem('quickora_lang', data.preferred_language);
              } catch {}
            }
          });
      }
    });
  }, []);

  const setLang = useCallback(async (newLang: Language) => {
    setLangState(newLang);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, newLang);
      localStorage.setItem('quickora_lang', newLang);
    } catch {}

    // Persist language to Supabase users table matching Android Bug #38
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        await supabase
          .from('users')
          .update({ preferred_language: newLang })
          .eq('id', session.user.id);
      }
    } catch {
      // Ignore network or RLS errors gracefully
    }
  }, []);

  const toggleLanguage = useCallback(async () => {
    const next = lang === 'en' ? 'ta' : 'en';
    await setLang(next);
  }, [lang, setLang]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      // 1. Try web extra overrides
      let text: string | undefined = webExtraTranslations[key]?.[lang];

      // 2. Try nested resolution in active locale dictionary
      if (!text) {
        const dict = lang === 'ta' ? taTranslations : enTranslations;
        text = getNestedValue(dict, key);
      }

      // 3. Fallback to English dictionary
      if (!text) {
        text = webExtraTranslations[key]?.['en'];
      }
      if (!text) {
        text = getNestedValue(enTranslations, key);
      }

      // 4. Fallback to key itself if missing
      let res: string = text ?? key;

      // Interpolate parameters like {{id}}, {{name}}, etc.
      if (params) {
        Object.entries(params).forEach(([paramKey, val]) => {
          res = res.replace(new RegExp(`{{${paramKey}}}`, 'g'), String(val));
        });
      }

      return res;
    },
    [lang]
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);

