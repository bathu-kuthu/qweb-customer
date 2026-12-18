import React, { useEffect } from 'react';

interface AuthSuccessAnimationProps {
  userName?: string | null;
  durationMs?: number;
  onComplete?: () => void;
}

export const AuthSuccessAnimation: React.FC<AuthSuccessAnimationProps> = ({
  userName,
  durationMs = 500,
  onComplete,
}) => {
  useEffect(() => {
    if (!onComplete) return;
    const timer = window.setTimeout(onComplete, durationMs);
    return () => window.clearTimeout(timer);
  }, [durationMs, onComplete]);

  const firstName = userName?.trim().split(' ')[0];

  return (
    <div className="auth-success-stage" role="status" aria-live="polite" aria-label="Signed in successfully">
      <div className="auth-success-badge-wrap">
        <span className="auth-success-ripple auth-success-ripple--outer" aria-hidden="true" />
        <span className="auth-success-ripple auth-success-ripple--inner" aria-hidden="true" />
        <div className="auth-success-circle" aria-hidden="true">
          <svg
            className="auth-success-check-svg"
            viewBox="0 0 36 36"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              className="auth-success-check-path"
              d="M9.5 18.5L15.4 24.4L26.8 12.2"
              stroke="#FFFFFF"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>
      <h3 className="auth-success-title">
        {firstName ? `Welcome, ${firstName}` : 'Signed in'}
      </h3>
    </div>
  );
};

