import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

function normalizeSupabaseEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let value = raw.trim();
  // Strip accidental "KEY_NAME=" prefix if pasted from .env into a secret value
  const prefixed = value.match(/^(?:VITE_SUPABASE_[A-Z0-9_]+|SUPABASE_[A-Z0-9_]+)\s*=\s*(.+)$/);
  if (prefixed && prefixed[1]) {
    value = prefixed[1].trim();
  }
  // Strip matching surrounding quotes if present
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

const supabaseUrl = normalizeSupabaseEnvValue(
  import.meta.env.VITE_SUPABASE_URL as string | undefined
).replace(/\/+$/, '');
const supabasePublishableKey =
  normalizeSupabaseEnvValue(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
  normalizeSupabaseEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined);

export const isSupabaseClientConfigured = Boolean(supabaseUrl && supabasePublishableKey);

const globalScope = globalThis as typeof globalThis & {
  __meetproSupabaseClient?: SupabaseClient;
};

export const supabaseClient: SupabaseClient | null = isSupabaseClientConfigured
  ? (globalScope.__meetproSupabaseClient ??= createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    }))
  : null;

export function formatSupabaseAuthError(rawMessage: string, errorCode?: string | null): string {
  const normalized = rawMessage.trim();
  const code = errorCode?.trim();
  const lower = `${code || ''} ${normalized}`.toLowerCase();
  const prefix = code ? `[${code}] ` : '';

  // 1. Suspended account (explicit server 403 or Supabase user_banned)
  if (
    code === 'account_suspended' ||
    code === 'user_banned' ||
    lower.includes('suspended') ||
    lower.includes('banned')
  ) {
    return 'Account suspended: Your workspace administrator has suspended this account.';
  }

  // 2. Network error
  if (
    code === 'network_error' ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('network error') ||
    lower.includes('econn') ||
    lower.includes('timed out')
  ) {
    return 'Network error: Unable to reach the authentication service. Check your connection and try again.';
  }

  // 3. Invalid credentials
  if (
    code === 'invalid_credentials' ||
    lower.includes('invalid login credentials') ||
    lower.includes('invalid email or password')
  ) {
    return 'Invalid credentials: Incorrect email or password. Please verify and try again.';
  }

  // 4. Missing or expired session
  if (
    code === 'missing_session' ||
    code === 'invalid_session' ||
    lower.includes('auth session missing') ||
    lower.includes('missing supabase session') ||
    lower.includes('session_not_found')
  ) {
    return normalized || 'Missing session: No active authentication session was found. Please sign in again.';
  }

  // 5. OAuth callback & provider configuration failures
  if (
    lower.includes('unsupported provider') ||
    lower.includes('provider is not enabled')
  ) {
    return `${prefix}${normalized} — Enable the Google provider in Supabase Dashboard → Authentication → Providers → Google with your Google Client ID and Client Secret.`;
  }
  if (lower.includes('redirect_uri_mismatch') || lower.includes('redirect url')) {
    return `${prefix}${normalized} — Ensure ${window.location.origin} is added to Supabase Redirect URLs and https://exuruumvjigiaqptmzrk.supabase.co/auth/v1/callback is added to Google Cloud Authorized redirect URIs.`;
  }
  if (
    lower.includes('invalid_request') ||
    lower.includes('general_oauth_flow')
  ) {
    return `${prefix}${normalized || 'Invalid Google OAuth request (400).'} — Verify in Google Cloud Console that your OAuth Client is Type "Web application", Authorized redirect URI is https://exuruumvjigiaqptmzrk.supabase.co/auth/v1/callback, and Branding/OAuth Consent Screen (App name, Support email, Authorized domain supabase.co) is saved.`;
  }
  if (
    code === 'oauth_error' ||
    lower.includes('access_denied') ||
    lower.includes('bad_oauth_state') ||
    lower.includes('oauth')
  ) {
    return `OAuth callback failed ${prefix}${normalized || 'Google sign-in could not be completed.'}`;
  }

  return `${prefix}${normalized || 'Authentication failed. Please try again.'}`;
}

export async function signInWithGoogleSupabase(): Promise<{ error?: string }> {
  if (!supabaseClient) {
    return {
      error:
        'Supabase client is not configured. Ensure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY) are set.',
    };
  }

  try {
    // Check provider enablement before full-page redirect so disabled-provider errors render in-app
    const settingsRes = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabasePublishableKey },
    }).catch(() => null);

    if (settingsRes?.ok) {
      const settings = (await settingsRes.json().catch(() => null)) as {
        external?: Record<string, boolean>;
      } | null;
      if (settings?.external && settings.external.google === false) {
        return {
          error:
            'Google OAuth provider is not enabled in Supabase Auth. Open Supabase Dashboard → Authentication → Providers → Google, enable it, and add your Google Client ID and Client Secret.',
        };
      }
    }

    const { error } = await supabaseClient.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) return { error: formatSupabaseAuthError(error.message) };
    return {};
  } catch (err) {
    return {
      error: formatSupabaseAuthError(
        err instanceof Error ? err.message : 'Unable to start Google sign-in.'
      ),
    };
  }
}

export async function signUpWithEmailSupabase(params: {
  email: string;
  password: string;
  fullName: string;
  jobTitle?: string;
}): Promise<{ needsVerification: boolean; accessToken?: string; error?: string }> {
  if (!supabaseClient) {
    return { needsVerification: false, error: 'Supabase not configured' };
  }
  const { data, error } = await supabaseClient.auth.signUp({
    email: params.email,
    password: params.password,
    options: {
      emailRedirectTo: window.location.origin,
      data: {
        full_name: params.fullName,
        job_title: params.jobTitle || 'Team Member',
      },
    },
  });
  if (error) return { needsVerification: false, error: error.message };
  return {
    needsVerification: !data.session,
    accessToken: data.session?.access_token,
  };
}

export async function signInWithEmailSupabase(params: {
  email: string;
  password: string;
}): Promise<{ accessToken?: string; error?: string }> {
  if (!supabaseClient) {
    return { error: 'Supabase not configured' };
  }
  const { data, error } = await supabaseClient.auth.signInWithPassword({
    email: params.email,
    password: params.password,
  });
  if (error) return { error: error.message };
  return { accessToken: data.session?.access_token };
}

export async function sendPasswordResetSupabase(email: string): Promise<{ error?: string }> {
  if (!supabaseClient) {
    return { error: 'Supabase not configured' };
  }
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/?auth=recovery`,
  });
  if (error) return { error: error.message };
  return {};
}

export async function updatePasswordSupabase(newPassword: string): Promise<{ error?: string }> {
  if (!supabaseClient) {
    return { error: 'Supabase not configured' };
  }
  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) return { error: error.message };
  return {};
}

export async function resendVerificationSupabase(email: string): Promise<{ error?: string }> {
  if (!supabaseClient) {
    return { error: 'Supabase not configured' };
  }
  const { error } = await supabaseClient.auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: window.location.origin },
  });
  if (error) return { error: error.message };
  return {};
}

export function subscribeMeetingRealtime(
  meetingCode: string,
  onDbEvent: (table: string, payload: Record<string, unknown>) => void
): () => void {
  if (!supabaseClient) return () => undefined;
  const channel: RealtimeChannel = supabaseClient
    .channel(`meetpro-room:${meetingCode}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'meeting_messages',
        filter: `meeting_code=eq.${meetingCode}`,
      },
      (payload) => onDbEvent('meeting_messages', payload.new as Record<string, unknown>)
    )
    .subscribe();

  return () => {
    void supabaseClient.removeChannel(channel);
  };
}
