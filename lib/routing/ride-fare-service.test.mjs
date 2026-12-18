import assert from "node:assert/strict";
import test from "node:test";
import { recMainGate } from "../locations/rec-main-gate.ts";
import { GoogleRoutesProviderError } from "./google-routes-provider.ts";
import { createRideFareQuoteService } from "./ride-fare-service.ts";

const originCoordinate = { latitude: 13.08, longitude: 80.27 };
const firstDropoffCoordinate = { latitude: 13.05, longitude: 80.24 };
const secondDropoffCoordinate = { latitude: 13.03, longitude: 80.22 };
const destinationCoordinate = { latitude: 13, longitude: 80.2 };
const routeGeometry = [
  originCoordinate,
  firstDropoffCoordinate,
  secondDropoffCoordinate,
  destinationCoordinate,
];

const ride = {
  id: "ride-1",
  host_id: "host-1",
  pickup_location: "REC campus",
  pickup_latitude: null,
  pickup_longitude: null,
  destination: "Chennai airport",
  destination_place_id: null,
  departure_time: "2030-01-01T10:00:00.000Z",
  status: "ready_to_depart",
  estimated_total_fare: "800.00",
  estimated_individual_fare: "300.00",
};

const activeMemberships = [
  { student_id: "passenger-2", membership_status: "active" },
  { student_id: "passenger-1", membership_status: "active" },
  { student_id: "pending-student", membership_status: "pending" },
];

const joinRequests = [
  {
    student_id: "passenger-1",
    status: "approved",
    dropoff_location: "Poonamallee",
    dropoff_place_id: null,
    estimated_individual_fare: "200.00",
  },
  {
    student_id: "passenger-2",
    status: "approved",
    dropoff_location: "Guindy",
    dropoff_place_id: null,
    estimated_individual_fare: "350.00",
  },
  {
    student_id: "inactive-student",
    status: "approved",
    dropoff_location: "Unused location",
    dropoff_place_id: null,
    estimated_individual_fare: "99.00",
  },
  {
    student_id: "pending-student",
    status: "pending",
    dropoff_location: "Pending location",
    dropoff_place_id: null,
    estimated_individual_fare: "99.00",
  },
];

function makeDataSource(overrides = {}) {
  const calls = [];
  const baseSource = {
    async getAuthenticatedStudent() {
      calls.push("getAuthenticatedStudent");
      return {
        data: {
          id: "host-1",
          email: "host@rajalakshmi.edu.in",
          emailConfirmed: true,
        },
        error: false,
      };
    },
    async getRide(rideId) {
      calls.push(["getRide", rideId]);
      return { data: ride, error: false };
    },
    async getActiveMemberships(rideId) {
      calls.push(["getActiveMemberships", rideId]);
      return { data: activeMemberships, error: false };
    },
    async getApprovedJoinRequests(rideId) {
      calls.push(["getApprovedJoinRequests", rideId]);
      return { data: joinRequests, error: false };
    },
    ...overrides,
  };

  const dataSource = {
    getAuthenticatedStudent: baseSource.getAuthenticatedStudent,
    async getFareInputSnapshot(rideId) {
      calls.push(["getFareInputSnapshot", rideId]);
      if (typeof overrides.getFareInputSnapshot === "function") {
        return overrides.getFareInputSnapshot(rideId);
      }
      const [rideResult, membershipsResult, requestsResult] = await Promise.all([
        baseSource.getRide(rideId),
        baseSource.getActiveMemberships(rideId),
        baseSource.getApprovedJoinRequests(rideId),
      ]);
      return {
        data: {
          fare_revision: overrides.fareRevision ?? 1,
          ride: rideResult.data,
          active_members: membershipsResult.data,
          approved_join_requests: requestsResult.data,
          approved_detour_reviews: overrides.approvedDetourReviews ?? [],
        },
        error: false,
      };
    },
  };

  return { dataSource, calls };
}

function getCoordinate(waypoint) {
  if ("location" in waypoint && waypoint.location) {
    return waypoint.location;
  }
  if ("placeId" in waypoint && waypoint.placeId) {
    if (waypoint.placeId === "place-poonamallee") return firstDropoffCoordinate;
    if (waypoint.placeId === "place-guindy") return secondDropoffCoordinate;
    return destinationCoordinate;
  }
  const address = waypoint.address.toLowerCase();
  if (address === "rec campus") return originCoordinate;
  if (address === "poonamallee") return firstDropoffCoordinate;
  if (address === "guindy") return secondDropoffCoordinate;
  if (address === "chennai airport") return destinationCoordinate;
  if (address === "off-route") return { latitude: 13.08, longitude: 80.4 };
  throw new Error(`Unexpected mocked route address: ${waypoint.address}`);
}

function makeRoute(request, distances, geometry = routeGeometry) {
  const waypoints = [
    request.origin,
    ...request.intermediateStops,
    request.destination,
  ];
  assert.equal(distances.length, waypoints.length - 1);
  const legs = distances.map((distanceMeters, index) => ({
    startLocation: {
      id: waypoints[index].id,
      location: getCoordinate(waypoints[index]),
    },
    endLocation: {
      id: waypoints[index + 1].id,
      location: getCoordinate(waypoints[index + 1]),
    },
    distanceMeters,
  }));
  return {
    geometry,
    totalDistanceMeters: distances.reduce((total, distance) => total + distance, 0),
    legs,
  };
}

