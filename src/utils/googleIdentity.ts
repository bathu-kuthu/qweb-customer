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
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            itp_support?: boolean;
            use_fedcm_for_prompt?: boolean;
          }) => void;
          prompt: (momentListener?: (notification: {
            isNotDisplayed?: () => boolean;
            isSkippedMoment?: () => boolean;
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
        };
      };
    };
  }
}

export const GOOGLE_WEB_CLIENT_ID = (
  import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID ||
  import.meta.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
  '462402237958-cpu79v5c1b0n24gp3d88950427f81d26.apps.googleusercontent.com'
).trim();

let gisScriptPromise: Promise<boolean> | null = null;
let gisInitialized = false;
let activeCredentialHandler: ((credential: string) => void | Promise<void>) | null = null;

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
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)));
      existing.addEventListener('error', () => {
        gisScriptPromise = null;
        resolve(false);
      });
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

export async function mountGoogleSignInButton(
  container: HTMLElement,
  options: {
    width?: number;
    onCredential: (credential: string) => void | Promise<void>;
    onUnavailable?: () => void;
  }
): Promise<boolean> {
  if (!GOOGLE_WEB_CLIENT_ID) {
    options.onUnavailable?.();
    return false;
  }

  const loaded = await loadGoogleIdentityScript();
  const idApi = window.google?.accounts?.id;
  if (!loaded || !idApi) {
    options.onUnavailable?.();
    return false;
  }

  container.innerHTML = '';
  activeCredentialHandler = options.onCredential;
  if (!gisInitialized) {
    idApi.initialize({
      client_id: GOOGLE_WEB_CLIENT_ID,
      callback: (response) => {
        if (response?.credential) {
          activeCredentialHandler?.(response.credential);
        }
      },
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true,
      use_fedcm_for_prompt: true,
    });
    gisInitialized = true;
  }

  const targetWidth = options.width || Math.min(400, Math.max(260, container.clientWidth || 340));
  idApi.renderButton(container, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    logo_alignment: 'center',
    width: targetWidth,
  });

  // Also display the floating in-page Google One-Tap account chooser automatically!
  try {
    idApi.prompt();
  } catch {
    // Ignore One-Tap cooldown if dismissed recently
  }

  return true;
}

export function triggerGoogleOneTapPrompt(): void {
  try {
    window.google?.accounts?.id?.prompt();
  } catch {}
}

