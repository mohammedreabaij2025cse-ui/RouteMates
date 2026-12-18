import assert from "node:assert/strict";
import test from "node:test";
import {
  executeManageDetourDecision,
  type ManageDetourDecisionDependencies,
} from "./detour-decision.ts";
import type { DetourPreviewResult } from "../routing/ride-fare-service.ts";

const rideId = "11111111-1111-4111-8111-111111111111";
const hostId = "22222222-2222-4222-8222-222222222222";
const passengerId = "33333333-3333-4333-8333-333333333333";

function makeFormData(decision: "approve" | "reject", student = passengerId) {
  const formData = new FormData();
  formData.set("rideId", rideId);
  formData.set("studentId", student);
  formData.set("decision", decision);
  return formData;
}

function makePreview(
  classification: "along_the_way" | "detour_required" | "safety_limit_exceeded"
): DetourPreviewResult {
  return {
    success: true,
    comparison: {
      classification,
      baselineDistanceMeters: 30_400,
      proposedDistanceMeters: 32_400,
      additionalDistanceMeters: 2_000,
      baselineDurationSeconds: 3780,
      proposedDurationSeconds: 4080,
      additionalDurationSeconds: 300,
      maxDistanceFromBaselineMeters:
        classification === "along_the_way" ? 120 : 1800,
      safetyEvaluation: {
        withinSafetyLimits: classification !== "safety_limit_exceeded",
        reason:
          classification === "safety_limit_exceeded"
            ? "Detour exceeds mandatory safety limits."
            : null,
        maxAllowedAdditionalDistanceMeters: 8000,
        maxAllowedAdditionalDurationSeconds: 1200,
      },
      participantFare: {
        participantId: passengerId,
        role: "passenger",
        bikeTaxiEstimatePaise: 14_000,
        sharedFarePaise: 11_000,
        savingsPaise: 3_000,
        additionalCostPaise: 0,
        comparisonStatus: "savings",
      },
      otherParticipants: [],
    },
  };
}

function makeDeps(
  overrides: Partial<ManageDetourDecisionDependencies> = {}
): {
  deps: ManageDetourDecisionDependencies;
  rpcCalls: Array<Record<string, unknown>>;
  publishedCount: () => number;
} {
  const rpcCalls: Array<Record<string, unknown>> = [];
  let published = 0;

  const deps: ManageDetourDecisionDependencies = {
    getAuthenticatedUser: async () => ({
      id: hostId,
      email: "host@rajalakshmi.edu.in",
      emailConfirmed: true,
    }),
    isVerifiedStudent: () => true,
    getFareInputSnapshot: async () => ({
      data: {
        fare_revision: 1,
        approved_join_requests: [
          {
            student_id: passengerId,
            dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
            dropoff_place_id: "place-iyyap",
            estimated_individual_fare: 140,
          },
        ],
      },
      error: null,
    }),
    enforceRouteRateLimit: async () => ({ allowed: true, remaining: 14 }),
    previewHostDetour: async () => makePreview("detour_required"),
    decideRideDetourRpc: async (params) => {
      rpcCalls.push(params);
      return { error: null };
    },
    calculateRideFareQuote: async () => ({
      success: true,
      quote: {
        rideId,
        fareRevision: 1,
        totalVehicleFarePaise: 60_000,
        activeParticipantIds: [hostId, passengerId],
        totalDistanceMeters: 32_400,
        segments: [],
        participants: [],
      },
    }),
    signFareQuoteBundle: () => ({
      success: true,
      bundle: { payloadBase64: "abc", signatureHex: "0".repeat(64) },
    }),
    publishQuoteBundleRpc: async () => {
      published += 1;
      return { error: null };
    },
    revalidateMyRides: () => {},
    ...overrides,
  };

  return { deps, rpcCalls, publishedCount: () => published };
}

