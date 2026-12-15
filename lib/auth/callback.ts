export const CANONICAL_AUTH_CALLBACK_PATH = "/callback";

const DEFAULT_SIGNUP_REDIRECT = "/login";
const RECOVERY_REDIRECT = "/reset-password";
const RECOVERY_ERROR_REDIRECT = "/reset-password?error=invalid_or_expired";
const SIGNUP_ERROR_REDIRECT = "/login?error=verification_failed";

const ALLOWED_STANDARD_NEXT_PATHS = new Set(["/login", "/dashboard"]);
const ALLOWED_ALL_NEXT_PATHS = new Set([
  "/login",
  "/dashboard",
  "/reset-password",
]);

const SUPPORTED_OTP_TYPES = new Set([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
] as const);

export type SupportedOtpType =
  | "signup"
  | "invite"
  | "magiclink"
  | "recovery"
  | "email_change"
  | "email";

export interface AuthCallbackClient {
  exchangeCodeForSession(code: string): Promise<{ error: unknown | null }>;
  verifyOtp(params: {
    token_hash: string;
    type: SupportedOtpType;
  }): Promise<{ error: unknown | null }>;
}

/**
 * Resolves a callback `next` query parameter against an explicit internal-route allowlist.
 * Rejects external URLs, protocol-relative URLs, backslashes, and unapproved routes.
 */
export function resolveSafeCallbackRedirectPath(
  nextParam: string | null | undefined,
  options?: { allowRecovery?: boolean }
): string {
  if (!nextParam) {
    return DEFAULT_SIGNUP_REDIRECT;
  }

  const trimmed = nextParam.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.includes("\r") ||
    trimmed.includes("\n")
  ) {
    return DEFAULT_SIGNUP_REDIRECT;
  }

  const allowedSet = options?.allowRecovery
    ? ALLOWED_ALL_NEXT_PATHS
    : ALLOWED_STANDARD_NEXT_PATHS;

  return allowedSet.has(trimmed) ? trimmed : DEFAULT_SIGNUP_REDIRECT;
}

function isSupportedOtpType(value: string): value is SupportedOtpType {
  return (SUPPORTED_OTP_TYPES as Set<string>).has(value);
}

export interface AuthCallbackResolution {
  redirectPath: string;
  failureReason?: string;
}

/**
 * Processes an incoming Supabase auth callback URL (PKCE `code` or `token_hash` + `type`)
 * and returns a safe same-origin redirect path plus a non-secret failure reason if applicable.
 */
export async function resolveAuthCallbackResult(
  requestUrl: URL,
  authClient: AuthCallbackClient
): Promise<AuthCallbackResolution> {
  const { searchParams } = requestUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const typeParam = searchParams.get("type")?.trim().toLowerCase() ?? null;
  const nextParam = searchParams.get("next");
  const hasErrorParam =
    searchParams.has("error") || searchParams.has("error_code");

  const isRecoveryIntent =
    typeParam === "recovery" ||
    resolveSafeCallbackRedirectPath(nextParam, { allowRecovery: true }) ===
      RECOVERY_REDIRECT;

  if (hasErrorParam) {
    return {
      redirectPath: isRecoveryIntent
        ? RECOVERY_ERROR_REDIRECT
        : SIGNUP_ERROR_REDIRECT,
      failureReason: searchParams.get("error_code") ?? "provider_error",
    };
  }

  if (tokenHash && typeParam && isSupportedOtpType(typeParam)) {
    const { error } = await authClient.verifyOtp({
      token_hash: tokenHash,
      type: typeParam,
    });

    if (!error) {
      if (typeParam === "recovery") {
        return { redirectPath: RECOVERY_REDIRECT };
      }

      // Ordinary signup/email verification must never be redirected to /reset-password.
      return {
        redirectPath: resolveSafeCallbackRedirectPath(nextParam, {
          allowRecovery: false,
        }),
      };
    }

    return {
      redirectPath:
        typeParam === "recovery"
          ? RECOVERY_ERROR_REDIRECT
          : SIGNUP_ERROR_REDIRECT,
      failureReason: "verify_otp_failed",
    };
  }

  if (code) {
    const { error } = await authClient.exchangeCodeForSession(code);

    if (!error) {
      return {
        redirectPath: resolveSafeCallbackRedirectPath(nextParam, {
          allowRecovery: true,
        }),
      };
    }

    return {
      redirectPath: isRecoveryIntent
        ? RECOVERY_ERROR_REDIRECT
        : SIGNUP_ERROR_REDIRECT,
      failureReason: "exchange_code_failed",
    };
  }

  return {
    redirectPath: isRecoveryIntent
      ? RECOVERY_ERROR_REDIRECT
      : SIGNUP_ERROR_REDIRECT,
    failureReason: "missing_code_or_token_hash",
  };
}

/**
 * Processes an incoming Supabase auth callback URL (PKCE `code` or `token_hash` + `type`)
 * and returns a safe same-origin redirect path.
 */
export async function resolveAuthCallbackRedirect(
  requestUrl: URL,
  authClient: AuthCallbackClient
): Promise<string> {
  const result = await resolveAuthCallbackResult(requestUrl, authClient);
  return result.redirectPath;
}
