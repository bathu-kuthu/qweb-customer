import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { X, Mail, ShieldCheck, ArrowRight, CheckCircle2, RotateCcw, Lock } from 'lucide-react';
import { GOOGLE_WEB_CLIENT_ID, mountGoogleSignInButton } from '../utils/googleIdentity';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose }) => {
  const { user, sendEmailOtp, verifyEmailOtp, signInWithPassword, signInWithGoogle, signInWithGoogleIdToken, updateProfile } = useAuth();
  const [step, setStep] = useState<'email' | 'otp' | 'password' | 'profile'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(8).fill(''));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendTimer, setResendTimer] = useState(60);
  const [gisReady, setGisReady] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  // References for the 8 OTP input boxes
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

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

  useEffect(() => {
    if (!isOpen || step !== 'email' || !GOOGLE_WEB_CLIENT_ID || !googleBtnRef.current) {
      setGisReady(false);
      return;
    }

    let cancelled = false;
    mountGoogleSignInButton(googleBtnRef.current, {
      onCredential: async (credential) => {
        if (cancelled) return;
        setError(null);
        setLoading(true);
        const res = await signInWithGoogleIdToken(credential);
        if (cancelled) return;
        setLoading(false);
        if (res.success) {
          onClose();
        } else {
          setError(res.error || 'Google Sign-In failed. Please try again.');
        }
      },
      onUnavailable: () => {
        if (!cancelled) setGisReady(false);
      },
    }).then((mounted) => {
      if (!cancelled && mounted) {
        setGisReady(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, step, signInWithGoogleIdToken, onClose]);

  if (!isOpen) return null;

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address');
      return;
    }
    setError(null);
    setLoading(true);
    const res = await sendEmailOtp(cleanEmail);
    setLoading(false);
    if (res.success) {
      setStep('otp');
      setOtpDigits(Array(8).fill(''));
      setResendTimer(60);
    } else {
      setError(res.error || 'Failed to send 8-digit verification code. Please try again.');
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    // Only allow alphanumeric / digits
    const cleaned = val.replace(/[^0-9a-zA-Z]/g, '').slice(-1);
    const newDigits = [...otpDigits];
    newDigits[index] = cleaned;
    setOtpDigits(newDigits);

    // Auto-advance to next input
    if (cleaned && index < 7) {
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
    const pastedData = e.clipboardData.getData('text').trim().replace(/[^0-9a-zA-Z]/g, '');
    if (!pastedData) return;

    const newDigits = [...otpDigits];
    for (let i = 0; i < 8; i++) {
      if (i < pastedData.length) {
        newDigits[i] = pastedData[i];
      }
    }
    setOtpDigits(newDigits);

    // Focus last filled box or 8th box
    const focusIdx = Math.min(pastedData.length, 7);
    inputRefs.current[focusIdx]?.focus();
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = otpDigits.join('').trim();
    if (fullOtp.length < 8) {
      setError('Please enter the complete 8-digit code received in your email.');
      return;
    }
    setError(null);
    setLoading(true);
    const res = await verifyEmailOtp(email, fullOtp);
    setLoading(false);
    if (res.success) {
      if (user && (!user.phone || !user.name)) {
        setStep('profile');
      } else {
        onClose();
      }
    } else {
      setError(res.error || 'Invalid or expired 8-digit code. Please try again.');
    }
  };

  const handleResend = async () => {
    if (resendTimer > 0) return;
    setError(null);
    setLoading(true);
    const res = await sendEmailOtp(email);
    setLoading(false);
    if (res.success) {
      setResendTimer(60);
      setOtpDigits(Array(8).fill(''));
      inputRefs.current[0]?.focus();
    } else {
      setError(res.error || 'Failed to resend code');
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address');
      return;
    }
    if (!password) {
      setError('Please enter your password');
      return;
    }
    setError(null);
    setLoading(true);
    const res = await signInWithPassword(cleanEmail, password);
    setLoading(false);
    if (res.success) {
      setPassword('');
      onClose();
    } else {
      setError(res.error || 'Invalid email or password.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter your full name');
      return;
    }
    if (phone.length < 10) {
      setError('Please enter a valid 10-digit mobile number');
      return;
    }
    setLoading(true);
    await updateProfile(name.trim(), phone.trim());
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card auth-modal" onClick={e => e.stopPropagation()}>
        <button className="modal-close-btn" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>

        <div className="auth-header">
          <div className="auth-brand-badge">⚡ Quickora</div>
          <h2>{step === 'profile' ? 'Complete Profile' : 'Secure Login & Sign Up'}</h2>
          <p>
            {step === 'email' && 'Sign in using your Google account or email 8-digit OTP'}
            {step === 'password' && 'Sign in with your email address and password'}
            {step === 'otp' && `Enter the 8-digit verification code sent to ${email}`}
            {step === 'profile' && 'Add your name & mobile number for delivery notifications'}
          </p>
        </div>

        {error && <div className="alert-banner error">{error}</div>}

        {step === 'email' && (
          <div className="auth-body">
            {/* Google Identity Services Direct Sign-In (stays on origin; fallback to OAuth redirect if unavailable) */}
            {GOOGLE_WEB_CLIENT_ID ? (
              <div
                ref={googleBtnRef}
                style={{
                  display: gisReady ? 'flex' : 'none',
                  justifyContent: 'center',
                  width: '100%',
                  minHeight: '44px',
                  marginBottom: '6px',
                }}
              />
            ) : null}

            {!gisReady && (
              <button
                className="google-auth-btn"
                onClick={signInWithGoogle}
                type="button"
              >
                <svg width="20" height="20" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
                </svg>
                <span>Continue with Google</span>
              </button>
            )}

            <div className="auth-divider">
              <span>OR USE 8-DIGIT EMAIL OTP</span>
            </div>

            <form onSubmit={handleSendOtp} className="auth-form">
              <label>Email Address</label>
              <div className="input-group">
                <Mail size={18} className="input-icon" />
                <input
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <button className="submit-btn primary" disabled={loading} type="submit">
                {loading ? 'Sending 8-digit code...' : 'Send 8-Digit Verification Code'}
                <ArrowRight size={16} />
              </button>
            </form>

            <div style={{ textAlign: 'center', marginTop: '12px' }}>
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setError(null);
                  setStep('password');
                }}
              >
                Have a password? Sign in with Email &amp; Password
              </button>
            </div>
          </div>
        )}

        {step === 'password' && (
          <form onSubmit={handlePasswordLogin} className="auth-form">
            <label>Email Address</label>
            <div className="input-group">
              <Mail size={18} className="input-icon" />
              <input
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                autoFocus
                required
              />
            </div>

            <label style={{ marginTop: '12px' }}>Password</label>
            <div className="input-group">
              <Lock size={18} className="input-icon" />
              <input
                type="password"
                placeholder="Enter your password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </div>

            <button className="submit-btn primary" disabled={loading} type="submit" style={{ marginTop: '14px' }}>
              {loading ? 'Signing in...' : 'Sign In'}
              <ArrowRight size={16} />
            </button>

            <div className="auth-footer-links" style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setError(null);
                  setPassword('');
                  setStep('email');
                }}
              >
                ← Back to Google / Email OTP
              </button>
            </div>
          </form>
        )}

        {step === 'otp' && (
          <form onSubmit={handleVerifyOtp} className="auth-form">
            <label className="otp-label-centered">Enter 8-Digit Verification Code</label>

            {/* 8-Digit OTP Boxes Row */}
            <div className="otp-boxes-row" onPaste={handleOtpPaste}>
              {otpDigits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={el => { inputRefs.current[idx] = el; }}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  className={'otp-box-slot ' + (digit ? 'filled' : '')}
                  value={digit}
                  onChange={e => handleOtpChange(idx, e.target.value)}
                  onKeyDown={e => handleOtpKeyDown(idx, e)}
                  autoComplete="one-time-code"
                />
              ))}
            </div>

            <button
              className="submit-btn primary"
              disabled={loading || otpDigits.join('').trim().length < 8}
              type="submit"
            >
              {loading ? 'Verifying 8-digit code...' : 'Verify & Continue'}
              <CheckCircle2 size={16} />
            </button>

            {/* Resend and Change Email options */}
            <div className="otp-actions-bottom">
              <button
                type="button"
                className="resend-otp-btn"
                onClick={handleResend}
                disabled={resendTimer > 0 || loading}
              >
                <RotateCcw size={14} />
                <span>{resendTimer > 0 ? `Resend Code in ${resendTimer}s` : 'Resend Code'}</span>
              </button>

              <button
                className="text-link-btn"
                type="button"
                onClick={() => {
                  setStep('email');
                  setOtpDigits(Array(8).fill(''));
                  setError(null);
                }}
              >
                Change email address
              </button>
            </div>
          </form>
        )}

        {step === 'profile' && (
          <form onSubmit={handleSaveProfile} className="auth-form">
            <label>Full Name</label>
            <input
              type="text"
              placeholder="e.g. Anand Kumar"
              value={name}
              onChange={e => setName(e.target.value)}
              required
            />

            <label>Mobile Number (10 digits)</label>
            <input
              type="tel"
              maxLength={10}
              placeholder="9876543210"
              value={phone}
              onChange={e => setPhone(e.target.value.replace(/\D/g, ''))}
              required
            />

            <button className="submit-btn primary" disabled={loading} type="submit">
              {loading ? 'Saving Profile...' : 'Finish Setup'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
