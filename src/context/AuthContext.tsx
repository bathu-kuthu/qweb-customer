import React, { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../config/supabase';
import { User } from '../types';
import { AddressService } from '../services/addressService';
import { resetGoogleIdentitySession } from '../utils/googleIdentity';

export type EmailOtpMode = 'custom_4digit' | 'supabase_otp';

export interface SendOtpResult {
  success: boolean;
  error?: string;
  otpLength?: number;
  mode?: EmailOtpMode;
}

export interface WhatsAppLoginStartResult {
  success: boolean;
  configured?: boolean;
  sessionId?: string;
  pollToken?: string;
  loginCode?: string;
  prefilledMessage?: string;
  whatsappUrl?: string;
  expiresInSeconds?: number;
  error?: string;
}

export interface WhatsAppLoginPollResult {
  status: 'pending' | 'verified' | 'expired' | 'consumed' | 'error';
  phone?: string;
  name?: string | null;
  error?: string;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  isSigningIn: boolean;
  profileSyncing: boolean;
  sendEmailOtp: (email: string) => Promise<SendOtpResult>;
  verifyEmailOtp: (
    email: string,
    token: string,
    mode?: EmailOtpMode
  ) => Promise<{ success: boolean; error?: string }>;
  startWhatsAppLogin: () => Promise<WhatsAppLoginStartResult>;
  pollWhatsAppLogin: (sessionId: string, pollToken: string) => Promise<WhatsAppLoginPollResult>;
  signInWithPassword: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signInWithGoogle: () => Promise<void>;
  signInWithGoogleIdToken: (idToken: string, nonce?: string) => Promise<{ success: boolean; error?: string }>;
  updateProfile: (
    updatesOrName: string | { name?: string; email?: string; phone?: string; avatar?: string },
    phone?: string
  ) => Promise<boolean>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const isTrustedEmailVerified = (u: any): boolean => {
  if (!u || !u.email) return false;
  if (u.email_confirmed_at) return true;
  if (u.app_metadata?.provider === 'google') return true;
  if (Array.isArray(u.app_metadata?.providers) && u.app_metadata.providers.includes('google')) return true;
  if (Array.isArray(u.identities) && u.identities.some((id: any) => id.provider === 'google')) return true;
  return false;
};

export const normalizePhone10 = (raw?: string | null): string | null => {
  if (!raw || typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return null;
};

const extractPhoneFromWaEmail = (email?: string | null): string | null => {
  if (!email) return null;
  const match = email.trim().toLowerCase().match(/^wa\.(\d+)@phone\.quickora\.net$/);
  if (!match) return null;
  return normalizePhone10(match[1]);
};

const AUTH_TIMEOUT_MS = 6000;
const USER_PROFILE_COLUMNS =
  'id, auth_id, name, email, phone, avatar, total_rides, total_spent, rating, preferred_language, is_driver';

const _inFlightProfileSync = new Map<string, Promise<User | null>>();

function withAuthTimeout<T>(promise: PromiseLike<T>, ms = AUTH_TIMEOUT_MS, label = 'Auth operation'): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isSigningIn: false,
  profileSyncing: false,
  sendEmailOtp: async () => ({ success: false }),
  verifyEmailOtp: async () => ({ success: false }),
  startWhatsAppLogin: async () => ({ success: false }),
  pollWhatsAppLogin: async () => ({ status: 'error' }),
  signInWithPassword: async () => ({ success: false }),
  signInWithGoogle: async () => {},
  signInWithGoogleIdToken: async () => ({ success: false }),
  updateProfile: async () => false,
  refreshProfile: async () => {},
  signOut: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    const cached = localStorage.getItem('quickora_web_user');
    if (cached) {
      try { return JSON.parse(cached); } catch {}
    }
    return null;
  });
  const [loading, setLoading] = useState<boolean>(() => {
    // If we already have a cached user and aren't in the middle of an OAuth callback, render in 0ms!
    const hasOAuthCallback =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('access_token=') ||
        window.location.search.includes('code=') ||
        window.location.hash.includes('error='));
    if (hasOAuthCallback) return true;
    return !localStorage.getItem('quickora_web_user');
  });
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [profileSyncing, setProfileSyncing] = useState(false);

  const buildOptimisticUser = (
    authId: string,
    email?: string | null,
    metadata?: any,
    existing?: User | null
  ): User => {
    const publicEmail =
      email && !email.toLowerCase().endsWith('@phone.quickora.net')
        ? email
        : existing?.email || null;
    const waEmailPhone = extractPhoneFromWaEmail(email);
    const metaPhone = normalizePhone10(metadata?.phone || metadata?.phone_e164);
    const cachedPhone = normalizePhone10(existing?.phone);
    const resolvedPhone = waEmailPhone || metaPhone || cachedPhone || null;

    const rawMetaName = metadata?.full_name || metadata?.name || null;
    const existingCleanName =
      existing?.name && existing.name.trim().toLowerCase() !== 'quickora'
        ? existing.name.trim()
        : null;
    const resolvedName =
      rawMetaName ||
      existingCleanName ||
      publicEmail?.split('@')[0] ||
      (resolvedPhone ? `User ${resolvedPhone.slice(-4)}` : 'Customer');
    const resolvedAvatar =
      metadata?.avatar_url ||
      metadata?.picture ||
      existing?.avatar_url ||
      existing?.avatar ||
      null;

    return {
      ...(existing || {}),
      id: authId,
      name: resolvedName,
      email: publicEmail,
      phone: resolvedPhone,
      avatar: resolvedAvatar,
      avatar_url: resolvedAvatar,
      total_rides: existing?.total_rides ?? 0,
      total_spent: existing?.total_spent ?? 0,
      rating: existing?.rating ?? 5.0,
    };
  };

  const applyImmediateAuthUser = (
    authId: string,
    email?: string | null,
    metadata?: any
  ): User => {
    let cachedUser: User | null = null;
    try {
      const raw = localStorage.getItem('quickora_web_user');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.id === authId) cachedUser = parsed;
      }
    } catch {}
    const optimistic = buildOptimisticUser(authId, email, metadata, cachedUser);
    setUser(optimistic);
    localStorage.setItem('quickora_web_user', JSON.stringify(optimistic));
    setLoading(false);
    return optimistic;
  };

  const fetchProfile = async (
    authId: string,
    email?: string,
    metadata?: any,
    isEmailVerified: boolean = false
  ): Promise<User | null> => {
    const existingSync = _inFlightProfileSync.get(authId);
    if (existingSync) {
      return existingSync;
    }

    const syncTask = (async (): Promise<User | null> => {
      try {
        // 1. Authoritative lookup: search by auth_id (FK to auth.users.id) or id with explicit columns
        let data: any = null;
        const { data: matchedUser, error: queryErr } = await withAuthTimeout(
          supabase
            .from('users')
            .select(USER_PROFILE_COLUMNS)
            .or(`auth_id.eq.${authId},id.eq.${authId}`)
            .maybeSingle(),
          AUTH_TIMEOUT_MS,
          'Profile lookup'
        );

        if (!queryErr && matchedUser) {
          data = matchedUser;
        }

        // 2. Legacy lookup fallback: safely link ONLY when email ownership is verified,
        // unambiguous (single match), and without overwriting an existing auth_id
        if (!data && email && isEmailVerified) {
          const cleanEmail = email.trim().toLowerCase();
          const { data: byEmail, error: emailQueryErr } = await withAuthTimeout(
            supabase
              .from('users')
              .select(USER_PROFILE_COLUMNS)
              .eq('email', cleanEmail),
            AUTH_TIMEOUT_MS,
            'Legacy email lookup'
          );

          if (!emailQueryErr && byEmail && byEmail.length === 1) {
            const candidate = byEmail[0];
            if (candidate.auth_id === null || candidate.auth_id === undefined) {
              try {
                const { data: updatedProfile, error: linkErr } = await withAuthTimeout(
                  supabase
                    .from('users')
                    .update({ auth_id: authId, updated_at: new Date().toISOString() })
                    .eq('id', candidate.id)
                    .is('auth_id', null)
                    .select(USER_PROFILE_COLUMNS)
                    .maybeSingle(),
                  AUTH_TIMEOUT_MS,
                  'Legacy auth_id link'
                );

                data = !linkErr && updatedProfile ? updatedProfile : candidate;
              } catch (linkErr) {
                console.warn('[AuthContext] Notice: Could not link auth_id to legacy user profile:', linkErr);
                data = candidate;
              }
            }
          } else if (byEmail && byEmail.length > 1) {
            console.warn(`[AuthContext] Ambiguous email match: ${byEmail.length} users with email ${cleanEmail}. Skipping automatic legacy link for security.`);
          }
        }

        const publicEmail =
          email && !email.toLowerCase().endsWith('@phone.quickora.net') ? email : null;
        const waEmailPhone = extractPhoneFromWaEmail(email);
        const metaPhone = normalizePhone10(metadata?.phone || metadata?.phone_e164);
        const dbPhone = normalizePhone10(data?.phone);
        // Authoritative phone priority: WhatsApp verified email phone -> auth user_metadata phone -> public.users phone
        const resolvedPhone = waEmailPhone || metaPhone || dbPhone || null;

        const rawMetaName = metadata?.full_name || metadata?.name || null;
        const cleanDataName =
          data?.name && data.name.trim() && data.name.trim().toLowerCase() !== 'quickora'
            ? data.name.trim()
            : data?.name?.trim() || null;
        const metaName =
          cleanDataName ||
          rawMetaName ||
          publicEmail?.split('@')[0] ||
          (resolvedPhone ? `User ${resolvedPhone.slice(-4)}` : 'Customer');
        const metaAvatar = metadata?.avatar_url || metadata?.picture || null;

        if (data && (data.name || data.id)) {
          const enriched: User = {
            ...data,
            name: cleanDataName || metaName,
            phone: resolvedPhone,
            email:
              data.email && !String(data.email).toLowerCase().endsWith('@phone.quickora.net')
                ? data.email
                : publicEmail,
            avatar: data.avatar || data.avatar_url || metaAvatar,
            avatar_url: data.avatar_url || data.avatar || metaAvatar,
            total_rides: data.total_rides ?? 0,
            total_spent: data.total_spent ?? 0,
            rating: data.rating ?? 5.0,
            preferred_language: data.preferred_language || undefined,
          };
          setUser(enriched);
          localStorage.setItem('quickora_web_user', JSON.stringify(enriched));

          // Self-heal: sync missing resolved phone or auth_id on public.users in background
          if ((resolvedPhone && dbPhone !== resolvedPhone) || !data.auth_id) {
            const healPayload: Record<string, any> = { updated_at: new Date().toISOString() };
            if (resolvedPhone && dbPhone !== resolvedPhone) healPayload.phone = resolvedPhone;
            if (!data.auth_id) healPayload.auth_id = authId;
            supabase
              .from('users')
              .update(healPayload)
              .eq('id', data.id || authId)
              .then(() => {});
          }
          if (resolvedPhone && metaPhone !== resolvedPhone) {
            supabase.auth
              .updateUser({ data: { phone: resolvedPhone, full_name: enriched.name } })
              .catch(() => {});
          }
          return enriched;
        }

        const newProfile: User = {
          id: authId,
          name: metaName,
          email: publicEmail,
          phone: resolvedPhone,
          avatar_url: metaAvatar,
        };
        try {
          await withAuthTimeout(
            supabase.from('users').upsert({
              id: authId,
              auth_id: authId,
              name: metaName,
              email: publicEmail,
              phone: resolvedPhone,
              avatar: metaAvatar,
              updated_at: new Date().toISOString(),
            }),
            AUTH_TIMEOUT_MS,
            'Profile upsert'
          );
        } catch {
          // Ignore RLS insert error if any
        }
        if (resolvedPhone && metaPhone !== resolvedPhone) {
          supabase.auth
            .updateUser({ data: { phone: resolvedPhone, full_name: metaName } })
            .catch(() => {});
        }
        setUser(newProfile);
        localStorage.setItem('quickora_web_user', JSON.stringify(newProfile));
        return newProfile;
      } catch {
        const fallbackPhone =
          extractPhoneFromWaEmail(email) || normalizePhone10(metadata?.phone || metadata?.phone_e164);
        const fallbackEmail =
          email && !email.toLowerCase().endsWith('@phone.quickora.net') ? email : null;
        const fallbackUser: User = {
          id: authId,
          name: metadata?.full_name || fallbackEmail?.split('@')[0] || 'Customer',
          email: fallbackEmail,
          phone: fallbackPhone,
          avatar_url: metadata?.avatar_url || null,
        };
        setUser(fallbackUser);
        return fallbackUser;
      } finally {
        _inFlightProfileSync.delete(authId);
      }
    })();

    _inFlightProfileSync.set(authId, syncTask);
    return syncTask;
  };

  useEffect(() => {
    let mounted = true;
    const loadingGuard = window.setTimeout(() => {
      if (mounted) setLoading(false);
    }, 2500);

    // 0b. Check if user tapped the instant WhatsApp reply login link (?wa_sid=...&wa_tok=...) when enabled
    const searchParams = new URLSearchParams(window.location.search);
    const waSid = searchParams.get('wa_sid');
    const waTok = searchParams.get('wa_tok');
    if (waSid && waTok && import.meta.env.VITE_ENABLE_WHATSAPP_LOGIN === 'true') {
      // Clean URL parameters immediately so bookmarking/refreshing stays clean
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState(null, '', cleanUrl || '/');
      void pollWhatsAppLogin(waSid, waTok).finally(() => {
        window.clearTimeout(loadingGuard);
        if (mounted) setLoading(false);
      });
    }

    // 1. Initial Session Check — hydrate user immediately from JWT metadata in 0ms,
    //    then enrich from public.users in the background!
    withAuthTimeout(supabase.auth.getSession(), AUTH_TIMEOUT_MS, 'Initial session check')
      .then(({ data: { session } }) => {
        if (!mounted) return;
        if (session?.user) {
          const optimistic = applyImmediateAuthUser(
            session.user.id,
            session.user.email,
            session.user.user_metadata
          );
          if (window.name === 'quickora_google_popup') {
            try {
              window.close();
            } catch {}
          }
          if (!normalizePhone10(optimistic.phone)) {
            setProfileSyncing(true);
          }
          void fetchProfile(
            session.user.id,
            session.user.email,
            session.user.user_metadata,
            isTrustedEmailVerified(session.user)
          ).finally(() => {
            if (mounted) setProfileSyncing(false);
          });
        } else {
          setUser(null);
          localStorage.removeItem('quickora_web_user');
          localStorage.removeItem('quickora_active_order');
          AddressService.clearCache();
          setProfileSyncing(false);
        }
        // Clean hash only AFTER getSession() has processed any OAuth access_token
        if (window.location.hash && window.location.hash.includes('access_token')) {
          window.history.replaceState(null, '', window.location.pathname);
        }
      })
      .catch(() => {
        // Recover cleanly if Vite HMR or navigator.locks interrupts getSession
      })
      .finally(() => {
        window.clearTimeout(loadingGuard);
        if (mounted) setLoading(false);
      });

    // 2. Real-time Auth State Subscription — set optimistic user immediately without blocking!
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'TOKEN_REFRESHED') {
        setLoading(false);
        return;
      }
      if (session?.user) {
        const optimistic = applyImmediateAuthUser(
          session.user.id,
          session.user.email,
          session.user.user_metadata
        );
        if (window.name === 'quickora_google_popup') {
          try {
            window.close();
          } catch {}
        }
        if (!normalizePhone10(optimistic.phone)) {
          setProfileSyncing(true);
        }
        // Defer DB profile enrichment outside the onAuthStateChange lock
        window.setTimeout(() => {
          if (!mounted) return;
          void fetchProfile(
            session.user.id,
            session.user.email,
            session.user.user_metadata,
            isTrustedEmailVerified(session.user)
          ).finally(() => {
            if (mounted) setProfileSyncing(false);
          });
        }, 0);
      } else if (event === 'SIGNED_OUT' || !session) {
        setUser(null);
        localStorage.removeItem('quickora_web_user');
        localStorage.removeItem('quickora_active_order');
        AddressService.clearCache();
        setProfileSyncing(false);
      }
      window.clearTimeout(loadingGuard);
      setLoading(false);
    });

    return () => {
      mounted = false;
      window.clearTimeout(loadingGuard);
      subscription.unsubscribe();
    };
  }, []);

  const sendEmailOtp = async (email: string): Promise<SendOtpResult> => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      // 1. Try dedicated 4-digit Primary-Inbox Email OTP Edge Function when enabled
      if (import.meta.env.VITE_ENABLE_4DIGIT_EMAIL_OTP === 'true') {
        try {
          const { data, error } = await supabase.functions.invoke('email-otp-send', {
            body: { email: cleanEmail },
          });
          if (!error && data?.success) {
            return { success: true, otpLength: 4, mode: 'custom_4digit' };
          }
          if (!error && data?.error && !data?.fallbackToSupabaseAuth) {
            return { success: false, error: data.error };
          }
        } catch {
          // Fall back gracefully to Supabase Auth OTP below
        }
      }

      // 2. Fallback: Supabase Auth built-in Email OTP (supports both Google & Email OTP on the same account)
      const { error } = await withAuthTimeout(
        supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: {
            shouldCreateUser: true,
          },
        }),
        AUTH_TIMEOUT_MS,
        'Send email OTP'
      );

      if (error) {
        console.warn('[AuthContext] signInWithOtp error:', error.status, error.message);
        const msg = (error.message || '').toLowerCase();
        if (error.status === 429 || msg.includes('rate limit') || msg.includes('seconds')) {
          return {
            success: false,
            error: 'Email rate limit reached. Wait 60s (or configure verified Custom SMTP in Supabase Auth).',
          };
        }
        if (error.status === 500 || msg.includes('sending') || msg.includes('smtp') || msg.includes('unexpected')) {
          return {
            success: false,
            error: 'Email SMTP server could not deliver the code. Check Brevo/Resend SMTP settings in Supabase Dashboard.',
          };
        }
        return {
          success: false,
          error: error.message || 'Unable to send verification code right now. Please try again shortly.',
        };
      }

      const configuredLen = Number(import.meta.env.VITE_SUPABASE_OTP_LENGTH || 6);
      const validLen = configuredLen >= 6 && configuredLen <= 8 ? configuredLen : 6;
      return { success: true, otpLength: validLen, mode: 'supabase_otp' };
    } catch {
      return { success: false, error: 'Network error sending verification code.' };
    }
  };

  const verifyEmailOtp = async (email: string, token: string, mode: EmailOtpMode = 'supabase_otp') => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanToken = token.replace(/\s+/g, '').trim();

    if (!cleanToken || cleanToken.length < 4) {
      return { success: false, error: 'Please enter the complete verification code.' };
    }

    try {
      if (mode === 'custom_4digit') {
        const { data, error } = await supabase.functions.invoke('email-otp-verify', {
          body: { email: cleanEmail, otp: cleanToken },
        });
        if (error || !data?.success || !data?.tokenHash) {
          return {
            success: false,
            error: data?.error || 'Invalid or expired 4-digit code. Please try again.',
          };
        }
        const { data: sessionData, error: verifyErr } = await supabase.auth.verifyOtp({
          token_hash: data.tokenHash,
          type: 'magiclink',
        });
        if (verifyErr || !sessionData.user) {
          return { success: false, error: verifyErr?.message || 'Sign-in verification failed. Please resend code.' };
        }
        applyImmediateAuthUser(
          sessionData.user.id,
          sessionData.user.email,
          sessionData.user.user_metadata
        );
        void fetchProfile(
          sessionData.user.id,
          sessionData.user.email,
          sessionData.user.user_metadata,
          isTrustedEmailVerified(sessionData.user)
        );
        return { success: true };
      }

      const { data, error } = await withAuthTimeout(
        supabase.auth.verifyOtp({
          email: cleanEmail,
          token: cleanToken,
          type: 'email',
        }),
        AUTH_TIMEOUT_MS,
        'Verify email OTP'
      );

      if (error || !data.user) {
        return {
          success: false,
          error: error?.message || 'Invalid or expired code. Please check Spam/Primary or resend.',
        };
      }

      applyImmediateAuthUser(
        data.user.id,
        data.user.email,
        data.user.user_metadata
      );
      void fetchProfile(
        data.user.id,
        data.user.email,
        data.user.user_metadata,
        isTrustedEmailVerified(data.user)
      );
      return { success: true };
    } catch {
      return { success: false, error: 'Verification error. Please try again.' };
    }
  };

  const startWhatsAppLogin = async (): Promise<WhatsAppLoginStartResult> => {
    try {
      const returnOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://quickora.net';
      const { data, error } = await supabase.functions.invoke('whatsapp-auth-start', {
        body: { returnOrigin },
      });
      if (error) {
        return {
          success: false,
          configured: false,
          error:
            'WhatsApp 1-Tap Login backend is not deployed yet. Deploy the WhatsApp Edge Functions & Meta Cloud API secrets to activate.',
        };
      }
      if (!data?.configured) {
        return {
          success: false,
          configured: false,
          error:
            data?.error ||
            'WhatsApp Business API secrets are not configured yet. Please sign in with Google or Email below.',
        };
      }
      if (!data?.sessionId || !data?.pollToken || !data?.whatsappUrl) {
        return {
          success: false,
          configured: true,
          error: data?.error || 'Could not start WhatsApp login right now.',
        };
      }
      return {
        success: true,
        configured: true,
        sessionId: data.sessionId,
        pollToken: data.pollToken,
        loginCode: data.loginCode,
        prefilledMessage: data.prefilledMessage,
        whatsappUrl: data.whatsappUrl,
        expiresInSeconds: data.expiresInSeconds || 300,
      };
    } catch {
      return {
        success: false,
        error: 'Network error starting WhatsApp login. Please try again.',
      };
    }
  };

  const pollWhatsAppLogin = async (
    sessionId: string,
    pollToken: string
  ): Promise<WhatsAppLoginPollResult> => {
    try {
      const { data, error } = await supabase.functions.invoke('whatsapp-auth-poll', {
        body: { sessionId, pollToken },
      });
      if (error || !data) {
        return { status: 'error', error: 'Unable to check WhatsApp verification right now.' };
      }
      if (data.status === 'pending' || data.status === 'expired' || data.status === 'consumed') {
        return { status: data.status };
      }
      if (data.status === 'verified' && data.tokenHash) {
        const { data: sessionData, error: verifyErr } = await supabase.auth.verifyOtp({
          token_hash: data.tokenHash,
          type: 'magiclink',
        });
        if (verifyErr || !sessionData.user) {
          return {
            status: 'error',
            error: verifyErr?.message || 'WhatsApp verification succeeded, but sign-in failed. Please retry.',
          };
        }
        const mergedMeta = {
          ...sessionData.user.user_metadata,
          phone: data.phone || sessionData.user.user_metadata?.phone,
          full_name: data.name || sessionData.user.user_metadata?.full_name,
        };
        // Set authenticated user with verified 10-digit WhatsApp phone IMMEDIATELY (0ms UI transition!)
        applyImmediateAuthUser(
          sessionData.user.id,
          sessionData.user.email,
          mergedMeta
        );
        // Enrich full DB profile in background without blocking the login modal transition
        void fetchProfile(
          sessionData.user.id,
          sessionData.user.email,
          mergedMeta,
          true
        );
        return {
          status: 'verified',
          phone: data.phone,
          name: data.name ?? null,
        };
      }
      return { status: 'error', error: data.error || 'WhatsApp login failed.' };
    } catch {
      return { status: 'error', error: 'Network error verifying WhatsApp login.' };
    }
  };

  const signInWithPassword = async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      return { success: false, error: 'Please enter both email and password.' };
    }
    try {
      const { data, error } = await withAuthTimeout(
        supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        }),
        AUTH_TIMEOUT_MS,
        'Password sign-in'
      );

      if (error || !data.user) {
        return { success: false, error: 'Invalid email or password.' };
      }

      applyImmediateAuthUser(
        data.user.id,
        data.user.email,
        data.user.user_metadata
      );
      void fetchProfile(
        data.user.id,
        data.user.email,
        data.user.user_metadata,
        isTrustedEmailVerified(data.user)
      );
      return { success: true };
    } catch {
      return { success: false, error: 'Sign-in error. Please try again.' };
    }
  };

  const signInWithGoogle = async () => {
    try {
      const redirectUrl = `${window.location.origin}/?popup=1`;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          skipBrowserRedirect: true,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        },
      });
      if (error || !data?.url) throw error || new Error('Could not start Google Sign-In');

      // Open centered in-page popup so main page NEVER redirects and uses Supabase's pre-registered Google origin!
      const width = 500;
      const height = 640;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
      const popup = window.open(
        data.url,
        'quickora_google_popup',
        `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no`
      );

      if (!popup || popup.closed || typeof popup.closed === 'undefined') {
        // Fallback if browser blocked popup
        window.location.assign(data.url);
        return;
      }

      // Listen for storage / session completion from the popup and close it cleanly
      const checkTimer = window.setInterval(async () => {
        if (popup.closed) {
          window.clearInterval(checkTimer);
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user) {
            applyImmediateAuthUser(
              session.user.id,
              session.user.email,
              session.user.user_metadata
            );
            void fetchProfile(
              session.user.id,
              session.user.email,
              session.user.user_metadata,
              true
            );
          }
          return;
        }
        try {
          // Once popup lands back on our origin, read its session and close popup immediately
          if (popup.location && popup.location.origin === window.location.origin) {
            const href = popup.location.href;
            if (href.includes('access_token=') || href.includes('code=') || href.includes('popup=1')) {
              const { data: { session } } = await supabase.auth.getSession();
              if (session?.user) {
                window.clearInterval(checkTimer);
                popup.close();
                applyImmediateAuthUser(
                  session.user.id,
                  session.user.email,
                  session.user.user_metadata
                );
                void fetchProfile(
                  session.user.id,
                  session.user.email,
                  session.user.user_metadata,
                  true
                );
              }
            }
          }
        } catch {
          // Cross-origin while user is choosing account on accounts.google.com — expected
        }
      }, 300);
    } catch (err: any) {
      if (import.meta.env.DEV) console.error('[Google OAuth Error]', err);
    }
  };

  const signInWithGoogleIdToken = async (
    idToken: string,
    nonce?: string
  ): Promise<{ success: boolean; error?: string }> => {
    setIsSigningIn(true);
    setProfileSyncing(true);
    try {
      const { data, error } = await withAuthTimeout(
        supabase.auth.signInWithIdToken({
          provider: 'google',
          token: idToken,
          ...(nonce ? { nonce } : {}),
        }),
        AUTH_TIMEOUT_MS,
        'Google ID token sign-in'
      );

      if (error || !data?.user) {
        return { success: false, error: 'Google sign-in could not be completed. Please try again.' };
      }

      await fetchProfile(data.user.id, data.user.email, data.user.user_metadata, true);
      return { success: true };
    } catch {
      return { success: false, error: 'Google sign-in failed. Please check your connection.' };
    } finally {
      setProfileSyncing(false);
      setIsSigningIn(false);
    }
  };

  const updateProfile = async (
    updatesOrName: string | { name?: string; email?: string; phone?: string; avatar?: string },
    phoneFallback?: string
  ): Promise<boolean> => {
    if (!user) return false;
    try {
      const updates = typeof updatesOrName === 'string'
        ? { name: updatesOrName, phone: phoneFallback }
        : updatesOrName;

      const payload: any = {
        updated_at: new Date().toISOString(),
      };
      if (updates.name !== undefined) payload.name = updates.name.trim();
      if (updates.email !== undefined) payload.email = updates.email.trim() || null;
      if (updates.phone !== undefined) {
        const cleanPhone = normalizePhone10(updates.phone) || updates.phone.replace(/\D/g, '').slice(-10);
        payload.phone = cleanPhone || null;
      }
      if (updates.avatar !== undefined) {
        payload.avatar = updates.avatar;
      }

      // 1. Always persist name & phone in Supabase Auth user_metadata so it survives reloads
      //    even if public.users has a legacy unique constraint on phone
      const authMetaUpdate: Record<string, any> = {};
      if (payload.name !== undefined) authMetaUpdate.full_name = payload.name;
      if (payload.phone !== undefined) authMetaUpdate.phone = payload.phone;
      if (Object.keys(authMetaUpdate).length > 0) {
        await supabase.auth.updateUser({ data: authMetaUpdate }).catch(() => {});
      }

      // 2. Persist in public.users table (try full payload first; if phone unique constraint 23505
      //    is hit due to an older test row, still save name/email/avatar cleanly)
      const { error } = await supabase
        .from('users')
        .update(payload)
        .or(`id.eq.${user.id},auth_id.eq.${user.id}`);
      if (error && payload.phone !== undefined) {
        const { phone: _omittedPhone, ...withoutPhone } = payload;
        if (Object.keys(withoutPhone).length > 1) {
          await supabase
            .from('users')
            .update(withoutPhone)
            .or(`id.eq.${user.id},auth_id.eq.${user.id}`);
        }
      }

      const updated: User = { ...user, ...payload };
      setUser(updated);
      localStorage.setItem('quickora_web_user', JSON.stringify(updated));
      return true;
    } catch {
      return false;
    }
  };

  const refreshProfile = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      await fetchProfile(
        session.user.id,
        session.user.email,
        session.user.user_metadata,
        isTrustedEmailVerified(session.user)
      );
    } else if (user?.id) {
      await fetchProfile(user.id, user.email || undefined);
    }
  };

  const signOut = async () => {
    const currentUserId = user?.id;
    // Clear local session & UI state immediately in 0ms so logout is instantaneous!
    setUser(null);
    setProfileSyncing(false);
    setIsSigningIn(false);
    localStorage.removeItem('quickora_web_user');
    localStorage.removeItem('quickora_active_order');
    AddressService.clearCache(currentUserId);
    resetGoogleIdentitySession();
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // ignore
    }
    void supabase.auth.signOut().catch(() => {});
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isSigningIn,
        profileSyncing,
        sendEmailOtp,
        verifyEmailOtp,
        startWhatsAppLogin,
        pollWhatsAppLogin,
        signInWithPassword,
        signInWithGoogle,
        signInWithGoogleIdToken,
        updateProfile,
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
