import assert from "node:assert/strict";
import test from "node:test";
import { calculateSegmentWiseFare } from "./fare-engine.ts";
import { canStartRideWithQuote, isFareConsentRequired } from "./quote-view.ts";
import { evaluateDetourSafetyLimits } from "../routing/detour-config.ts";
import { createRideFareQuoteService } from "../routing/ride-fare-service.ts";
import type { DrivingRouteRequest, DrivingRouteResult } from "../routing/provider.ts";

test("1-4 & 10. REC -> Poonamallee -> Koyambedu (₹540 cab) allocates ₹137.17 to passenger and ₹402.83 to host", () => {
  // 15,292 m (REC -> Poonamallee) + 14,808 m (Poonamallee -> Koyambedu) = 30,100 m
  const result = calculateSegmentWiseFare({
    totalVehicleFarePaise: 54_000,
    segments: [{ distanceMeters: 15_292 }, { distanceMeters: 14_808 }],
    host: { id: "host-1", bikeTaxiEstimatePaise: 25_000 },
    passengers: [
      {
        id: "passenger-1",
        bikeTaxiEstimatePaise: 11_000,
        dropOffAfterSegment: 1,
      },
    ],
  });

  assert.equal(result.success, true);
  if (result.success) {
    const passenger = result.participants.find(
      (p) => p.participantId === "passenger-1"
    );
    const host = result.participants.find((p) => p.participantId === "host-1");
    assert.ok(passenger && host);

    // Segment 1: 54000 * 15292 / 30100 = 27434.15 -> 27434 paise, split 2 ways = 13717 paise (₹137.17)
    // Segment 2: 26566 paise paid 100% by host -> host total = 13717 + 26566 = 40283 paise (₹402.83)
    assert.equal(passenger.sharedFarePaise, 13_717);
    assert.equal(host.sharedFarePaise, 40_283);
    assert.equal(passenger.sharedFarePaise + host.sharedFarePaise, 54_000);
    assert.equal(passenger.comparisonStatus, "costs_more");
    assert.equal(passenger.additionalCostPaise, 2_717);
    assert.equal(
      isFareConsentRequired(
        passenger.sharedFarePaise,
        passenger.bikeTaxiEstimatePaise
      ),
      true
    );
  }
});

test("5, 6, 9 & 11. multiple passengers with overlapping segments reconcile exact paise", () => {
  const result = calculateSegmentWiseFare({
    totalVehicleFarePaise: 60_001,
    segments: [
      { distanceMeters: 10_000 },
      { distanceMeters: 10_000 },
      { distanceMeters: 10_000 },
    ],
    host: { id: "host", bikeTaxiEstimatePaise: 25_000 },
    passengers: [
      { id: "p1", bikeTaxiEstimatePaise: 15_000, dropOffAfterSegment: 1 },
      { id: "p2", bikeTaxiEstimatePaise: 20_000, dropOffAfterSegment: 2 },
    ],
  });

  assert.equal(result.success, true);
  if (result.success) {
    const total = result.participants.reduce(
      (sum, participant) => sum + participant.sharedFarePaise,
      0
    );
    assert.equal(total, 60_001);

    const p1 = result.participants.find((p) => p.participantId === "p1");
    const p2 = result.participants.find((p) => p.participantId === "p2");
    const host = result.participants.find((p) => p.participantId === "host");
    assert.ok(p1 && p2 && host);

    // p1 travels seg 1 (3 riders), p2 travels seg 1 (3 riders) + seg 2 (2 riders), host travels all 3
    assert.ok(p1.sharedFarePaise < p2.sharedFarePaise);
    assert.ok(p2.sharedFarePaise < host.sharedFarePaise);
    assert.equal(p1.comparisonStatus, "savings");
    assert.equal(
      isFareConsentRequired(p1.sharedFarePaise, p1.bikeTaxiEstimatePaise),
      false
    );
  }
});

