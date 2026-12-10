/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly EXPO_PUBLIC_SUPABASE_URL?: string;
  readonly EXPO_PUBLIC_SUPABASE_ANON_KEY?: string;
  readonly VITE_GOOGLE_WEB_CLIENT_ID?: string;
  readonly EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?: string;
  readonly VITE_OLA_API_KEY?: string;
  readonly EXPO_PUBLIC_OLA_API_KEY?: string;
  readonly VITE_ENABLE_WHATSAPP_LOGIN?: string;
  readonly VITE_ENABLE_4DIGIT_EMAIL_OTP?: string;
  readonly VITE_SUPABASE_OTP_LENGTH?: string;
  readonly VITE_ENABLE_AI_EDGE_FUNCTION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '@cashfreepayments/cashfree-js' {
  export function load(options: { mode: 'sandbox' | 'production' }): Promise<{
    checkout: (options: {
      paymentSessionId: string;
      redirectTarget?: '_modal' | '_self' | '_blank';
    }) => Promise<any>;
  }>;
}
