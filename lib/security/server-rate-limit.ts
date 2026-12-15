import {
  checkGoogleApiRateLimit,
  type GoogleApiRateLimitBucket,
  type RateLimitDecision,
  type RateLimitRpcResponse,
} from "./rate-limit.ts";

export interface SupabaseRpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<RateLimitRpcResponse>;
}

/**
 * Enforces per-user Google API rate limits backed by Supabase Postgres.
 */
export async function enforceGoogleApiRateLimit(
  supabase: SupabaseRpcClient,
  bucket: GoogleApiRateLimitBucket
): Promise<RateLimitDecision> {
  return checkGoogleApiRateLimit(bucket, {
    consumeRateLimitRpc: async (params) =>
      supabase.rpc("consume_rate_limit", { p_bucket: params.p_bucket }),
    logError: (message, details) => console.error(message, details),
  });
}
