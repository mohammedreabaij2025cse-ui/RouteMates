import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHostDetourReviewItems,
  canStartRideWithQuote,
  classifyFareAffordability,
  defaultFareDisplayTolerancePaise,
  formatSupabaseError,
  getFareDisplayTolerancePaise,
  isFareConsentRequired,
  mapFareRpcError,
  parseFareQuoteView,
  resolveCurrentQuoteRevision,
} from "./quote-view.ts";

test("requires explicit consent only when shared fare exceeds the estimate", () => {
  assert.equal(isFareConsentRequired(501, 500), true);
  assert.equal(isFareConsentRequired(500, 500), false);
  assert.equal(isFareConsentRequired(499, 500), false);
});

test("a missing or pending required consent blocks ride start", () => {
  assert.equal(canStartRideWithQuote(null), false);
  assert.equal(
    canStartRideWithQuote({
      bundleId: "bundle",
      fareRevision: 1,
      issuedAt: "2030-01-01T12:00:00.000Z",
      expiresAt: "2030-01-01T12:15:00.000Z",
      status: "stale",
      participants: [],
    }),
    false
  );

  const parsed = parseFareQuoteView({
    bundle_id: "bundle",
    fare_revision: 1,
    issued_at: "2030-01-01T12:00:00.000Z",
    expires_at: "2030-01-01T12:15:00.000Z",
    status: "current",
    participants: [
      {
        student_id: "passenger",
        role: "passenger",
        shared_fare_paise: 501,
        individual_estimate_paise: 500,
        consented: false,
      },
    ],
  });

  assert.ok(parsed);
  assert.equal(parsed.participants[0].consentRequired, true);
  assert.equal(canStartRideWithQuote(parsed), false);
  assert.equal(
    canStartRideWithQuote({
      ...parsed,
      participants: [{ ...parsed.participants[0], consented: true }],
    }),
    true
  );
});

test("extracts Supabase error fields without returning an empty object", () => {
  assert.deepEqual(
    formatSupabaseError({
      code: "PGRST202",
      message:
        "Could not find the function public.get_ride_fare_quote(p_ride_id) in the schema cache",
      details: "Searched for the function public.get_ride_fare_quote",
      hint: "Perhaps you meant to call another function",
    }),
    {
      code: "PGRST202",
      message:
        "Could not find the function public.get_ride_fare_quote(p_ride_id) in the schema cache",
      details: "Searched for the function public.get_ride_fare_quote",
      hint: "Perhaps you meant to call another function",
      name: null,
    }
  );

  const err = new Error("Network failure");
  assert.equal(formatSupabaseError(err).message, "Network failure");
  assert.equal(formatSupabaseError(err).name, "Error");
});

test("distinguishes missing database RPCs and Vault secret errors from stale quotes", () => {
  assert.match(
    mapFareRpcError(
      "Could not find the function public.get_ride_fare_quote(p_ride_id) in the schema cache",
      "PGRST202"
    ),
    /not deployed in the database/i
  );
  assert.match(
    mapFareRpcError("Fare quote signing secret is not configured in Vault"),
    /Vault HMAC secret/i
  );
  assert.match(
    mapFareRpcError("Invalid fare quote signature"),
    /Vault HMAC secret/i
  );
  assert.match(
    mapFareRpcError("Fare quote is stale because inputs changed"),
    /stale or expired/i
  );
  assert.match(
    mapFareRpcError("Current fare quote not found"),
    /unavailable or no longer current/i
  );
  assert.match(
    mapFareRpcError(
      "All required host detour approvals must be completed before starting"
    ),
    /detour must be approved/i
  );
  assert.match(
    mapFareRpcError("A passenger drop-off exceeds mandatory detour safety limits"),
    /mandatory detour safety limits/i
  );
});

test("classifyFareAffordability handles lower, equal, 1-paisa, within-tolerance, beyond-tolerance, and missing estimates", () => {
  assert.equal(defaultFareDisplayTolerancePaise, 500);
  assert.equal(getFareDisplayTolerancePaise(300), 300);

  // Lower shared fare beyond tolerance -> cheaper
  const cheaper = classifyFareAffordability(8_000, 10_000);
  assert.deepEqual(cheaper, {
    category: "cheaper",
    differencePaise: 2_000,
    savingsPaise: 2_000,
    additionalCostPaise: 0,
  });

  // Exact equality -> similar_price
  const equal = classifyFareAffordability(10_000, 10_000);
  assert.deepEqual(equal, {
    category: "similar_price",
    differencePaise: 0,
    savingsPaise: 0,
    additionalCostPaise: 0,
  });

  // 1 paisa difference (both directions) -> similar_price, but consent stays strict (> 0)
  const onePaisaMore = classifyFareAffordability(10_001, 10_000);
  assert.deepEqual(onePaisaMore, {
    category: "similar_price",
    differencePaise: -1,
    savingsPaise: 0,
    additionalCostPaise: 1,
  });
  assert.equal(isFareConsentRequired(10_001, 10_000), true);

  const onePaisaLess = classifyFareAffordability(9_999, 10_000);
  assert.deepEqual(onePaisaLess, {
    category: "similar_price",
    differencePaise: 1,
    savingsPaise: 1,
    additionalCostPaise: 0,
  });
  assert.equal(isFareConsentRequired(9_999, 10_000), false);

  // At tolerance boundary (500 paise) -> similar_price
  assert.equal(classifyFareAffordability(9_500, 10_000)?.category, "similar_price");
  assert.equal(classifyFareAffordability(10_500, 10_000)?.category, "similar_price");
  assert.equal(isFareConsentRequired(10_500, 10_000), true);

  // Beyond tolerance in both directions -> cheaper / more_expensive
  assert.equal(classifyFareAffordability(9_499, 10_000)?.category, "cheaper");
  const moreExpensive = classifyFareAffordability(10_501, 10_000);
  assert.deepEqual(moreExpensive, {
    category: "more_expensive",
    differencePaise: -501,
    savingsPaise: 0,
    additionalCostPaise: 501,
  });

  // Missing or invalid individual estimate -> null
  assert.equal(classifyFareAffordability(10_000, null), null);
  assert.equal(classifyFareAffordability(10_000, undefined), null);
  assert.equal(classifyFareAffordability(10_000, -100), null);
  assert.equal(classifyFareAffordability(10_000, Number.NaN), null);
});

