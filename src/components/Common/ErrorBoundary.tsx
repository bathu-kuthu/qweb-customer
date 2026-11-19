import React, { Component, ErrorInfo, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    if (import.meta.env.DEV) {
      console.error('[Quickora ErrorBoundary caught error]:', error, errorInfo);
    }
    this.setState({ errorInfo });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (this.props.onReset) {
      this.props.onReset();
    } else {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      const { error } = this.state;
      const title = this.props.fallbackTitle || 'Something went wrong';

      return (
        <div style={{
          minHeight: '60vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          textAlign: 'center',
          fontFamily: "'Satoshi', system-ui, sans-serif",
          backgroundColor: '#F8FAFC',
          color: '#0F172A',
        }}>
          <div style={{
            maxWidth: '520px',
            width: '100%',
            background: '#FFFFFF',
            borderRadius: '20px',
            padding: '32px 24px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.06)',
            border: '1px solid #E2E8F0',
          }}>
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '16px',
              background: '#FDF2F8',
              color: '#9E00B5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              fontSize: '28px',
            }}>
              ⚠️
            </div>

            <h2 style={{
              fontSize: '20px',
              fontWeight: 800,
              color: '#0F172A',
              marginBottom: '8px',
            }}>
              {title}
            </h2>

            <p style={{
              fontSize: '14px',
              color: '#64748B',
              lineHeight: 1.5,
              marginBottom: '20px',
            }}>
              {import.meta.env.DEV && error?.message
                ? error.message
                : 'An unexpected rendering error occurred. Please reload or try again.'}
            </p>

            {import.meta.env.DEV && error?.stack && (
              <details style={{
                textAlign: 'left',
                background: '#F1F5F9',
                padding: '10px 12px',
                borderRadius: '8px',
                fontSize: '11px',
                color: '#475569',
                marginBottom: '20px',
                overflowX: 'auto',
                maxHeight: '140px',
              }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#9E00B5' }}>
                  Technical Details (Dev Only)
                </summary>
                <pre style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>
                  {error.stack}
                </pre>
              </details>
            )}

            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={this.handleReset}
                style={{
                  background: 'linear-gradient(135deg, #9E00B5 0%, #7C008E 100%)',
                  color: '#FFFFFF',
                  border: 'none',
                  padding: '12px 24px',
                  borderRadius: '12px',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: '0 4px 14px rgba(158, 0, 181, 0.3)',
                }}
              >
                Reload / Try Again
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

