export interface AppConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  googleWebClientId: string;
  olaApiKey: string;
  enableWhatsAppLogin: boolean;
  enable4DigitEmailOtp: boolean;
  supabaseOtpLength: number;
  enableAiEdgeFunction: boolean;
}

export interface InvalidConfigVariable {
  name: string;
  reason: string;
}

export interface ConfigValidationResult {
  ok: boolean;
  missingVariables: string[];
  invalidVariables: InvalidConfigVariable[];
  warnings: string[];
  config: AppConfig | null;
}

export class AppConfigError extends Error {
  readonly missingVariables: string[];
  readonly invalidVariables: InvalidConfigVariable[];

  constructor(
    message: string,
    missingVariables: string[] = [],
    invalidVariables: InvalidConfigVariable[] = []
  ) {
    super(message);
    this.name = 'AppConfigError';
    this.missingVariables = missingVariables;
    this.invalidVariables = invalidVariables;
  }
}

const PLACEHOLDER_FRAGMENTS = [
  'your-project.supabase.co',
  'your-supabase-anon-key',
  'your-google-oauth-web-client-id',
  'your-ola-api-key',
  'changeme',
  'replace-me',
  'example.com',
];

function readEnvString(primaryKey: string, fallbackKey?: string): string {
  const env = import.meta.env as Record<string, unknown>;
  const primary = typeof env[primaryKey] === 'string' ? env[primaryKey].trim() : '';
  if (primary) return primary;
  if (fallbackKey) {
    const fallback = typeof env[fallbackKey] === 'string' ? env[fallbackKey].trim() : '';
    if (fallback) return fallback;
  }
  return '';
}

function isPlaceholderValue(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return PLACEHOLDER_FRAGMENTS.some((fragment) => lower.includes(fragment));
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractJwtRole(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    if (typeof atob !== 'function') return null;
    const decoded = atob(padded);
    const payload = JSON.parse(decoded) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

let cachedValidation: ConfigValidationResult | null = null;

/**
 * Validates and caches runtime frontend configuration compiled from Vite environment variables.
 * Never exposes secret values in errors or diagnostics—only variable names and safe validation reasons.
 */
export function validateAppConfig(forceRevalidate = false): ConfigValidationResult {
  if (cachedValidation && !forceRevalidate) {
    return cachedValidation;
  }

  const missingVariables: string[] = [];
  const invalidVariables: InvalidConfigVariable[] = [];
  const warnings: string[] = [];

  const supabaseUrl = readEnvString('VITE_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_URL');
  const supabaseAnonKey = readEnvString('VITE_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_SUPABASE_ANON_KEY');
  const rawGoogleClientId = readEnvString('VITE_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID');
  const rawOlaApiKey = readEnvString('VITE_OLA_API_KEY', 'EXPO_PUBLIC_OLA_API_KEY');

  if (!supabaseUrl) {
    missingVariables.push('VITE_SUPABASE_URL (or EXPO_PUBLIC_SUPABASE_URL)');
  } else if (isPlaceholderValue(supabaseUrl)) {
    invalidVariables.push({
      name: 'VITE_SUPABASE_URL',
      reason: 'Contains an unreplaced placeholder URL instead of your Supabase project URL.',
    });
  } else if (!isValidHttpUrl(supabaseUrl)) {
    invalidVariables.push({
      name: 'VITE_SUPABASE_URL',
      reason: 'Must be a valid http:// or https:// URL.',
    });
  }

  if (!supabaseAnonKey) {
    missingVariables.push('VITE_SUPABASE_ANON_KEY (or EXPO_PUBLIC_SUPABASE_ANON_KEY)');
  } else if (isPlaceholderValue(supabaseAnonKey)) {
    invalidVariables.push({
      name: 'VITE_SUPABASE_ANON_KEY',
      reason: 'Contains an unreplaced placeholder key instead of your Supabase anon/publishable key.',
    });
  } else if (extractJwtRole(supabaseAnonKey) === 'service_role') {
    invalidVariables.push({
      name: 'VITE_SUPABASE_ANON_KEY',
      reason: 'Forbidden service_role key detected in frontend configuration. Use the public anon/publishable key only.',
    });
  }

  const googleWebClientId = isPlaceholderValue(rawGoogleClientId) ? '' : rawGoogleClientId;
  if (!googleWebClientId) {
    warnings.push('VITE_GOOGLE_WEB_CLIENT_ID is not set; Google One Tap will fall back to standard OAuth/email sign-in.');
  }

  const olaApiKey = isPlaceholderValue(rawOlaApiKey) ? '' : rawOlaApiKey;
  if (!olaApiKey) {
    warnings.push('VITE_OLA_API_KEY is not set; location search will use OpenStreetMap fallback.');
  }

  const rawOtpLen = Number(readEnvString('VITE_SUPABASE_OTP_LENGTH') || '6');
  const supabaseOtpLength = rawOtpLen >= 6 && rawOtpLen <= 8 ? rawOtpLen : 6;

  const ok = missingVariables.length === 0 && invalidVariables.length === 0;
  const config: AppConfig | null = ok
    ? {
        supabaseUrl,
        supabaseAnonKey,
        googleWebClientId,
        olaApiKey,
        enableWhatsAppLogin: readEnvString('VITE_ENABLE_WHATSAPP_LOGIN') === 'true',
        enable4DigitEmailOtp: readEnvString('VITE_ENABLE_4DIGIT_EMAIL_OTP') === 'true',
        supabaseOtpLength,
        enableAiEdgeFunction: readEnvString('VITE_ENABLE_AI_EDGE_FUNCTION') === 'true',
      }
    : null;

  cachedValidation = {
    ok,
    missingVariables,
    invalidVariables,
    warnings,
    config,
  };

  return cachedValidation;
}

/**
 * Returns the validated application config or throws an AppConfigError naming the missing/invalid variables.
 */
export function getAppConfig(): AppConfig {
  const result = validateAppConfig();
  if (!result.ok || !result.config) {
    const parts: string[] = [];
    if (result.missingVariables.length > 0) {
      parts.push(`Missing: ${result.missingVariables.join(', ')}`);
    }
    if (result.invalidVariables.length > 0) {
      parts.push(`Invalid: ${result.invalidVariables.map((v) => `${v.name} (${v.reason})`).join('; ')}`);
    }
    throw new AppConfigError(
      `Quickora configuration failed. ${parts.join(' | ')}`,
      result.missingVariables,
      result.invalidVariables
    );
  }
  return result.config;
}
