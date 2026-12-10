import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import {
  AppConfigError,
  type InvalidConfigVariable,
  validateAppConfig,
} from './config/appConfig';

interface DiagnosticViewProps {
  title: string;
  summary: string;
  missingVariables?: string[];
  invalidVariables?: InvalidConfigVariable[];
  runtimeDetail?: string;
  hint: string;
}

function StartupDiagnosticView({
  title,
  summary,
  missingVariables = [],
  invalidVariables = [],
  runtimeDetail,
  hint,
}: DiagnosticViewProps) {
  return (
    <div
      role="alert"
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
          maxWidth: '540px',
          width: '100%',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '16px',
          padding: '28px',
          textAlign: 'left',
          boxShadow: '0 8px 30px rgba(15, 23, 42, 0.06)',
        }}
      >
        <div
          style={{
            display: 'inline-block',
            fontSize: '12px',
            fontWeight: 700,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            color: '#991B1B',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '999px',
            padding: '4px 10px',
            marginBottom: '12px',
          }}
        >
          Startup Blocked
        </div>
        <h1 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 8px' }}>{title}</h1>
        <p style={{ fontSize: '14px', color: '#475569', margin: '0 0 16px', lineHeight: 1.55 }}>
          {summary}
        </p>

        {missingVariables.length > 0 && (
          <div
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              borderRadius: '10px',
              padding: '12px 14px',
              marginBottom: '12px',
            }}
          >
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#991B1B', marginBottom: '6px' }}>
              Missing environment variables:
            </div>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: '#7F1D1D' }}>
              {missingVariables.map((name) => (
                <li key={name} style={{ fontFamily: 'monospace', marginBottom: '2px' }}>
                  {name}
                </li>
              ))}
            </ul>
          </div>
        )}

        {invalidVariables.length > 0 && (
          <div
            style={{
              backgroundColor: '#FFFBEB',
              border: '1px solid #FDE68A',
              borderRadius: '10px',
              padding: '12px 14px',
              marginBottom: '12px',
            }}
          >
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#92400E', marginBottom: '6px' }}>
              Invalid environment variables:
            </div>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: '#78350F' }}>
              {invalidVariables.map((item) => (
                <li key={item.name} style={{ marginBottom: '4px' }}>
                  <code style={{ fontFamily: 'monospace', fontWeight: 700 }}>{item.name}</code>: {item.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        {runtimeDetail && (
          <div
            style={{
              backgroundColor: '#F1F5F9',
              border: '1px solid #CBD5E1',
              borderRadius: '10px',
              padding: '12px 14px',
              marginBottom: '12px',
              fontSize: '13px',
              fontFamily: 'monospace',
              color: '#334155',
              wordBreak: 'break-word',
            }}
          >
            {runtimeDetail}
          </div>
        )}

        <p style={{ fontSize: '13px', color: '#64748B', margin: 0, lineHeight: 1.5 }}>{hint}</p>
      </div>
    </div>
  );
}

const rootEl = document.getElementById('root');

if (rootEl) {
  const root = createRoot(rootEl);
  const validation = validateAppConfig();

  if (!validation.ok) {
    console.error('[Quickora Config Error] Application startup halted due to invalid/missing environment configuration.', {
      missingVariables: validation.missingVariables,
      invalidVariables: validation.invalidVariables,
    });

    root.render(
      <StartupDiagnosticView
        title="Quickora Configuration Error"
        summary="Quickora could not initialize because required build-time environment variables are missing or invalid."
        missingVariables={validation.missingVariables}
        invalidVariables={validation.invalidVariables}
        hint="Set the required VITE_* variables in your local .env file or hosting provider's build environment settings, then restart the dev server or rebuild and redeploy."
      />
    );
  } else {
    if (import.meta.env.DEV && validation.warnings.length > 0) {
      console.info('[Quickora Config]', validation.warnings.join(' '));
    }

    import('./App')
      .then(({ default: App }) => {
        root.render(
          <StrictMode>
            <App />
          </StrictMode>
        );
      })
      .catch((err: unknown) => {
        console.error('[Quickora Startup Error] Failed to initialize application bundle:', err);

        if (err instanceof AppConfigError) {
          root.render(
            <StartupDiagnosticView
              title="Quickora Configuration Error"
              summary="Quickora could not initialize because required environment configuration failed validation."
              missingVariables={err.missingVariables}
              invalidVariables={err.invalidVariables}
              hint="Verify your VITE_* build environment variables and redeploy."
            />
          );
          return;
        }

        const safeMessage =
          err instanceof Error ? `${err.name}: ${err.message}` : 'Unexpected module initialization failure.';

        root.render(
          <StartupDiagnosticView
            title="Unable to Load Quickora"
            summary="Configuration passed validation, but an application module failed to load or initialize."
            runtimeDetail={safeMessage}
            hint="If this occurred right after a deployment, ensure your host serves fresh index.html without aggressive caching and check browser console logs for details."
          />
        );
      });
  }
}
