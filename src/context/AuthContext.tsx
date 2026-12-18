import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Session, User as SupabaseUser } from '@supabase/supabase-js';
import { supabase } from '../config/supabase';
import { User } from '../types';
import { AddressService } from '../services/addressService';

export type EmailOtpMode = 'custom_4digit' | 'supabase_otp';
export type AuthPhase = 'idle' | 'signing_in' | 'success' | 'error';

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

export interface GoogleMountOptions {
  width?: number;
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  promptOneTap?: boolean;
  onUnavailable?: (reason: string) => void;
}

interface AuthContextType {
  user: User | null;
  authChecked: boolean;
  loading: boolean;
  isSigningIn: boolean;
  authPhase: AuthPhase;
  authError: string | null;
  isAuthModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  clearAuthError: () => void;
  triggerAuthSuccess: (onAfterAnimation?: () => void) => void;
  mountGoogleButton: (container: HTMLElement, options?: GoogleMountOptions) => Promise<boolean>;
  promptGoogleOneTap: (force?: boolean) => Promise<boolean>;
  retryGoogleSetup: (container?: HTMLElement | null, options?: GoogleMountOptions) => Promise<boolean>;
  sendEmailOtp: (email: string) => Promise<SendOtpResult>;
  verifyEmailOtp: (
    email: string,
    token: string,
    mode?: EmailOtpMode
  ) => Promise<{ success: boolean; error?: string }>;
  startWhatsAppLogin: () => Promise<WhatsAppLoginStartResult>;
  pollWhatsAppLogin: (sessionId: string, pollToken: string) => Promise<WhatsAppLoginPollResult>;
  signInWithPassword: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signInWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  signInWithGoogleIdToken: (idToken: string, nonce?: string) => Promise<{ success: boolean; error?: string }>;
  updateProfile: (
    updatesOrName: string | { name?: string; email?: string; phone?: string; avatar?: string },
    phone?: string
  ) => Promise<boolean>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string; select_by?: string }) => void;
            nonce?: string;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            itp_support?: boolean;
            use_fedcm_for_prompt?: boolean;
            use_fedcm_for_button?: boolean;
            context?: 'signin' | 'signup' | 'use';
            ux_mode?: 'popup' | 'redirect';
          }) => void;
          prompt: (
            momentListener?: (notification: {
              isNotDisplayed?: () => boolean;
              isSkippedMoment?: () => boolean;
              isDismissedMoment?: () => boolean;
              getNotDisplayedReason?: () => string;
              getSkippedReason?: () => string;
            }) => void
          ) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              type?: 'standard' | 'icon';
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              logo_alignment?: 'left' | 'center';
              width?: number;
            }
          ) => void;
          cancel: () => void;
          disableAutoSelect?: () => void;
        };
      };
    };
  }
}

const GOOGLE_WEB_CLIENT_ID = (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID || '').trim();
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const AUTH_TIMEOUT_MS = 12000;
const USER_PROFILE_COLUMNS =
  'id, auth_id, name, email, phone, avatar, total_rides, total_spent, rating, is_driver';

const _inFlightProfileSync = new Map<string, Promise<User | null>>();

let gisScriptPromise: Promise<boolean> | null = null;
let gisInitPromise: Promise<NonNullable<NonNullable<Window['google']>['accounts']>['id'] | null> | null = null;
let gisInitializedClientId: string | null = null;
let activeRawNonce: string | undefined;
let activeCredentialCallback: ((credential: string, nonce?: string) => void | Promise<void>) | null = null;
let lastOneTapPromptAtMs = 0;
let oneTapInFlight = false;

