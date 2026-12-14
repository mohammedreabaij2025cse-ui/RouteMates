import assert from "node:assert/strict";
import test from "node:test";
import { GoogleRoutesProviderError } from "./google-routes-provider.ts";
import type { DrivingRouteRequest, DrivingRouteResult } from "./provider.ts";
import { createRideFareQuoteService } from "./ride-fare-service.ts";

const futureDeparture = "2030-01-01T12:00:00.000Z";

function makeSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    fare_revision: 1,
    ride: {
      id: "ride-1",
      host_id: "host-1",
      pickup_location: "Rajalakshmi Engineering College Main Gate",
      pickup_latitude: 13.012444,
      pickup_longitude: 80.00036,
      destination: "Koyambedu, Chennai",
      destination_place_id: "place-koyambedu",
      departure_time: futureDeparture,
      status: "open",
      estimated_total_fare: "540.00",
      estimated_individual_fare: "250.00",
    },
    active_members: [
      { student_id: "host-1", role: "host", membership_status: "active" },
    ],
    approved_join_requests: [],
    ...overrides,
  };
}

function makeRoutingProvider(mode: "along" | "detour" | "excessive" | "error") {
  return {
    async calculateDrivingRoute(
      request: DrivingRouteRequest
    ): Promise<DrivingRouteResult> {
      if (mode === "error") {
        throw new GoogleRoutesProviderError(
          "NO_ROUTE",
          "Google Routes could not find a route."
        );
      }

      const originLoc = { id: request.origin.id, location: { latitude: 13.012444, longitude: 80.00036 } };
      const destLoc = { id: request.destination.id, location: { latitude: 13.069, longitude: 80.195 } };

      if (request.intermediateStops.length === 0) {
        return {
          geometry: [
            originLoc.location,
            { latitude: 13.052, longitude: 80.11 },
            destLoc.location,
          ],
          totalDistanceMeters: 27_764,
          legs: [
            {
              startLocation: originLoc,
              endLocation: destLoc,
              distanceMeters: 27_764,
              durationSeconds: 3_000,
            },
          ],
        };
      }

      const stop = request.intermediateStops[0];
      if (mode === "along") {
        const alongLoc = { id: stop.id, location: { latitude: 13.0522, longitude: 80.11 } };
        return {
          geometry: [originLoc.location, alongLoc.location, destLoc.location],
          totalDistanceMeters: 27_800,
          legs: [
            {
              startLocation: originLoc,
              endLocation: alongLoc,
              distanceMeters: 18_000,
              durationSeconds: 1_900,
            },
            {
              startLocation: alongLoc,
              endLocation: destLoc,
              distanceMeters: 9_800,
              durationSeconds: 1_160,
            },
          ],
        };
      }

      if (mode === "excessive") {
        const farLoc = { id: stop.id, location: { latitude: 12.9, longitude: 80.22 } };
        return {
          geometry: [originLoc.location, farLoc.location, destLoc.location],
          totalDistanceMeters: 45_000,
          legs: [
            {
              startLocation: originLoc,
              endLocation: farLoc,
              distanceMeters: 25_000,
              durationSeconds: 2_800,
            },
            {
              startLocation: farLoc,
              endLocation: destLoc,
              distanceMeters: 20_000,
              durationSeconds: 2_300,
            },
          ],
        };
      }

      const detourLoc = { id: stop.id, location: { latitude: 13.033, longitude: 80.16 } };
      return {
        geometry: [originLoc.location, detourLoc.location, destLoc.location],
        totalDistanceMeters: 31_764,
        legs: [
          {
            startLocation: originLoc,
            endLocation: detourLoc,
            distanceMeters: 21_764,
            durationSeconds: 2_400,
          },
          {
            startLocation: detourLoc,
            endLocation: destLoc,
            distanceMeters: 10_000,
            durationSeconds: 1_500,
          },
        ],
      };
    },
  };
}

const verifiedStudent = {
  id: "student-1",
  email: "student@rajalakshmi.edu.in",
  emailConfirmed: true,
};

const baseInput = {
  rideId: "ride-1",
  passengerId: "student-1",
  dropoffAddress: "Lakshmi Nagar, Porur, Chennai, Tamil Nadu",
  dropoffPlaceId: "place-porur",
  bikeTaxiEstimatePaise: 13_300,
};

test("1 & 9. successful reasonable off-route detour preview returns comparison", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const result = await service.previewDetour(baseInput);
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.comparison.classification, "detour_required");
    assert.equal(result.comparison.baselineDistanceMeters, 27_764);
    assert.equal(result.comparison.proposedDistanceMeters, 31_764);
    assert.equal(result.comparison.additionalDistanceMeters, 4_000);
    assert.equal(result.comparison.additionalDurationSeconds, 900);
    assert.ok(result.comparison.participantFare.sharedFarePaise > 0);
  }
});

