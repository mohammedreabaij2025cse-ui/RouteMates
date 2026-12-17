import assert from "node:assert/strict";
import test from "node:test";
import { recMainGate } from "../locations/rec-main-gate.ts";
import {
  createGoogleRoutesProvider,
  GoogleRoutesProviderError,
} from "./google-routes-provider.ts";

const request = {
  origin: { id: "origin", address: "REC, Chennai" },
  intermediateStops: [
    {
      id: "stop-1",
      location: { latitude: 13.041, longitude: 80.234 },
    },
    { id: "stop-2", address: "Guindy, Chennai" },
  ],
  destination: {
    id: "destination",
    location: { latitude: 13.006, longitude: 80.22 },
  },
};

const responseLegs = [
  {
    distanceMeters: 1234,
    duration: "120s",
    startLocation: {
      latLng: { latitude: 13.082, longitude: 80.27 },
    },
    endLocation: {
      latLng: { latitude: 13.041, longitude: 80.234 },
    },
  },
  {
    distanceMeters: 5678,
    duration: "340.5s",
    startLocation: {
      latLng: { latitude: 13.041, longitude: 80.234 },
    },
    endLocation: {
      latLng: { latitude: 13.035, longitude: 80.24 },
    },
  },
  {
    distanceMeters: 5433,
    duration: "300s",
    startLocation: {
      latLng: { latitude: 13.035, longitude: 80.24 },
    },
    endLocation: {
      latLng: { latitude: 13.006, longitude: 80.22 },
    },
  },
];

function encodePolyline(coordinates) {
  let previousLatitude = 0;
  let previousLongitude = 0;
  let encoded = "";

  function encodeDelta(delta) {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 0x20) {
      encoded += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      value = Math.floor(value / 32);
    }
    encoded += String.fromCharCode(value + 63);
  }

  for (const coordinate of coordinates) {
    const latitude = Math.round(coordinate.latitude * 100_000);
    const longitude = Math.round(coordinate.longitude * 100_000);
    encodeDelta(latitude - previousLatitude);
    encodeDelta(longitude - previousLongitude);
    previousLatitude = latitude;
    previousLongitude = longitude;
  }
  return encoded;
}

const expectedGeometry = [
  { latitude: 38.5, longitude: -120.2 },
  { latitude: 40.7, longitude: -120.95 },
  { latitude: 43.252, longitude: -126.453 },
];

function routePayload(overrides = {}) {
  return {
    routes: [
      {
        distanceMeters: 12345,
        legs: responseLegs,
        polyline: {
          encodedPolyline: encodePolyline(expectedGeometry),
        },
        ...overrides,
      },
    ],
  };
}

function makeResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProvider(fetchImpl, options = {}) {
  return createGoogleRoutesProvider({
    apiKey: "test-google-key",
    fetchImpl,
    ...options,
  });
}

test("accepts an exact route-to-leg distance match and maps ordered driving legs", async () => {
  let fetchUrl;
  let fetchOptions;
  const provider = makeProvider(async (url, options) => {
    fetchUrl = url;
    fetchOptions = options;
    return makeResponse(routePayload());
  });

  const result = await provider.calculateDrivingRoute({
    ...request,
    polylineQuality: "HIGH_QUALITY",
  });

  assert.equal(fetchUrl, "https://routes.googleapis.com/directions/v2:computeRoutes");
  assert.equal(fetchOptions.method, "POST");
  assert.equal(fetchOptions.headers["X-Goog-Api-Key"], "test-google-key");
  assert.equal(
    fetchOptions.headers["X-Goog-FieldMask"],
    [
      "routes.distanceMeters",
      "routes.legs.distanceMeters",
      "routes.legs.duration",
      "routes.legs.startLocation",
      "routes.legs.endLocation",
      "routes.polyline.encodedPolyline",
    ].join(",")
  );

  const body = JSON.parse(fetchOptions.body);
  assert.deepEqual(body.origin, { address: "REC, Chennai" });
  assert.deepEqual(body.intermediates, [
    {
      location: {
        latLng: { latitude: 13.041, longitude: 80.234 },
      },
    },
    { address: "Guindy, Chennai" },
  ]);
  assert.deepEqual(body.destination, {
    location: {
      latLng: { latitude: 13.006, longitude: 80.22 },
    },
  });
  assert.equal(body.travelMode, "DRIVE");
  assert.equal(body.optimizeWaypointOrder, false);
  assert.equal(body.polylineQuality, "HIGH_QUALITY");

  assert.equal(result.totalDistanceMeters, 12345);
  assert.deepEqual(
    result.legs.map((leg) => leg.distanceMeters),
    [1234, 5678, 5433]
  );
  assert.deepEqual(
    result.legs.map((leg) => [
      leg.startLocation.id,
      leg.endLocation.id,
      leg.durationSeconds,
    ]),
    [
      ["origin", "stop-1", 120],
      ["stop-1", "stop-2", 340.5],
      ["stop-2", "destination", 300],
    ]
  );
  assert.equal(result.legs.reduce((sum, leg) => sum + leg.distanceMeters, 0), 12345);
  assert.deepEqual(result.geometry, expectedGeometry);
});

