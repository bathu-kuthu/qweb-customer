import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '../config/supabase';
import { getAppConfig } from '../config/appConfig';
import { User } from '../types';
import { AddressService } from '../services/addressService';
import { resetGoogleIdentitySession } from '../utils/googleIdentity';

const USER_CACHE_KEY = 'quickora_web_user';
const ACTIVE_ORDER_CACHE_KEY = 'quickora_active_order';

function readCachedUser(): User | null {
  try {
    const cached = localStorage.getItem(USER_CACHE_KEY);
    return cached ? (JSON.parse(cached) as User) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: User): void {
  try {
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota or restricted storage errors.
  }
}

function clearCachedAuthArtifacts(): void {
  try {
    localStorage.removeItem(USER_CACHE_KEY);
    localStorage.removeItem(ACTIVE_ORDER_CACHE_KEY);
  } catch {
    // Ignore restricted storage errors.
  }
}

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

export interface SignUpResult {
  success: boolean;
  requiresEmailConfirmation?: boolean;
  error?: string;
}

export type AuthStatus = 'UNINITIALIZED' | 'CHECKING_SESSION' | 'UNAUTHENTICATED' | 'AUTHENTICATED';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  authStatus: AuthStatus;
  isSigningIn: boolean;
  profileSyncing: boolean;
  isPasswordRecovery: boolean;
  oauthError: string | null;
  clearOAuthError: () => void;
  clearPasswordRecovery: () => void;
  sendEmailOtp: (email: string) => Promise<SendOtpResult>;
  verifyEmailOtp: (
    email: string,
    token: string,
    mode?: EmailOtpMode
  ) => Promise<{ success: boolean; error?: string }>;
  startWhatsAppLogin: () => Promise<WhatsAppLoginStartResult>;
  pollWhatsAppLogin: (sessionId: string, pollToken: string) => Promise<WhatsAppLoginPollResult>;
  signInWithPassword: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signUpWithPassword: (
    name: string,
    email: string,
    password: string,
    phone?: string
  ) => Promise<SignUpResult>;
  sendPasswordReset: (email: string) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
  signInWithGoogle: () => Promise<{ success: boolean; error?: string }>;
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

/**
 * Validates a genuine 10-digit Indian mobile number (starts with 6-9, rejects identical digits).
 */
export const isValidIndianMobile = (raw?: string | null): boolean => {
  const clean = normalizePhone10(raw);
  if (!clean) return false;
  if (!/^[6-9]\d{9}$/.test(clean)) return false;
  if (/^(\d)\1{9}$/.test(clean)) return false;
  return true;
};

/**
 * Validates whether a user's onboarding profile (Full Name + Indian Mobile) is complete.
 */
export const isProfileOnboardingComplete = (u?: User | null): boolean => {
  if (!u) return false;
  const trimmedName = (u.name || '').trim();
  const invalidPlaceholderNames = new Set(['customer', 'quickora', 'user', 'guest']);
  const hasValidName =
    trimmedName.length >= 2 && !invalidPlaceholderNames.has(trimmedName.toLowerCase());
  return hasValidName && isValidIndianMobile(u.phone);
};

const extractPhoneFromWaEmail = (email?: string | null): string | null => {
  if (!email) return null;
  const match = email.trim().toLowerCase().match(/^wa\.(\d+)@phone\.quickora\.net$/);
  if (!match) return null;
  return normalizePhone10(match[1]);
};

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  authStatus: 'UNINITIALIZED',
  isSigningIn: false,
  profileSyncing: false,
  isPasswordRecovery: false,
  oauthError: null,
  clearOAuthError: () => {},
  clearPasswordRecovery: () => {},
  sendEmailOtp: async () => ({ success: false }),
  verifyEmailOtp: async () => ({ success: false }),
  startWhatsAppLogin: async () => ({ success: false }),
  pollWhatsAppLogin: async () => ({ status: 'error' }),
  signInWithPassword: async () => ({ success: false }),
  signUpWithPassword: async () => ({ success: false }),
  sendPasswordReset: async () => ({ success: false }),
  updatePassword: async () => ({ success: false }),
  signInWithGoogle: async () => ({ success: false }),
  signInWithGoogleIdToken: async () => ({ success: false }),
  updateProfile: async () => false,
  refreshProfile: async () => {},
  signOut: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Always validate the Supabase session before rendering protected views (never expose homepage on stale cache).
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [profileSyncing, setProfileSyncing] = useState(false);
  const [oauthError, setOAuthError] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const searchParams = new URLSearchParams(window.location.search);
      const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
      const hashParams = new URLSearchParams(hashRaw);
      const rawErr =
        searchParams.get('error_description') ||
        hashParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error');
      if (!rawErr) return null;
      const clean = rawErr.replace(/\+/g, ' ').trim();
      return clean.toLowerCase().includes('access_denied')
        ? 'Google sign-in was cancelled. You can try again anytime.'
        : clean || 'Authentication could not be completed. Please try again.';
    } catch {
      return null;
    }
  });
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery')
    );
  });
  const inFlightProfilesRef = useRef<Map<string, Promise<User | null>>>(new Map());
  const lastSyncedProfileRef = useRef<{ authId: string; ts: number } | null>(null);
  const initialSessionDoneRef = useRef<boolean>(false);
  const googleSignInInFlightRef = useRef<Promise<{ success: boolean; error?: string }> | null>(null);
  const clearOAuthError = useCallback(() => setOAuthError(null), []);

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
    const parsed = readCachedUser();
    const cachedUser = parsed?.id === authId ? parsed : null;
    const optimistic = buildOptimisticUser(authId, email, metadata, cachedUser);
    setUser(optimistic);
    writeCachedUser(optimistic);
    setLoading(false);
    return optimistic;
  };

  const fetchProfile = useCallback(
    async (
      authId: string,
      email?: string,
      metadata?: any,
      isEmailVerified: boolean = false,
      forceRefresh: boolean = false
    ): Promise<User | null> => {
      const existingInFlight = inFlightProfilesRef.current.get(authId);
      if (existingInFlight) {
        return existingInFlight;
      }

      if (
        !forceRefresh &&
        lastSyncedProfileRef.current &&
        lastSyncedProfileRef.current.authId === authId &&
        Date.now() - lastSyncedProfileRef.current.ts < 30000
      ) {
        const cached = readCachedUser();
        if (cached?.id === authId) {
          return cached;
        }
      }

      const task = (async (): Promise<User | null> => {
        try {
      // 1. Authoritative lookup: search by auth_id (FK to auth.users.id) or id
      let data: any = null;
      const { data: matchedUser, error: queryErr } = await supabase
        .from('users')
        .select('*')
        .or(`auth_id.eq.${authId},id.eq.${authId}`)
        .maybeSingle();

      if (!queryErr && matchedUser) {
        data = matchedUser;
      }

      // 2. Legacy lookup fallback: safely link ONLY when email ownership is verified,
      // unambiguous (single match), and without overwriting an existing auth_id
      if (!data && email && isEmailVerified) {
        const cleanEmail = email.trim().toLowerCase();
        const { data: byEmail, error: emailQueryErr } = await supabase
          .from('users')
          .select('*')
          .eq('email', cleanEmail);

        if (!emailQueryErr && byEmail && byEmail.length === 1) {
          const candidate = byEmail[0];
          // Never overwrite an existing auth_id belonging to another account
          if (candidate.auth_id === null || candidate.auth_id === undefined) {
            try {
              const { data: updatedProfile, error: linkErr } = await supabase
                .from('users')
                .update({ auth_id: authId, updated_at: new Date().toISOString() })
                .eq('id', candidate.id)
                .is('auth_id', null)
                .select('*')
                .maybeSingle();

              if (!linkErr && updatedProfile) {
                data = updatedProfile;
              } else {
                data = candidate;
              }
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
        writeCachedUser(enriched);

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
      } else {
        const newProfile: User = {
          id: authId,
          name: metaName,
          email: publicEmail,
          phone: resolvedPhone,
          avatar_url: metaAvatar,
        };
        try {
          const { error: upsertErr } = await supabase.from('users').upsert(
            {
              id: authId,
              auth_id: authId,
              name: metaName,
              email: publicEmail,
              phone: resolvedPhone,
              avatar: metaAvatar,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'id', ignoreDuplicates: true }
          );
          if (upsertErr && resolvedPhone) {
            // Retry without phone if a legacy row owns the phone unique index
            await supabase.from('users').upsert(
              {
                id: authId,
                auth_id: authId,
                name: metaName,
                email: publicEmail,
                avatar: metaAvatar,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'id', ignoreDuplicates: true }
            );
          }
        } catch {
          // Ignore RLS or duplicate constraint notice
        }
        if (resolvedPhone && metaPhone !== resolvedPhone) {
          supabase.auth
            .updateUser({ data: { phone: resolvedPhone, full_name: metaName } })
            .catch(() => {});
        }
        setUser(newProfile);
        writeCachedUser(newProfile);
        return newProfile;
      }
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
        inFlightProfilesRef.current.delete(authId);
        lastSyncedProfileRef.current = { authId, ts: Date.now() };
      }
      })();

      inFlightProfilesRef.current.set(authId, task);
      return task;
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    const loadingGuard = window.setTimeout(() => {
      if (mounted) {
        // Never expose cached UI without a verified session if getSession stalls.
        setLoading(false);
      }
    }, 6000);

    const hydrateFromValidatedSession = async (rawSession: any) => {
      let activeSession = rawSession;
      if (activeSession?.expires_at && activeSession.expires_at * 1000 <= Date.now() + 5000) {
        try {
          const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
          activeSession = !refreshErr ? refreshed.session : null;
        } catch {
          activeSession = null;
        }
      }

      if (!mounted) return;

      if (activeSession?.user) {
        const optimistic = applyImmediateAuthUser(
          activeSession.user.id,
          activeSession.user.email,
          activeSession.user.user_metadata
        );
        if (window.name === 'quickora_google_popup') {
          try {
            window.close();
          } catch {}
        }
        if (!isProfileOnboardingComplete(optimistic)) {
          setProfileSyncing(true);
        }
        void fetchProfile(
          activeSession.user.id,
          activeSession.user.email,
          activeSession.user.user_metadata,
          isTrustedEmailVerified(activeSession.user)
        ).finally(() => {
          if (mounted) setProfileSyncing(false);
        });
      } else {
        setUser(null);
        clearCachedAuthArtifacts();
        AddressService.clearCache();
        setProfileSyncing(false);
      }
    };

    // 0b. Check if user tapped the instant WhatsApp reply login link (?wa_sid=...&wa_tok=...) when enabled
    const searchParams = new URLSearchParams(window.location.search);
    const waSid = searchParams.get('wa_sid');
    const waTok = searchParams.get('wa_tok');
    if (waSid && waTok && getAppConfig().enableWhatsAppLogin) {
      // Clean URL parameters immediately so bookmarking/refreshing stays clean
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState(null, '', cleanUrl || '/');
      void pollWhatsAppLogin(waSid, waTok).finally(() => {
        window.clearTimeout(loadingGuard);
        if (mounted) setLoading(false);
      });
    }

    // 1. Initial Session Check — validate existing Supabase session before rendering protected routes
    supabase.auth
      .getSession()
      .then(async ({ data: { session }, error }) => {
        if (!mounted) return;
        if (error) {
          setUser(null);
          clearCachedAuthArtifacts();
          AddressService.clearCache();
          setProfileSyncing(false);
        } else {
          await hydrateFromValidatedSession(session);
        }
        initialSessionDoneRef.current = true;
        // Clean transient OAuth/error callback params after getSession() has processed OAuth tokens
        const cleanSearchParams = new URLSearchParams(window.location.search);
        const hadOAuthCode = cleanSearchParams.has('code');
        const hadAuthQueryErr =
          cleanSearchParams.has('error') ||
          cleanSearchParams.has('error_description') ||
          cleanSearchParams.has('error_code');
        if (hadAuthQueryErr || hadOAuthCode) {
          if (hadOAuthCode && !hadAuthQueryErr && (error || !session?.user)) {
            setOAuthError((prev) => prev || 'Google sign-in session could not be verified. Please try again.');
          }
          cleanSearchParams.delete('error');
          cleanSearchParams.delete('error_description');
          cleanSearchParams.delete('error_code');
          cleanSearchParams.delete('code');
          cleanSearchParams.delete('state');
          cleanSearchParams.delete('popup');
        }
        const nextSearch = cleanSearchParams.toString() ? `?${cleanSearchParams.toString()}` : '';
        const shouldStripHash =
          window.location.hash &&
          ((window.location.hash.includes('access_token') && !window.location.hash.includes('type=recovery')) ||
            window.location.hash.includes('error='));
        if (hadAuthQueryErr || hadOAuthCode || shouldStripHash) {
          window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}`);
        }
      })
      .catch(() => {
        if (!mounted) return;
        setUser(null);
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
      if (event === 'INITIAL_SESSION' && initialSessionDoneRef.current) {
        setLoading(false);
        return;
      }
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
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
        if (!isProfileOnboardingComplete(optimistic)) {
          setProfileSyncing(true);
        }
        // Defer DB profile enrichment outside the onAuthStateChange lock (skip if already synced/in-flight)
        const recentlySynced =
          lastSyncedProfileRef.current?.authId === session.user.id &&
          Date.now() - lastSyncedProfileRef.current.ts < 30000;
        if (!recentlySynced && !inFlightProfilesRef.current.has(session.user.id)) {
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
        } else if (mounted) {
          setProfileSyncing(false);
        }
      } else if (event === 'SIGNED_OUT' || !session) {
        setUser(null);
        clearCachedAuthArtifacts();
        AddressService.clearCache();
        setProfileSyncing(false);
      }
      window.clearTimeout(loadingGuard);
      setLoading(false);
    });

    // 3. Cross-tab session synchronization (sign-in / sign-out across browser tabs)
    const onStorageChange = (e: StorageEvent) => {
      if (!mounted || !e.key) return;
      if (e.key === USER_CACHE_KEY || e.key.startsWith('sb-')) {
        void supabase.auth.getSession().then(({ data: { session } }) => {
          if (!mounted) return;
          if (!session?.user) {
            setUser(null);
            setIsPasswordRecovery(false);
            clearCachedAuthArtifacts();
            AddressService.clearCache();
            setProfileSyncing(false);
          } else {
            void hydrateFromValidatedSession(session);
          }
        });
      }
    };
    window.addEventListener('storage', onStorageChange);

    return () => {
      mounted = false;
      window.clearTimeout(loadingGuard);
      window.removeEventListener('storage', onStorageChange);
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const sendEmailOtp = async (email: string): Promise<SendOtpResult> => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      // 1. Try dedicated 4-digit Primary-Inbox Email OTP Edge Function when enabled
      if (getAppConfig().enable4DigitEmailOtp) {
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
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
        },
      });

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

      return { success: true, otpLength: getAppConfig().supabaseOtpLength, mode: 'supabase_otp' };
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

      const { data, error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanToken,
        type: 'email',
      });

      if (error || !data.user) {
        return {
          success: false,
          error: error?.message || 'Invalid or expired code. Please check Spam/Primary or resend.',
        };
      }

      const optimistic = applyImmediateAuthUser(
        data.user.id,
        data.user.email,
        data.user.user_metadata
      );
      if (!isProfileOnboardingComplete(optimistic)) {
        setProfileSyncing(true);
      }
      void fetchProfile(
        data.user.id,
        data.user.email,
        data.user.user_metadata,
        isTrustedEmailVerified(data.user)
      ).finally(() => {
        setProfileSyncing(false);
      });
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
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (error || !data.user) {
        const msg = (error?.message || '').toLowerCase();
        if (msg.includes('email not confirmed')) {
          return {
            success: false,
            error: 'Please verify your email address via the confirmation link before signing in.',
          };
        }
        return { success: false, error: 'Invalid email or password.' };
      }

      const optimistic = applyImmediateAuthUser(
        data.user.id,
        data.user.email,
        data.user.user_metadata
      );
      if (!isProfileOnboardingComplete(optimistic)) {
        setProfileSyncing(true);
      }
      void fetchProfile(
        data.user.id,
        data.user.email,
        data.user.user_metadata,
        isTrustedEmailVerified(data.user)
      ).finally(() => {
        setProfileSyncing(false);
      });
      return { success: true };
    } catch {
      return { success: false, error: 'Sign-in error. Please try again.' };
    }
  };

  const signUpWithPassword = async (
    name: string,
    email: string,
    password: string,
    phone?: string
  ): Promise<SignUpResult> => {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = normalizePhone10(phone);

    if (!cleanName || cleanName.length < 2) {
      return { success: false, error: 'Please enter your full name.' };
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    if (!password || password.length < 6) {
      return { success: false, error: 'Password must be at least 6 characters.' };
    }
    if (phone && phone.trim() && !cleanPhone) {
      return { success: false, error: 'Please enter a valid 10-digit mobile number.' };
    }

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: {
            full_name: cleanName,
            ...(cleanPhone ? { phone: cleanPhone } : {}),
          },
        },
      });

      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (msg.includes('already registered') || msg.includes('already exists') || error.status === 422) {
          return {
            success: false,
            error: 'An account with this email already exists. Please sign in instead.',
          };
        }
        if (error.status === 429 || msg.includes('rate limit')) {
          return {
            success: false,
            error: 'Too many signup attempts. Please wait a minute and try again.',
          };
        }
        return { success: false, error: error.message || 'Unable to create account right now.' };
      }

      // Supabase returns an empty identities array when email already exists and confirmation obfuscation is active
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return {
          success: false,
          error: 'An account with this email already exists. Please sign in or reset your password.',
        };
      }

      if (data.session && data.user) {
        const optimistic = applyImmediateAuthUser(
          data.user.id,
          data.user.email,
          data.user.user_metadata
        );
        if (!isProfileOnboardingComplete(optimistic)) {
          setProfileSyncing(true);
        }
        void fetchProfile(
          data.user.id,
          data.user.email,
          data.user.user_metadata,
          isTrustedEmailVerified(data.user)
        ).finally(() => {
          setProfileSyncing(false);
        });
        return { success: true, requiresEmailConfirmation: false };
      }

      if (data.user && !data.session) {
        return { success: true, requiresEmailConfirmation: true };
      }

      return { success: false, error: 'Account could not be created. Please try again.' };
    } catch {
      return { success: false, error: 'Network error creating account. Please try again.' };
    }
  };

  const sendPasswordReset = async (email: string): Promise<{ success: boolean; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (error.status === 429 || msg.includes('rate limit') || msg.includes('seconds')) {
          return {
            success: false,
            error: 'Please wait a minute before requesting another password reset link.',
          };
        }
        return {
          success: false,
          error: error.message || 'Unable to send password reset email right now.',
        };
      }
      return { success: true };
    } catch {
      return { success: false, error: 'Network error sending password reset email.' };
    }
  };

  const updatePassword = async (newPassword: string): Promise<{ success: boolean; error?: string }> => {
    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: 'New password must be at least 6 characters.' };
    }
    try {
      const { data, error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        return { success: false, error: error.message || 'Unable to update password. Please try again.' };
      }
      setIsPasswordRecovery(false);
      if (data.user) {
        applyImmediateAuthUser(data.user.id, data.user.email, data.user.user_metadata);
      }
      return { success: true };
    } catch {
      return { success: false, error: 'Network error updating password.' };
    }
  };

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    setIsSigningIn(true);
    setOAuthError(null);

    // Open blank popup SYNCHRONOUSLY during user click so browsers never trigger popup blockers
    const width = 500;
    const height = 640;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
    let popup: Window | null = null;
    try {
      popup = window.open(
        'about:blank',
        'quickora_google_popup',
        `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no`
      );
    } catch {
      popup = null;
    }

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
      if (error || !data?.url) {
        if (popup && !popup.closed) popup.close();
        throw error || new Error('Could not start Google Sign-In');
      }

      if (!popup || popup.closed || typeof popup.closed === 'undefined') {
        // Fallback when popups are strictly disabled: full-page OAuth redirect (AuthGuard preserves redirect)
        window.location.assign(data.url);
        return { success: true };
      }

      popup.location.replace(data.url);

      // Await popup session completion or dismissal so UI never locks in "Signing you in..."
      return await new Promise<{ success: boolean; error?: string }>((resolve) => {
        let settled = false;
        const finish = (result: { success: boolean; error?: string }) => {
          if (settled) return;
          settled = true;
          window.clearInterval(checkTimer);
          window.clearTimeout(safetyTimer);
          setIsSigningIn(false);
          resolve(result);
        };

        const checkSessionFromStorageOrClient = async (): Promise<boolean> => {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user) {
              if (!popup?.closed) {
                try { popup?.close(); } catch {}
              }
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
              finish({ success: true });
              return true;
            }
          } catch {
            // ignore transient lock checks
          }
          return false;
        };

        const checkTimer = window.setInterval(async () => {
          if (!popup || popup.closed) {
            const ok = await checkSessionFromStorageOrClient();
            if (!ok) {
              finish({ success: false, error: 'Google sign-in was cancelled. Please try again.' });
            }
            return;
          }
          try {
            if (popup.location && popup.location.origin === window.location.origin) {
              const href = popup.location.href;
              if (href.includes('error=') || href.includes('error_description=')) {
                try { popup.close(); } catch {}
                finish({ success: false, error: 'Google sign-in failed or was cancelled. Please try again.' });
                return;
              }
              if (href.includes('access_token=') || href.includes('code=') || href.includes('popup=1')) {
                await checkSessionFromStorageOrClient();
              }
            }
          } catch {
            // Cross-origin while user picks Google account — expected
          }
        }, 300);

        const safetyTimer = window.setTimeout(() => {
          if (popup && !popup.closed) {
            try { popup.close(); } catch {}
          }
          finish({ success: false, error: 'Google sign-in timed out. Please try again.' });
        }, 120_000);
      });
    } catch (err: any) {
      if (popup && !popup.closed) {
        try { popup.close(); } catch {}
      }
      setIsSigningIn(false);
      if (import.meta.env.DEV) console.error('[Google OAuth Error]', err);
      return { success: false, error: 'Google sign-in could not be started. Please try again.' };
    }
  }, [fetchProfile]);

  const signInWithGoogleIdToken = useCallback(async (
    idToken: string,
    nonce?: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (googleSignInInFlightRef.current) {
      return googleSignInInFlightRef.current;
    }

    const task = (async (): Promise<{ success: boolean; error?: string }> => {
      setIsSigningIn(true);
      setOAuthError(null);
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          window.setTimeout(() => reject(new Error('GOOGLE_SIGNIN_TIMEOUT')), 15_000);
        });

        const { data, error } = await Promise.race([
          supabase.auth.signInWithIdToken({
            provider: 'google',
            token: idToken,
            ...(nonce ? { nonce } : {}),
          }),
          timeoutPromise,
        ]);

        if (error || !data?.user) {
          resetGoogleIdentitySession();
          const msg = error?.message?.toLowerCase() || '';
          if (msg.includes('nonce')) {
            return { success: false, error: 'Google verification expired. Please tap Continue with Google again.' };
          }
          return { success: false, error: error?.message || 'Google sign-in could not be completed. Please try again.' };
        }

        const optimistic = applyImmediateAuthUser(
          data.user.id,
          data.user.email,
          data.user.user_metadata
        );
        if (!isProfileOnboardingComplete(optimistic)) {
          setProfileSyncing(true);
        }
        // Enrich DB profile in background so post-login navigation happens immediately.
        void fetchProfile(data.user.id, data.user.email, data.user.user_metadata, true).finally(() => {
          setProfileSyncing(false);
        });
        return { success: true };
      } catch (err: any) {
        resetGoogleIdentitySession();
        if (err?.message === 'GOOGLE_SIGNIN_TIMEOUT') {
          return { success: false, error: 'Google sign-in took too long. Please check your connection and try again.' };
        }
        return { success: false, error: 'Google sign-in failed. Please check your connection and try again.' };
      } finally {
        setIsSigningIn(false);
        googleSignInInFlightRef.current = null;
      }
    })();

    googleSignInInFlightRef.current = task;
    return task;
  }, [fetchProfile]);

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

      // 2. Persist in public.users table safely (update existing matched row, or insert once if missing)
      const { data: updatedRows, error: updateErr } = await supabase
        .from('users')
        .update(payload)
        .or(`id.eq.${user.id},auth_id.eq.${user.id}`)
        .select('id');

      if (updateErr && payload.phone !== undefined) {
        const { phone: _omittedPhone, ...withoutPhone } = payload;
        if (Object.keys(withoutPhone).length > 1) {
          await supabase
            .from('users')
            .update(withoutPhone)
            .or(`id.eq.${user.id},auth_id.eq.${user.id}`);
        }
      } else if (!updateErr && (!updatedRows || updatedRows.length === 0)) {
        const upsertPayload = {
          id: user.id,
          auth_id: user.id,
          name: payload.name || user.name || 'Customer',
          email: payload.email ?? user.email ?? null,
          phone: payload.phone ?? null,
          avatar: payload.avatar ?? user.avatar_url ?? null,
          updated_at: payload.updated_at,
        };
        const { error: upsertErr } = await supabase
          .from('users')
          .upsert(upsertPayload, { onConflict: 'id', ignoreDuplicates: false });
        if (upsertErr && upsertPayload.phone) {
          const { phone: _dropPhone, ...safeRow } = upsertPayload;
          await supabase.from('users').upsert(safeRow, { onConflict: 'id', ignoreDuplicates: true });
        }
      }

      const updated: User = { ...user, ...payload };
      setUser(updated);
      writeCachedUser(updated);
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
        isTrustedEmailVerified(session.user),
        true
      );
    } else if (user?.id) {
      await fetchProfile(user.id, user.email || undefined, undefined, false, true);
    }
  };

  const signOut = async () => {
    const currentUserId = user?.id;
    let oldAccessToken: string | undefined;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      oldAccessToken = session?.access_token;
    } catch {
      // ignore
    }

    // Clear local session & UI state immediately in 0ms so logout is instantaneous!
    setUser(null);
    setIsPasswordRecovery(false);
    setProfileSyncing(false);
    setIsSigningIn(false);
    lastSyncedProfileRef.current = null;
    clearCachedAuthArtifacts();
    AddressService.clearCache(currentUserId);
    if (currentUserId) {
      try {
        sessionStorage.removeItem(`quickora_post_login_ai_done_${currentUserId}`);
      } catch {}
    }
    resetGoogleIdentitySession();
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // ignore
    }
    // Revoke only the captured old JWT remotely without triggering a delayed
    // client-side signOut() that could wipe a rapid subsequent login session.
    if (oldAccessToken) {
      const { supabaseUrl, supabaseAnonKey } = getAppConfig();
      void fetch(`${supabaseUrl}/auth/v1/logout?scope=local`, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${oldAccessToken}`,
        },
      }).catch(() => {});
    }
  };

  const authStatus: AuthStatus = loading
    ? 'CHECKING_SESSION'
    : user
      ? 'AUTHENTICATED'
      : 'UNAUTHENTICATED';

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authStatus,
        isSigningIn,
        profileSyncing,
        isPasswordRecovery,
        oauthError,
        clearOAuthError,
        clearPasswordRecovery,
        sendEmailOtp,
        verifyEmailOtp,
        startWhatsAppLogin,
        pollWhatsAppLogin,
        signInWithPassword,
        signUpWithPassword,
        sendPasswordReset,
        updatePassword,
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