function makeRoutingProvider({ offRoute = false } = {}) {
  const calls = [];
  const provider = {
    async calculateDrivingRoute(request) {
      calls.push(request);
      if (calls.length === 1) {
        return makeRoute(request, [30_000]);
      }

      if (calls.length === 2) {
        if (offRoute) {
          const remoteGeometry = [
            originCoordinate,
            { latitude: 13.04, longitude: 80.34 },
            destinationCoordinate,
          ];
          return makeRoute(
            request,
            Array(request.intermediateStops.length + 1).fill(10_000),
            remoteGeometry
          );
        }
        return makeRoute(
          request,
          Array(request.intermediateStops.length + 1).fill(10_000)
        );
      }

      return makeRoute(
        request,
        Array(request.intermediateStops.length + 1).fill(10_000)
      );
    },
  };
  return { provider, calls };
}

function makeService(dataSource, provider, extra = {}) {
  return createRideFareQuoteService({
    dataSource,
    routingProvider: provider,
    now: () => Date.parse("2029-01-01T00:00:00.000Z"),
    ...extra,
  });
}

test("authorizes the host, orders approved active passengers, and calculates road-segment fares", async () => {
  const { dataSource, calls: dataCalls } = makeDataSource();
  const { provider, calls: routeCalls } = makeRoutingProvider();
  const service = makeService(dataSource, provider);

  const result = await service.calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.equal(result.quote.rideId, "ride-1");
  assert.equal(result.quote.totalVehicleFarePaise, 80_000);
  assert.deepEqual(
    result.quote.segments.map((segment) => segment.distanceMeters),
    [10_000, 10_000, 10_000]
  );
  assert.deepEqual(
    result.quote.participants.map((participant) => participant.participantId),
    ["host-1", "passenger-1", "passenger-2"]
  );
  assert.equal(result.quote.participants[0].role, "host");
  assert.equal(
    result.quote.participants.some(
      (participant) =>
        participant.participantId === "inactive-student" ||
        participant.participantId === "pending-student"
    ),
    false
  );
  assert.equal(
    result.quote.participants.reduce(
      (total, participant) => total + participant.sharedFarePaise,
      0
    ),
    80_000
  );
  assert.equal(routeCalls.length, 3);
  assert.deepEqual(
    routeCalls[2].intermediateStops.map((stop) => stop.address),
    ["Poonamallee", "Guindy"]
  );
  assert.ok(dataCalls.some((call) => Array.isArray(call) && call[0] === "getActiveMemberships"));
  assert.ok(dataCalls.some((call) => Array.isArray(call) && call[0] === "getApprovedJoinRequests"));
});

test("routes approved passenger drop-offs by their saved Place IDs", async () => {
  const { dataSource } = makeDataSource({
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-1",
            status: "approved",
            dropoff_location: "Poonamallee",
            dropoff_place_id: "place-poonamallee",
            estimated_individual_fare: "200.00",
          },
          {
            student_id: "passenger-2",
            status: "approved",
            dropoff_location: "Guindy",
            dropoff_place_id: "place-guindy",
            estimated_individual_fare: "350.00",
          },
        ],
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.deepEqual(
    calls[1].intermediateStops.map((stop) => stop.placeId),
    ["place-guindy", "place-poonamallee"]
  );
  assert.deepEqual(
    calls[2].intermediateStops.map((stop) => stop.placeId),
    ["place-poonamallee", "place-guindy"]
  );
  assert.equal(
    calls[2].intermediateStops.some((stop) => "address" in stop),
    false
  );
});

test("groups participants by Place ID rather than their formatted address", async () => {
  const { dataSource } = makeDataSource({
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-1",
            status: "approved",
            dropoff_location: "Poonamallee, Chennai",
            dropoff_place_id: "place-poonamallee",
            estimated_individual_fare: "200.00",
          },
          {
            student_id: "passenger-2",
            status: "approved",
            dropoff_location: "Poonamallee, Tiruvallur",
            dropoff_place_id: "place-poonamallee",
            estimated_individual_fare: "350.00",
          },
        ],
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls[1].intermediateStops.map((stop) => stop.placeId),
    ["place-poonamallee"]
  );
});