test("serializes the fixed pickup coordinates as a Google Routes location waypoint", async () => {
  let fetchOptions;
  const provider = makeProvider(async (_url, options) => {
    fetchOptions = options;
    return makeResponse(routePayload());
  });

  await provider.calculateDrivingRoute({
    ...request,
    origin: {
      id: "origin",
      location: {
        latitude: recMainGate.latitude,
        longitude: recMainGate.longitude,
      },
    },
  });

  const body = JSON.parse(fetchOptions.body);
  assert.deepEqual(body.origin, {
    location: {
      latLng: {
        latitude: recMainGate.latitude,
        longitude: recMainGate.longitude,
      },
    },
  });
  assert.equal("address" in body.origin, false);
});

test("serializes a selected Place ID as a Google Routes waypoint", async () => {
  let fetchOptions;
  const provider = makeProvider(async (_url, options) => {
    fetchOptions = options;
    return makeResponse(routePayload());
  });

  await provider.calculateDrivingRoute({
    ...request,
    destination: {
      id: "destination",
      placeId: "ChIJtestdestination123",
    },
  });

  const body = JSON.parse(fetchOptions.body);
  assert.deepEqual(body.destination, {
    placeId: "ChIJtestdestination123",
  });
});
test("reports a missing route clearly", async () => {
  const provider = makeProvider(async () => makeResponse({ routes: [] }));

  await assert.rejects(
    provider.calculateDrivingRoute(request),
    (error) =>
      error instanceof GoogleRoutesProviderError &&
      error.code === "NO_ROUTE" &&
      error.status === 200
  );
});

test("rejects malformed provider responses", async () => {
  const malformedProvider = makeProvider(async () => makeResponse({}));
  await assert.rejects(
    malformedProvider.calculateDrivingRoute(request),
    (error) =>
      error instanceof GoogleRoutesProviderError &&
      error.code === "MALFORMED_RESPONSE"
  );
});

test("allows only a one-meter route-to-leg rounding difference and uses summed legs", async () => {
  const logEntries = [];
  const originalConsoleWarn = console.warn;
  console.warn = (...args) => logEntries.push(args);

  try {
    for (const routeDistanceMeters of [12346, 12344]) {
      const provider = makeProvider(async () =>
        makeResponse(routePayload({ distanceMeters: routeDistanceMeters }))
      );
      const result = await provider.calculateDrivingRoute(request);
      assert.equal(result.totalDistanceMeters, 12345);
      assert.equal(
        result.legs.reduce((sum, leg) => sum + leg.distanceMeters, 0),
        12345
      );
    }
  } finally {
    console.warn = originalConsoleWarn;
  }

  assert.deepEqual(
    logEntries,
    [1, -1].map((differenceMeters) => [
      "Google Routes route distance rounding difference",
      "diagnosticCode=route.distance_rounding_difference",
      `routeDistanceMeters=${12345 + differenceMeters}`,
      "summedLegDistanceMeters=12345",
      `differenceMeters=${differenceMeters}`,
      "numberOfLegs=3",
    ])
  );
  assert.ok(logEntries[0].every((field) => typeof field === "string"));
  const serializedLog = JSON.stringify(logEntries);
  assert.equal(serializedLog.includes("REC, Chennai"), false);
  assert.equal(serializedLog.includes("test-google-key"), false);
  assert.equal(serializedLog.includes("13.041"), false);
  assert.equal(serializedLog.includes("stop-1"), false);
});

test("rejects two-meter and significant route-to-leg distance mismatches", async () => {
  const mismatches = [
    { routeDistanceMeters: 12347, differenceMeters: 2 },
    { routeDistanceMeters: 15000, differenceMeters: 2655 },
  ];

  for (const { routeDistanceMeters, differenceMeters } of mismatches) {
    const provider = makeProvider(async () =>
      makeResponse(routePayload({ distanceMeters: routeDistanceMeters }))
    );
    await assert.rejects(
      provider.calculateDrivingRoute(request),
      (error) => {
        assert.ok(error instanceof GoogleRoutesProviderError);
        assert.equal(error.code, "MALFORMED_RESPONSE");
        assert.equal(error.diagnosticCode, "route.distance_mismatch");
        assert.equal(error.status, 200);
        assert.deepEqual(error.distanceMismatchMetrics, {
          routeDistanceMeters,
          summedLegDistanceMeters: 12345,
          differenceMeters,
          numberOfLegs: 3,
        });
        return true;
      }
    );
  }
});

