import assert from "node:assert/strict";
import test from "node:test";
import {
  executeReviseRideTotalFare,
  parseExpectedRevisionInput,
  parseRevisedTotalFareInput,
} from "./revise-ride-fare.ts";
import {
  createSignedFareQuoteBundle,
  verifySignedFareQuoteBundle,
} from "../fare/quote-bundle.ts";
import {
  canStartRideWithQuote,
  isFareConsentRequired,
} from "../fare/quote-view.ts";
import { createRideFareQuoteService } from "../routing/ride-fare-service.ts";
import type { DrivingRouteRequest, DrivingRouteResult } from "../routing/provider.ts";

const testSecret = Buffer.alloc(32, 7).toString("base64");
const rideId = "11111111-1111-4111-8111-111111111111";
const hostId = "22222222-2222-4222-8222-222222222222";
const passengerId = "33333333-3333-4333-8333-333333333333";

const originCoordinate = { latitude: 13.0085, longitude: 80.0035 };
const detourCoordinate = { latitude: 13.0355, longitude: 80.1575 };
const destinationCoordinate = { latitude: 13.0732, longitude: 80.1948 };

function makeRouteResult(request: DrivingRouteRequest): DrivingRouteResult {
  const isBaseline = request.intermediateStops.length === 0;
  if (isBaseline) {
    return {
      geometry: [
        originCoordinate,
        { latitude: 13.05, longitude: 80.12 },
        destinationCoordinate,
      ],
      totalDistanceMeters: 27_800,
      legs: [
        {
          startLocation: { id: "origin", location: originCoordinate },
          endLocation: { id: "destination", location: destinationCoordinate },
          distanceMeters: 27_800,
          durationSeconds: 3_240,
        },
      ],
    };
  }

  return {
    geometry: [originCoordinate, detourCoordinate, destinationCoordinate],
    totalDistanceMeters: 30_100,
    legs: [
      {
        startLocation: { id: "origin", location: originCoordinate },
        endLocation: { id: "dropoff-1", location: detourCoordinate },
        distanceMeters: 15_000,
        durationSeconds: 1_800,
      },
      {
        startLocation: { id: "dropoff-1", location: detourCoordinate },
        endLocation: { id: "destination", location: destinationCoordinate },
        distanceMeters: 15_100,
        durationSeconds: 1_740,
      },
    ],
  };
}

interface MockDetourReview {
  student_id: string;
  dropoff_location: string;
  dropoff_place_id: string | null;
  route_revision: number;
  classification: "detour_required" | "safety_limit_exceeded";
  passenger_decision: "pending" | "accepted" | "cancelled";
  host_decision: "pending" | "approved" | "rejected";
}