test("uses stored pickup coordinates for newly created rides", async () => {
  const { dataSource } = makeDataSource({
    async getRide() {
      return {
        data: {
          ...ride,
          pickup_latitude: recMainGate.latitude,
          pickup_longitude: recMainGate.longitude,
        },
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.deepEqual(calls[0].origin, {
    id: "origin",
    location: {
      latitude: recMainGate.latitude,
      longitude: recMainGate.longitude,
    },
  });
});

test("uses the stored destination Place ID when requesting a route", async () => {
  const placeId = "ChIJtestdestination123";
  const { dataSource } = makeDataSource({
    async getRide() {
      return {
        data: { ...ride, destination_place_id: placeId },
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.deepEqual(calls[0].destination, {
    id: "destination",
    placeId,
  });
});

test("rejects partial or invalid pickup coordinates without falling back to text", async () => {
  const invalidCoordinatePairs = [
    { pickup_latitude: recMainGate.latitude, pickup_longitude: null },
    { omitPickupLatitude: true, pickup_longitude: null },
    { pickup_latitude: 91, pickup_longitude: recMainGate.longitude },
    { pickup_latitude: recMainGate.latitude, pickup_longitude: 181 },
    { pickup_latitude: Number.NaN, pickup_longitude: recMainGate.longitude },
    {
      pickup_latitude: String(recMainGate.latitude),
      pickup_longitude: recMainGate.longitude,
    },
  ];

  for (const coordinates of invalidCoordinatePairs) {
    const { omitPickupLatitude, ...coordinateFields } = coordinates;
    const invalidRide = { ...ride, ...coordinateFields };
    if (omitPickupLatitude) {
      delete invalidRide.pickup_latitude;
    }
    const { dataSource } = makeDataSource({
      async getRide() {
        return { data: invalidRide, error: false };
      },
    });
    const { provider, calls } = makeRoutingProvider();
    const result = await makeService(dataSource, provider).calculate("ride-1");

    assert.equal(result.success, false);
    assert.equal(result.code, "INVALID_RIDE_DATA");
    assert.equal(calls.length, 0);
  }
});

test("reuses the passenger-resolution route when its stop order is already correct", async () => {
  const { dataSource } = makeDataSource({
    async getActiveMemberships() {
      return {
        data: [{ student_id: "passenger-1", membership_status: "active" }],
        error: false,
      };
    },
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-1",
            status: "approved",
            dropoff_location: "Poonamallee",
            estimated_individual_fare: "200.00",
          },
        ],
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();
  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].origin, {
    id: "origin",
    address: "REC campus",
  });
});

test("uses one direct route when all active passengers get off at the destination", async () => {
  const { dataSource } = makeDataSource({
    async getActiveMemberships() {
      return {
        data: [{ student_id: "passenger-1", membership_status: "active" }],
        error: false,
      };
    },
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-1",
            status: "approved",
            dropoff_location: "Chennai airport",
            estimated_individual_fare: "200.00",
          },
        ],
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();
  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.equal(calls.length, 1);
  assert.equal(result.quote.participants.length, 2);
});

test("refuses access to non-hosts before validating participants or calling routing", async () => {
  const { dataSource, calls: dataCalls } = makeDataSource({
    async getAuthenticatedStudent() {
      return {
        data: {
          id: "another-student",
          email: "student@rajalakshmi.edu.in",
          emailConfirmed: true,
        },
        error: false,
      };
    },
  });
  const { provider, calls: routeCalls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, false);
  assert.equal(result.code, "RIDE_UNAVAILABLE");
  assert.equal(routeCalls.length, 0);
  assert.equal(
    dataCalls.some(
      (call) => Array.isArray(call) && call[0] === "getFareInputSnapshot"
    ),
    true
  );
});

test("refuses authoritative fare quote generation when called by an active passenger", async () => {
  const { dataSource } = makeDataSource({
    async getAuthenticatedStudent() {
      return {
        data: {
          id: "passenger-1",
          email: "student@rajalakshmi.edu.in",
          emailConfirmed: true,
        },
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, false);
  assert.equal(result.code, "RIDE_UNAVAILABLE");
  assert.equal(calls.length, 0);
});

test("requests only the baseline route when no approved active passengers exist and quotes host only", async () => {
  const { dataSource } = makeDataSource({
    async getActiveMemberships() {
      return { data: [], error: false };
    },
    async getApprovedJoinRequests() {
      return { data: [], error: false };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, true, result.message);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].intermediateStops.length, 0);
  assert.deepEqual(
    result.quote.participants.map((participant) => ({
      participantId: participant.participantId,
      sharedFarePaise: participant.sharedFarePaise,
    })),
    [{ participantId: "host-1", sharedFarePaise: 80_000 }]
  );
});

test("does not request routes when an active passenger lacks an approved request", async () => {
  const { dataSource } = makeDataSource({
    async getActiveMemberships() {
      return {
        data: [{ student_id: "passenger-1", membership_status: "active" }],
        error: false,
      };
    },
    async getApprovedJoinRequests() {
      return { data: [], error: false };
    },
  });
  const { provider, calls } = makeRoutingProvider();

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, false);
  assert.equal(result.code, "MISSING_APPROVED_REQUEST");
  assert.equal(calls.length, 0);
});

test("rejects missing drop-offs and invalid passenger fares before routing", async () => {
  const missingDropoffSource = makeDataSource({
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-2",
            status: "approved",
            dropoff_location: null,
            estimated_individual_fare: "350.00",
          },
        ],
        error: false,
      };
    },
  });
  const noRouteProvider = makeRoutingProvider();
  const missingDropoff = await makeService(
    missingDropoffSource.dataSource,
    noRouteProvider.provider
  ).calculate("ride-1");
  assert.equal(missingDropoff.success, false);
  assert.equal(missingDropoff.code, "MISSING_DROPOFF");
  assert.equal(noRouteProvider.calls.length, 0);

  const invalidFareSource = makeDataSource({
    async getActiveMemberships() {
      return {
        data: [{ student_id: "passenger-2", membership_status: "active" }],
        error: false,
      };
    },
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-2",
            status: "approved",
            dropoff_location: "Guindy",
            estimated_individual_fare: "-1.00",
          },
        ],
        error: false,
      };
    },
  });
  const invalidFareProvider = makeRoutingProvider();
  const invalidFare = await makeService(
    invalidFareSource.dataSource,
    invalidFareProvider.provider
  ).calculate("ride-1");
  assert.equal(invalidFare.success, false);
  assert.equal(invalidFare.code, "INVALID_FARE");
  assert.equal(invalidFareProvider.calls.length, 0);
});

