import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultDetourSafetyLimits,
  evaluateDetourSafetyLimits,
  getDetourSafetyLimits,
} from "./detour-config.ts";
import { calculateSegmentWiseFare } from "../fare/fare-engine.ts";
import { orderPassengerStopsAlongBaseline } from "./route-ordering.ts";

test("uses default safety limits and respects environment overrides", () => {
  const limits = getDetourSafetyLimits();
  assert.equal(limits.alongRouteCorridorMeters, 500);
  assert.equal(limits.maxAdditionalDistanceMeters, 10_000);
  assert.equal(limits.maxAdditionalDurationSeconds, 1_800);

  const overridden = getDetourSafetyLimits({
    maxAdditionalDistanceMeters: 12_000,
    maxAdditionalDurationSeconds: 2_400,
  });
  assert.equal(overridden.maxAdditionalDistanceMeters, 12_000);
  assert.equal(overridden.maxAdditionalDurationSeconds, 2_400);
});

test("allows reasonable detour like Lakshmi Nagar Porur within safety limits", () => {
  const result = evaluateDetourSafetyLimits({
    baselineDistanceMeters: 27_764,
    additionalDistanceMeters: 4_000,
    additionalDurationSeconds: 900,
    limits: defaultDetourSafetyLimits,
  });

  assert.equal(result.withinSafetyLimits, true);
  assert.equal(result.reason, null);
});

test("rejects excessive distance or duration detours via mandatory safety limits", () => {
  const excessiveDistance = evaluateDetourSafetyLimits({
    baselineDistanceMeters: 27_764,
    additionalDistanceMeters: 15_000,
    additionalDurationSeconds: 900,
  });
  assert.equal(excessiveDistance.withinSafetyLimits, false);
  assert.match(excessiveDistance.reason ?? "", /maximum allowed detour/i);

  const excessiveDuration = evaluateDetourSafetyLimits({
    baselineDistanceMeters: 27_764,
    additionalDistanceMeters: 4_000,
    additionalDurationSeconds: 2_400,
  });
  assert.equal(excessiveDuration.withinSafetyLimits, false);
  assert.match(excessiveDuration.reason ?? "", /minutes/i);
});

test("classifies along-the-way drop-off vs off-corridor detour without losing destination passengers", () => {
  const origin = {
    latitude: 13.012444,
    longitude: 80.00036,
    displayAddress: "REC Main Gate",
    providerPlaceId: "rec-place",
  };
  const destination = {
    latitude: 13.069,
    longitude: 80.195,
    displayAddress: "Koyambedu, Chennai",
    providerPlaceId: "koyambedu-place",
  };
  const geometry = [
    { latitude: 13.012444, longitude: 80.00036 },
    { latitude: 13.052, longitude: 80.11 },
    { latitude: 13.069, longitude: 80.195 },
  ];

  const ordering = orderPassengerStopsAlongBaseline({
    geometry,
    origin,
    destination,
    maxCorridorDistanceMeters: 500,
    passengers: [
      {
        id: "p-along",
        bikeTaxiEstimatePaise: 18_000,
        location: {
          latitude: 13.0525,
          longitude: 80.11,
          displayAddress: "Maduravoyal",
          providerPlaceId: "maduravoyal-place",
        },
      },
      {
        id: "p-detour",
        bikeTaxiEstimatePaise: 25_000,
        location: {
          latitude: 13.033,
          longitude: 80.16,
          displayAddress: "Lakshmi Nagar, Porur",
          providerPlaceId: "porur-place",
        },
      },
      {
        id: "p-dest",
        bikeTaxiEstimatePaise: 28_000,
        location: destination,
      },
    ],
  });

  assert.equal(ordering.success, true);
  if (ordering.success) {
    assert.equal(ordering.destinationPassengers.length, 1);
    assert.equal(ordering.stops.length, 2);
    assert.equal(ordering.stops[0].passengers[0].id, "p-along");
    assert.equal(ordering.stops[0].requiresReview, false);
    assert.equal(ordering.stops[1].passengers[0].id, "p-detour");
    assert.equal(ordering.stops[1].requiresReview, true);
  }
});

test("reconciles segment-based fares across host, along-route, and detour passengers", () => {
  const result = calculateSegmentWiseFare({
    totalVehicleFarePaise: 60_000,
    segments: [
      { distanceMeters: 20_000 },
      { distanceMeters: 6_000 },
      { distanceMeters: 6_000 },
    ],
    host: { id: "host", bikeTaxiEstimatePaise: 25_000 },
    passengers: [
      { id: "p-along", bikeTaxiEstimatePaise: 18_000, dropOffAfterSegment: 1 },
      { id: "p-detour", bikeTaxiEstimatePaise: 25_000, dropOffAfterSegment: 2 },
    ],
  });

  assert.equal(result.success, true);
  if (result.success) {
    const totalAllocated = result.participants.reduce(
      (sum, participant) => sum + participant.sharedFarePaise,
      0
    );
    assert.equal(totalAllocated, 60_000);

    const pAlong = result.participants.find((p) => p.participantId === "p-along");
    const pDetour = result.participants.find(
      (p) => p.participantId === "p-detour"
    );
    const host = result.participants.find((p) => p.participantId === "host");
    assert.ok(pAlong && pDetour && host);
    assert.ok(pAlong.sharedFarePaise < pDetour.sharedFarePaise);
    assert.ok(pDetour.sharedFarePaise < host.sharedFarePaise);
    assert.equal(pAlong.comparisonStatus, "savings");
  }
});
