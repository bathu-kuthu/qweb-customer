import React, { useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { AuthModal, type AuthModalStep } from '../AuthModal';

const POST_LOGIN_REDIRECT_KEY = 'quickora_post_login_redirect';
const AUTH_PATHS = ['/login', '/signup', '/forgot-password', '/reset-password'];

function isAuthPathname(pathname: string): boolean {
  const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  return AUTH_PATHS.includes(clean);
}

function stripTransientAuthParams(search: string): string {
  if (!search) return '';
  const params = new URLSearchParams(search);
  ['code', 'state', 'popup', 'wa_sid', 'wa_tok', 'type', 'redirect'].forEach((k) => params.delete(k));
  const out = params.toString();
  return out ? `?${out}` : '';
}

export function sanitizeRedirectPath(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  try {
    const parsed = new URL(trimmed, 'https://quickora.local');
    if (isAuthPathname(parsed.pathname)) return '/';
    const cleanSearch = stripTransientAuthParams(parsed.search);
    return `${parsed.pathname}${cleanSearch}`;
  } catch {
    return null;
  }
}

function readStoredRedirect(): string | null {
  try {
    return sanitizeRedirectPath(sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY));
  } catch {
    return null;
  }
}

function writeStoredRedirect(path: string | null): void {
  try {
    if (path && path !== '/') {
      sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, path);
    } else {
      sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function resolveInitialGateStep(pathname: string): AuthModalStep {
  const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (clean === '/signup') return 'signup';
  if (clean === '/forgot-password') return 'forgot';
  return 'email';
}

interface AuthGuardProps {
  children: React.ReactNode;
}

const noop = () => {};

/**
 * Centralized route & application entry guard.
 * - Shows Quickora splash while validating existing Supabase session.
 * - Redirects unauthenticated visitors to /login while preserving intended destination URL.
 * - Handles password recovery flows cleanly.
 * - Never mounts protected application views until authentication is confirmed.
 */
export const AuthGuard: React.FC<AuthGuardProps> = ({ children }) => {
  const { user, loading, authStatus, isPasswordRecovery, clearPasswordRecovery } = useAuth();
  const [, setNavTick] = useState(0);
  const prevUserIdRef = useRef<string | null>(null);

  const isPopupWindow =
    typeof window !== 'undefined' &&
    (window.name === 'quickora_google_popup' ||
      new URLSearchParams(window.location.search).get('popup') === '1');
  const hasPendingOAuthCallback =
    typeof window !== 'undefined' &&
    !loading &&
    !user &&
    !isPasswordRecovery &&
    (new URLSearchParams(window.location.search).has('code') ||
      new URLSearchParams(window.location.search).has('wa_sid') ||
      window.location.hash.includes('access_token='));

  // Capture intended route immediately on unauthenticated visit and keep URL synchronized
  useEffect(() => {
    if (typeof window === 'undefined' || loading) return;

    const handleSync = () => {
      const currentPath = window.location.pathname;
      const currentSearch = window.location.search;
      const params = new URLSearchParams(currentSearch);
      const hasOAuthPending =
        params.has('code') ||
        params.has('wa_sid') ||
        window.location.hash.includes('access_token=');

      if (hasOAuthPending) return;

      if (isPasswordRecovery) {
        if (currentPath !== '/reset-password') {
          window.history.replaceState(null, '', '/reset-password');
        }
        return;
      }

      if (!user) {
        const justLoggedOut = Boolean(prevUserIdRef.current);
        prevUserIdRef.current = null;

        if (justLoggedOut) {
          // Explicit logout clears any previous session route and goes straight to /login
          writeStoredRedirect(null);
          if (`${currentPath}${currentSearch}` !== '/login') {
            window.history.replaceState(null, '', '/login');
          }
          return;
        }

        let intended = sanitizeRedirectPath(params.get('redirect')) || readStoredRedirect();
        if (!isAuthPathname(currentPath)) {
          intended = sanitizeRedirectPath(`${currentPath}${stripTransientAuthParams(currentSearch)}`) || '/';
        }
        if (intended && intended !== '/') {
          writeStoredRedirect(intended);
        }

        const cleanCurrent = currentPath.toLowerCase().replace(/\/+$/, '') || '/';
        const targetBase =
          cleanCurrent === '/signup' || cleanCurrent === '/forgot-password' ? cleanCurrent : '/login';
        const targetUrl =
          intended && intended !== '/' && targetBase === '/login'
            ? `/login?redirect=${encodeURIComponent(intended)}`
            : targetBase;

        if (`${currentPath}${currentSearch}` !== targetUrl) {
          window.history.replaceState(null, '', targetUrl);
        }
        return;
      }

      prevUserIdRef.current = user.id;

      // Authenticated user on an auth route -> redirect immediately to intended destination or Home
      if (isAuthPathname(currentPath)) {
        const destination =
          sanitizeRedirectPath(params.get('redirect')) || readStoredRedirect() || '/';
        writeStoredRedirect(null);
        window.history.replaceState(null, '', destination);
        setNavTick((n) => n + 1);
      } else {
        writeStoredRedirect(null);
      }
    };

    handleSync();

    const onPopState = () => {
      handleSync();
      setNavTick((n) => n + 1);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [loading, user, isPasswordRecovery]);

  if (
    authStatus === 'UNINITIALIZED' ||
    authStatus === 'CHECKING_SESSION' ||
    loading ||
    hasPendingOAuthCallback
  ) {
    return (
      <div className="app-auth-splash" role="status" aria-live="polite" aria-label="Loading Quickora">
        <div className="app-auth-splash-card">
          <div className="auth-brand-badge">
            <Zap size={16} aria-hidden="true" />
            <span>Quickora</span>
          </div>
          <div className="app-auth-spinner" aria-hidden="true" />
          <p>{hasPendingOAuthCallback ? 'Completing your sign-in...' : 'Verifying your Quickora session...'}</p>
        </div>
      </div>
    );
  }

  if (isPopupWindow && authStatus === 'AUTHENTICATED') {
    try {
      window.close();
    } catch {
      // Ignore if browser blocks script-close on navigated popup
    }
    return (
      <div className="app-auth-splash" role="status" aria-live="polite" aria-label="Signing in">
        <div className="app-auth-splash-card">
          <div className="auth-brand-badge">
            <Zap size={16} aria-hidden="true" />
            <span>Quickora</span>
          </div>
          <div className="app-auth-spinner" aria-hidden="true" />
          <p>Signed in! Returning to Quickora...</p>
        </div>
      </div>
    );
  }

  if (isPasswordRecovery) {
    return (
      <AuthModal
        isOpen={true}
        isGate={true}
        initialStep="reset_password"
        onClose={clearPasswordRecovery}
      />
    );
  }

  if (authStatus === 'UNAUTHENTICATED' || !user) {
    const initialStep =
      typeof window !== 'undefined' ? resolveInitialGateStep(window.location.pathname) : 'email';
    return (
      <AuthModal
        isOpen={true}
        isGate={true}
        initialStep={initialStep}
        onClose={noop}
      />
    );
  }

  // Synchronously restore intended URL before mounting protected routes if still on /login|/signup
  if (typeof window !== 'undefined' && isAuthPathname(window.location.pathname)) {
    const params = new URLSearchParams(window.location.search);
    const destination =
      sanitizeRedirectPath(params.get('redirect')) || readStoredRedirect() || '/';
    writeStoredRedirect(null);
    window.history.replaceState(null, '', destination);
  }

  return <>{children}</>;
};