function withAuthTimeout<T>(promise: PromiseLike<T>, ms = AUTH_TIMEOUT_MS, label = 'Auth operation'): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined' || !GOOGLE_WEB_CLIENT_ID) {
    return Promise.resolve(false);
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(true);
  }
  if (gisScriptPromise) {
    return gisScriptPromise;
  }

  gisScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      if (window.google?.accounts?.id) {
        resolve(true);
        return;
      }
      const onLoad = () => resolve(Boolean(window.google?.accounts?.id));
      const onError = () => {
        gisScriptPromise = null;
        resolve(false);
      };
      existing.addEventListener('load', onLoad, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = (err) => {
      console.error('[Quickora Auth] Failed to load Google Identity Services script:', err);
      gisScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

async function generateNoncePair(): Promise<{ rawNonce?: string; hashedNonce?: string }> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return {};
    const randomBytes = new Uint8Array(16);
    crypto.getRandomValues(randomBytes);
    const rawNonce = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
    const hashedNonce = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    return { rawNonce, hashedNonce };
  } catch {
    return {};
  }
}

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

function isLikelyValidGoogleClientId(clientId: string): boolean {
  return clientId.endsWith('.apps.googleusercontent.com') && clientId.length > 28;
}

function resetGoogleIdentityState(): void {
  activeRawNonce = undefined;
  try {
    window.google?.accounts?.id?.disableAutoSelect?.();
  } catch {
    // ignore cleanup errors
  }
}

function sanitizeGoogleErrorMessage(err: unknown): string {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  if (msg.includes('client_id') || msg.includes('missing') || msg.includes('unacceptable audience')) {
    return 'Google sign-in could not be verified for this app.';
  }
  if (msg.includes('failed to fetch') || msg.includes('network') || msg.includes('timed out') || msg.includes('load failed')) {
    return 'Could not reach sign-in server. Check your connection and retry.';
  }
  return 'Google sign-in failed. Tap to try again.';
}