test("rejects detours for review without requesting a final route", async () => {
  const { dataSource } = makeDataSource({
    async getActiveMemberships() {
      return {
        data: [{ student_id: "passenger-1", membership_status: "active" }],
        error: false,
      };
    },
    async getApprovedJoinRequests() {
      return {
        data: [
          {
            student_id: "passenger-1",
            status: "approved",
            dropoff_location: "Off-route",
            estimated_individual_fare: "200.00",
          },
        ],
        error: false,
      };
    },
  });
  const { provider, calls } = makeRoutingProvider({ offRoute: true });

  const logEntries = [];
  const originalConsoleWarn = console.warn;
  console.warn = (...args) => logEntries.push(args);

  let result;
  try {
    result = await makeService(dataSource, provider).calculate("ride-1");
  } finally {
    console.warn = originalConsoleWarn;
  }

  assert.equal(result.success, false);
  assert.equal(result.code, "DETOUR_REQUIRES_REVIEW");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].polylineQuality, "HIGH_QUALITY");
  assert.equal(calls[1].polylineQuality, undefined);
  assert.equal(logEntries.length, 1);
  assert.equal(
    logEntries[0][1],
    "validationCode=dropoff.outside_baseline_corridor"
  );
  assert.ok(logEntries[0].includes("stage=baseline"));
  assert.ok(logEntries[0].includes("corridorThresholdMeters=500"));
  assert.ok(logEntries[0].includes("dropoffOrdinal=1"));
  assert.ok(
    logEntries[0].some((field) => /^distanceFromRouteMeters=\d+\.\d$/.test(field))
  );
  assert.ok(logEntries[0].every((field) => typeof field === "string"));
  const serializedLog = JSON.stringify(logEntries);
  assert.equal(serializedLog.includes("Off-route"), false);
  assert.equal(serializedLog.includes("passenger-1"), false);
  assert.equal(serializedLog.includes("13.08"), false);
});

test("returns a safe unavailable-route failure from the provider", async () => {
  const { dataSource } = makeDataSource();
  const provider = {
    async calculateDrivingRoute() {
      throw new GoogleRoutesProviderError(
        "NO_ROUTE",
        "Provider detail should not be exposed."
      );
    },
  };

  const result = await makeService(dataSource, provider).calculate("ride-1");

  assert.equal(result.success, false);
  assert.equal(result.code, "ROUTING_UNAVAILABLE");
  assert.equal(result.message.includes("Provider detail"), false);
});

test("writes primitive, safe routing diagnostics with the response HTTP status", async () => {
  const { dataSource } = makeDataSource();
  let routeCall = 0;
  const provider = {
    async calculateDrivingRoute(request) {
      routeCall += 1;
      if (routeCall === 1) {
        return makeRoute(request, [30_000]);
      }
      throw new GoogleRoutesProviderError(
        "MALFORMED_RESPONSE",
        "Response details must not be logged.",
        200,
        "route.distance_mismatch",
        {
          routeDistanceMeters: 15000,
          summedLegDistanceMeters: 12345,
          differenceMeters: 2655,
          numberOfLegs: 3,
        }
      );
    },
  };
  const logEntries = [];
  const originalConsoleWarn = console.warn;
  console.warn = (...args) => logEntries.push(args);

  let result;
  try {
    result = await makeService(dataSource, provider).calculate("ride-1");
  } finally {
    console.warn = originalConsoleWarn;
  }

  assert.equal(result.success, false);
  assert.equal(result.code, "ROUTING_UNAVAILABLE");
  assert.deepEqual(logEntries, [
    [
      "Ride fare route provider failure",
      "stage=dropoff_resolution",
      "providerCode=MALFORMED_RESPONSE",
      "diagnosticCode=route.distance_mismatch",
      "httpStatus=200",
      "providerStatus=none",
      "providerReason=none",
      "retryAfterSeconds=none",
      "routeDistanceMeters=15000",
      "summedLegDistanceMeters=12345",
      "differenceMeters=2655",
      "numberOfLegs=3",
    ],
  ]);
  assert.ok(logEntries[0].every((field) => typeof field === "string"));
  const serializedLog = JSON.stringify(logEntries);
  assert.equal(serializedLog.includes("Response details"), false);
  assert.equal(serializedLog.includes("test-google-key"), false);
  assert.equal(serializedLog.includes("REC campus"), false);
  assert.equal(serializedLog.includes("Chennai airport"), false);
  assert.equal(serializedLog.includes("passenger-"), false);
});

