import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  EmailOtpMode,
  isProfileOnboardingComplete,
  isValidIndianMobile,
  normalizePhone10,
  useAuth,
} from '../context/AuthContext';
import { getAppConfig } from '../config/appConfig';
import { mountGoogleSignInButton } from '../utils/googleIdentity';
import {
  X,
  Mail,
  ShieldCheck,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Lock,
  Eye,
  EyeOff,
  User as UserIcon,
  KeyRound,
  Zap,
  UtensilsCrossed,
  Car,
  MapPin,
  Copy,
  Check,
  ExternalLink,
  LogOut,
} from 'lucide-react';

export type AuthModalStep =
  | 'email'
  | 'otp'
  | 'whatsapp'
  | 'password'
  | 'signup'
  | 'forgot'
  | 'reset_password'
  | 'profile';

const ENABLE_WHATSAPP_LOGIN = getAppConfig().enableWhatsAppLogin;

interface WhatsAppSessionState {
  sessionId: string;
  pollToken: string;
  loginCode: string;
  prefilledMessage: string;
  whatsappUrl: string;
  nativeAppUrl: string;
  webDirectUrl: string;
  createdAtMs: number;
}

function buildDirectWhatsAppUrls(rawWaUrl: string, fallbackMessage: string) {
  let phone = '';
  let text = fallbackMessage;
  try {
    const parsed = new URL(rawWaUrl);
    const pathDigits = parsed.pathname.replace(/\D/g, '');
    phone = parsed.searchParams.get('phone')?.replace(/\D/g, '') || pathDigits;
    text = parsed.searchParams.get('text') || fallbackMessage;
  } catch {
    const match = rawWaUrl.match(/wa\.me\/(\d+)/);
    if (match) phone = match[1];
  }
  const encodedText = encodeURIComponent(text);
  const nativeAppUrl = `whatsapp://send?phone=${phone}&text=${encodedText}`;
  const webDirectUrl = `https://web.whatsapp.com/send?phone=${phone}&text=${encodedText}`;
  return { nativeAppUrl, webDirectUrl };
}

function isMobilePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(navigator.userAgent);
}

