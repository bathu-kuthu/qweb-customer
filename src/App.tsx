import { Suspense, lazy } from 'react';
import { Zap } from 'lucide-react';
import { LanguageProvider } from './context/LanguageContext';
import { AuthProvider } from './context/AuthContext';
import { AuthGuard } from './components/Auth/AuthGuard';
import { ErrorBoundary } from './components/Common/ErrorBoundary';

const AuthenticatedApp = lazy(() => import('./AuthenticatedApp'));

function AuthenticatedShellFallback() {
  return (
    <div className="app-auth-splash" role="status" aria-live="polite" aria-label="Loading Quickora">
      <div className="app-auth-splash-card">
        <div className="auth-brand-badge">
          <Zap size={16} aria-hidden="true" />
          <span>Quickora</span>
        </div>
        <div className="app-auth-spinner" aria-hidden="true" />
        <p>Preparing your Quickora home...</p>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary fallbackTitle="Quickora Application">
      <AuthProvider>
        <LanguageProvider>
          <AuthGuard>
            <Suspense fallback={<AuthenticatedShellFallback />}>
              <AuthenticatedApp />
            </Suspense>
          </AuthGuard>
        </LanguageProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