test("resolveCurrentQuoteRevision ignores stale and expired quotes and accepts only current quotes", () => {
  assert.equal(
    resolveCurrentQuoteRevision({ status: "stale", fareRevision: 1 }),
    null
  );
  assert.equal(
    resolveCurrentQuoteRevision({ status: "expired", fareRevision: 1 }),
    null
  );
  assert.equal(resolveCurrentQuoteRevision(null), null);
  assert.equal(
    resolveCurrentQuoteRevision({ status: "current", fareRevision: 3 }),
    3
  );
});

test("buildHostDetourReviewItems hides approved cards when old quote is stale or expired and preserves pending/isolated reviews", () => {
  const baseEval = {
    studentId: "student-iyyap",
    dropoffLocation: "Moovendhar Nagar, Iyyappanthangal",
    dropoffPlaceId: "place-iyyap",
    classification: "detour_required" as const,
    baselineDistanceMeters: 30_400,
    proposedDistanceMeters: 32_400,
    additionalDistanceMeters: 2_000,
    baselineDurationSeconds: 3780,
    proposedDurationSeconds: 4080,
    additionalDurationSeconds: 300,
    estimatedSharedFarePaise: 14_000,
    individualEstimatePaise: 14_000,
    safetyReason: null,
  };
  const studentNamesById = new Map([
    ["student-iyyap", "Iyyap Passenger"],
    ["student-other", "Other Passenger"],
  ]);

  // 1 & 2. Old quote revision 1 is stale or expired, current authoritative revision is 2, approval exists at revision 2 -> card disappears.
  assert.equal(
    resolveCurrentQuoteRevision({ status: "stale", fareRevision: 1 }),
    null
  );
  assert.equal(
    resolveCurrentQuoteRevision({ status: "expired", fareRevision: 1 }),
    null
  );
  const approvedAtRev2 = buildHostDetourReviewItems({
    rideId: "ride-1",
    authoritativeRevision: 2,
    evaluatedReviews: [baseEval],
    persistedReviews: [
      {
        ride_id: "ride-1",
        student_id: "student-iyyap",
        route_revision: 2,
        dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
        dropoff_place_id: "place-iyyap",
        host_decision: "approved",
      },
    ],
    studentNamesById,
  });
  assert.deepEqual(approvedAtRev2, []);

  // 3. Genuine pending approval for current revision 2 (even if an old approval existed at revision 1) -> card remains.
  const pendingAtRev2 = buildHostDetourReviewItems({
    rideId: "ride-1",
    authoritativeRevision: 2,
    evaluatedReviews: [baseEval],
    persistedReviews: [
      {
        ride_id: "ride-1",
        student_id: "student-iyyap",
        route_revision: 1,
        dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
        dropoff_place_id: "place-iyyap",
        host_decision: "approved",
      },
    ],
    studentNamesById,
  });
  assert.equal(pendingAtRev2.length, 1);
  assert.equal(pendingAtRev2[0].hostDecision, "pending");

  // 4 & 5 & 6. Multiple passengers with different destinations: approving one hides only their card while keeping the other pending.
  const secondEval = {
    ...baseEval,
    studentId: "student-other",
    dropoffLocation: "Ambattur, Chennai",
    dropoffPlaceId: "place-ambattur",
  };
  const isolated = buildHostDetourReviewItems({
    rideId: "ride-1",
    authoritativeRevision: 2,
    evaluatedReviews: [baseEval, secondEval],
    persistedReviews: [
      {
        ride_id: "ride-1",
        student_id: "student-iyyap",
        route_revision: 2,
        dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
        dropoff_place_id: "place-iyyap",
        host_decision: "approved",
      },
    ],
    studentNamesById,
  });
  assert.equal(isolated.length, 1);
  assert.equal(isolated[0].studentId, "student-other");
  assert.equal(isolated[0].hostDecision, "pending");

  // Drop-off mismatch (different place ID) does not match stale approval.
  const mismatchedPlace = buildHostDetourReviewItems({
    rideId: "ride-1",
    authoritativeRevision: 2,
    evaluatedReviews: [baseEval],
    persistedReviews: [
      {
        ride_id: "ride-1",
        student_id: "student-iyyap",
        route_revision: 2,
        dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
        dropoff_place_id: "place-different",
        host_decision: "approved",
      },
    ],
    studentNamesById,
  });
  assert.equal(mismatchedPlace.length, 1);
  assert.equal(mismatchedPlace[0].hostDecision, "pending");
});
