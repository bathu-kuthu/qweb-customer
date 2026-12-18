import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import './index.css';

const rootEl = document.getElementById('root');

if (rootEl) {
  const root = createRoot(rootEl);

  import('./App')
    .then(({ default: App }) => {
      root.render(
        <StrictMode>
          <QueryClientProvider client={queryClient}>
            <App />
          </QueryClientProvider>
        </StrictMode>
      );

      // Register lightweight zero-egress asset/image cache Service Worker in production builds
      if (import.meta.env.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
        window.addEventListener('load', () => {
          navigator.serviceWorker.register('/sw.js').catch(() => {
            // Non-blocking: SW registration is optional enhancement
          });
        });
      }
    })
    .catch((err) => {
      if (import.meta.env.DEV) {
        console.error('[Quickora Startup Error]', err);
      }
      root.render(
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            fontFamily: "'Satoshi', system-ui, -apple-system, sans-serif",
            backgroundColor: '#F8FAFC',
            color: '#0F172A',
          }}
        >
          <div
            style={{
              maxWidth: '440px',
              width: '100%',
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '16px',
              padding: '28px',
              textAlign: 'center',
              boxShadow: '0 8px 30px rgba(15, 23, 42, 0.06)',
            }}
          >
            <h1 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 8px' }}>
              Unable to load Quickora
            </h1>
            <p style={{ fontSize: '14px', color: '#475569', margin: '0 0 20px', lineHeight: 1.5 }}>
              Application configuration could not be initialized. Please refresh, or verify deployment environment variables if you manage this site.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '10px 20px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    });
}