const WhatsAppBrandIcon: React.FC = () => (
  <svg width="21" height="21" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <path
      fill="currentColor"
      d="M16.02 3C8.84 3 3 8.82 3 16c0 2.52.72 4.98 2.09 7.1L3 29l6.08-1.99A12.96 12.96 0 0 0 16.02 29C23.19 29 29 23.18 29 16S23.19 3 16.02 3Zm0 23.62c-2.16 0-4.27-.62-6.08-1.78l-.43-.27-3.61 1.18 1.2-3.52-.29-.45A10.56 10.56 0 0 1 5.4 16c0-5.85 4.76-10.61 10.62-10.61 5.85 0 10.6 4.76 10.6 10.61 0 5.86-4.75 10.62-10.6 10.62Zm5.82-7.95c-.32-.16-1.88-.93-2.17-1.03-.29-.11-.5-.16-.71.16-.21.32-.82 1.03-1 1.24-.18.21-.37.24-.69.08-.32-.16-1.35-.5-2.57-1.59-.95-.85-1.59-1.9-1.78-2.22-.18-.32-.02-.49.14-.65.14-.14.32-.37.48-.55.16-.19.21-.32.32-.53.11-.21.05-.4-.03-.56-.08-.16-.71-1.72-.98-2.35-.26-.62-.52-.54-.71-.55h-.61c-.21 0-.55.08-.84.4-.29.32-1.11 1.08-1.11 2.64 0 1.56 1.14 3.06 1.3 3.28.16.21 2.24 3.42 5.43 4.8.76.33 1.35.52 1.81.67.76.24 1.45.21 2 .13.61-.09 1.88-.77 2.14-1.51.27-.74.27-1.38.19-1.51-.08-.13-.29-.21-.61-.37Z"
    />
  </svg>
);

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  isGate?: boolean;
  requirePhoneCompletion?: boolean;
  initialStep?: AuthModalStep;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  isGate = false,
  requirePhoneCompletion = false,
  initialStep = 'email',
}) => {
  const {
    user,
    isSigningIn,
    oauthError,
    clearOAuthError,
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
    signOut,
  } = useAuth();
  const lockedOpen = isGate || requirePhoneCompletion;
  const userNeedsPhone = Boolean(user && !isProfileOnboardingComplete(user));
  const [step, setStep] = useState<AuthModalStep>(() =>
    initialStep === 'reset_password' ? 'reset_password' : userNeedsPhone ? 'profile' : initialStep
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [otpLength, setOtpLength] = useState<number>(4);
  const [otpMode, setOtpMode] = useState<EmailOtpMode>('custom_4digit');
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(4).fill(''));
  const [waSession, setWaSession] = useState<WhatsAppSessionState | null>(null);
  const [waListening, setWaListening] = useState<boolean>(false);
  const [waSecondsLeft, setWaSecondsLeft] = useState<number>(300);
  const [waExpired, setWaExpired] = useState<boolean>(false);
  const [waCopied, setWaCopied] = useState<boolean>(false);
  const [waLoading, setWaLoading] = useState<boolean>(false);
  const [waCompleting, setWaCompleting] = useState<boolean>(false);
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(normalizePhone10(user?.phone) || '');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(() => oauthError || null);
  const [resendTimer, setResendTimer] = useState(60);

  // References for dynamic 4-digit (or 6/8-digit fallback) OTP input boxes
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const profilePhoneInputRef = useRef<HTMLInputElement | null>(null);
  const waPollingBusyRef = useRef<boolean>(false);
  const waPrewarmingRef = useRef<boolean>(false);
  const googleGisContainerRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef<boolean>(false);
  const signInWithGoogleIdTokenRef = useRef(signInWithGoogleIdToken);
  signInWithGoogleIdTokenRef.current = signInWithGoogleIdToken;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const mountedRef = useRef(true);
  const [gisReady, setGisReady] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (oauthError) {
      setError(oauthError);
      clearOAuthError();
    }
  }, [oauthError, clearOAuthError]);

  const hasAuthUser = Boolean(user);

  // Mount Google Identity Services button & trigger Google One-Tap bottom sheet once cleanly
  useEffect(() => {
    if (!isOpen || step !== 'email' || hasAuthUser) {
      setGisReady(false);
      setGoogleLoading(false);
      return;
    }
    let effectActive = true;
    const container = googleGisContainerRef.current;
    if (!container) return;

    const targetWidth = Math.min(380, Math.max(250, (container.parentElement?.clientWidth || 340) - 4));
    void mountGoogleSignInButton(container, {
      width: targetWidth,
      theme: 'filled_blue',
      promptOneTap: true,
      onCredential: async (credential, nonce) => {
        if (!mountedRef.current) return;
        setGoogleLoading(true);
        setError(null);
        try {
          const res = await signInWithGoogleIdTokenRef.current(credential, nonce);
          if (!mountedRef.current) return;
          if (res.success) {
            onCloseRef.current();
          } else {
            setError(res.error || 'Google sign-in failed. Please try again.');
          }
        } finally {
          if (mountedRef.current) setGoogleLoading(false);
        }
      },
      onUnavailable: () => {
        if (effectActive && mountedRef.current) setGisReady(false);
      },
    }).then((ok) => {
      if (effectActive && mountedRef.current && ok) setGisReady(true);
    });

    return () => {
      effectActive = false;
    };
  }, [isOpen, step, hasAuthUser]);

  // Sync initialStep when explicitly switched (e.g. /signup, /forgot-password, /reset-password)
  useEffect(() => {
    if (initialStep === 'reset_password') {
      setStep('reset_password');
      setError(null);
      setInfoMessage(null);
    } else if (!user && (initialStep === 'signup' || initialStep === 'forgot' || initialStep === 'password')) {
      setStep(initialStep);
    }
  }, [initialStep, user]);

  // Automatically jump to Profile onboarding step whenever an authenticated user lacks a valid name or Indian mobile,
  // and sync name + auto-focus the 10-digit phone input for 1-step completion.
  useEffect(() => {
    if (step === 'reset_password') return;
    if (user && !isProfileOnboardingComplete(user)) {
      const candidateName = (user.name || '').trim();
      const isPlaceholder = ['customer', 'quickora', 'user', 'guest'].includes(candidateName.toLowerCase());
      if (candidateName && !isPlaceholder && !name) {
        setName(candidateName);
      }
      setStep('profile');
    } else if (!user && step === 'profile') {
      setStep('email');
    }
  }, [user, name, step]);

  useEffect(() => {
    if (isOpen && step === 'profile') {
      const timer = window.setTimeout(() => {
        if ((name || user?.name || '').trim().length >= 2) {
          profilePhoneInputRef.current?.focus();
        }
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, step, name, user?.name]);

  // Pre-warm a WhatsApp login session silently so clicking "Continue with WhatsApp"
  // redirects to WhatsApp in 1 single click with zero popup-blocker or extra intermediate step!
  const prepareWhatsAppSession = useCallback(async (): Promise<WhatsAppSessionState | null> => {
    if (waPrewarmingRef.current) return null;
    waPrewarmingRef.current = true;
    try {
      const res = await startWhatsAppLogin();
      if (res.success && res.sessionId && res.pollToken && res.loginCode && res.whatsappUrl) {
        const prefilled = res.prefilledMessage || `Hi Quickora, verify my login: ${res.loginCode}`;
        const { nativeAppUrl, webDirectUrl } = buildDirectWhatsAppUrls(res.whatsappUrl, prefilled);
        const nextSession: WhatsAppSessionState = {
          sessionId: res.sessionId,
          pollToken: res.pollToken,
          loginCode: res.loginCode,
          prefilledMessage: prefilled,
          whatsappUrl: res.whatsappUrl,
          nativeAppUrl,
          webDirectUrl,
          createdAtMs: Date.now(),
        };
        setWaSession(nextSession);
        setWaSecondsLeft(res.expiresInSeconds || 300);
        setWaExpired(false);
        return nextSession;
      }
      return null;
    } finally {
      waPrewarmingRef.current = false;
    }
  }, [startWhatsAppLogin]);

  useEffect(() => {
    if (!ENABLE_WHATSAPP_LOGIN || !isOpen || user || waSession || waPrewarmingRef.current) return;
    void prepareWhatsAppSession();
  }, [isOpen, user, waSession, prepareWhatsAppSession]);

  const checkWhatsAppStatus = useCallback(async () => {
    if (!waSession || !waListening || waExpired || waPollingBusyRef.current) return;
    waPollingBusyRef.current = true;
    try {
      const res = await pollWhatsAppLogin(waSession.sessionId, waSession.pollToken);
      if (res.status === 'verified') {
        setWaListening(false);
        setWaSession(null);
        setError(null);
        onClose();
      } else if (res.status === 'expired' || res.status === 'consumed') {
        setWaExpired(true);
        setWaListening(false);
      } else if (res.status === 'error' && res.error) {
        setError(res.error);
      }
    } finally {
      waPollingBusyRef.current = false;
    }
  }, [waSession, waListening, waExpired, pollWhatsAppLogin, onClose]);

  useEffect(() => {
    if (!ENABLE_WHATSAPP_LOGIN || !waListening || !waSession || waExpired) return;

    const countdownId = window.setInterval(() => {
      setWaSecondsLeft(prev => {
        if (prev <= 1) {
          setWaExpired(true);
          setWaListening(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    // Fast 700ms polling + immediate burst check on tab return
    void checkWhatsAppStatus();
    const pollId = window.setInterval(() => {
      void checkWhatsAppStatus();
    }, 700);

    let burstTimeout1: number | undefined;
    let burstTimeout2: number | undefined;
    const onReturnFocus = () => {
      if (document.visibilityState === 'visible') {
        setWaCompleting(true);
        void checkWhatsAppStatus();
        burstTimeout1 = window.setTimeout(() => void checkWhatsAppStatus(), 350);
        burstTimeout2 = window.setTimeout(() => {
          void checkWhatsAppStatus();
          setWaCompleting(false);
        }, 900);
      }
    };

    window.addEventListener('focus', onReturnFocus);
    document.addEventListener('visibilitychange', onReturnFocus);

    return () => {
      window.clearInterval(countdownId);
      window.clearInterval(pollId);
      if (burstTimeout1) window.clearTimeout(burstTimeout1);
      if (burstTimeout2) window.clearTimeout(burstTimeout2);
      window.removeEventListener('focus', onReturnFocus);
      document.removeEventListener('visibilitychange', onReturnFocus);
    };
  }, [waListening, waSession, waExpired, checkWhatsAppStatus]);

  useEffect(() => {
    let interval: any = null;
    if (step === 'otp' && resendTimer > 0) {
      interval = setInterval(() => {
        setResendTimer(prev => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [step, resendTimer]);

  useEffect(() => {
    if (step === 'otp') {
      setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 100);
    }
  }, [step]);

  if (!isOpen) return null;

  const handleStartWhatsAppLogin = async () => {
    setError(null);
    setWaCopied(false);
    const onMobile = isMobilePlatform();

    // 1. Instant 1-Click Path: if pre-warmed session is fresh (< 4 mins old), jump directly into WhatsApp App (mobile)
    //    or WhatsApp Web chat (desktop) WITHOUT ever showing the wa.me / api.whatsapp.com landing page!
    const isFresh =
      waSession && !waExpired && Date.now() - waSession.createdAtMs < 240_000 && waSecondsLeft > 45;

    if (isFresh && waSession) {
      setWaListening(true);
      if (onMobile) {
        // Direct OS protocol launch on mobile — opens native WhatsApp chat directly without a new browser tab
        window.location.href = waSession.nativeAppUrl;
      } else {
        // Direct WhatsApp Web chat URL on desktop — skips api.whatsapp.com landing page completely
        window.open(waSession.webDirectUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    // 2. Fallback Path if pre-warm hasn't completed yet
    const waPopup = !onMobile ? window.open('about:blank', '_blank') : null;
    setWaLoading(true);
    const res = await startWhatsAppLogin();
    setWaLoading(false);

    if (!res.success || !res.sessionId || !res.pollToken || !res.loginCode || !res.whatsappUrl) {
      if (waPopup && !waPopup.closed) waPopup.close();
      setError(res.error || 'WhatsApp 1-Tap Login is unavailable right now. Please sign in with Google or Email.');
      return;
    }

    const prefilled = res.prefilledMessage || `Hi Quickora, verify my login: ${res.loginCode}`;
    const { nativeAppUrl, webDirectUrl } = buildDirectWhatsAppUrls(res.whatsappUrl, prefilled);
    const nextSession: WhatsAppSessionState = {
      sessionId: res.sessionId,
      pollToken: res.pollToken,
      loginCode: res.loginCode,
      prefilledMessage: prefilled,
      whatsappUrl: res.whatsappUrl,
      nativeAppUrl,
      webDirectUrl,
      createdAtMs: Date.now(),
    };
    setWaSession(nextSession);
    setWaSecondsLeft(res.expiresInSeconds || 300);
    setWaExpired(false);
    setWaListening(true);

    if (onMobile) {
      window.location.href = nativeAppUrl;
    } else if (waPopup && !waPopup.closed) {
      waPopup.location.replace(webDirectUrl);
    } else {
      window.open(webDirectUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyWaCode = async () => {
    if (!waSession?.loginCode) return;
    try {
      await navigator.clipboard.writeText(waSession.prefilledMessage);
      setWaCopied(true);
      window.setTimeout(() => setWaCopied(false), 2000);
    } catch {
      // Ignore clipboard permission denials
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || isSigningIn) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address');
      return;
    }
    submittingRef.current = true;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await sendEmailOtp(cleanEmail);
      if (res.success) {
        const nextLen = res.otpLength || 4;
        setOtpLength(nextLen);
        setOtpMode(res.mode || 'supabase_otp');
        setStep('otp');
        setOtpDigits(Array(nextLen).fill(''));
        setResendTimer(60);
      } else {
        setError(res.error || 'Failed to send verification code. Please try again.');
      }
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    const cleaned = val.replace(/[^0-9]/g, '').slice(-1);
    const newDigits = [...otpDigits];
    newDigits[index] = cleaned;
    setOtpDigits(newDigits);

    // Auto-advance to next input
    if (cleaned && index < otpLength - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData('text').trim().replace(/[^0-9]/g, '');
    if (!pastedData) return;

    // Auto-adapt box count if user pastes a 6-digit or 8-digit Supabase Auth code
    const targetLen =
      otpMode === 'supabase_otp' && (pastedData.length === 6 || pastedData.length === 8)
        ? pastedData.length
        : otpLength;
    if (targetLen !== otpLength) {
      setOtpLength(targetLen);
    }

    const newDigits = Array(targetLen).fill('');
    for (let i = 0; i < targetLen; i++) {
      if (i < pastedData.length) {
        newDigits[i] = pastedData[i];
      }
    }
    setOtpDigits(newDigits);

    const focusIdx = Math.min(pastedData.length, targetLen - 1);
    setTimeout(() => inputRefs.current[focusIdx]?.focus(), 10);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || isSigningIn) return;
    const fullOtp = otpDigits.join('').trim();
    if (fullOtp.length < otpLength) {
      setError(`Please enter the complete ${otpLength}-digit code received in your email.`);
      return;
    }
    submittingRef.current = true;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await verifyEmailOtp(email, fullOtp, otpMode);
      if (res.success) {
        if (user && (!user.phone || !user.name)) {
          setStep('profile');
        } else {
          onClose();
        }
      } else {
        setError(res.error || `Invalid or expired ${otpLength}-digit code. Please try again.`);
      }
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleResend = async () => {
    if (resendTimer > 0 || loading || isSigningIn) return;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    const res = await sendEmailOtp(email);
    setLoading(false);
    if (res.success) {
      const nextLen = res.otpLength || otpLength;
      setOtpLength(nextLen);
      setOtpMode(res.mode || otpMode);
      setResendTimer(60);
      setOtpDigits(Array(nextLen).fill(''));
      inputRefs.current[0]?.focus();
    } else {
      setError(res.error || 'Failed to resend code');
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || isSigningIn) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address');
      return;
    }
    if (!password) {
      setError('Please enter your password');
      return;
    }
    submittingRef.current = true;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await signInWithPassword(cleanEmail, password);
      if (res.success) {
        setPassword('');
        onClose();
      } else {
        setError(res.error || 'Invalid email or password.');
      }
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || isSigningIn) return;
    const cleanName = signupName.trim();
    const cleanEmail = email.trim();
    if (!cleanName || cleanName.length < 2) {
      setError('Please enter your full name');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address');
      return;
    }
    if (!password || password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }
    if (signupPhone.trim() && !normalizePhone10(signupPhone)) {
      setError('Please enter a valid 10-digit mobile number');
      return;
    }
    submittingRef.current = true;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await signUpWithPassword(cleanName, cleanEmail, password, signupPhone);
      if (res.success) {
        setPassword('');
        if (res.requiresEmailConfirmation) {
          setInfoMessage(`Account created! Please check ${cleanEmail} and click the verification link to sign in.`);
          setStep('password');
        } else {
          onClose();
        }
      } else {
        setError(res.error || 'Could not create account. Please try again.');
      }
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || isSigningIn) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter your registered email address');
      return;
    }
    submittingRef.current = true;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await sendPasswordReset(cleanEmail);
      if (res.success) {
        setInfoMessage(`Password reset link sent to ${cleanEmail}. Check your inbox or spam folder.`);
      } else {
        setError(res.error || 'Could not send reset link. Please try again.');
      }
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || isSigningIn) return;
    if (!password || password.length < 6) {
      setError('New password must be at least 6 characters');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    submittingRef.current = true;
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await updatePassword(password);
      if (res.success) {
        setPassword('');
        setConfirmPassword('');
        onClose();
      } else {
        setError(res.error || 'Could not reset password. Please request a new reset link.');
      }
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleGoogleFallbackClick = async () => {
    if (googleLoading || loading || waLoading || isSigningIn) return;
    setError(null);
    setInfoMessage(null);
    setGoogleLoading(true);
    try {
      const res = await signInWithGoogle();
      if (!mountedRef.current) return;
      if (res.success) {
        onCloseRef.current();
      } else if (res.error) {
        setError(res.error);
      }
    } finally {
      if (mountedRef.current) setGoogleLoading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanPhone = normalizePhone10(phone);
    const placeholderNames = new Set(['customer', 'quickora', 'user', 'guest']);
    if (!cleanName || cleanName.length < 2 || placeholderNames.has(cleanName.toLowerCase())) {
      setError('Please enter your real full name (at least 2 characters).');
      return;
    }
    if (!cleanPhone || !isValidIndianMobile(cleanPhone)) {
      setError('Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const ok = await updateProfile({ name: cleanName, phone: cleanPhone });
      if (!ok) {
        setError('Could not save profile details. Please try again.');
        return;
      }
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`modal-backdrop auth-modal-backdrop ${isGate ? 'auth-gate-backdrop' : ''}`}
      onClick={lockedOpen ? undefined : onClose}
    >
      {isGate && (
        <img
          src="/assets/auth/login-bg.webp"
          alt=""
          aria-hidden="true"
          width={576}
          height={1024}
          fetchPriority="high"
          decoding="async"
          className="auth-gate-ambient-bg"
        />
      )}

      <div
        className={`modal-card auth-modal ${isGate ? 'auth-gate-card auth-gate-shell' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={e => e.stopPropagation()}
      >
        {!lockedOpen && (
          <button className="modal-close-btn" onClick={onClose} aria-label="Close sign in dialog" type="button">
            <X size={20} aria-hidden="true" />
          </button>
        )}

        {isGate ? (
          <section className="auth-hero-stage" aria-label="Quickora delivery showcase">
            <img
              src="/assets/auth/login-bg.webp"
              alt=""
              aria-hidden="true"
              width={576}
              height={1024}
              fetchPriority="high"
              decoding="async"
              className="auth-hero-bg-img"
            />
            <div className="auth-hero-scrim" aria-hidden="true" />

            <div className="auth-hero-top">
              <div className="auth-hero-brand-pill">
                <span className="auth-hero-brand-icon" aria-hidden="true">
                  <Zap size={14} strokeWidth={2.6} />
                </span>
                <span>Quickora</span>
              </div>
              <div className="auth-hero-live-pill">
                <span className="auth-hero-live-dot" aria-hidden="true" />
                <span>Fast Local Delivery &amp; Rides</span>
              </div>
            </div>

            <div className="auth-hero-visual">
              <img
                src="/assets/auth/login-rider.webp"
                alt="Quickora rider delivering fresh food, groceries and parcels on scooter"
                width={680}
                height={431}
                fetchPriority="high"
                decoding="async"
                className="auth-hero-rider-img"
              />
            </div>

            <div className="auth-hero-footer">
              <p className="auth-hero-tagline">Fresh Food, Groceries &amp; Rides at Lightning Speed</p>
              <div className="auth-hero-perks" aria-label="Quickora services">
                <span className="auth-hero-perk-chip">
                  <UtensilsCrossed size={13} aria-hidden="true" />
                  <span>Food &amp; Groceries</span>
                </span>
                <span className="auth-hero-perk-chip">
                  <Car size={13} aria-hidden="true" />
                  <span>Instant Rides</span>
                </span>
                <span className="auth-hero-perk-chip">
                  <MapPin size={13} aria-hidden="true" />
                  <span>Live Tracking</span>
                </span>
              </div>
            </div>
          </section>
        ) : (
          <div className="auth-modal-mini-hero" aria-hidden="true">
            <img
              src="/assets/auth/login-bg.webp"
              alt=""
              width={576}
              height={1024}
              decoding="async"
              className="auth-mini-hero-bg"
            />
            <img
              src="/assets/auth/login-rider.webp"
              alt=""
              width={680}
              height={431}
              decoding="async"
              className="auth-mini-hero-rider"
            />
          </div>
        )}

        <div className={`auth-panel-content ${isGate ? 'auth-gate-panel' : ''}`}>
          <div className="auth-header">
            {!isGate && (
              <div className="auth-brand-badge">
                <Zap size={14} aria-hidden="true" />
                <span>Quickora</span>
              </div>
            )}
            <h2 id="auth-modal-title">
              {step === 'profile'
                ? 'Add Delivery Mobile Number'
                : step === 'signup'
                ? 'Create Quickora Account'
                : step === 'forgot'
                ? 'Reset Your Password'
                : step === 'reset_password'
                ? 'Set New Password'
                : ENABLE_WHATSAPP_LOGIN && step === 'whatsapp'
                ? '1-Tap WhatsApp Login'
                : isGate
                ? 'Welcome to Quickora'
                : 'Sign in to Quickora'}
            </h2>
            <p>
              {step === 'email' &&
                (ENABLE_WHATSAPP_LOGIN
                  ? isGate
                    ? 'Sign in in 1 tap with WhatsApp, Google, or email.'
                    : 'Sign in with WhatsApp mobile number, Google, or email'
                  : 'Continue in 1 tap with Google, or sign in with your email.')}
              {ENABLE_WHATSAPP_LOGIN && step === 'whatsapp' && 'Tap Send in WhatsApp and switch back — you will sign in automatically'}
              {step === 'password' && 'Sign in with your registered Quickora email and password'}
              {step === 'signup' && 'Create your Quickora customer account in seconds'}
              {step === 'forgot' && 'Enter your email and we will send you a password reset link'}
              {step === 'reset_password' && 'Choose a strong new password for your Quickora account'}
              {step === 'otp' && `Enter the ${otpLength}-digit login code sent to ${email}`}
              {step === 'profile' && 'Riders & stores use this 10-digit number for live delivery updates.'}
            </p>
          </div>

          {error && (
            <div className="alert-banner error" role="alert" aria-live="polite">
              {error}
            </div>
          )}

          {infoMessage && (
            <div className="alert-banner success" role="status" aria-live="polite">
              {infoMessage}
            </div>
          )}

          {step === 'email' && (
            <div className="auth-body">
              <div className="auth-quick-stack">
                {(isSigningIn || googleLoading) && (
                  <div className="auth-google-verifying-pill" role="status" aria-live="polite">
                    <span className="btn-spinner" aria-hidden="true" />
                    <span>Signing you in with Google...</span>
                  </div>
                )}

                <div className="auth-google-gis-wrap">
                  <div
                    ref={googleGisContainerRef}
                    className={gisReady ? 'auth-google-gis-slot' : 'hidden'}
                  />
                  {!gisReady && (
                    <button
                      className="google-auth-btn google-auth-btn--hero"
                      onClick={() => {
                        void handleGoogleFallbackClick();
                      }}
                      type="button"
                      disabled={googleLoading || loading || waLoading || isSigningIn}
                    >
                      <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
                      </svg>
                      <span>Continue with Google</span>
                      <span className="google-fast-tag">1-Tap</span>
                    </button>
                  )}
                </div>

                {ENABLE_WHATSAPP_LOGIN && (
                  <>
                    <button
                      className={`whatsapp-auth-btn whatsapp-auth-btn--shine ${waListening ? 'is-listening' : ''}`}
                      onClick={handleStartWhatsAppLogin}
                      type="button"
                      disabled={loading || waLoading}
                    >
                      <span className="whatsapp-btn-sheen" aria-hidden="true" />
                      <span className="whatsapp-btn-icon-wrap" aria-hidden="true">
                        <WhatsAppBrandIcon />
                      </span>
                      <span className="whatsapp-btn-label">
                        {waLoading
                          ? 'Opening WhatsApp...'
                          : waCompleting
                          ? 'Signing you in...'
                          : waListening
                          ? 'Tap Send in WhatsApp...'
                          : 'Continue with WhatsApp'}
                      </span>
                      <span className="whatsapp-fast-tag">
                        {waListening
                          ? `${Math.floor(waSecondsLeft / 60)}:${String(waSecondsLeft % 60).padStart(2, '0')}`
                          : '1-Tap Login'}
                      </span>
                    </button>

                    {waListening && waSession && (
                      <div className="wa-inline-live-bar" role="status" aria-live="polite">
                        <div className="wa-inline-live-top">
                          <span className="wa-verify-dot" aria-hidden="true" />
                          <span className="wa-inline-live-text">
                            Send <strong>{waSession.loginCode}</strong> in WhatsApp — auto-signing in...
                          </span>
                        </div>
                        <div className="wa-inline-live-actions">
                          <a
                            href={isMobilePlatform() ? waSession.nativeAppUrl : waSession.webDirectUrl}
                            target={isMobilePlatform() ? undefined : '_blank'}
                            rel="noopener noreferrer"
                            className="wa-inline-link"
                          >
                            <ExternalLink size={12} aria-hidden="true" />
                            <span>{isMobilePlatform() ? 'Open WhatsApp App' : 'Open WhatsApp Web'}</span>
                          </a>
                          {!isMobilePlatform() && (
                            <a href={waSession.nativeAppUrl} className="wa-inline-link">
                              <span>Desktop App</span>
                            </a>
                          )}
                          <button type="button" className="wa-inline-copy" onClick={handleCopyWaCode}>
                            {waCopied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                            <span>{waCopied ? 'Copied' : 'Copy code'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="auth-divider">
                <span>OR CONTINUE WITH EMAIL</span>
              </div>

              <form onSubmit={handleSendOtp} className="auth-form">
                <label htmlFor="auth-otp-email">Email Address</label>
                <div className="input-group">
                  <Mail size={18} className="input-icon" aria-hidden="true" />
                  <input
                    id="auth-otp-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="name@gmail.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                  />
                </div>

                <button className="submit-btn primary auth-primary-cta" disabled={loading} type="submit">
                  <span>{loading ? 'Sending code...' : 'Send Quick Login Code'}</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </form>

              <div className="auth-alt-action auth-alt-action--split">
                <button
                  type="button"
                  className="auth-text-btn"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setStep('password');
                  }}
                >
                  <Lock size={14} aria-hidden="true" />
                  <span>Password Sign In</span>
                </button>
                <button
                  type="button"
                  className="auth-text-btn"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setPassword('');
                    setStep('signup');
                  }}
                >
                  <UserIcon size={14} aria-hidden="true" />
                  <span>Create Account</span>
                </button>
              </div>

              {isGate && (
                <div className="auth-gate-trust">
                  <ShieldCheck size={15} className="auth-trust-icon" aria-hidden="true" />
                  <span>Safe &amp; instant login — saves your map pin &amp; order history</span>
                </div>
              )}
            </div>
          )}

          {ENABLE_WHATSAPP_LOGIN && step === 'whatsapp' && waSession && (
            <div className="wa-verify-card">
              <div className="wa-verify-status">
                <span className={`wa-verify-dot ${waExpired ? 'expired' : ''}`} aria-hidden="true" />
                <span>
                  {waExpired
                    ? 'Verification code expired'
                    : `Waiting for WhatsApp message · ${Math.floor(waSecondsLeft / 60)}:${String(waSecondsLeft % 60).padStart(2, '0')}`}
                </span>
              </div>

              <div className="wa-code-box">
                <div className="wa-code-meta">
                  <span className="wa-code-label">One-Time WhatsApp Code</span>
                  <strong className="wa-code-value">{waSession.loginCode}</strong>
                </div>
                <button
                  type="button"
                  className="wa-copy-btn"
                  onClick={handleCopyWaCode}
                  aria-label="Copy WhatsApp verification message"
                >
                  {waCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                  <span>{waCopied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              <ol className="wa-steps-mini">
                <li>Tap <strong>Open WhatsApp</strong> below</li>
                <li>Press <strong>Send</strong> on the pre-filled message</li>
                <li>Return here — Quickora signs you in automatically</li>
              </ol>

              {!waExpired ? (
                <a
                  href={waSession.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="wa-open-cta"
                >
                  <WhatsAppBrandIcon />
                  <span>Open WhatsApp &amp; Tap Send</span>
                  <ExternalLink size={15} aria-hidden="true" />
                </a>
              ) : (
                <button
                  type="button"
                  className="wa-open-cta"
                  onClick={handleStartWhatsAppLogin}
                  disabled={waLoading}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  <span>{waLoading ? 'Generating new code...' : 'Generate New Code'}</span>
                </button>
              )}

              <div className="auth-alt-action">
                <button
                  type="button"
                  className="auth-text-btn"
                  onClick={() => {
                    setWaSession(null);
                    setWaExpired(false);
                    setError(null);
                    setStep('email');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Back to Google / Email Login</span>
                </button>
              </div>
            </div>
          )}

          {step === 'password' && (
            <form onSubmit={handlePasswordLogin} className="auth-form">
              <label htmlFor="auth-password-email">Email Address</label>
              <div className="input-group">
                <Mail size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-password-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="auth-label-row">
                <label htmlFor="auth-password-secret" className="auth-field-label-spaced">Password</label>
                <button
                  type="button"
                  className="auth-inline-link-btn"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setStep('forgot');
                  }}
                >
                  Forgot password?
                </button>
              </div>
              <div className="input-group input-group--with-toggle">
                <Lock size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-password-secret"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>

              <button className="submit-btn primary auth-primary-cta" disabled={loading || isSigningIn} type="submit">
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>

              <div className="auth-alt-action auth-alt-action--split">
                <button
                  type="button"
                  className="auth-text-btn auth-text-btn--compact"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setPassword('');
                    setStep('email');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Google / Email Code</span>
                </button>
                <button
                  type="button"
                  className="auth-text-btn auth-text-btn--compact"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setPassword('');
                    setStep('signup');
                  }}
                >
                  <UserIcon size={14} aria-hidden="true" />
                  <span>Create Account</span>
                </button>
              </div>
            </form>
          )}

          {step === 'signup' && (
            <form onSubmit={handleSignup} className="auth-form">
              <label htmlFor="auth-signup-name">Full Name</label>
              <div className="input-group">
                <UserIcon size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-signup-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  placeholder="e.g. Anand Kumar"
                  value={signupName}
                  onChange={e => setSignupName(e.target.value)}
                  required
                />
              </div>

              <label htmlFor="auth-signup-email" className="auth-field-label-spaced">Email Address</label>
              <div className="input-group">
                <Mail size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-signup-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                />
              </div>

              <label htmlFor="auth-signup-phone" className="auth-field-label-spaced">
                Mobile Number (10 digits for delivery updates)
              </label>
              <div className="input-group auth-phone-input-group">
                <span className="auth-phone-prefix-tag" aria-hidden="true">+91</span>
                <input
                  id="auth-signup-phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  placeholder="9876543210"
                  value={signupPhone}
                  onChange={e => setSignupPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                />
              </div>

              <label htmlFor="auth-signup-password" className="auth-field-label-spaced">Password (min 6 characters)</label>
              <div className="input-group input-group--with-toggle">
                <Lock size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={6}
                  placeholder="Create a password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>

              <button className="submit-btn primary auth-primary-cta" disabled={loading || isSigningIn} type="submit">
                <span>{loading ? 'Creating account...' : 'Create Quickora Account'}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>

              <div className="auth-alt-action auth-alt-action--split">
                <button
                  type="button"
                  className="auth-text-btn auth-text-btn--compact"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setPassword('');
                    setStep('email');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Google / Email Code</span>
                </button>
                <button
                  type="button"
                  className="auth-text-btn auth-text-btn--compact"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setPassword('');
                    setStep('password');
                  }}
                >
                  <span>Already have an account? Sign In</span>
                </button>
              </div>
            </form>
          )}

          {step === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="auth-form">
              <label htmlFor="auth-forgot-email">Registered Email Address</label>
              <div className="input-group">
                <Mail size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-forgot-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                />
              </div>

              <button className="submit-btn primary auth-primary-cta" disabled={loading} type="submit">
                <span>{loading ? 'Sending reset link...' : 'Send Password Reset Link'}</span>
                <KeyRound size={16} aria-hidden="true" />
              </button>

              <div className="auth-alt-action">
                <button
                  type="button"
                  className="auth-text-btn"
                  onClick={() => {
                    setError(null);
                    setInfoMessage(null);
                    setStep('password');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Back to Password Sign In</span>
                </button>
              </div>
            </form>
          )}

          {step === 'reset_password' && (
            <form onSubmit={handleResetPassword} className="auth-form">
              <label htmlFor="auth-reset-new-password">New Password (min 6 characters)</label>
              <div className="input-group input-group--with-toggle">
                <Lock size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-reset-new-password"
                  name="new-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={6}
                  placeholder="Enter new password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>

              <label htmlFor="auth-reset-confirm-password" className="auth-field-label-spaced">Confirm New Password</label>
              <div className="input-group input-group--with-toggle">
                <Lock size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="auth-reset-confirm-password"
                  name="confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={6}
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowConfirmPassword(v => !v)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirmPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>

              <button className="submit-btn primary auth-primary-cta" disabled={loading} type="submit">
                <span>{loading ? 'Updating password...' : 'Update Password & Continue'}</span>
                <CheckCircle2 size={16} aria-hidden="true" />
              </button>

              <div className="auth-alt-action">
                <button
                  type="button"
                  className="auth-text-btn"
                  onClick={() => {
                    setError(null);
                    setPassword('');
                    setConfirmPassword('');
                    void signOut();
                    onClose();
                    setStep('email');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Cancel &amp; return to Sign In</span>
                </button>
              </div>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="auth-form">
              <label className="otp-label-centered">Enter {otpLength}-Digit Verification Code</label>

              {/* Dynamic 4-Digit (or 6/8-Digit Fallback) OTP Boxes Row */}
              <div className={`otp-boxes-row otp-len-${otpLength}`} onPaste={handleOtpPaste}>
                {otpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={el => { inputRefs.current[idx] = el; }}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    aria-label={`Verification code digit ${idx + 1} of ${otpLength}`}
                    className={'otp-box-slot ' + (digit ? 'filled' : '')}
                    value={digit}
                    onChange={e => handleOtpChange(idx, e.target.value)}
                    onKeyDown={e => handleOtpKeyDown(idx, e)}
                    autoComplete="one-time-code"
                  />
                ))}
              </div>

              {otpMode === 'supabase_otp' && (
                <div className="otp-len-switch-row">
                  <button
                    type="button"
                    className="auth-text-btn auth-text-btn--compact"
                    onClick={() => {
                      const next = otpLength === 6 ? 8 : 6;
                      setOtpLength(next);
                      setOtpDigits(Array(next).fill(''));
                      setError(null);
                      setTimeout(() => inputRefs.current[0]?.focus(), 30);
                    }}
                  >
                    Received {otpLength === 6 ? '8' : '6'}-digit code? Switch boxes
                  </button>
                </div>
              )}

              <button
                className="submit-btn primary auth-primary-cta"
                disabled={loading || otpDigits.join('').trim().length < otpLength}
                type="submit"
              >
                <span>{loading ? `Verifying ${otpLength}-digit code...` : 'Verify & Continue'}</span>
                <CheckCircle2 size={16} aria-hidden="true" />
              </button>

              {/* Resend and Change Email options */}
              <div className="otp-actions-bottom">
                <button
                  type="button"
                  className="resend-otp-btn"
                  onClick={handleResend}
                  disabled={resendTimer > 0 || loading}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>{resendTimer > 0 ? `Resend in ${resendTimer}s` : 'Resend Code'}</span>
                </button>

                <button
                  className="auth-text-btn auth-text-btn--compact"
                  type="button"
                  onClick={() => {
                    setStep('email');
                    setOtpDigits(Array(otpLength).fill(''));
                    setError(null);
                  }}
                >
                  Change email
                </button>
              </div>
            </form>
          )}

          {step === 'profile' && (
            <form onSubmit={handleSaveProfile} className="auth-form">
              {user?.email && (
                <div className="auth-verified-account-chip">
                  <div className="auth-verified-avatar" aria-hidden="true">
                    {user.avatar_url || user.avatar ? (
                      <img src={user.avatar_url || user.avatar || ''} alt="" />
                    ) : (
                      <span>{(user.name || user.email).slice(0, 1).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="auth-verified-meta">
                    <span className="auth-verified-name">{user.name || 'Signed in with Google'}</span>
                    <span className="auth-verified-email">{user.email}</span>
                  </div>
                  <CheckCircle2 size={18} color="#16A34A" aria-label="Verified Email" />
                </div>
              )}

              <label htmlFor="auth-profile-name">Full Name</label>
              <input
                id="auth-profile-name"
                name="name"
                type="text"
                autoComplete="name"
                placeholder="e.g. Anand Kumar"
                value={name}
                onChange={e => setName(e.target.value)}
                required
              />

              <label htmlFor="auth-profile-phone">Mobile Number (10 digits for rider updates)</label>
              <div className="input-group auth-phone-input-group">
                <span className="auth-phone-prefix-tag" aria-hidden="true">+91</span>
                <input
                  ref={profilePhoneInputRef}
                  id="auth-profile-phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  placeholder="9876543210"
                  value={phone}
                  onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  required
                />
              </div>

              <button className="submit-btn primary auth-primary-cta" disabled={loading} type="submit">
                <span>{loading ? 'Saving Profile...' : 'Save & Continue to Quickora AI'}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>

              {user && (
                <div className="auth-alt-action">
                  <button
                    type="button"
                    className="auth-text-btn"
                    onClick={() => {
                      void signOut();
                      setStep('email');
                    }}
                  >
                    <LogOut size={14} aria-hidden="true" />
                    <span>Use a different account</span>
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
