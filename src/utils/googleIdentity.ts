// Direct Google Identity Services (GIS) helper for Web
// Authenticates in-place via Google popup/account chooser -> Supabase signInWithIdToken()
// Benefits:
// 1. Shows your Google Cloud App Name / domain instead of `*.supabase.co`
// 2. Never redirects through `quickora://auth/callback`, keeping Customer Web and Vendor Web strictly isolated.

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            nonce?: string;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            itp_support?: boolean;
            use_fedcm_for_prompt?: boolean;
            use_fedcm_for_button?: boolean;
            context?: 'signin' | 'signup' | 'use';
            ux_mode?: 'popup' | 'redirect';
          }) => void;
          prompt: (momentListener?: (notification: {
            isNotDisplayed?: () => boolean;
            isSkippedMoment?: () => boolean;
            isDismissedMoment?: () => boolean;
          }) => void) => void;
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

import { getAppConfig } from '../config/appConfig';

export const GOOGLE_WEB_CLIENT_ID = getAppConfig().googleWebClientId;

let gisScriptPromise: Promise<boolean> | null = null;
let gisInitPromise: Promise<NonNullable<NonNullable<Window['google']>['accounts']>['id'] | null> | null = null;
let gisInitialized = false;
let activeRawNonce: string | undefined;
let activeCredentialHandler: ((credential: string, nonce?: string) => void | Promise<void>) | null = null;
let credentialDispatchInFlight = false;
let lastPromptedAt = 0;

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

export function loadGoogleIdentityScript(): Promise<boolean> {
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
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      if (window.google?.accounts?.id) {
        resolve(true);
        return;
      }
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisScriptPromise = null;
          resolve(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => {
      gisScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

export function resetGoogleIdentitySession(): void {
  gisInitialized = false;
  gisInitPromise = null;
  activeRawNonce = undefined;
  credentialDispatchInFlight = false;
  lastPromptedAt = 0;
  try {
    window.google?.accounts?.id?.cancel?.();
    window.google?.accounts?.id?.disableAutoSelect?.();
  } catch {
    // ignore cleanup errors
  }
}

async function ensureGoogleIdentityInitialized(
  onCredential: (credential: string, nonce?: string) => void | Promise<void>
): Promise<NonNullable<NonNullable<Window['google']>['accounts']>['id'] | null> {
  if (!GOOGLE_WEB_CLIENT_ID) {
    return null;
  }

  activeCredentialHandler = onCredential;

  if (gisInitialized && window.google?.accounts?.id) {
    return window.google.accounts.id;
  }

  if (gisInitPromise) {
    return gisInitPromise;
  }

  gisInitPromise = (async () => {
    try {
      const loaded = await loadGoogleIdentityScript();
      const idApi = window.google?.accounts?.id;
      if (!loaded || !idApi) {
        return null;
      }

      if (!gisInitialized) {
        const { rawNonce, hashedNonce } = await generateNoncePair();
        activeRawNonce = rawNonce;
        idApi.initialize({
          client_id: GOOGLE_WEB_CLIENT_ID,
          ...(hashedNonce ? { nonce: hashedNonce } : {}),
          callback: (response) => {
            if (!response?.credential || credentialDispatchInFlight) {
              return;
            }
            credentialDispatchInFlight = true;
            const currentNonce = activeRawNonce;
            Promise.resolve(activeCredentialHandler?.(response.credential, currentNonce)).finally(() => {
              credentialDispatchInFlight = false;
            });
          },
          context: 'signin',
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
          itp_support: true,
          use_fedcm_for_prompt: true,
          use_fedcm_for_button: true,
        });
        gisInitialized = true;
      }

      return idApi;
    } finally {
      gisInitPromise = null;
    }
  })();

  return gisInitPromise;
}

export async function initializeAndPromptGoogleOneTap(
  onCredential: (credential: string, nonce?: string) => void | Promise<void>,
  options?: { onPromptMoment?: (displayed: boolean) => void }
): Promise<boolean> {
  const idApi = await ensureGoogleIdentityInitialized(onCredential);
  if (!idApi) {
    options?.onPromptMoment?.(false);
    return false;
  }
  const now = Date.now();
  if (now - lastPromptedAt < 4000) {
    return true;
  }
  lastPromptedAt = now;
  try {
    idApi.prompt((notification) => {
      if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.() || notification.isDismissedMoment?.()) {
        options?.onPromptMoment?.(false);
      } else {
        options?.onPromptMoment?.(true);
      }
    });
    return true;
  } catch {
    options?.onPromptMoment?.(false);
    return false;
  }
}

export async function mountGoogleSignInButton(
  container: HTMLElement,
  options: {
    width?: number;
    theme?: 'outline' | 'filled_blue' | 'filled_black';
    promptOneTap?: boolean;
    onCredential: (credential: string, nonce?: string) => void | Promise<void>;
    onUnavailable?: () => void;
    onPromptMoment?: (displayed: boolean) => void;
  }
): Promise<boolean> {
  const idApi = await ensureGoogleIdentityInitialized(options.onCredential);
  if (!idApi) {
    options.onUnavailable?.();
    return false;
  }

  container.innerHTML = '';

  const rawWidth = options.width || container.clientWidth || container.parentElement?.clientWidth || 340;
  const targetWidth = Math.min(384, Math.max(250, rawWidth));
  idApi.renderButton(container, {
    type: 'standard',
    theme: options.theme || 'filled_blue',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    logo_alignment: 'left',
    width: targetWidth,
  });

  // Fallback check: if GIS iframe collapses to 0px (e.g., origin not yet authorized), show standard Google button cleanly
  window.setTimeout(() => {
    const iframe = container.querySelector('iframe');
    if (!iframe || iframe.getBoundingClientRect().height < 12) {
      options.onUnavailable?.();
    }
  }, 1400);

  // Display the in-page Google One-Tap chooser once (throttled across StrictMode / re-mounts)
  if (options.promptOneTap !== false) {
    const now = Date.now();
    if (now - lastPromptedAt >= 4000) {
      lastPromptedAt = now;
      try {
        idApi.prompt((notification) => {
          if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.() || notification.isDismissedMoment?.()) {
            options.onPromptMoment?.(false);
          } else {
            options.onPromptMoment?.(true);
          }
        });
      } catch {
        // Ignore One-Tap cooldown if dismissed recently
      }
    }
  }

  return true;
}

export function triggerGoogleOneTapPrompt(): void {
  try {
    window.google?.accounts?.id?.prompt();
  } catch {}
}

