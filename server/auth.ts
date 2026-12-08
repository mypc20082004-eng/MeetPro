import {
  createOrUpdateUserFromAuth,
  getUserById,
  supabaseAdmin,
  supabasePublicKey,
  supabasePublicUrl,
  verifySessionToken,
} from './store.ts';
import type { UserProfile } from './types.ts';

export type AuthVerificationErrorCode =
  | 'missing_session'
  | 'invalid_session'
  | 'oauth_error'
  | 'account_suspended'
  | 'network_error'
  | 'config_error';

export type TokenResolutionResult =
  | { ok: true; user: UserProfile }
  | { ok: false; status: number; code: AuthVerificationErrorCode; message: string };

interface VerifiedSupabaseUserPayload {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
  identities?: Array<{ identity_data?: Record<string, unknown> }>;
}

async function verifyViaSupabasePublicUserEndpoint(
  token: string
): Promise<{ user?: VerifiedSupabaseUserPayload; errorCode?: AuthVerificationErrorCode; errorMessage?: string }> {
  if (!supabasePublicUrl || !supabasePublicKey) {
    return {
      errorCode: 'config_error',
      errorMessage: 'Supabase URL or publishable key is not configured on the server.',
    };
  }

  try {
    const res = await fetch(`${supabasePublicUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabasePublicKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (res.ok) {
      const payload = (await res.json()) as VerifiedSupabaseUserPayload;
      return { user: payload };
    }

    const errJson = (await res.json().catch(() => ({}))) as {
      msg?: string;
      message?: string;
      error_description?: string;
      error_code?: string;
    };
    const msg = errJson.msg || errJson.message || errJson.error_description || `HTTP ${res.status}`;
    const lower = msg.toLowerCase();

    if (lower.includes('invalid api key')) {
      return {
        errorCode: 'config_error',
        errorMessage: 'Server Supabase API key rejected by Supabase Auth.',
      };
    }

    return {
      errorCode: 'invalid_session',
      errorMessage: `Supabase session could not be verified (${msg}). Please sign in again.`,
    };
  } catch (err) {
    return {
      errorCode: 'network_error',
      errorMessage:
        err instanceof Error
          ? `Network error contacting Supabase Auth: ${err.message}`
          : 'Network error contacting Supabase Auth.',
    };
  }
}

export async function resolveUserFromTokenDetailed(token: string): Promise<TokenResolutionResult> {
  if (!token || !token.trim()) {
    return {
      ok: false,
      status: 401,
      code: 'missing_session',
      message: 'Authentication session is missing. Please sign in to continue.',
    };
  }

  // 1. Try local HMAC session token
  const localClaims = verifySessionToken(token);
  if (localClaims) {
    const existing = getUserById(localClaims.sub);
    if (!existing) {
      return {
        ok: false,
        status: 401,
        code: 'invalid_session',
        message: 'Session expired or user record not found. Please sign in again.',
      };
    }
    if (existing.isSuspended) {
      return {
        ok: false,
        status: 403,
        code: 'account_suspended',
        message: 'Your account has been suspended by a workspace administrator.',
      };
    }
    return { ok: true, user: existing };
  }

  // 2. Verify Supabase JWT (admin client first, then public /auth/v1/user fallback if admin key fails)
  let verifiedUser: VerifiedSupabaseUserPayload | undefined;
  let adminFailureMessage: string | undefined;
  let shouldTryPublicFallback = !supabaseAdmin;

  if (supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      if (!error && data.user) {
        verifiedUser = data.user as VerifiedSupabaseUserPayload;
      } else if (error) {
        adminFailureMessage = error.message;
        const lower = error.message.toLowerCase();
        // Only skip public fallback if Supabase explicitly rejected the user's JWT itself
        const isExplicitJwtRejection =
          lower.includes('invalid jwt') ||
          lower.includes('bad_jwt') ||
          lower.includes('token is expired') ||
          lower.includes('session_not_found');
        if (!isExplicitJwtRejection) {
          shouldTryPublicFallback = true;
        }
      }
    } catch (err) {
      adminFailureMessage = err instanceof Error ? err.message : 'Supabase admin lookup failed.';
      shouldTryPublicFallback = true;
    }
  }

  if (!verifiedUser && shouldTryPublicFallback) {
    const fallback = await verifyViaSupabasePublicUserEndpoint(token);
    if (fallback.user) {
      verifiedUser = fallback.user;
    } else if (fallback.errorCode) {
      const status =
        fallback.errorCode === 'network_error'
          ? 503
          : fallback.errorCode === 'config_error'
            ? 500
            : 401;
      return {
        ok: false,
        status,
        code: fallback.errorCode,
        message: fallback.errorMessage || 'Unable to verify Supabase session.',
      };
    }
  }

  if (!verifiedUser) {
    const msg = adminFailureMessage || 'Invalid or expired Supabase session.';
    const lower = msg.toLowerCase();
    const isNetwork =
      lower.includes('fetch') || lower.includes('network') || lower.includes('econn') || lower.includes('timeout');
    return {
      ok: false,
      status: isNetwork ? 503 : 401,
      code: isNetwork ? 'network_error' : 'invalid_session',
      message: isNetwork
        ? 'Network error while verifying Supabase session. Please try again.'
        : `Session verification failed (${msg}). Please sign in again.`,
    };
  }

  const email =
    verifiedUser.email ||
    (verifiedUser.user_metadata?.email as string | undefined) ||
    (verifiedUser.identities?.[0]?.identity_data?.email as string | undefined);

  if (!email) {
    return {
      ok: false,
      status: 401,
      code: 'oauth_error',
      message: 'Google OAuth account did not include an email address. Ensure email scope is enabled.',
    };
  }

  const provider = verifiedUser.app_metadata?.provider;
  const user = await createOrUpdateUserFromAuth({
    id: verifiedUser.id,
    email,
    fullName:
      (verifiedUser.user_metadata?.full_name as string) ||
      (verifiedUser.user_metadata?.name as string) ||
      email.split('@')[0],
    avatarUrl:
      (verifiedUser.user_metadata?.avatar_url as string | undefined) ||
      (verifiedUser.user_metadata?.picture as string | undefined),
    authProvider: provider === 'google' ? 'gmail' : 'email',
    emailVerified: Boolean(verifiedUser.email_confirmed_at || provider === 'google'),
  });

  if (user.isSuspended) {
    return {
      ok: false,
      status: 403,
      code: 'account_suspended',
      message: 'This account has been suspended by an administrator.',
    };
  }

  return { ok: true, user };
}

export async function resolveUserFromToken(token: string): Promise<UserProfile | null> {
  const result = await resolveUserFromTokenDetailed(token);
  return result.ok ? result.user : null;
}