function createStatefulHarness(initial?: {
  status?: string;
  departureTime?: string;
  estimatedTotalFare?: number;
  revision?: number;
  detourReviews?: MockDetourReview[];
  requestDropoffLocation?: string;
  requestDropoffPlaceId?: string | null;
  passengerEstimateRupees?: number;
}) {
  const state = {
    status: initial?.status ?? "open",
    departureTime: initial?.departureTime ?? "2030-01-02T10:00:00.000Z",
    estimatedTotalFare: initial?.estimatedTotalFare ?? 540,
    revision: initial?.revision ?? 1,
    currentBundleId: "bundle-initial" as string | null,
    publishedBundles: [] as Array<{
      bundleId: string;
      fareRevision: number;
      totalVehicleFarePaise: number;
      participants: Array<{
        participantId: string;
        sharedFarePaise: number;
        individualEstimatePaise: number;
        consentRequired: boolean;
      }>;
    }>,
    detourReviews: [...(initial?.detourReviews ?? [])],
    requestDropoffLocation:
      initial?.requestDropoffLocation ?? "Lakshmi Nagar, Porur, Chennai",
    requestDropoffPlaceId:
      initial?.requestDropoffPlaceId === undefined
        ? "place-lakshmi"
        : initial.requestDropoffPlaceId,
    passengerEstimateRupees: initial?.passengerEstimateRupees ?? 133,
    quoteCalculations: 0,
  };

  const quoteService = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return {
          data: {
            id: hostId,
            email: "host@rajalakshmi.edu.in",
            emailConfirmed: true,
          },
          error: false,
        };
      },
      async getFareInputSnapshot() {
        return {
          data: {
            fare_revision: state.revision,
            ride: {
              id: rideId,
              host_id: hostId,
              pickup_location: "Rajalakshmi Engineering College Main Gate",
              pickup_latitude: originCoordinate.latitude,
              pickup_longitude: originCoordinate.longitude,
              destination: "Koyambedu, Chennai",
              destination_place_id: "place-koyambedu",
              departure_time: state.departureTime,
              status: state.status,
              estimated_total_fare: state.estimatedTotalFare.toFixed(2),
              estimated_individual_fare: "225.00",
            },
            active_members: [
              { student_id: hostId, role: "host", membership_status: "active" },
              {
                student_id: passengerId,
                role: "member",
                membership_status: "active",
              },
            ],
            approved_join_requests: [
              {
                student_id: passengerId,
                status: "approved",
                dropoff_location: state.requestDropoffLocation,
                dropoff_place_id: state.requestDropoffPlaceId,
                estimated_individual_fare:
                  state.passengerEstimateRupees.toFixed(2),
              },
            ],
            approved_detour_reviews: state.detourReviews.filter(
              (review) => review.route_revision === state.revision
            ),
          },
          error: false,
        };
      },
    },
    routingProvider: {
      async calculateDrivingRoute(request) {
        return makeRouteResult(request);
      },
    },
    now: () => Date.parse("2030-01-01T00:00:00.000Z"),
  });

  function makeDeps(actor?: { id: string; isVerifiedStudent: boolean } | null) {
    return {
      getAuthenticatedUser: async () =>
        actor === undefined
          ? { id: hostId, isVerifiedStudent: true }
          : actor,
      reviseTotalFareRpc: async (params: {
        p_ride_id: string;
        p_estimated_total_fare: number;
        p_expected_revision: number;
      }) => {
        if (actor && actor.id !== hostId) {
          return {
            data: null,
            error: {
              code: "P0001",
              message: "Only the ride host can revise the total vehicle fare",
            },
          };
        }
        if (!["open", "ready_to_depart"].includes(state.status)) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "Total vehicle fare cannot be revised after the ride starts or is cancelled",
            },
          };
        }
        if (Date.parse(state.departureTime) <= Date.parse("2030-01-01T00:00:00.000Z")) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "Total vehicle fare cannot be revised after the scheduled departure time",
            },
          };
        }
        if (params.p_expected_revision !== state.revision) {
          return {
            data: null,
            error: {
              code: "P0001",
              message:
                "Fare inputs changed; refresh before revising the total fare",
            },
          };
        }
        if (params.p_estimated_total_fare === state.estimatedTotalFare) {
          return {
            data: {
              changed: false,
              fare_revision: state.revision,
              estimated_total_fare: state.estimatedTotalFare,
            },
            error: null,
          };
        }

        const prevRevision = state.revision;
        state.estimatedTotalFare = params.p_estimated_total_fare;
        state.revision += 1;
        state.currentBundleId = null;

        const preserved = state.detourReviews
          .filter(
            (review) =>
              review.route_revision === prevRevision &&
              review.host_decision === "approved" &&
              review.passenger_decision === "accepted" &&
              review.classification !== "safety_limit_exceeded" &&
              review.dropoff_location === state.requestDropoffLocation &&
              review.dropoff_place_id === state.requestDropoffPlaceId
          )
          .map((review) => ({
            ...review,
            route_revision: state.revision,
          }));
        state.detourReviews.push(...preserved);

        return {
          data: {
            changed: true,
            fare_revision: state.revision,
            estimated_total_fare: state.estimatedTotalFare,
          },
          error: null,
        };
      },
      calculateRideFareQuote: async (id: string) => {
        state.quoteCalculations += 1;
        return quoteService.calculate(id);
      },
      createSignedFareQuoteBundle: (quote: Parameters<typeof createSignedFareQuoteBundle>[0]) =>
        createSignedFareQuoteBundle(quote, testSecret),
      publishQuoteBundleRpc: async (params: {
        p_payload_base64: string;
        p_signature_hex: string;
      }) => {
        const verified = verifySignedFareQuoteBundle(
          params.p_payload_base64,
          params.p_signature_hex,
          testSecret
        );
        assert.equal(verified, true);
        if (!verified) {
          return { error: { code: "P0001", message: "Invalid signature" } };
        }
        const payload = JSON.parse(
          Buffer.from(params.p_payload_base64, "base64").toString("utf8")
        ) as {
          bundle_id: string;
          fare_revision: number;
          total_vehicle_fare_paise: number;
          participants: Array<{
            student_id: string;
            shared_fare_paise: number;
            individual_estimate_paise: number;
          }>;
        };
        state.currentBundleId = payload.bundle_id;
        state.publishedBundles.push({
          bundleId: payload.bundle_id,
          fareRevision: payload.fare_revision,
          totalVehicleFarePaise: payload.total_vehicle_fare_paise,
          participants: payload.participants.map((p) => ({
            participantId: p.student_id,
            sharedFarePaise: p.shared_fare_paise,
            individualEstimatePaise: p.individual_estimate_paise,
            consentRequired: isFareConsentRequired(
              p.shared_fare_paise,
              p.individual_estimate_paise
            ),
          })),
        });
        return { error: null };
      },
      revalidatePaths: () => {},
    };
  }

  return { state, makeDeps };
}

