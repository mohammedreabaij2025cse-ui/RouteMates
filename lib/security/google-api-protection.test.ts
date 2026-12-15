import assert from "node:assert/strict";
import test from "node:test";
import { handlePlacesAutocompleteRequest } from "../places/autocomplete-handler.ts";
import { createGoogleRoutesProvider } from "../routing/google-routes-provider.ts";
import {
  checkGoogleApiRateLimit,
  GOOGLE_API_RATE_LIMITS,
} from "./rate-limit.ts";
import { runWithSafeDataCache } from "./safe-cache.ts";

function makeAutocompleteRequest(body: unknown) {
  return new Request("https://routemates.app/api/places/autocomplete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("allows valid authenticated verified REC student within rate limit", async () => {
  let providerCalls = 0;
  let rateLimitCalls = 0;

  const response = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest({
      input: "Koyambedu, Chennai",
      sessionToken: "session-123",
    }),
    {
      getAuthenticatedUser: async () => ({
        user: {
          id: "student-1",
          email: "student@rajalakshmi.edu.in",
          email_confirmed_at: "2026-12-10T00:00:00.000Z",
        },
        error: null,
      }),
      checkRateLimit: async () => {
        rateLimitCalls += 1;
        return { allowed: true, remaining: 29 };
      },
      autocomplete: async () => {
        providerCalls += 1;
        return [
          {
            placeId: "place-koyambedu",
            mainText: "Koyambedu",
            secondaryText: "Chennai, Tamil Nadu",
          },
        ];
      },
    }
  );

  assert.equal(response.status, 200);
  assert.equal(rateLimitCalls, 1);
  assert.equal(providerCalls, 1);
  const payload = (await response.json()) as { suggestions: unknown[] };
  assert.equal(payload.suggestions.length, 1);
});

test("rejects unauthenticated and unverified requests before consuming rate-limit or Google API quota", async () => {
  let rateLimitCalls = 0;
  let providerCalls = 0;

  const unauthenticated = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest({ input: "Porur", sessionToken: "tok" }),
    {
      getAuthenticatedUser: async () => ({ user: null, error: null }),
      checkRateLimit: async () => {
        rateLimitCalls += 1;
        return { allowed: true, remaining: 29 };
      },
      autocomplete: async () => {
        providerCalls += 1;
        return [];
      },
    }
  );
  assert.equal(unauthenticated.status, 401);

  const unverifiedEmail = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest({ input: "Porur", sessionToken: "tok" }),
    {
      getAuthenticatedUser: async () => ({
        user: {
          id: "student-2",
          email: "student@gmail.com",
          email_confirmed_at: "2026-12-10T00:00:00.000Z",
        },
        error: null,
      }),
      checkRateLimit: async () => {
        rateLimitCalls += 1;
        return { allowed: true, remaining: 29 };
      },
      autocomplete: async () => {
        providerCalls += 1;
        return [];
      },
    }
  );
  assert.equal(unverifiedEmail.status, 403);

  const unconfirmedRec = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest({ input: "Porur", sessionToken: "tok" }),
    {
      getAuthenticatedUser: async () => ({
        user: {
          id: "student-3",
          email: "student@rajalakshmi.edu.in",
          email_confirmed_at: null,
        },
        error: null,
      }),
      checkRateLimit: async () => {
        rateLimitCalls += 1;
        return { allowed: true, remaining: 29 };
      },
      autocomplete: async () => {
        providerCalls += 1;
        return [];
      },
    }
  );
  assert.equal(unconfirmedRec.status, 403);
  assert.equal(rateLimitCalls, 0);
  assert.equal(providerCalls, 0);
});

test("rejects malformed or short autocomplete inputs before consuming rate-limit or Google API quota", async () => {
  let rateLimitCalls = 0;
  let providerCalls = 0;

  const malformed = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest("{bad-json"),
    {
      getAuthenticatedUser: async () => ({
        user: {
          id: "student-1",
          email: "student@rajalakshmi.edu.in",
          email_confirmed_at: "2026-12-10T00:00:00.000Z",
        },
        error: null,
      }),
      checkRateLimit: async () => {
        rateLimitCalls += 1;
        return { allowed: true, remaining: 29 };
      },
      autocomplete: async () => {
        providerCalls += 1;
        return [];
      },
    }
  );
  assert.equal(malformed.status, 400);

  const shortInput = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest({ input: "ab", sessionToken: "tok" }),
    {
      getAuthenticatedUser: async () => ({
        user: {
          id: "student-1",
          email: "student@rajalakshmi.edu.in",
          email_confirmed_at: "2026-12-10T00:00:00.000Z",
        },
        error: null,
      }),
      checkRateLimit: async () => {
        rateLimitCalls += 1;
        return { allowed: true, remaining: 29 };
      },
      autocomplete: async () => {
        providerCalls += 1;
        return [];
      },
    }
  );
  assert.equal(shortInput.status, 400);
  assert.equal(rateLimitCalls, 0);
  assert.equal(providerCalls, 0);
});