test("scales from 1 to 6 distinct passengers (7-person cab) with bounded route calls and exact fare reconciliation", async () => {
  const { createSignedFareQuoteBundle, verifySignedFareQuoteBundle } =
    await import("../fare/quote-bundle.ts");

  for (let passengerCount = 1; passengerCount <= 6; passengerCount += 1) {
    const rideId = "11111111-1111-4111-8111-111111111111";
    const hostId = "22222222-2222-4222-8222-222222222222";
    const memberships = [
      { student_id: hostId, role: "host", membership_status: "active" },
    ];
    const approvedRequests = [];
    for (let index = 1; index <= passengerCount; index += 1) {
      const studentId = `33333333-3333-4333-8333-33333333330${index}`;
      memberships.push({
        student_id: studentId,
        role: "passenger",
        membership_status: "active",
      });
      approvedRequests.push({
        student_id: studentId,
        status: "approved",
        dropoff_location: `Stop ${index}, Chennai`,
        dropoff_place_id: `place-stop-${index}`,
        estimated_individual_fare: 90 + index * 10,
      });
    }

    const { dataSource } = makeDataSource({
      async getAuthenticatedStudent() {
        return {
          data: {
            id: hostId,
            email: "host@rajalakshmi.edu.in",
            emailConfirmed: true,
          },
          error: null,
        };
      },
      async getFareInputSnapshot() {
        return {
          data: {
            fare_revision: 1,
            ride: {
              id: rideId,
              host_id: hostId,
              pickup_location: "REC Main Gate",
              destination: "Chennai Central",
              destination_place_id: "place-central",
              pickup_latitude: 13.0089,
              pickup_longitude: 80.0034,
              departure_time: "2099-01-01T10:00:00.000Z",
              status: "open",
              estimated_total_fare: 700,
              estimated_individual_fare: 250,
            },
            active_members: memberships,
            approved_join_requests: approvedRequests,
            approved_detour_reviews: [],
          },
          error: null,
        };
      },
    });

    const routeCalls = [];
    const provider = {
      async calculateDrivingRoute(request) {
        routeCalls.push(request);
        if (request.intermediateStops.length === 0) {
          return {
            geometry: [
              { latitude: 13.0089, longitude: 80.0034 },
              { latitude: 13.07, longitude: 80.28 },
            ],
            totalDistanceMeters: 35_000,
            legs: [
              {
                startLocation: { id: "origin", location: { latitude: 13.0089, longitude: 80.0034 } },
                endLocation: { id: "destination", location: { latitude: 13.07, longitude: 80.28 } },
                distanceMeters: 35_000,
                durationSeconds: 3600,
              },
            ],
          };
        }

        const count = request.intermediateStops.length;
        const legs = [];
        for (let i = 0; i <= count; i += 1) {
          const prevLat = 13.0089 + (i / (count + 1)) * 0.0611;
          const prevLng = 80.0034 + (i / (count + 1)) * 0.2766;
          const nextLat = 13.0089 + ((i + 1) / (count + 1)) * 0.0611;
          const nextLng = 80.0034 + ((i + 1) / (count + 1)) * 0.2766;
          legs.push({
            startLocation: {
              id: i === 0 ? "origin" : request.intermediateStops[i - 1].id,
              location: { latitude: prevLat, longitude: prevLng },
            },
            endLocation: {
              id: i === count ? "destination" : request.intermediateStops[i].id,
              location: { latitude: nextLat, longitude: nextLng },
            },
            distanceMeters: 5_000,
            durationSeconds: 500,
          });
        }
        return {
          geometry: [
            { latitude: 13.0089, longitude: 80.0034 },
            { latitude: 13.07, longitude: 80.28 },
          ],
          totalDistanceMeters: 5_000 * (count + 1),
          legs,
        };
      },
    };

    const result = await makeService(dataSource, provider).calculate(rideId);
    assert.equal(result.success, true, `Failed for ${passengerCount} passengers: ${result.message}`);
    assert.ok(routeCalls.length <= 3, `Expected <= 3 route calls for ${passengerCount} passengers, got ${routeCalls.length}`);
    assert.equal(result.quote.participants.length, passengerCount + 1);
    assert.equal(
      result.quote.participants.reduce((sum, p) => sum + p.sharedFarePaise, 0),
      70_000
    );

    if (passengerCount === 6) {
      const testSecret = Buffer.alloc(32, 7).toString("base64");
      const signed = createSignedFareQuoteBundle(
        result.quote,
        testSecret
      );
      assert.equal(signed.success, true);
      const verified = verifySignedFareQuoteBundle(
        signed.bundle.payloadBase64,
        signed.bundle.signatureHex,
        testSecret
      );
      assert.equal(verified, true);
      assert.equal(signed.bundle.payload.participants.length, 7);
    }
  }
});

test("previewDetour reuses provided dropoffCoordinate without calling dropoff_resolution", async () => {
  const { dataSource } = makeDataSource({
    async getFareInputSnapshot() {
      return {
        data: {
          fare_revision: 1,
          ride: {
            id: "ride-preview",
            host_id: "host-1",
            pickup_location: "REC Main Gate",
            destination: "Koyambedu",
            destination_place_id: "place-koyambedu",
            pickup_latitude: 13.0089,
            pickup_longitude: 80.0034,
            departure_time: "2099-01-01T10:00:00.000Z",
            status: "open",
            estimated_total_fare: 500,
            estimated_individual_fare: 200,
          },
          active_members: [
            { student_id: "host-1", role: "host", membership_status: "active" },
          ],
          approved_join_requests: [],
          approved_detour_reviews: [],
        },
        error: null,
      };
    },
  });

  const routeCalls = [];
  const provider = {
    async calculateDrivingRoute(request) {
      routeCalls.push(request);
      if (request.intermediateStops.length === 0) {
        return makeRoute(request, [28_000]);
      }
      return makeRoute(request, [14_000, 14_000]);
    },
  };

  const result = await makeService(dataSource, provider).previewDetour({
    rideId: "ride-preview",
    passengerId: "passenger-1",
    dropoffAddress: "Porur, Chennai",
    dropoffPlaceId: "place-porur",
    dropoffCoordinate: { latitude: 13.035, longitude: 80.105 },
    bikeTaxiEstimatePaise: 12_000,
  });

  assert.equal(result.success, true, result.message);
  assert.equal(routeCalls.length, 2);
});