function makeFormData(fields: Record<string, string>) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    formData.set(key, value);
  }
  return formData;
}

test("1, 12, 15, 16 & 17. fare increase preserves approved detour, invalidates old quote, publishes fresh signed quote, and updates consent", async () => {
  const { state, makeDeps } = createStatefulHarness({
    estimatedTotalFare: 500,
    passengerEstimateRupees: 133,
    detourReviews: [
      {
        student_id: passengerId,
        dropoff_location: "Lakshmi Nagar, Porur, Chennai",
        dropoff_place_id: "place-lakshmi",
        route_revision: 1,
        classification: "detour_required",
        passenger_decision: "accepted",
        host_decision: "approved",
      },
    ],
  });

  // Increase total from ₹500 to ₹660: passenger share crosses ₹133 threshold
  const result = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "660",
      expectedRevision: "1",
    }),
    makeDeps()
  );

  assert.equal(result.status, "success", result.message);
  assert.equal(state.revision, 2);
  assert.equal(state.publishedBundles.length, 1);

  const published = state.publishedBundles[0];
  assert.equal(published.fareRevision, 2);
  assert.equal(published.totalVehicleFarePaise, 66_000);
  const passengerQuote = published.participants.find(
    (p) => p.participantId === passengerId
  );
  assert.ok(passengerQuote);
  // 15,000 / 30,100 * 66,000 / 2 ≈ ₹164.45 > ₹133.00 -> consent required
  assert.equal(passengerQuote.consentRequired, true);
  assert.equal(
    canStartRideWithQuote({
      bundleId: published.bundleId,
      fareRevision: 2,
      status: "current",
      issuedAt: "2030-01-01T00:00:00.000Z",
      expiresAt: "2030-01-01T00:15:00.000Z",
      participants: published.participants.map((p) => ({
        studentId: p.participantId,
        participantId: p.participantId,
        fullName: null,
        role: p.participantId === hostId ? "host" : "passenger",
        sharedFarePaise: p.sharedFarePaise,
        individualEstimatePaise: p.individualEstimatePaise,
        consentRequired: p.consentRequired,
        consented: false,
        consentedAt: null,
        agreedSharedFarePaise: null,
      })),
    }),
    false
  );
});