const isTrustedEmailVerified = (u: SupabaseUser | null | undefined): boolean => {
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

const AuthContext = createContext<AuthContextType>({
  user: null,
  authChecked: false,
  loading: true,
  isSigningIn: false,
  authPhase: 'idle',
  authError: null,
  isAuthModalOpen: false,
  openAuthModal: () => {},
  closeAuthModal: () => {},
  clearAuthError: () => {},
  triggerAuthSuccess: () => {},
  mountGoogleButton: async () => false,
  promptGoogleOneTap: async () => false,
  retryGoogleSetup: async () => false,
  sendEmailOtp: async () => ({ success: false }),
  verifyEmailOtp: async () => ({ success: false }),
  startWhatsAppLogin: async () => ({ success: false }),
  pollWhatsAppLogin: async () => ({ status: 'error' }),
  signInWithPassword: async () => ({ success: false }),
  signInWithGoogle: async () => ({ success: false }),
  signInWithGoogleIdToken: async () => ({ success: false }),
  updateProfile: async () => false,
  refreshProfile: async () => {},
  signOut: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [authPhase, setAuthPhase] = useState<AuthPhase>('idle');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);

  const authSuccessTimerRef = useRef<number | null>(null);
  const promptGoogleOneTapRef = useRef<((force?: boolean) => Promise<boolean>) | null>(null);
  const dismissedInitialCardRef = useRef<boolean>(false);
  const oneTapPromptedRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const lastGoogleContainerRef = useRef<{ el: HTMLElement; options?: GoogleMountOptions } | null>(null);

  const buildImmediateUser = useCallback(
    (authId: string, email?: string | null, metadata?: any, existing?: User | null): User => {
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
    },
    []
  );

  const applyImmediateAuthUser = useCallback(
    (authId: string, email?: string | null, metadata?: any): User => {
      let cachedUser: User | null = null;
      try {
        const raw = localStorage.getItem('quickora_web_user');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.id === authId) cachedUser = parsed;
        }
      } catch {
        // ignore storage parse failure
      }
      const nextUser = buildImmediateUser(authId, email, metadata, cachedUser);
      setUser(nextUser);
      localStorage.setItem('quickora_web_user', JSON.stringify(nextUser));
      return nextUser;
    },
    [buildImmediateUser]
  );

  const fetchProfile = useCallback(
    async (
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

          if (!data && email && isEmailVerified) {
            const cleanEmail = email.trim().toLowerCase();
            const { data: byEmail, error: emailQueryErr } = await withAuthTimeout(
              supabase.from('users').select(USER_PROFILE_COLUMNS).eq('email', cleanEmail),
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
                  console.warn('[Quickora Auth] Notice linking legacy profile:', linkErr);
                  data = candidate;
                }
              }
            }
          }

          const publicEmail =
            email && !email.toLowerCase().endsWith('@phone.quickora.net') ? email : null;
          const waEmailPhone = extractPhoneFromWaEmail(email);
          const metaPhone = normalizePhone10(metadata?.phone || metadata?.phone_e164);
          const dbPhone = normalizePhone10(data?.phone);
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
            };
            if (mountedRef.current) {
              setUser(enriched);
              localStorage.setItem('quickora_web_user', JSON.stringify(enriched));
            }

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
            // Non-blocking profile upsert failure
          }
          if (resolvedPhone && metaPhone !== resolvedPhone) {
            supabase.auth
              .updateUser({ data: { phone: resolvedPhone, full_name: metaName } })
              .catch(() => {});
          }
          if (mountedRef.current) {
            setUser(newProfile);
            localStorage.setItem('quickora_web_user', JSON.stringify(newProfile));
          }
          return newProfile;
        } catch (err) {
          console.warn('[Quickora Auth] Background profile sync fallback:', err);
          return null;
        } finally {
          _inFlightProfileSync.delete(authId);
        }
      })();

      _inFlightProfileSync.set(authId, syncTask);
      return syncTask;
    },
    []
  );

  const applySupabaseSession = useCallback(
    (session: Session | null) => {
      if (!mountedRef.current) return;
      if (session?.user) {
        oneTapPromptedRef.current = false;
        try {
          window.google?.accounts?.id?.cancel();
        } catch {
          // ignore GIS cancel errors
        }
        applyImmediateAuthUser(session.user.id, session.user.email, session.user.user_metadata);
        void fetchProfile(
          session.user.id,
          session.user.email,
          session.user.user_metadata,
          isTrustedEmailVerified(session.user)
        );
      } else {
        setUser(null);
        localStorage.removeItem('quickora_web_user');
        localStorage.removeItem('quickora_active_order');
        AddressService.clearCache();
      }
    },
    [applyImmediateAuthUser, fetchProfile]
  );

  const openAuthModal = useCallback(() => {
    dismissedInitialCardRef.current = false;
    setAuthError(null);
    setAuthPhase('idle');
    setIsAuthModalOpen(true);
    if (!oneTapInFlight) {
      oneTapPromptedRef.current = false;
      void promptGoogleOneTapRef.current?.(true);
    }
  }, []);

  const closeAuthModal = useCallback(() => {
    dismissedInitialCardRef.current = true;
    if (authSuccessTimerRef.current !== null) {
      window.clearTimeout(authSuccessTimerRef.current);
      authSuccessTimerRef.current = null;
    }
    setAuthError(null);
    setAuthPhase('idle');
    setIsAuthModalOpen(false);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    if (authPhase === 'error') {
      setAuthPhase('idle');
    }
  }, [authPhase]);

  const triggerAuthSuccess = useCallback((onAfterAnimation?: () => void) => {
    if (authSuccessTimerRef.current !== null) {
      window.clearTimeout(authSuccessTimerRef.current);
    }
    setAuthError(null);
    setAuthPhase('success');
    authSuccessTimerRef.current = window.setTimeout(() => {
      authSuccessTimerRef.current = null;
      if (!mountedRef.current) return;
      setAuthPhase('idle');
      setIsAuthModalOpen(false);
      dismissedInitialCardRef.current = false;
      onAfterAnimation?.();
    }, 520);
  }, []);

  const reinitializeGoogleClient = useCallback(async (forceReset = false) => {
    if (!GOOGLE_WEB_CLIENT_ID || !isLikelyValidGoogleClientId(GOOGLE_WEB_CLIENT_ID)) {
      console.error('[Quickora Auth] Invalid or missing VITE_GOOGLE_WEB_CLIENT_ID.');
      return null;
    }

    if (!forceReset && gisInitializedClientId === GOOGLE_WEB_CLIENT_ID && window.google?.accounts?.id) {
      return window.google.accounts.id;
    }

    if (!forceReset && gisInitPromise) {
      return gisInitPromise;
    }

    const task = (async () => {
      const loaded = await loadGoogleIdentityScript();
      const idApi = window.google?.accounts?.id;
      if (!loaded || !idApi) {
        return null;
      }

      if (forceReset || gisInitializedClientId !== GOOGLE_WEB_CLIENT_ID) {
        const { rawNonce, hashedNonce } = await generateNoncePair();
        activeRawNonce = rawNonce;
        idApi.initialize({
          client_id: GOOGLE_WEB_CLIENT_ID,
          ...(hashedNonce ? { nonce: hashedNonce } : {}),
          callback: (response) => {
            oneTapInFlight = false;
            if (!response?.credential) {
              console.error('[Quickora Auth] GIS callback received empty credential response:', response);
              return;
            }
            const consumedNonce = activeRawNonce;
            void activeCredentialCallback?.(response.credential, consumedNonce);
          },
          context: 'signin',
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: false,
          itp_support: true,
          use_fedcm_for_prompt: true,
        });
        gisInitializedClientId = GOOGLE_WEB_CLIENT_ID;
      }

      return idApi;
    })();

    gisInitPromise = task;
    try {
      return await task;
    } finally {
      if (gisInitPromise === task) {
        gisInitPromise = null;
      }
    }
  }, []);

  const promptGoogleOneTap = useCallback(
    async (force = false): Promise<boolean> => {
      if (user) {
        oneTapInFlight = false;
        try {
          window.google?.accounts?.id?.cancel();
        } catch {
          // ignore
        }
        return false;
      }
      if (!GOOGLE_WEB_CLIENT_ID || !isLikelyValidGoogleClientId(GOOGLE_WEB_CLIENT_ID)) {
        return false;
      }
      if (oneTapInFlight) {
        return false;
      }
      if (!force && oneTapPromptedRef.current) {
        return false;
      }
      const now = Date.now();
      if (!force && now - lastOneTapPromptAtMs <= 4000) {
        return false;
      }

      oneTapInFlight = true;
      lastOneTapPromptAtMs = now;
      oneTapPromptedRef.current = true;

      try {
        const idApi = await reinitializeGoogleClient(false);
        if (!idApi) {
          oneTapInFlight = false;
          return false;
        }
        // Call prompt() with zero args (FedCM-compliant, avoids legacy moment deprecation warning)
        idApi.prompt();
        // Release in-flight guard after short window if user dismisses FedCM sheet
        window.setTimeout(() => {
          oneTapInFlight = false;
        }, 4000);
        return true;
      } catch (err) {
        oneTapInFlight = false;
        console.warn('[Quickora Auth] Google One Tap prompt notice:', err);
        return false;
      }
    },
    [user, reinitializeGoogleClient]
  );

  const mountGoogleButton = useCallback(
    async (container: HTMLElement, options: GoogleMountOptions = {}): Promise<boolean> => {
      lastGoogleContainerRef.current = { el: container, options };

      if (!GOOGLE_WEB_CLIENT_ID || !isLikelyValidGoogleClientId(GOOGLE_WEB_CLIENT_ID)) {
        const msg = 'Google Sign-In is misconfigured (missing or invalid VITE_GOOGLE_WEB_CLIENT_ID).';
        console.error('[Quickora Auth]', msg);
        options.onUnavailable?.('Google sign-in unavailable. Check client configuration or use Email Code.');
        return false;
      }

      const idApi = await reinitializeGoogleClient(false);
      if (!idApi) {
        options.onUnavailable?.('Could not load Google Sign-In. Check your connection and retry.');
        return false;
      }

      try {
        container.replaceChildren();
        const rawWidth =
          options.width ||
          Math.floor(container.clientWidth) ||
          Math.floor(container.getBoundingClientRect().width) ||
          Math.floor(container.parentElement?.clientWidth || 320);
        // Leave 20px horizontal breathing room for Google's iframe wrapper on 360px Android viewports
        const targetWidth = Math.min(340, Math.max(220, rawWidth - 20));

        idApi.renderButton(container, {
          type: 'standard',
          theme: options.theme || 'filled_blue',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          logo_alignment: 'left',
          width: targetWidth,
        });

        window.setTimeout(() => {
          if (!container.isConnected) return;
          const iframe = container.querySelector('iframe');
          if (!iframe || iframe.getBoundingClientRect().height < 12) {
            console.error(
              '[Quickora Auth] Google Sign-In button iframe failed to render (origin or client ID may be unauthorized).'
            );
            options.onUnavailable?.('Google Sign-In could not load on this origin. Tap retry or use Email Code.');
          }
        }, 2500);

        if (options.promptOneTap === true) {
          void promptGoogleOneTap(false);
        }

        return true;
      } catch (err) {
        console.error('[Quickora Auth] Error rendering Google Sign-In button:', err);
        options.onUnavailable?.('Unable to display Google Sign-In right now.');
        return false;
      }
    },
    [promptGoogleOneTap, reinitializeGoogleClient]
  );

  const retryGoogleSetup = useCallback(
    async (container?: HTMLElement | null, options?: GoogleMountOptions): Promise<boolean> => {
      setAuthError(null);
      setAuthPhase('idle');
      oneTapPromptedRef.current = false;
      const targetEl = container || lastGoogleContainerRef.current?.el;
      const targetOpts = options || lastGoogleContainerRef.current?.options || {};
      resetGoogleIdentityState();
      await reinitializeGoogleClient(true);
      if (targetEl && targetEl.isConnected) {
        return mountGoogleButton(targetEl, { ...targetOpts, promptOneTap: true });
      }
      return promptGoogleOneTap(true);
    },
    [mountGoogleButton, promptGoogleOneTap, reinitializeGoogleClient]
  );

  // Pure Google Identity Services JS SDK trigger (NO Supabase OAuth redirect URL)
  const signInWithGoogle = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    setAuthError(null);
    const prompted = await promptGoogleOneTap(true);
    if (!prompted) {
      return {
        success: false,
        error: 'Google 1-Tap is not available right now. Use the Google button or Email Code below.',
      };
    }
    return { success: true };
  }, [promptGoogleOneTap]);

  const signInWithGoogleIdToken = useCallback(
    async (idToken: string, nonce?: string): Promise<{ success: boolean; error?: string }> => {
      if (!idToken) {
        const msg = 'Missing Google ID token.';
        console.error('[Quickora Auth]', msg);
        setAuthPhase('error');
        setAuthError('Google sign-in failed. Tap to try again.');
        return { success: false, error: msg };
      }

      setAuthPhase('signing_in');
      setAuthError(null);

      try {
        const payload = decodeJwtPayload(idToken);
        const tokenHasNonce = Boolean(payload?.nonce);
        const effectiveNonce = tokenHasNonce ? nonce || activeRawNonce : undefined;

        const { data, error } = await withAuthTimeout(
          supabase.auth.signInWithIdToken({
            provider: 'google',
            token: idToken,
            ...(effectiveNonce ? { nonce: effectiveNonce } : {}),
          }),
          AUTH_TIMEOUT_MS,
          'Google ID token sign-in'
        );

        if (error || !data?.user || !data?.session) {
          console.error('[Quickora Auth] Supabase signInWithIdToken error:', error);
          const friendly = sanitizeGoogleErrorMessage(error);
          setAuthPhase('error');
          setAuthError(friendly);
          // Re-initialize a fresh nonce pair so immediate 1-tap retry succeeds cleanly
          void reinitializeGoogleClient(true).then(() => {
            const last = lastGoogleContainerRef.current;
            if (last?.el && last.el.isConnected) {
              void mountGoogleButton(last.el, { ...last.options, promptOneTap: false });
            }
          });
          if (!isAuthModalOpen) {
            setIsAuthModalOpen(true);
          }
          return { success: false, error: friendly };
        }

        // Immediately hydrate session state (onAuthStateChange also fires as source of truth)
        applySupabaseSession(data.session);
        setIsAuthModalOpen(true);
        triggerAuthSuccess();
        return { success: true };
      } catch (err) {
        console.error('[Quickora Auth] Google signInWithIdToken exception:', err);
        const friendly = sanitizeGoogleErrorMessage(err);
        setAuthPhase('error');
        setAuthError(friendly);
        void reinitializeGoogleClient(true).then(() => {
          const last = lastGoogleContainerRef.current;
          if (last?.el && last.el.isConnected) {
            void mountGoogleButton(last.el, { ...last.options, promptOneTap: false });
          }
        });
        if (!isAuthModalOpen) {
          setIsAuthModalOpen(true);
        }
        return { success: false, error: friendly };
      }
    },
    [applySupabaseSession, isAuthModalOpen, mountGoogleButton, reinitializeGoogleClient, triggerAuthSuccess]
  );

  // Keep latest One-Tap ref wired for explicit "Sign in" button clicks
  useEffect(() => {
    promptGoogleOneTapRef.current = promptGoogleOneTap;
  }, [promptGoogleOneTap]);

  // Auto-trigger Google One-Tap JS SDK immediately on unauthenticated visit (never once signed in)
  useEffect(() => {
    if (!authChecked) return;
    if (user) {
      oneTapPromptedRef.current = false;
      try {
        window.google?.accounts?.id?.cancel();
      } catch {
        // ignore cancel error
      }
      return;
    }
    void promptGoogleOneTap(false);
  }, [authChecked, user, promptGoogleOneTap]);

  // Keep latest GIS credential callback wired cleanly
  useEffect(() => {
    activeCredentialCallback = async (credential, nonce) => {
      await signInWithGoogleIdToken(credential, nonce);
    };
  }, [signInWithGoogleIdToken]);

  // Single source of truth: check Supabase session first, then subscribe to onAuthStateChange
  useEffect(() => {
    mountedRef.current = true;
    const safetyTimer = window.setTimeout(() => {
      if (mountedRef.current) setAuthChecked(true);
    }, 3000);

    supabase.auth
      .getSession()
      .then(({ data: { session }, error }) => {
        if (!mountedRef.current) return;
        if (error) {
          console.error('[Quickora Auth] Initial getSession error:', error);
        }
        applySupabaseSession(session);
        if (!session?.user && !dismissedInitialCardRef.current) {
          setIsAuthModalOpen(true);
        } else if (session?.user) {
          let pendingOAuth = false;
          try {
            pendingOAuth = sessionStorage.getItem('quickora_oauth_pending') === '1';
            if (pendingOAuth) sessionStorage.removeItem('quickora_oauth_pending');
          } catch {}
          if (pendingOAuth) {
            setIsAuthModalOpen(true);
            triggerAuthSuccess();
          } else {
            setIsAuthModalOpen(false);
          }
        }
      })
      .catch((err) => {
        console.error('[Quickora Auth] Initial session check exception:', err);
      })
      .finally(() => {
        window.clearTimeout(safetyTimer);
        if (mountedRef.current) setAuthChecked(true);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mountedRef.current) return;

      if (event === 'SIGNED_OUT') {
        applySupabaseSession(null);
        dismissedInitialCardRef.current = false;
        setAuthPhase('idle');
        setAuthError(null);
        setIsAuthModalOpen(true);
        setAuthChecked(true);
        return;
      }

      if (session?.user) {
        applySupabaseSession(session);
        setAuthChecked(true);
        if (event === 'SIGNED_IN') {
          let pendingOAuth = false;
          try {
            pendingOAuth = sessionStorage.getItem('quickora_oauth_pending') === '1';
            if (pendingOAuth) sessionStorage.removeItem('quickora_oauth_pending');
          } catch {}
          if (pendingOAuth) {
            setIsAuthModalOpen(true);
            triggerAuthSuccess();
          }
        }
      } else if (event === 'INITIAL_SESSION') {
        applySupabaseSession(null);
        setAuthChecked(true);
      }
    });

    return () => {
      mountedRef.current = false;
      window.clearTimeout(safetyTimer);
      if (authSuccessTimerRef.current !== null) {
        window.clearTimeout(authSuccessTimerRef.current);
      }
      subscription.unsubscribe();
    };
  }, [applySupabaseSession]);

  const sendEmailOtp = async (email: string): Promise<SendOtpResult> => {
    const cleanEmail = email.trim().toLowerCase();
    try {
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
          // Fallback to built-in Supabase Auth Email OTP
        }
      }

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
        console.error('[Quickora Auth] signInWithOtp error:', error);
        const msg = (error.message || '').toLowerCase();
        if (error.status === 429 || msg.includes('rate limit') || msg.includes('seconds')) {
          return {
            success: false,
            error: 'Email rate limit reached. Wait 60s and try again.',
          };
        }
        if (error.status === 500 || msg.includes('sending') || msg.includes('smtp') || msg.includes('unexpected')) {
          return {
            success: false,
            error: 'Email delivery failed. Please try again or use Google sign-in.',
          };
        }
        return {
          success: false,
          error: error.message || 'Unable to send verification code right now.',
        };
      }

      const configuredLen = Number(import.meta.env.VITE_SUPABASE_OTP_LENGTH || 6);
      const validLen = configuredLen >= 6 && configuredLen <= 8 ? configuredLen : 6;
      return { success: true, otpLength: validLen, mode: 'supabase_otp' };
    } catch (err) {
      console.error('[Quickora Auth] sendEmailOtp exception:', err);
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
        applySupabaseSession(sessionData.session);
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
        console.error('[Quickora Auth] verifyOtp error:', error);
        return {
          success: false,
          error: error?.message || 'Invalid or expired code. Please check Spam/Primary or resend.',
        };
      }

      applySupabaseSession(data.session);
      return { success: true };
    } catch (err) {
      console.error('[Quickora Auth] verifyEmailOtp exception:', err);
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
          error: 'WhatsApp 1-Tap Login is unavailable right now. Use Google or Email below.',
        };
      }
      if (!data?.configured || !data?.sessionId || !data?.pollToken || !data?.whatsappUrl) {
        return {
          success: false,
          configured: Boolean(data?.configured),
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
        applySupabaseSession(sessionData.session);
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
        console.error('[Quickora Auth] Password sign-in error:', error);
        const rawMsg = String(error?.message || '').toLowerCase();
        const isNetwork =
          rawMsg.includes('failed to fetch') ||
          rawMsg.includes('network') ||
          rawMsg.includes('load failed') ||
          (error as any)?.name === 'AuthRetryableFetchError';
        return {
          success: false,
          error: isNetwork
            ? 'Unable to reach sign-in server. Check your connection and retry.'
            : 'Invalid email or password.',
        };
      }

      applySupabaseSession(data.session);
      return { success: true };
    } catch (err) {
      console.error('[Quickora Auth] Password sign-in exception:', err);
      return { success: false, error: 'Sign-in error. Please try again.' };
    }
  };

  const updateProfile = async (
    updatesOrName: string | { name?: string; email?: string; phone?: string; avatar?: string },
    phoneFallback?: string
  ): Promise<boolean> => {
    if (!user) return false;
    try {
      const updates =
        typeof updatesOrName === 'string'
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

      const authMetaUpdate: Record<string, any> = {};
      if (payload.name !== undefined) authMetaUpdate.full_name = payload.name;
      if (payload.phone !== undefined) authMetaUpdate.phone = payload.phone;
      if (Object.keys(authMetaUpdate).length > 0) {
        await supabase.auth.updateUser({ data: authMetaUpdate }).catch(() => {});
      }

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
    const {
      data: { session },
    } = await supabase.auth.getSession();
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
    setUser(null);
    setAuthError(null);
    setAuthPhase('idle');
    dismissedInitialCardRef.current = false;
    oneTapPromptedRef.current = false;
    localStorage.removeItem('quickora_web_user');
    localStorage.removeItem('quickora_active_order');
    AddressService.clearCache(currentUserId);
    resetGoogleIdentityState();
    setIsAuthModalOpen(true);
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // ignore local signout error
    }
    void supabase.auth.signOut().catch(() => {});
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authChecked,
        loading: !authChecked,
        isSigningIn: authPhase === 'signing_in',
        authPhase,
        authError,
        isAuthModalOpen,
        openAuthModal,
        closeAuthModal,
        clearAuthError,
        triggerAuthSuccess,
        mountGoogleButton,
        promptGoogleOneTap,
        retryGoogleSetup,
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