test("maps Google Routes HTTP 429 to a clear recoverable message with retry-after hint", async () => {
  const { dataSource } = makeDataSource();
  let routeCall = 0;
  const provider = {
    async calculateDrivingRoute(request) {
      routeCall += 1;
      if (routeCall === 1) {
        return makeRoute(request, [30_000]);
      }
      throw new GoogleRoutesProviderError(
        "HTTP_ERROR",
        "Google Routes returned HTTP 429.",
        429,
        undefined,
        undefined,
        {
          providerStatus: "RESOURCE_EXHAUSTED",
          providerReason: "RATE_LIMIT_EXCEEDED",
          retryAfterSeconds: 15,
        }
      );
    },
  };

  const result = await makeService(dataSource, provider).calculate("ride-1");
  assert.equal(result.success, false);
  assert.equal(result.code, "ROUTING_UNAVAILABLE");
  assert.match(result.message, /high demand/i);
  assert.match(result.message, /15 seconds/i);
});

test("keeps along-route Porur as along_the_way when Iyyappanthangal is off-route and isolates host approval & fare quote gating", async () => {
  const originCoord = { latitude: 13.0, longitude: 80.0 };
  const guindyCoord = { latitude: 13.0, longitude: 80.3 };
  const porurCoord = { latitude: 13.0, longitude: 80.12 }; // on baseline
  const iyyappanthangalCoord = { latitude: 13.015, longitude: 80.15 }; // ~1.67 km off-route (> 500m)

  let approvedDetourReviews = [];
  const makeMultiPassengerDataSource = () =>
    makeDataSource({
      async getFareInputSnapshot() {
        return {
          data: {
            fare_revision: 1,
            ride: {
              id: "ride-guindy",
              host_id: "host-1",
              pickup_location: "REC Main Gate",
              destination: "Guindy",
              destination_place_id: "place-guindy",
              pickup_latitude: originCoord.latitude,
              pickup_longitude: originCoord.longitude,
              departure_time: "2099-01-01T10:00:00.000Z",
              status: "open",
              estimated_total_fare: 600,
              estimated_individual_fare: 250,
            },
            active_members: [
              { student_id: "host-1", role: "host", membership_status: "active" },
              { student_id: "porur-student", role: "passenger", membership_status: "active" },
              { student_id: "iyyap-student", role: "passenger", membership_status: "active" },
            ],
            approved_join_requests: [
              {
                student_id: "porur-student",
                status: "approved",
                dropoff_location: "Porur, Chennai",
                dropoff_place_id: "place-porur",
                estimated_individual_fare: 120,
              },
              {
                student_id: "iyyap-student",
                status: "approved",
                dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
                dropoff_place_id: "place-iyyap",
                estimated_individual_fare: 140,
              },
            ],
            approved_detour_reviews: approvedDetourReviews,
          },
          error: null,
        };
      },
    });

  const routeCalls = [];
  const coordForPlace = (placeId) => {
    if (placeId === "place-porur") return porurCoord;
    if (placeId === "place-iyyap") return iyyappanthangalCoord;
    return guindyCoord;
  };
  const provider = {
    async calculateDrivingRoute(request) {
      routeCalls.push(request);
      if (request.intermediateStops.length === 0) {
        return {
          geometry: [originCoord, guindyCoord],
          totalDistanceMeters: 30_400,
          legs: [
            {
              startLocation: { id: "origin", location: originCoord },
              endLocation: { id: "destination", location: guindyCoord },
              distanceMeters: 30_400,
              durationSeconds: 3780, // 63 min
            },
          ],
        };
      }
      const legs = [];
      let prevLoc = originCoord;
      let prevId = "origin";
      request.intermediateStops.forEach((stop, index) => {
        const nextLoc = stop.location ?? coordForPlace(stop.placeId);
        legs.push({
          startLocation: { id: prevId, location: prevLoc },
          endLocation: { id: stop.id, location: nextLoc },
          distanceMeters: index === 0 ? 12_000 : 5_000,
          durationSeconds: index === 0 ? 1400 : 640,
        });
        prevLoc = nextLoc;
        prevId = stop.id;
      });
      legs.push({
        startLocation: { id: prevId, location: prevLoc },
        endLocation: { id: "destination", location: guindyCoord },
        distanceMeters: 15_400,
        durationSeconds: 2040,
      });
      return {
        geometry: [originCoord, guindyCoord],
        totalDistanceMeters: 32_400,
        legs,
      };
    },
  };

  // 1 & 2. Host detour evaluation produces ONLY Iyyappanthangal, NOT Porur, in a single <=3 call pass.
  const hostEval = await makeService(
    makeMultiPassengerDataSource().dataSource,
    provider
  ).evaluateHostDetourReviews("ride-guindy");

  assert.equal(hostEval.success, true);
  assert.ok(
    routeCalls.length <= 3,
    `Expected <= 3 route calls for shared host evaluation, got ${routeCalls.length}`
  );
  assert.equal(hostEval.reviews.length, 1);
  assert.equal(hostEval.reviews[0].studentId, "iyyap-student");
  assert.equal(
    hostEval.reviews[0].dropoffLocation,
    "Moovendhar Nagar, Iyyappanthangal"
  );
  assert.equal(hostEval.reviews[0].classification, "detour_required");

  // 3. Per-passenger previewDetour keeps Porur as along_the_way and Iyyappanthangal as detour_required.
  const porurPreview = await makeService(
    makeMultiPassengerDataSource().dataSource,
    provider
  ).previewDetour({
    rideId: "ride-guindy",
    passengerId: "porur-student",
    dropoffAddress: "Porur, Chennai",
    dropoffPlaceId: "place-porur",
    dropoffCoordinate: porurCoord,
    bikeTaxiEstimatePaise: 12_000,
  });
  assert.equal(porurPreview.success, true);
  assert.equal(porurPreview.comparison.classification, "along_the_way");

  const iyyapPreview = await makeService(
    makeMultiPassengerDataSource().dataSource,
    provider
  ).previewDetour({
    rideId: "ride-guindy",
    passengerId: "iyyap-student",
    dropoffAddress: "Moovendhar Nagar, Iyyappanthangal",
    dropoffPlaceId: "place-iyyap",
    dropoffCoordinate: iyyappanthangalCoord,
    bikeTaxiEstimatePaise: 14_000,
  });
  assert.equal(iyyapPreview.success, true);
  assert.equal(iyyapPreview.comparison.classification, "detour_required");

  // 4. Fare quote remains blocked while Iyyappanthangal approval is pending or rejected.
  const pendingQuote = await makeService(
    makeMultiPassengerDataSource().dataSource,
    provider
  ).calculate("ride-guindy");
  assert.equal(pendingQuote.success, false);
  assert.equal(pendingQuote.code, "DETOUR_REQUIRES_REVIEW");

  approvedDetourReviews = [
    {
      student_id: "iyyap-student",
      route_revision: 1,
      host_decision: "rejected",
      passenger_decision: "accepted",
      dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
      dropoff_place_id: "place-iyyap",
    },
  ];
  const rejectedQuote = await makeService(
    makeMultiPassengerDataSource().dataSource,
    provider
  ).calculate("ride-guindy");
  assert.equal(rejectedQuote.success, false);
  assert.equal(rejectedQuote.code, "DETOUR_REQUIRES_REVIEW");

  // 5. After approving Iyyappanthangal (with no Porur review needed), fare quote succeeds with distinct participants.
  approvedDetourReviews = [
    {
      student_id: "iyyap-student",
      route_revision: 1,
      host_decision: "approved",
      passenger_decision: "accepted",
      dropoff_location: "Moovendhar Nagar, Iyyappanthangal",
      dropoff_place_id: "place-iyyap",
    },
  ];
  const approvedQuote = await makeService(
    makeMultiPassengerDataSource().dataSource,
    provider
  ).calculate("ride-guindy");
  assert.equal(approvedQuote.success, true, approvedQuote.message);
  assert.deepEqual(
    approvedQuote.quote.participants.map((p) => p.participantId),
    ["host-1", "porur-student", "iyyap-student"]
  );
  assert.equal(
    approvedQuote.quote.participants.reduce((s, p) => s + p.sharedFarePaise, 0),
    60_000
  );
});