test("2 & 17. fare decrease recalculates lower shares and removes unnecessary consent requirement", async () => {
  const { state, makeDeps } = createStatefulHarness({
    estimatedTotalFare: 660,
    passengerEstimateRupees: 133,
    detourReviews: [
      {
        student_id: passengerId,
        dropoff_location: "Lakshmi Nagar, Porur, Chennai",
        dropoff_place_id: "place-lakshmi",
        route_revision: 1,
        classification: "detour_required",
        passenger_decision: "accepted",
        host_decision: "approved",
      },
    ],
  });

  const result = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "480",
      expectedRevision: "1",
    }),
    makeDeps()
  );

  assert.equal(result.status, "success", result.message);
  assert.equal(state.revision, 2);
  const passengerQuote = state.publishedBundles[0].participants.find(
    (p) => p.participantId === passengerId
  );
  assert.ok(passengerQuote);
  // 15,000 / 30,100 * 48,000 / 2 ≈ ₹119.60 <= ₹133.00 -> consent not required
  assert.equal(passengerQuote.consentRequired, false);
});

test("3. unchanged fare is a no-op and avoids quote regeneration", async () => {
  const { state, makeDeps } = createStatefulHarness({
    estimatedTotalFare: 540,
  });

  const result = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "540.00",
      expectedRevision: "1",
    }),
    makeDeps()
  );

  assert.equal(result.status, "success", result.message);
  assert.match(result.message, /unchanged/i);
  assert.equal(state.revision, 1);
  assert.equal(state.currentBundleId, "bundle-initial");
  assert.equal(state.quoteCalculations, 0);
  assert.equal(state.publishedBundles.length, 0);
});

test("4 & 5. rejects invalid decimal precision and negative fares", async () => {
  assert.equal(parseRevisedTotalFareInput("600.123"), null);
  assert.equal(parseRevisedTotalFareInput("-10"), null);
  assert.equal(parseRevisedTotalFareInput("abc"), null);
  assert.equal(parseRevisedTotalFareInput("600.50"), 600.5);
  assert.equal(parseExpectedRevisionInput("0"), null);
  assert.equal(parseExpectedRevisionInput("2"), 2);

  const { makeDeps } = createStatefulHarness();
  const invalidPrecision = await executeReviseRideTotalFare(
    makeFormData({ rideId, estimatedTotalFare: "600.123", expectedRevision: "1" }),
    makeDeps()
  );
  assert.equal(invalidPrecision.status, "error");

  const negative = await executeReviseRideTotalFare(
    makeFormData({ rideId, estimatedTotalFare: "-1", expectedRevision: "1" }),
    makeDeps()
  );
  assert.equal(negative.status, "error");
});

test("6 & 7. rejects unauthorized users and non-host users", async () => {
  const { state, makeDeps } = createStatefulHarness();

  const unauthenticated = await executeReviseRideTotalFare(
    makeFormData({ rideId, estimatedTotalFare: "600", expectedRevision: "1" }),
    makeDeps(null)
  );
  assert.equal(unauthenticated.status, "error");
  assert.match(unauthenticated.message, /sign in/i);

  const unverified = await executeReviseRideTotalFare(
    makeFormData({ rideId, estimatedTotalFare: "600", expectedRevision: "1" }),
    makeDeps({ id: hostId, isVerifiedStudent: false })
  );
  assert.equal(unverified.status, "error");
  assert.match(unverified.message, /verified college/i);

  const nonHost = await executeReviseRideTotalFare(
    makeFormData({ rideId, estimatedTotalFare: "600", expectedRevision: "1" }),
    makeDeps({ id: passengerId, isVerifiedStudent: true })
  );
  assert.equal(nonHost.status, "error");
  assert.match(nonHost.message, /only the ride host/i);
  assert.equal(state.revision, 1);
});