test("rejects missing and invalid route or leg distance values", async () => {
  const invalidDistanceResponses = [
    {
      payload: routePayload({ distanceMeters: undefined }),
      diagnosticCode: "route.distance_invalid",
    },
    {
      payload: routePayload({ distanceMeters: 0 }),
      diagnosticCode: "route.distance_invalid",
    },
    {
      payload: routePayload({ distanceMeters: 12345.5 }),
      diagnosticCode: "route.distance_invalid",
    },
    {
      payload: routePayload({
        legs: [{ ...responseLegs[0], distanceMeters: undefined }, ...responseLegs.slice(1)],
      }),
      diagnosticCode: "route.leg_distance_invalid",
    },
    {
      payload: routePayload({
        legs: [{ ...responseLegs[0], distanceMeters: 0 }, ...responseLegs.slice(1)],
      }),
      diagnosticCode: "route.leg_distance_invalid",
    },
  ];

  for (const { payload, diagnosticCode } of invalidDistanceResponses) {
    const provider = makeProvider(async () => makeResponse(payload));
    await assert.rejects(
      provider.calculateDrivingRoute(request),
      (error) =>
        error instanceof GoogleRoutesProviderError &&
        error.code === "MALFORMED_RESPONSE" &&
        error.diagnosticCode === diagnosticCode
    );
  }
});

test("reports HTTP errors without exposing request credentials", async () => {
  const provider = makeProvider(async () => makeResponse({}, 403));

  await assert.rejects(
    provider.calculateDrivingRoute(request),
    (error) => {
      assert.equal(error.code, "HTTP_ERROR");
      assert.equal(error.status, 403);
      assert.equal(error.message.includes("test-google-key"), false);
      return true;
    }
  );
});

test("aborts requests that exceed the configured timeout", async () => {
  const provider = makeProvider(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true }
        );
      }),
    { timeoutMs: 5 }
  );

  await assert.rejects(
    provider.calculateDrivingRoute(request),
    (error) =>
      error instanceof GoogleRoutesProviderError &&
      error.code === "TIMEOUT"
  );
});

test("requires a server API key and validates waypoint IDs before fetching", async () => {
  let fetchCalled = false;
  const missingKeyProvider = createGoogleRoutesProvider({
    apiKey: "",
    fetchImpl: async () => {
      fetchCalled = true;
      return makeResponse(routePayload());
    },
  });

  await assert.rejects(
    missingKeyProvider.calculateDrivingRoute(request),
    (error) =>
      error instanceof GoogleRoutesProviderError &&
      error.code === "MISSING_API_KEY"
  );

  const provider = makeProvider(async () => {
    fetchCalled = true;
    return makeResponse(routePayload());
  });
  await assert.rejects(
    provider.calculateDrivingRoute({
      ...request,
      destination: { ...request.destination, id: "origin" },
    }),
    (error) =>
      error instanceof GoogleRoutesProviderError &&
      error.code === "INVALID_INPUT"
  );
  assert.equal(fetchCalled, false);
});

test("performs at most one bounded retry on HTTP 429 when Retry-After <= 2s", async () => {
  let attempts = 0;
  const delays = [];
  const provider = makeProvider(
    async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            error: {
              status: "RESOURCE_EXHAUSTED",
              details: [{ reason: "RATE_LIMIT_EXCEEDED" }],
            },
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "1",
            },
          }
        );
      }
      return makeResponse(routePayload());
    },
    {
      retryDelayFn: async (ms) => {
        delays.push(ms);
      },
    }
  );

  const result = await provider.calculateDrivingRoute(request);
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [1000]);
  assert.equal(result.totalDistanceMeters, 12345);
});

test("fails immediately on HTTP 429 when Retry-After > 2s and captures sanitized diagnostics", async () => {
  let attempts = 0;
  const provider = makeProvider(
    async () => {
      attempts += 1;
      return new Response(
        JSON.stringify({
          error: {
            status: "RESOURCE_EXHAUSTED",
            message: "Quota exceeded for key test-google-key",
            details: [{ reason: "QUOTA_EXCEEDED" }],
          },
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "12",
          },
        }
      );
    },
    {
      retryDelayFn: async () => {
        throw new Error("Should not retry when Retry-After > 2s");
      },
    }
  );

  await assert.rejects(
    provider.calculateDrivingRoute(request),
    (error) => {
      assert.ok(error instanceof GoogleRoutesProviderError);
      assert.equal(error.code, "HTTP_ERROR");
      assert.equal(error.status, 429);
      assert.equal(error.providerStatus, "RESOURCE_EXHAUSTED");
      assert.equal(error.providerReason, "QUOTA_EXCEEDED");
      assert.equal(error.retryAfterSeconds, 12);
      assert.equal(error.message.includes("test-google-key"), false);
      return true;
    }
  );
  assert.equal(attempts, 1);
});

test("does not retry HTTP 5xx responses", async () => {
  let attempts = 0;
  const provider = makeProvider(async () => {
    attempts += 1;
    return makeResponse(
      { error: { status: "UNAVAILABLE" } },
      503
    );
  });

  await assert.rejects(
    provider.calculateDrivingRoute(request),
    (error) =>
      error instanceof GoogleRoutesProviderError &&
      error.code === "HTTP_ERROR" &&
      error.status === 503 &&
      error.providerStatus === "UNAVAILABLE"
  );
  assert.equal(attempts, 1);
});
