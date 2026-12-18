import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EmailOtpMode, useAuth } from '../context/AuthContext';
import { AuthSuccessAnimation } from './AuthSuccessAnimation';
import {
  X,
  Mail,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Lock,
  Zap,
  AlertCircle,
} from 'lucide-react';

interface AuthGateProps {
  children: React.ReactNode;
}

export const AuthGate: React.FC<AuthGateProps> = ({ children }) => {
  const {
    user,
    authChecked,
    isSigningIn,
    authPhase,
    authError,
    isAuthModalOpen,
    closeAuthModal,
    clearAuthError,
    triggerAuthSuccess,
    mountGoogleButton,
    retryGoogleSetup,
    sendEmailOtp,
    verifyEmailOtp,
    signInWithPassword,
  } = useAuth();

  const [step, setStep] = useState<'email' | 'otp' | 'password'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpLength, setOtpLength] = useState<number>(4);
  const [otpMode, setOtpMode] = useState<EmailOtpMode>('custom_4digit');
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(4).fill(''));
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resendTimer, setResendTimer] = useState(60);
  const [gisStatus, setGisStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [gisUnavailableReason, setGisUnavailableReason] = useState<string | null>(null);

  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  const isSuccess = authPhase === 'success';
  // Never render the sign-in card until Supabase session check finishes cleanly (zero flash when logged in).
  // Keep card open while the 500ms success animation runs so it auto-closes smoothly without needing any click.
  const showCard = authChecked && ((isAuthModalOpen && !user) || isSuccess);
  const activeError = authError || localError;

  const handleCloseCard = useCallback(() => {
    setStep('email');
    setLocalError(null);
    setPassword('');
    closeAuthModal();
  }, [closeAuthModal]);

  // Reset form to primary 1-tap Google screen whenever a sign-in finishes or user logs out
  const handleSuccessComplete = useCallback(() => {
    setStep('email');
    setLocalError(null);
    setPassword('');
    setOtpDigits(Array(4).fill(''));
  }, []);

  // Countdown for OTP resend
  useEffect(() => {
    if (step !== 'otp' || resendTimer <= 0) return;
    const id = window.setTimeout(() => setResendTimer((t) => Math.max(0, t - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [step, resendTimer]);

  // Mount official Google Identity Services (GIS) JS SDK button cleanly without overlapping One Tap prompts
  useEffect(() => {
    if (!showCard || isSuccess || step !== 'email' || user) return;

    let cancelled = false;
    let rafId: number | null = null;

    setGisStatus('loading');
    setGisUnavailableReason(null);

    rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const el = googleBtnRef.current;
      if (!el || !el.isConnected) return;

      const measuredWidth = Math.min(340, Math.max(240, Math.floor(el.clientWidth || 300)));

      void mountGoogleButton(el, {
        width: measuredWidth,
        theme: 'filled_blue',
        promptOneTap: false,
        onUnavailable: (reason) => {
          if (cancelled) return;
          setGisStatus('unavailable');
          setGisUnavailableReason(reason);
        },
      }).then((ok) => {
        if (cancelled) return;
        setGisStatus(ok ? 'ready' : 'unavailable');
      });
    });

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [showCard, isSuccess, step, user, mountGoogleButton]);

  const handleRetryGoogleGis = async () => {
    setLocalError(null);
    clearAuthError();
    setGisUnavailableReason(null);
    setGisStatus('loading');
    const el = googleBtnRef.current;
    const width = el ? Math.min(340, Math.max(240, Math.floor(el.clientWidth || 300))) : 300;
    const ok = await retryGoogleSetup(el, {
      width,
      theme: 'filled_blue',
      promptOneTap: true,
      onUnavailable: (reason) => {
        setGisStatus('unavailable');
        setGisUnavailableReason(reason);
      },
    });
    setGisStatus(ok ? 'ready' : 'unavailable');
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setLocalError('Please enter a valid email address');
      return;
    }
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    const res = await sendEmailOtp(cleanEmail);
    setBusy(false);
    if (res.success) {
      const nextLen = res.otpLength || 4;
      setOtpLength(nextLen);
      setOtpMode(res.mode || 'supabase_otp');
      setOtpDigits(Array(nextLen).fill(''));
      setResendTimer(60);
      setStep('otp');
    } else {
      setLocalError(res.error || 'Failed to send verification code. Please try again.');
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    const cleaned = val.replace(/[^0-9]/g, '').slice(-1);
    const nextDigits = [...otpDigits];
    nextDigits[index] = cleaned;
    setOtpDigits(nextDigits);
    if (cleaned && index < otpLength - 1) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').trim().replace(/[^0-9]/g, '');
    if (!pasted) return;
    const targetLen =
      otpMode === 'supabase_otp' && (pasted.length === 6 || pasted.length === 8) ? pasted.length : otpLength;
    if (targetLen !== otpLength) {
      setOtpLength(targetLen);
    }
    const nextDigits = Array(targetLen).fill('');
    for (let i = 0; i < targetLen && i < pasted.length; i++) {
      nextDigits[i] = pasted[i];
    }
    setOtpDigits(nextDigits);
    const focusIdx = Math.min(pasted.length, targetLen - 1);
    window.setTimeout(() => otpInputRefs.current[focusIdx]?.focus(), 10);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = otpDigits.join('').trim();
    if (fullOtp.length < otpLength) {
      setLocalError(`Please enter the complete ${otpLength}-digit code received in your email.`);
      return;
    }
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    const res = await verifyEmailOtp(email, fullOtp, otpMode);
    setBusy(false);
    if (res.success) {
      setOtpDigits(Array(otpLength).fill(''));
      triggerAuthSuccess(handleSuccessComplete);
    } else {
      setLocalError(res.error || `Invalid or expired ${otpLength}-digit code. Please try again.`);
    }
  };

  const handleResendOtp = async () => {
    if (resendTimer > 0) return;
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    const res = await sendEmailOtp(email);
    setBusy(false);
    if (res.success) {
      const nextLen = res.otpLength || otpLength;
      setOtpLength(nextLen);
      setOtpMode(res.mode || otpMode);
      setResendTimer(60);
      setOtpDigits(Array(nextLen).fill(''));
      otpInputRefs.current[0]?.focus();
    } else {
      setLocalError(res.error || 'Failed to resend code.');
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setLocalError('Please enter a valid email address');
      return;
    }
    if (!password) {
      setLocalError('Please enter your password');
      return;
    }
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    const res = await signInWithPassword(cleanEmail, password);
    setBusy(false);
    if (res.success) {
      setPassword('');
      triggerAuthSuccess(handleSuccessComplete);
    } else {
      setLocalError(res.error || 'Invalid email or password.');
    }
  };

  return (
    <>
      {children}

      {showCard && (
        <div
          className="modal-backdrop auth-modal-backdrop"
          onClick={isSuccess ? undefined : handleCloseCard}
        >
          <div
            className="modal-card auth-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            {!isSuccess && (
              <button
                className="modal-close-btn"
                onClick={handleCloseCard}
                aria-label="Close sign in dialog"
                type="button"
              >
                <X size={20} aria-hidden="true" />
              </button>
            )}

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

            <div className="auth-panel-content">
              {isSuccess ? (
                <AuthSuccessAnimation userName={user?.name} durationMs={520} onComplete={handleSuccessComplete} />
              ) : (
                <>
                  <div className="auth-header">
                    <div className="auth-brand-badge">
                      <Zap size={14} aria-hidden="true" />
                      <span>Quickora</span>
                    </div>
                    <h2 id="auth-modal-title">Sign in to Quickora</h2>
                    <p>
                      {step === 'email' &&
                        'Continue in 1 tap with your Google account, or use a quick email code.'}
                      {step === 'password' && 'Enter your registered email and password to continue'}
                      {step === 'otp' && `Enter the ${otpLength}-digit login code sent to ${email}`}
                    </p>
                  </div>

                  {activeError && (
                    <div className="alert-banner error auth-error-banner" role="alert" aria-live="polite">
                      <AlertCircle size={16} aria-hidden="true" className="auth-error-icon" />
                      <span>{activeError}</span>
                    </div>
                  )}

                  {step === 'email' && (
                    <div className="auth-body">
                      <div className="auth-quick-stack">
                        <div className="auth-google-gis-wrap">
                          <div
                            ref={googleBtnRef}
                            className={`auth-google-gis-slot${isSigningIn ? ' is-busy' : ''}${gisStatus === 'unavailable' ? ' auth-gis-slot--hidden' : ''}`}
                            aria-label="Sign in with Google"
                          />
                          {gisStatus === 'loading' && (
                            <div className="auth-gis-loading-pill" aria-hidden="true">
                              <span>Loading Google 1-Tap...</span>
                            </div>
                          )}
                          {gisStatus === 'unavailable' && (
                            <div className="auth-gis-retry-box">
                              <p className="auth-gis-fallback-note">
                                {gisUnavailableReason || 'Google 1-Tap could not load right now.'}
                              </p>
                              <button
                                type="button"
                                className="auth-text-btn"
                                onClick={() => void handleRetryGoogleGis()}
                                disabled={busy || isSigningIn}
                              >
                                <RotateCcw size={14} aria-hidden="true" />
                                <span>Retry Google 1-Tap</span>
                              </button>
                            </div>
                          )}
                        </div>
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
                            onChange={(e) => setEmail(e.target.value)}
                            required
                          />
                        </div>

                        <button
                          className="submit-btn primary auth-primary-cta"
                          disabled={busy || isSigningIn}
                          type="submit"
                        >
                          <span>{busy ? 'Sending code...' : 'Send Quick Login Code'}</span>
                          <ArrowRight size={16} aria-hidden="true" />
                        </button>
                      </form>

                      <div className="auth-alt-action">
                        <button
                          type="button"
                          className="auth-text-btn"
                          onClick={() => {
                            setLocalError(null);
                            clearAuthError();
                            setStep('password');
                          }}
                        >
                          <Lock size={14} aria-hidden="true" />
                          <span>Use Email &amp; Password instead</span>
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
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                      </div>

                      <label htmlFor="auth-password-secret" className="auth-field-label-spaced">
                        Password
                      </label>
                      <div className="input-group">
                        <Lock size={18} className="input-icon" aria-hidden="true" />
                        <input
                          id="auth-password-secret"
                          name="password"
                          type="password"
                          autoComplete="current-password"
                          placeholder="Enter your password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          required
                        />
                      </div>

                      <button className="submit-btn primary auth-primary-cta" disabled={busy} type="submit">
                        <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </button>

                      <div className="auth-alt-action">
                        <button
                          type="button"
                          className="auth-text-btn"
                          onClick={() => {
                            setLocalError(null);
                            clearAuthError();
                            setPassword('');
                            setStep('email');
                          }}
                        >
                          <ArrowLeft size={14} aria-hidden="true" />
                          <span>Back to Google / Email Code</span>
                        </button>
                      </div>
                    </form>
                  )}

                  {step === 'otp' && (
                    <form onSubmit={handleVerifyOtp} className="auth-form">
                      <label className="otp-label-centered">
                        Enter {otpLength}-Digit Verification Code
                      </label>

                      <div className={`otp-boxes-row otp-len-${otpLength}`} onPaste={handleOtpPaste}>
                        {otpDigits.map((digit, idx) => (
                          <input
                            key={idx}
                            ref={(el) => {
                              otpInputRefs.current[idx] = el;
                            }}
                            type="text"
                            inputMode="numeric"
                            maxLength={1}
                            aria-label={`Verification code digit ${idx + 1} of ${otpLength}`}
                            className={'otp-box-slot ' + (digit ? 'filled' : '')}
                            value={digit}
                            onChange={(e) => handleOtpChange(idx, e.target.value)}
                            onKeyDown={(e) => handleOtpKeyDown(idx, e)}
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
                              setLocalError(null);
                              window.setTimeout(() => otpInputRefs.current[0]?.focus(), 30);
                            }}
                          >
                            Received {otpLength === 6 ? '8' : '6'}-digit code? Switch boxes
                          </button>
                        </div>
                      )}

                      <button
                        className="submit-btn primary auth-primary-cta"
                        disabled={busy || otpDigits.join('').trim().length < otpLength}
                        type="submit"
                      >
                        <span>{busy ? 'Verifying...' : 'Verify & Continue'}</span>
                        <CheckCircle2 size={16} aria-hidden="true" />
                      </button>

                      <div className="otp-actions-bottom">
                        <button
                          type="button"
                          className="resend-otp-btn"
                          onClick={handleResendOtp}
                          disabled={resendTimer > 0 || busy}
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
                            setLocalError(null);
                          }}
                        >
                          Change email
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
