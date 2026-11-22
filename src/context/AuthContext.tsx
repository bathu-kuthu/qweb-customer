import React, { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../config/supabase';
import { User } from '../types';
import { AddressService } from '../services/addressService';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  sendEmailOtp: (email: string) => Promise<{ success: boolean; error?: string }>;
  verifyEmailOtp: (email: string, token: string) => Promise<{ success: boolean; error?: string }>;
  signInWithPassword: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signInWithGoogle: () => Promise<void>;
  signInWithGoogleIdToken: (idToken: string) => Promise<{ success: boolean; error?: string }>;
  updateProfile: (
    updatesOrName: string | { name?: string; email?: string; phone?: string; avatar?: string },
    phone?: string
  ) => Promise<boolean>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  sendEmailOtp: async () => ({ success: false }),
  verifyEmailOtp: async () => ({ success: false }),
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
  const [loading, setLoading] = useState(true);

  const fetchProfile = async (authId: string, email?: string, metadata?: any, isEmailVerified: boolean = false) => {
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

      const metaName = metadata?.full_name || metadata?.name || email?.split('@')[0] || 'Customer';
      const metaAvatar = metadata?.avatar_url || metadata?.picture || null;

      if (data && (data.name || data.id)) {
        const enriched: User = {
          ...data,
          avatar: data.avatar || data.avatar_url || metaAvatar,
          avatar_url: data.avatar_url || data.avatar || metaAvatar,
          total_rides: data.total_rides ?? 0,
          total_spent: data.total_spent ?? 0,
          rating: data.rating ?? 5.0,
          preferred_language: data.preferred_language || undefined,
        };
        setUser(enriched);
        localStorage.setItem('quickora_web_user', JSON.stringify(enriched));
      } else {
        const newProfile: User = {
          id: authId,
          name: metaName,
          email: email || null,
          phone: null,
          avatar_url: metaAvatar,
        };
        try {
          await supabase.from('users').upsert({
            id: authId,
            auth_id: authId,
            name: metaName,
            email: email || null,
            avatar: metaAvatar,
            updated_at: new Date().toISOString()
          });
        } catch {
          // Ignore RLS insert error if any
        }
        setUser(newProfile);
        localStorage.setItem('quickora_web_user', JSON.stringify(newProfile));
      }
    } catch {
      setUser({
        id: authId,
        name: metadata?.full_name || email?.split('@')[0] || 'Customer',
        email: email || null,
        avatar_url: metadata?.avatar_url || null,
      });
    }
  };

  useEffect(() => {
    const isTrustedEmailVerified = (u: any): boolean => {
      if (!u || !u.email) return false;
      // 1. Authoritative server timestamp from Supabase GoTrue
      if (u.email_confirmed_at) return true;
      // 2. Server-controlled OAuth provider in app_metadata
      if (u.app_metadata?.provider === 'google') return true;
      if (Array.isArray(u.app_metadata?.providers) && u.app_metadata.providers.includes('google')) return true;
      // 3. Server-managed Google identity
      if (Array.isArray(u.identities) && u.identities.some((id: any) => id.provider === 'google')) return true;
      // Strictly ignore client-writable user_metadata.email_verified
      return false;
    };

    // 1. Initial Session Check
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        fetchProfile(
          session.user.id,
          session.user.email,
          session.user.user_metadata,
          isTrustedEmailVerified(session.user)
        );
      } else {
        setUser(null);
        localStorage.removeItem('quickora_web_user');
        AddressService.clearCache();
      }
      setLoading(false);
    });

    // 2. Real-time Auth State Subscription
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') {
        setLoading(false);
        return;
      }
      if (session?.user) {
        fetchProfile(
          session.user.id,
          session.user.email,
          session.user.user_metadata,
          isTrustedEmailVerified(session.user)
        );
      } else if (event === 'SIGNED_OUT' || !session) {
        setUser(null);
        localStorage.removeItem('quickora_web_user');
        AddressService.clearCache();
      }
      setLoading(false);
    });

    // Clean hash if returned from OAuth redirect
    if (window.location.hash && window.location.hash.includes('access_token')) {
      window.history.replaceState(null, '', window.location.pathname);
    }

    return () => subscription.unsubscribe();
  }, []);

  const checkEmailAuthProvider = async (email: string): Promise<{ isGoogleLinked: boolean }> => {
    const trimmed = email.trim().toLowerCase();
    try {
      const { data: status, error: rpcError } = await supabase.rpc('check_email_auth_provider', {
        lookup_email: trimmed,
      });
      if (!rpcError && status === 'USE_GOOGLE') {
        return { isGoogleLinked: true };
      }
      return { isGoogleLinked: false };
    } catch {
      return { isGoogleLinked: false };
    }
  };

  const sendEmailOtp = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      // Check if user was registered via Google (without exposing user profile fields)
      const check = await checkEmailAuthProvider(cleanEmail);
      if (check.isGoogleLinked) {
        return {
          success: false,
          error: "This email is linked to Google Sign-In. Please use 'Continue with Google' above.",
        };
      }

      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
        }
      });
      if (error) {
        return {
          success: false,
          error: 'Unable to send verification code right now. Please try again shortly.',
        };
      }
      return { success: true };
    } catch {
      return { success: false, error: 'Network error sending verification code.' };
    }
  };

  const verifyEmailOtp = async (email: string, token: string) => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanToken = token.trim();

    if (!cleanToken || cleanToken.length < 8) {
      return { success: false, error: 'Please enter the complete 8-digit verification code.' };
    }

    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanToken,
        type: 'email'
      });

      if (error || !data.user) {
        return { success: false, error: 'Invalid or expired 8-digit code. Please try again.' };
      }

      await fetchProfile(data.user.id, data.user.email, data.user.user_metadata, true);
      return { success: true };
    } catch {
      return { success: false, error: 'Verification error. Please try again.' };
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
        return { success: false, error: 'Invalid email or password.' };
      }

      await fetchProfile(data.user.id, data.user.email, data.user.user_metadata, true);
      return { success: true };
    } catch {
      return { success: false, error: 'Sign-in error. Please try again.' };
    }
  };

  const signInWithGoogle = async () => {
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          }
        }
      });
      if (error) throw error;
    } catch (err: any) {
      if (import.meta.env.DEV) console.error('[Google OAuth Error]', err);
      alert('Google Sign-In failed. Please check your connection and try again.');
    }
  };

  const signInWithGoogleIdToken = async (idToken: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'google',
        token: idToken,
      });

      if (error || !data?.user) {
        return { success: false, error: 'Google sign-in could not be completed. Please try again.' };
      }

      await fetchProfile(data.user.id, data.user.email, data.user.user_metadata, true);
      return { success: true };
    } catch {
      return { success: false, error: 'Google sign-in failed. Please check your connection.' };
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
      if (updates.email !== undefined) payload.email = updates.email.trim();
      if (updates.phone !== undefined) payload.phone = updates.phone.trim();
      if (updates.avatar !== undefined) {
        payload.avatar = updates.avatar;
      }

      const { error } = await supabase.from('users').update(payload).eq('id', user.id);
      if (error) throw error;

      const updated: User = { ...user, ...payload };
      setUser(updated);
      localStorage.setItem('quickora_web_user', JSON.stringify(updated));
      return true;
    } catch {
      return false;
    }
  };

  const refreshProfile = async () => {
    if (user?.id) {
      await fetchProfile(user.id, user.email || undefined);
    }
  };

  const signOut = async () => {
    const currentUserId = user?.id;
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore
    }
    setUser(null);
    localStorage.removeItem('quickora_web_user');
    AddressService.clearCache(currentUserId);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sendEmailOtp,
        verifyEmailOtp,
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