test("2. missing ride returns RIDE_UNAVAILABLE", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return {
          data: null,
          error: true,
          errorDetails: {
            code: "P0001",
            message: "Ride is unavailable for detour preview",
            details: null,
            hint: null,
            name: null,
          },
        };
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const result = await service.previewDetour(baseInput);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.code, "RIDE_UNAVAILABLE");
  }
});

test("3. unauthorized passenger returns AUTHENTICATION_REQUIRED or COLLEGE_VERIFICATION_REQUIRED", async () => {
  const unauthService = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: null, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const unauth = await unauthService.previewDetour(baseInput);
  assert.equal(unauth.success, false);
  if (!unauth.success) {
    assert.equal(unauth.code, "AUTHENTICATION_REQUIRED");
  }

  const nonCollegeService = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return {
          data: { id: "s1", email: "user@gmail.com", emailConfirmed: true },
          error: false,
        };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const nonCollege = await nonCollegeService.previewDetour(baseInput);
  assert.equal(nonCollege.success, false);
  if (!nonCollege.success) {
    assert.equal(nonCollege.code, "COLLEGE_VERIFICATION_REQUIRED");
  }
});

test("4. missing route inputs returns INVALID_RIDE_DATA", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot({ ride: null }), error: false };
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const result = await service.previewDetour(baseInput);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.code, "INVALID_RIDE_DATA");
  }
});

test("5. missing RPC / database dependency returns DATABASE_MIGRATION_REQUIRED", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return {
          data: null,
          error: true,
          errorDetails: {
            code: "PGRST202",
            message:
              "Could not find the function public.get_ride_detour_preview_snapshot(p_ride_id) in the schema cache",
            details: null,
            hint: null,
            name: null,
          },
        };
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const result = await service.previewDetour(baseInput);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.code, "DATABASE_MIGRATION_REQUIRED");
    assert.match(result.message, /database update has not been deployed/i);
  }
});

test("6. blank drop-off address fails validation before snapshot lookup", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        throw new Error("Should not be called");
      },
    },
    routingProvider: makeRoutingProvider("detour"),
  });

  const result = await service.previewDetour({
    ...baseInput,
    dropoffAddress: "   ",
    dropoffPlaceId: null,
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.code, "INVALID_RIDE_ID");
  }
});

test("7. Google Routes failure returns ROUTING_UNAVAILABLE", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: makeRoutingProvider("error"),
  });

  const result = await service.previewDetour(baseInput);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.code, "ROUTING_UNAVAILABLE");
  }
});

test("8. along-the-way drop-off is classified as along_the_way", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: makeRoutingProvider("along"),
  });

  const result = await service.previewDetour({
    ...baseInput,
    dropoffAddress: "Maduravoyal, Chennai",
    dropoffPlaceId: "place-maduravoyal",
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.comparison.classification, "along_the_way");
  }
});

test("10. excessive detour returns DETOUR_SAFETY_LIMIT_EXCEEDED", async () => {
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: makeRoutingProvider("excessive"),
  });

  const result = await service.previewDetour({
    ...baseInput,
    dropoffAddress: "Far Away Suburb",
    dropoffPlaceId: "place-far",
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.code, "DETOUR_SAFETY_LIMIT_EXCEEDED");
    assert.match(result.message, /maximum allowed detour/i);
  }
});

test("11. uses verified dropoffCoordinate for Google Routes when provided and handles selection replacement", async () => {
  const capturedWaypoints: DrivingRouteRequest[] = [];
  const service = createRideFareQuoteService({
    dataSource: {
      async getAuthenticatedStudent() {
        return { data: verifiedStudent, error: false };
      },
      async getFareInputSnapshot() {
        return { data: makeSnapshot(), error: false };
      },
    },
    routingProvider: {
      async calculateDrivingRoute(request) {
        capturedWaypoints.push(request);
        return makeRoutingProvider("along").calculateDrivingRoute(request);
      },
    },
  });

  const result = await service.previewDetour({
    rideId: "ride-1",
    passengerId: "student-1",
    dropoffAddress:
      "Poonamallee Bypass Rd, Ettima Nagar, Poonamallee, Tamil Nadu, India",
    dropoffPlaceId: "ChIJpoonamallee_bypass",
    dropoffCoordinate: { latitude: 13.047, longitude: 80.095 },
    bikeTaxiEstimatePaise: 13_300,
  });

  assert.equal(result.success, true);
  const resolutionCall = capturedWaypoints.find(
    (call) => call.intermediateStops.length === 1
  );
  assert.ok(resolutionCall);
  assert.deepEqual(resolutionCall.intermediateStops[0].location, {
    latitude: 13.047,
    longitude: 80.095,
  });
});
