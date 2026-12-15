export type GoogleApiRateLimitBucket =
  | "places_autocomplete"
  | "place_details"
  | "routes_compute";

export interface RateLimitRule {
  maxRequests: number;
  windowSeconds: number;
  exceededMessage: string;
}

export const GOOGLE_API_RATE_LIMITS: Record<
  GoogleApiRateLimitBucket,
  RateLimitRule
> = {
  places_autocomplete: {
    maxRequests: 30,
    windowSeconds: 60,
    exceededMessage:
      "Too many location searches in a short time. Please wait a moment and try again.",
  },
  place_details: {
    maxRequests: 20,
    windowSeconds: 60,
    exceededMessage:
      "Too many location verifications in a short time. Please wait a moment and try again.",
  },
  routes_compute: {
    maxRequests: 15,
    windowSeconds: 60,
    exceededMessage:
      "Too many route calculations in a short time. Please wait a moment and try again.",
  },
};

export interface RateLimitRpcResponse {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

export interface RateLimitCheckDeps {
  consumeRateLimitRpc: (params: {
    p_bucket: GoogleApiRateLimitBucket;
  }) => Promise<RateLimitRpcResponse>;
  logError?: (message: string, details?: unknown) => void;
}

export type RateLimitDecision =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Consumes one unit of per-user rate-limit quota in Supabase Postgres.
 * Rate limits are enforced internally by the database RPC; callers pass only p_bucket.
 * Fails open only if the rate-limit RPC is not yet deployed so existing flows
 * keep working until the migration is applied, while logging the missing RPC.
 */
export async function checkGoogleApiRateLimit(
  bucket: GoogleApiRateLimitBucket,
  deps: RateLimitCheckDeps
): Promise<RateLimitDecision> {
  const rule = GOOGLE_API_RATE_LIMITS[bucket];
  const { data, error } = await deps.consumeRateLimitRpc({
    p_bucket: bucket,
  });

  if (error) {
    const errorCode = error.code ?? "";
    const errorMessage = error.message ?? "";
    if (
      errorCode === "PGRST202" ||
      errorCode === "42883" ||
      /consume_rate_limit/i.test(errorMessage)
    ) {
      deps.logError?.(
        "Google API rate-limit RPC is not deployed yet; skipping enforcement:",
        { bucket, code: errorCode }
      );
      return { allowed: true, remaining: rule.maxRequests };
    }

    deps.logError?.("Failed to check Google API rate limit:", {
      bucket,
      code: errorCode,
      message: errorMessage,
    });
    return {
      allowed: false,
      retryAfterSeconds: 10,
      message: "Unable to verify request rate limit. Please try again shortly.",
    };
  }

  if (isRecord(data) && data.allowed === false) {
    const retryAfter =
      typeof data.retry_after_seconds === "number" &&
      Number.isFinite(data.retry_after_seconds) &&
      data.retry_after_seconds > 0
        ? Math.ceil(data.retry_after_seconds)
        : rule.windowSeconds;

    return {
      allowed: false,
      retryAfterSeconds: retryAfter,
      message: rule.exceededMessage,
    };
  }

  const remaining =
    isRecord(data) && typeof data.remaining === "number"
      ? data.remaining
      : rule.maxRequests;

  return { allowed: true, remaining };
}