test("8, 9 & 10. rejects started rides, cancelled rides, and past departure time", async () => {
  for (const [label, overrides] of [
    ["started", { status: "in_progress" }],
    ["cancelled", { status: "cancelled" }],
    ["past", { departureTime: "2029-12-31T23:00:00.000Z" }],
  ] as const) {
    const { state, makeDeps } = createStatefulHarness(overrides);
    const result = await executeReviseRideTotalFare(
      makeFormData({ rideId, estimatedTotalFare: "600", expectedRevision: "1" }),
      makeDeps()
    );
    assert.equal(result.status, "error", `Expected ${label} ride to fail`);
    assert.equal(state.revision, 1);
    assert.equal(state.publishedBundles.length, 0);
  }
});

test("11. rejects stale expected revision without updating fare or publishing quote", async () => {
  const { state, makeDeps } = createStatefulHarness({ revision: 3 });

  const result = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "600",
      expectedRevision: "2",
    }),
    makeDeps()
  );

  assert.equal(result.status, "error");
  assert.match(result.message, /stale|refresh/i);
  assert.equal(state.estimatedTotalFare, 540);
  assert.equal(state.revision, 3);
  assert.equal(state.publishedBundles.length, 0);
});

test("13 & 14. rejected detour and changed drop-off approvals are NOT preserved after fare revision", async () => {
  const rejectedHarness = createStatefulHarness({
    detourReviews: [
      {
        student_id: passengerId,
        dropoff_location: "Lakshmi Nagar, Porur, Chennai",
        dropoff_place_id: "place-lakshmi",
        route_revision: 1,
        classification: "detour_required",
        passenger_decision: "accepted",
        host_decision: "rejected",
      },
    ],
  });

  const rejectedResult = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "600",
      expectedRevision: "1",
    }),
    rejectedHarness.makeDeps()
  );
  assert.equal(rejectedResult.status, "error");
  assert.match(rejectedResult.message, /detour approval/i);
  assert.equal(rejectedHarness.state.publishedBundles.length, 0);

  const changedDropoffHarness = createStatefulHarness({
    requestDropoffLocation: "New Dropoff, Chennai",
    requestDropoffPlaceId: "place-new",
    detourReviews: [
      {
        student_id: passengerId,
        dropoff_location: "Lakshmi Nagar, Porur, Chennai",
        dropoff_place_id: "place-lakshmi",
        route_revision: 1,
        classification: "detour_required",
        passenger_decision: "accepted",
        host_decision: "approved",
      },
    ],
  });

  const changedResult = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "600",
      expectedRevision: "1",
    }),
    changedDropoffHarness.makeDeps()
  );
  assert.equal(changedResult.status, "error");
  assert.match(changedResult.message, /detour approval/i);
  assert.equal(changedDropoffHarness.state.publishedBundles.length, 0);
});

test("18. reports that the fare update succeeded when quote publishing fails afterwards", async () => {
  const { state, makeDeps } = createStatefulHarness({
    estimatedTotalFare: 500,
    detourReviews: [
      {
        student_id: passengerId,
        dropoff_location: "Lakshmi Nagar, Porur, Chennai",
        dropoff_place_id: "place-lakshmi",
        route_revision: 1,
        classification: "detour_required",
        passenger_decision: "accepted",
        host_decision: "approved",
      },
    ],
  });

  const deps = makeDeps();
  const result = await executeReviseRideTotalFare(
    makeFormData({
      rideId,
      estimatedTotalFare: "600",
      expectedRevision: "1",
    }),
    {
      ...deps,
      publishQuoteBundleRpc: async () => ({
        error: { code: "P0001", message: "HMAC verification failed" },
      }),
    }
  );

  assert.equal(result.status, "error");
  assert.equal(state.estimatedTotalFare, 600);
  assert.equal(state.revision, 2);
  assert.match(
    result.message,
    /^Total vehicle fare updated, but the new fare quote could not be published:/
  );
});