test("enforces DETOUR_SAFETY_LIMIT_EXCEEDED inside evaluateHostDetourReviews", async () => {
  const originCoord = { latitude: 13.0, longitude: 80.0 };
  const guindyCoord = { latitude: 13.0, longitude: 80.3 };
  const farDetourCoord = { latitude: 13.12, longitude: 80.15 };

  const { dataSource } = makeDataSource({
    async getFareInputSnapshot() {
      return {
        data: {
          fare_revision: 1,
          ride: {
            id: "ride-safety",
            host_id: "host-1",
            pickup_location: "REC Main Gate",
            destination: "Guindy",
            destination_place_id: "place-guindy",
            pickup_latitude: originCoord.latitude,
            pickup_longitude: originCoord.longitude,
            departure_time: "2099-01-01T10:00:00.000Z",
            status: "open",
            estimated_total_fare: 600,
            estimated_individual_fare: 250,
          },
          active_members: [
            { student_id: "host-1", role: "host", membership_status: "active" },
            { student_id: "far-student", role: "passenger", membership_status: "active" },
          ],
          approved_join_requests: [
            {
              student_id: "far-student",
              status: "approved",
              dropoff_location: "Far Detour, Chennai",
              dropoff_place_id: "place-far",
              estimated_individual_fare: 200,
            },
          ],
          approved_detour_reviews: [],
        },
        error: null,
      };
    },
  });

  const provider = {
    async calculateDrivingRoute(request) {
      if (request.intermediateStops.length === 0) {
        return {
          geometry: [originCoord, guindyCoord],
          totalDistanceMeters: 30_000,
          legs: [
            {
              startLocation: { id: "origin", location: originCoord },
              endLocation: { id: "destination", location: guindyCoord },
              distanceMeters: 30_000,
              durationSeconds: 3600,
            },
          ],
        };
      }
      return {
        geometry: [originCoord, guindyCoord],
        totalDistanceMeters: 55_000, // +25 km exceeds mandatory safety limit
        legs: [
          {
            startLocation: { id: "origin", location: originCoord },
            endLocation: { id: "dropoff-1", location: farDetourCoord },
            distanceMeters: 27_500,
            durationSeconds: 3300,
          },
          {
            startLocation: { id: "dropoff-1", location: farDetourCoord },
            endLocation: { id: "destination", location: guindyCoord },
            distanceMeters: 27_500,
            durationSeconds: 3300,
          },
        ],
      };
    },
  };

  const evalResult = await makeService(dataSource, provider).evaluateHostDetourReviews("ride-safety");
  assert.equal(evalResult.success, true);
  assert.equal(evalResult.reviews.length, 1);
  assert.equal(evalResult.reviews[0].classification, "safety_limit_exceeded");
});