test("7 & 8. classifies 2.3 km / 5 min detour as detour_required within limits and 0-detour as along_the_way", async () => {
  const safety = evaluateDetourSafetyLimits({
    baselineDistanceMeters: 27_800,
    additionalDistanceMeters: 2_300,
    additionalDurationSeconds: 300,
  });
  assert.equal(safety.withinSafetyLimits, true);

  const makeService = (mode: "along" | "modest_detour") =>
    createRideFareQuoteService({
      dataSource: {
        async getAuthenticatedStudent() {
          return {
            data: {
              id: "p1",
              email: "p1@rajalakshmi.edu.in",
              emailConfirmed: true,
            },
            error: false,
          };
        },
        async getFareInputSnapshot() {
          return {
            data: {
              fare_revision: 1,
              ride: {
                id: "ride-1",
                host_id: "host-1",
                pickup_location: "REC Main Gate",
                pickup_latitude: 13.012444,
                pickup_longitude: 80.00036,
                destination: "Koyambedu, Chennai",
                destination_place_id: "place-koyambedu",
                departure_time: "2030-01-01T12:00:00.000Z",
                status: "open",
                estimated_total_fare: "540.00",
                estimated_individual_fare: "250.00",
              },
              active_members: [
                { student_id: "host-1", role: "host", membership_status: "active" },
              ],
              approved_join_requests: [],
            },
            error: false,
          };
        },
      },
      routingProvider: {
        async calculateDrivingRoute(
          request: DrivingRouteRequest
        ): Promise<DrivingRouteResult> {
          const originLoc = {
            id: request.origin.id,
            location: { latitude: 13.012444, longitude: 80.00036 },
          };
          const destLoc = {
            id: request.destination.id,
            location: { latitude: 13.069, longitude: 80.195 },
          };
          if (request.intermediateStops.length === 0) {
            return {
              geometry: [
                originLoc.location,
                { latitude: 13.047, longitude: 80.095 },
                destLoc.location,
              ],
              totalDistanceMeters: 27_800,
              legs: [
                {
                  startLocation: originLoc,
                  endLocation: destLoc,
                  distanceMeters: 27_800,
                  durationSeconds: 3_240,
                },
              ],
            };
          }

          const stop = request.intermediateStops[0];
          if (mode === "along") {
            const alongLoc = {
              id: stop.id,
              location: { latitude: 13.0471, longitude: 80.0951 },
            };
            return {
              geometry: [originLoc.location, alongLoc.location, destLoc.location],
              totalDistanceMeters: 27_800,
              legs: [
                {
                  startLocation: originLoc,
                  endLocation: alongLoc,
                  distanceMeters: 14_000,
                  durationSeconds: 1_620,
                },
                {
                  startLocation: alongLoc,
                  endLocation: destLoc,
                  distanceMeters: 13_800,
                  durationSeconds: 1_620,
                },
              ],
            };
          }

          const detourLoc = {
            id: stop.id,
            location: { latitude: 13.035, longitude: 80.11 },
          };
          return {
            geometry: [originLoc.location, detourLoc.location, destLoc.location],
            totalDistanceMeters: 30_100,
            legs: [
              {
                startLocation: originLoc,
                endLocation: detourLoc,
                distanceMeters: 15_292,
                durationSeconds: 1_800,
              },
              {
                startLocation: detourLoc,
                endLocation: destLoc,
                distanceMeters: 14_808,
                durationSeconds: 1_740,
              },
            ],
          };
        },
      },
    });

  const along = await makeService("along").previewDetour({
    rideId: "ride-1",
    passengerId: "p1",
    dropoffAddress: "Along Route Stop",
    dropoffPlaceId: "place-along",
    bikeTaxiEstimatePaise: 15_000,
  });
  assert.equal(along.success, true);
  if (along.success) {
    assert.equal(along.comparison.classification, "along_the_way");
    assert.equal(along.comparison.additionalDistanceMeters, 0);
  }

  const detour = await makeService("modest_detour").previewDetour({
    rideId: "ride-1",
    passengerId: "p1",
    dropoffAddress: "Poonamallee Bypass Road, Ettima Nagar",
    dropoffPlaceId: "place-poonamallee",
    dropoffCoordinate: { latitude: 13.035, longitude: 80.11 },
    bikeTaxiEstimatePaise: 11_000,
  });
  assert.equal(detour.success, true);
  if (detour.success) {
    assert.equal(detour.comparison.classification, "detour_required");
    assert.equal(detour.comparison.additionalDistanceMeters, 2_300);
    assert.equal(detour.comparison.additionalDurationSeconds, 300);
    assert.equal(detour.comparison.participantFare.sharedFarePaise, 13_717);
  }
});

test("12 & 13. stale quotes after membership or route changes block ride start", () => {
  assert.equal(
    canStartRideWithQuote({
      bundleId: "bundle-1",
      fareRevision: 1,
      issuedAt: "2030-01-01T12:00:00.000Z",
      expiresAt: "2030-01-01T12:15:00.000Z",
      status: "stale",
      participants: [
        {
          studentId: "p1",
          role: "passenger",
          sharedFarePaise: 13_717,
          individualEstimatePaise: 11_000,
          consentRequired: true,
          consented: true,
        },
      ],
    }),
    false
  );
});