test("passes only p_bucket to consumeRateLimitRpc, enforces fixed per-bucket limits, and prevents concurrent/cross-user bypass", async () => {
  const fixedLimits = new Map<string, number>([
    ["places_autocomplete", 30],
    ["place_details", 20],
    ["routes_compute", 15],
  ]);
  const counts = new Map<string, number>();

  function createAtomicMockRpc(userId: string, verified = true) {
    return async (params: { p_bucket: string }) => {
      assert.deepEqual(Object.keys(params), ["p_bucket"]);
      if (!verified) {
        return {
          data: null,
          error: {
            code: "P0001",
            message: "Verified college student account required",
          },
        };
      }
      const max = fixedLimits.get(params.p_bucket);
      assert.ok(max !== undefined);
      const key = `${userId}:${params.p_bucket}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      if (next > max) {
        return {
          data: { allowed: false, remaining: 0, retry_after_seconds: 42 },
          error: null,
        };
      }
      return {
        data: {
          allowed: true,
          remaining: max - next,
          retry_after_seconds: 0,
        },
        error: null,
      };
    };
  }

  for (const bucket of [
    "places_autocomplete",
    "place_details",
    "routes_compute",
  ] as const) {
    const max = GOOGLE_API_RATE_LIMITS[bucket].maxRequests;
    const first = await checkGoogleApiRateLimit(bucket, {
      consumeRateLimitRpc: createAtomicMockRpc("user-a"),
    });
    assert.equal(first.allowed, true);
    if (first.allowed) {
      assert.equal(first.remaining, max - 1);
    }

    // Fire 2x max concurrent requests for user-a; total allowed including first must equal max.
    const concurrentResults = await Promise.all(
      Array.from({ length: max + 4 }, () =>
        checkGoogleApiRateLimit(bucket, {
          consumeRateLimitRpc: createAtomicMockRpc("user-a"),
        })
      )
    );
    const allowedCount =
      1 + concurrentResults.filter((result) => result.allowed).length;
    assert.equal(allowedCount, max);

    // A different user has an independent bucket.
    const otherUserResult = await checkGoogleApiRateLimit(bucket, {
      consumeRateLimitRpc: createAtomicMockRpc("user-b"),
    });
    assert.equal(otherUserResult.allowed, true);
  }

  // Unverified user rejected by RPC fails closed.
  const unverifiedRpcResult = await checkGoogleApiRateLimit("routes_compute", {
    consumeRateLimitRpc: createAtomicMockRpc("user-unverified", false),
  });
  assert.equal(unverifiedRpcResult.allowed, false);

  let providerCalls = 0;
  const throttledResponse = await handlePlacesAutocompleteRequest(
    makeAutocompleteRequest({
      input: "Koyambedu",
      sessionToken: "session-456",
    }),
    {
      getAuthenticatedUser: async () => ({
        user: {
          id: "student-1",
          email: "student@rajalakshmi.edu.in",
          email_confirmed_at: "2026-12-10T00:00:00.000Z",
        },
        error: null,
      }),
      checkRateLimit: async () => ({
        allowed: false,
        retryAfterSeconds: 30,
        message: GOOGLE_API_RATE_LIMITS.places_autocomplete.exceededMessage,
      }),
      autocomplete: async () => {
        providerCalls += 1;
        return [];
      },
    }
  );

  assert.equal(throttledResponse.status, 429);
  assert.equal(throttledResponse.headers.get("Retry-After"), "30");
  assert.equal(providerCalls, 0);
});

test("rejects invalid route coordinates before calling Google Routes API", async () => {
  let fetchCalls = 0;
  const provider = createGoogleRoutesProvider({
    apiKey: "test-key",
    fetchImpl: (async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
  });

  await assert.rejects(
    provider.calculateDrivingRoute({
      origin: {
        id: "origin",
        location: { latitude: 95, longitude: 80.0 },
      },
      destination: {
        id: "dest",
        location: { latitude: 13.0732, longitude: 80.1948 },
      },
      intermediateStops: [],
    }),
    /A valid origin, destination, and intermediate-stop list are required/i
  );

  assert.equal(fetchCalls, 0);
});

test("runWithSafeDataCache executes cleanly in Node test runtime when incrementalCache is absent", async () => {
  let calls = 0;
  const result = await runWithSafeDataCache(["test-key", "a"], 60, async () => {
    calls += 1;
    return { placeId: "place-1" };
  });

  assert.deepEqual(result, { placeId: "place-1" });
  assert.equal(calls, 1);
});