test("does not mark along-route passengers for host approval when combined road distance exceeds 500m", async () => {
  const originCoord = { latitude: 13.0, longitude: 80.0 };
  const guindyCoord = { latitude: 13.0, longitude: 80.3 };
  const alongStop1 = { latitude: 13.0, longitude: 80.1 }; // 0m off baseline
  const alongStop2 = { latitude: 13.0, longitude: 80.2 }; // 0m off baseline

  const { dataSource } = makeDataSource({
    async getFareInputSnapshot() {
      return {
        data: {
          fare_revision: 1,
          ride: {
            id: "ride-along-aggregate",
            host_id: "host-1",
            pickup_location: "REC Main Gate",
            destination: "Guindy",
            destination_place_id: "place-guindy",
            pickup_latitude: originCoord.latitude,
            pickup_longitude: originCoord.longitude,
            departure_time: "2099-01-01T10:00:00.000Z",
            status: "open",
            estimated_total_fare: 600,
            estimated_individual_fare: 250,
          },
          active_members: [
            { student_id: "host-1", role: "host", membership_status: "active" },
            { student_id: "along-1", role: "passenger", membership_status: "active" },
            { student_id: "along-2", role: "passenger", membership_status: "active" },
          ],
          approved_join_requests: [
            {
              student_id: "along-1",
              status: "approved",
              dropoff_location: "Porur",
              dropoff_place_id: "place-porur",
              estimated_individual_fare: 120,
            },
            {
              student_id: "along-2",
              status: "approved",
              dropoff_location: "Kathipara",
              dropoff_place_id: "place-kathipara",
              estimated_individual_fare: 180,
            },
          ],
          approved_detour_reviews: [],
        },
        error: null,
      };
    },
  });

  const provider = {
    async calculateDrivingRoute(request) {
      if (request.intermediateStops.length === 0) {
        return {
          geometry: [originCoord, guindyCoord],
          totalDistanceMeters: 30_000,
          legs: [
            {
              startLocation: { id: "origin", location: originCoord },
              endLocation: { id: "destination", location: guindyCoord },
              distanceMeters: 30_000,
              durationSeconds: 3600,
            },
          ],
        };
      }
      const legs = [];
      let prevLoc = originCoord;
      let prevId = "origin";
      request.intermediateStops.forEach((stop) => {
        const nextLoc =
          stop.location ??
          (stop.placeId === "place-porur" ? alongStop1 : alongStop2);
        legs.push({
          startLocation: { id: prevId, location: prevLoc },
          endLocation: { id: stop.id, location: nextLoc },
          distanceMeters: 10_200,
          durationSeconds: 1200,
        });
        prevLoc = nextLoc;
        prevId = stop.id;
      });
      legs.push({
        startLocation: { id: prevId, location: prevLoc },
        endLocation: { id: "destination", location: guindyCoord },
        distanceMeters:
          30_800 - legs.reduce((sum, leg) => sum + leg.distanceMeters, 0),
        durationSeconds: 1200,
      });
      return {
        geometry: [originCoord, guindyCoord],
        totalDistanceMeters: 30_800, // +800m road delta even though both stops are on baseline
        legs,
      };
    },
  };

  const service = makeService(dataSource, provider);
  const hostEval = await service.evaluateHostDetourReviews("ride-along-aggregate");
  assert.equal(hostEval.success, true);
  assert.deepEqual(hostEval.reviews, []);

  const p1Preview = await service.previewDetour({
    rideId: "ride-along-aggregate",
    passengerId: "along-1",
    dropoffAddress: "Porur",
    dropoffPlaceId: "place-porur",
    dropoffCoordinate: alongStop1,
    bikeTaxiEstimatePaise: 12_000,
  });
  assert.equal(p1Preview.success, true);
  assert.equal(p1Preview.comparison.classification, "along_the_way");

  const quoteResult = await service.calculate("ride-along-aggregate");
  assert.equal(quoteResult.success, true, quoteResult.message);
});
