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
  assert.equal(routeCalls.length, 4);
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