test("rejects direct Server Action attempts to approve or reject an along-route passenger", async () => {
  for (const decision of ["approve", "reject"] as const) {
    const { deps, rpcCalls } = makeDeps({
      previewHostDetour: async () => makePreview("along_the_way"),
    });
    const result = await executeManageDetourDecision(
      makeFormData(decision),
      deps
    );
    assert.equal(result.status, "error");
    assert.match(result.message, /along the route/i);
    assert.equal(rpcCalls.length, 0);
  }
});

test("rejects duplicate and conflicting detour decisions on the same revision gracefully", async () => {
  const recorded = new Map<string, "approved" | "rejected">();
  let currentRevision = 1;

  const { deps, publishedCount } = makeDeps({
    getFareInputSnapshot: async () => ({
      data: {
        fare_revision: currentRevision,
        approved_join_requests: [
          {
            student_id: passengerId,
            dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
            dropoff_place_id: "place-iyyap",
            estimated_individual_fare: 140,
          },
        ],
      },
      error: null,
    }),
    decideRideDetourRpc: async (params) => {
      const key = `${params.p_ride_id}:${params.p_student_id}:${params.p_route_revision}`;
      const existing = recorded.get(key);
      if (existing === params.p_decision) {
        return {
          error: {
            code: "P0001",
            message: `This detour has already been ${existing} for the current route revision`,
          },
        };
      }
      if (existing && existing !== params.p_decision) {
        return {
          error: {
            code: "P0001",
            message: `Conflicting detour decision: passenger detour was already ${existing} for this route revision`,
          },
        };
      }
      recorded.set(key, params.p_decision);
      return { error: null };
    },
  });

  const firstApprove = await executeManageDetourDecision(
    makeFormData("approve"),
    deps
  );
  assert.equal(firstApprove.status, "success");
  assert.equal(publishedCount(), 1);

  const duplicateApprove = await executeManageDetourDecision(
    makeFormData("approve"),
    deps
  );
  assert.equal(duplicateApprove.status, "error");
  assert.match(duplicateApprove.message, /already been recorded/i);
  assert.equal(publishedCount(), 1);

  const conflictingReject = await executeManageDetourDecision(
    makeFormData("reject"),
    deps
  );
  assert.equal(conflictingReject.status, "error");
  assert.match(conflictingReject.message, /already been recorded/i);

  // Legitimate decision on a new route revision succeeds.
  currentRevision = 2;
  const newRevisionDecision = await executeManageDetourDecision(
    makeFormData("reject"),
    deps
  );
  assert.equal(newRevisionDecision.status, "success");
});

test("rejects unauthorized non-host, missing snapshot passenger, and safety_limit_exceeded approvals", async () => {
  const nonHost = makeDeps({
    getFareInputSnapshot: async () => ({
      data: null,
      error: {
        code: "P0001",
        message: "Only the ride host can approve or reject detours",
      },
    }),
  });
  const nonHostResult = await executeManageDetourDecision(
    makeFormData("approve"),
    nonHost.deps
  );
  assert.equal(nonHostResult.status, "error");
  assert.equal(nonHost.rpcCalls.length, 0);

  const missingPassenger = makeDeps({
    getFareInputSnapshot: async () => ({
      data: { fare_revision: 1, approved_join_requests: [] },
      error: null,
    }),
  });
  const missingResult = await executeManageDetourDecision(
    makeFormData("approve"),
    missingPassenger.deps
  );
  assert.equal(missingResult.status, "error");
  assert.equal(missingPassenger.rpcCalls.length, 0);

  const safetyBlocked = makeDeps({
    previewHostDetour: async () => makePreview("safety_limit_exceeded"),
  });
  const safetyResult = await executeManageDetourDecision(
    makeFormData("approve"),
    safetyBlocked.deps
  );
  assert.equal(safetyResult.status, "error");
  assert.match(safetyResult.message, /safety limits/i);
  assert.equal(safetyBlocked.rpcCalls.length, 0);
});
