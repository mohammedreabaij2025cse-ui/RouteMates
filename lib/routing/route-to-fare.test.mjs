import assert from "node:assert/strict";
import test from "node:test";
import { calculateSegmentWiseFare } from "../fare/fare-engine.ts";
import {
  measureProgressAlongRoute,
  orderPassengerStopsAlongBaseline,
} from "./route-ordering.ts";
import {
  buildFareCalculationInputFromRoute,
  calculateFareFromRoute,
} from "./route-to-fare.ts";

const routeGeometry = [
  { latitude: 13.016, longitude: 79.97 },
  { latitude: 13.022, longitude: 80.02 },
  { latitude: 13.031, longitude: 80.075 },
  { latitude: 13.041, longitude: 80.125 },
  { latitude: 13.052, longitude: 80.175 },
  { latitude: 13.061, longitude: 80.225 },
  { latitude: 13.07, longitude: 80.275 },
];

function geocodedLocation(displayAddress, location, providerPlaceId) {
  return {
    displayAddress,
    latitude: location.latitude,
    longitude: location.longitude,
    providerPlaceId,
  };
}

const originLocation = geocodedLocation("REC pickup", routeGeometry[0], "origin");
const destinationLocation = geocodedLocation(
  "Chennai destination",
  routeGeometry.at(-1),
  "destination"
);
const origin = { id: "origin", location: routeGeometry[0] };
const destination = {
  id: "destination",
  location: routeGeometry.at(-1),
};

function orderStops(passengers, maxCorridorDistanceMeters = 500) {
  return orderPassengerStopsAlongBaseline({
    geometry: routeGeometry,
    origin: originLocation,
    destination: destinationLocation,
    passengers,
    maxCorridorDistanceMeters,
  });
}

function routeForStops(stops, distances) {
  const waypoints = [
    origin,
    ...stops.map((stop) => stop.waypoint),
    destination,
  ];
  const legs = distances.map((distanceMeters, index) => ({
    startLocation: waypoints[index],
    endLocation: waypoints[index + 1],
    distanceMeters,
  }));

  return {
    geometry: routeGeometry,
    totalDistanceMeters: distances.reduce((total, distance) => total + distance, 0),
    legs,
  };
}

function makeThreeStopScenario() {
  const ordering = orderStops([
    {
      id: "p3",
      bikeTaxiEstimatePaise: 40000,
      location: geocodedLocation("Guindy", routeGeometry[5], "place-guindy"),
    },
    {
      id: "p1",
      bikeTaxiEstimatePaise: 20000,
      location: geocodedLocation(
        "Poonamallee",
        routeGeometry[1],
        "place-poonamallee"
      ),
    },
    {
      id: "p2",
      bikeTaxiEstimatePaise: 30000,
      location: geocodedLocation("Koyambedu", routeGeometry[3], "place-koyambedu"),
    },
  ]);
  assert.equal(ordering.success, true, ordering.errors?.join("; "));

  const route = routeForStops(ordering.stops, [12650, 8130, 9200, 7020]);
  return {
    ordering,
    route,
    input: {
      totalVehicleFarePaise: 80000,
      host: { id: "host", bikeTaxiEstimatePaise: 30000 },
      origin,
      destination,
      orderedStops: ordering.stops,
      destinationPassengers: ordering.destinationPassengers,
      route,
    },
  };
}

test("orders three different passenger drop-offs and maps provider legs to fare segments", () => {
  const { ordering, route, input } = makeThreeStopScenario();
  const result = buildFareCalculationInputFromRoute(input);

  assert.equal(result.success, true, result.errors?.join("; "));
  assert.deepEqual(
    ordering.stops.map((stop) =>
      stop.passengers.map((passenger) => passenger.id)
    ),
    [["p1"], ["p2"], ["p3"]]
  );
  assert.deepEqual(
    result.input.segments.map((segment) => segment.distanceMeters),
    [12650, 8130, 9200, 7020]
  );
  assert.deepEqual(
    result.input.passengers.map((passenger) => [
      passenger.id,
      passenger.dropOffAfterSegment,
    ]),
    [
      ["p1", 1],
      ["p2", 2],
      ["p3", 3],
    ]
  );
  assert.deepEqual(
    route.legs.map((leg) => leg.distanceMeters),
    result.input.segments.map((segment) => segment.distanceMeters)
  );
});

test("merges passengers with the same drop-off into one routed stop and segment", () => {
  const sharedLocation = geocodedLocation(
    "Anna Nagar",
    routeGeometry[2],
    "place-anna-nagar"
  );
  const ordering = orderStops([
    { id: "p2", bikeTaxiEstimatePaise: 15000, location: sharedLocation },
    {
      id: "p1",
      bikeTaxiEstimatePaise: 17000,
      location: { ...sharedLocation, displayAddress: "Anna Nagar, same place" },
    },
  ]);

  assert.equal(ordering.success, true, ordering.errors?.join("; "));
  assert.equal(ordering.stops.length, 1);
  assert.deepEqual(
    ordering.stops[0].passengers.map((passenger) => passenger.id),
    ["p2", "p1"]
  );

  const input = {
    totalVehicleFarePaise: 24000,
    host: { id: "host", bikeTaxiEstimatePaise: 20000 },
    origin,
    destination,
    orderedStops: ordering.stops,
    destinationPassengers: ordering.destinationPassengers,
    route: routeForStops(ordering.stops, [11000, 7000]),
  };
  const built = buildFareCalculationInputFromRoute(input);

  assert.equal(built.success, true, built.errors?.join("; "));
  assert.deepEqual(
    built.input.passengers.map((passenger) => [
      passenger.id,
      passenger.dropOffAfterSegment,
    ]),
    [
      ["p2", 1],
      ["p1", 1],
    ]
  );
});

test("includes the host and reconciles the complete ₹800 fare via the existing engine", () => {
  const { input } = makeThreeStopScenario();
  const result = calculateFareFromRoute(input);

  assert.equal(result.success, true, result.errors?.join("; "));
  assert.ok(result.fare.participants.some((participant) => participant.participantId === "host"));
  assert.equal(
    result.fare.participants.reduce(
      (total, participant) => total + participant.sharedFarePaise,
      0
    ),
    80000
  );
  assert.equal(
    result.fare.segments.reduce(
      (total, segment) => total + segment.allocatedVehicleFarePaise,
      0
    ),
    80000
  );
});

test("maps a passenger whose drop-off is the host destination to the final leg", () => {
  const ordering = orderStops([
    {
      id: "destination-passenger",
      bikeTaxiEstimatePaise: 10000,
      location: destinationLocation,
    },
  ]);
  assert.equal(ordering.success, true, ordering.errors?.join("; "));
  assert.equal(ordering.stops.length, 0);
  assert.equal(ordering.destinationPassengers.length, 1);

  const built = buildFareCalculationInputFromRoute({
    totalVehicleFarePaise: 10000,
    host: { id: "host", bikeTaxiEstimatePaise: 10000 },
    origin,
    destination,
    orderedStops: ordering.stops,
    destinationPassengers: ordering.destinationPassengers,
    route: routeForStops([], [20000]),
  });

  assert.equal(built.success, true, built.errors?.join("; "));
  assert.equal(built.input.passengers[0].dropOffAfterSegment, 1);
});

test("flags passenger drop-offs outside the configured route corridor", () => {
  const ordering = orderStops(
    [
      {
        id: "off-route",
        bikeTaxiEstimatePaise: 10000,
        location: geocodedLocation("Off-corridor location", {
          latitude: 13.09,
          longitude: 80.175,
        }, "off-route-place"),
      },
    ],
    500
  );

  assert.equal(ordering.success, true, ordering.errors?.join("; "));
  assert.equal(ordering.stops[0].requiresReview, true);
  assert.deepEqual(ordering.reviewRequiredStopIds, ["dropoff-1"]);
  assert.ok(ordering.stops[0].distanceFromRouteMeters > 500);
});

test("detailed baseline geometry prevents false corridor rejection on a curved road", () => {
  const start = { latitude: 13, longitude: 80 };
  const curve = { latitude: 13.01, longitude: 80.01 };
  const end = { latitude: 13, longitude: 80.02 };
  const overviewGeometry = [start, end];
  const highQualityGeometry = [start, curve, end];
  const passenger = {
    id: "passenger",
    bikeTaxiEstimatePaise: 10000,
    location: geocodedLocation("Drop-off", curve, "drop-off-place"),
  };
  const overviewMeasurement = measureProgressAlongRoute(
    overviewGeometry,
    passenger.location
  );
  const detailedMeasurement = measureProgressAlongRoute(
    highQualityGeometry,
    passenger.location
  );
  const detailedOrdering = orderPassengerStopsAlongBaseline({
    geometry: highQualityGeometry,
    origin: geocodedLocation("Origin", start, "origin"),
    destination: geocodedLocation("Destination", end, "destination"),
    passengers: [passenger],
    maxCorridorDistanceMeters: 500,
  });

  assert.equal(overviewMeasurement.success, true);
  assert.equal(detailedMeasurement.success, true);
  assert.ok(overviewMeasurement.distanceFromRouteMeters > 500);
  assert.equal(detailedMeasurement.distanceFromRouteMeters, 0);
  assert.equal(detailedOrdering.success, true);
  assert.deepEqual(detailedOrdering.reviewRequiredStopIds, []);
});

test("rejects missing legs, misordered legs, and zero-distance segments", () => {
  const { input, route } = makeThreeStopScenario();

  const missingLegs = buildFareCalculationInputFromRoute({
    ...input,
    route: { ...route, legs: [] },
  });
  assert.equal(missingLegs.success, false);
  assert.ok(missingLegs.errors.some((error) => error.includes("must contain 4")));

  const zeroDistanceLegs = route.legs.map((leg, index) =>
    index === 1 ? { ...leg, distanceMeters: 0 } : leg
  );
  const zeroDistance = buildFareCalculationInputFromRoute({
    ...input,
    route: {
      ...route,
      legs: zeroDistanceLegs,
      totalDistanceMeters: zeroDistanceLegs.reduce(
        (total, leg) => total + leg.distanceMeters,
        0
      ),
    },
  });
  assert.equal(zeroDistance.success, false);
  assert.ok(
    zeroDistance.errors.some((error) =>
      error.includes("Route leg 2 distance")
    )
  );

  const misorderedLegs = [...route.legs];
  misorderedLegs[0] = {
    ...misorderedLegs[0],
    startLocation: misorderedLegs[1].startLocation,
  };
  const misordered = buildFareCalculationInputFromRoute({
    ...input,
    route: { ...route, legs: misorderedLegs },
  });
  assert.equal(misordered.success, false);
  assert.ok(
    misordered.errors.some((error) =>
      error.includes("does not match the requested waypoint order")
    )
  );
});

test("rejects inconsistent total distances and unmerged coincident waypoints", () => {
  const { input, route } = makeThreeStopScenario();
  const mismatchedTotal = buildFareCalculationInputFromRoute({
    ...input,
    route: { ...route, totalDistanceMeters: route.totalDistanceMeters + 1 },
  });
  assert.equal(mismatchedTotal.success, false);
  assert.ok(
    mismatchedTotal.errors.some((error) =>
      error.includes("does not equal the sum")
    )
  );

  const duplicateStop = {
    ...input.orderedStops[1],
    waypoint: {
      ...input.orderedStops[1].waypoint,
      id: "duplicate-location",
      location: input.orderedStops[0].waypoint.location,
    },
  };
  const duplicateStops = buildFareCalculationInputFromRoute({
    ...input,
    orderedStops: [input.orderedStops[0], duplicateStop],
  });
  assert.equal(duplicateStops.success, false);
  assert.ok(
    duplicateStops.errors.some((error) =>
      error.includes("Identical passenger drop-offs")
    )
  );
});

test("uses fare-engine output only after route conversion succeeds", () => {
  const { input } = makeThreeStopScenario();
  const built = buildFareCalculationInputFromRoute(input);
  assert.equal(built.success, true, built.errors?.join("; "));

  const expectedFare = calculateSegmentWiseFare(built.input);
  const adaptedFare = calculateFareFromRoute(input);
  assert.deepEqual(adaptedFare, { success: true, fare: expectedFare });
});

test("deterministically orders six distinct passenger stops with nearest-insertion for off-route detours", () => {
  const originCoord = { latitude: 13.0, longitude: 80.0 };
  const destCoord = { latitude: 13.0, longitude: 80.3 };
  const geometry = [originCoord, destCoord];

  const passengers = [
    {
      id: "p-along-4",
      bikeTaxiEstimatePaise: 15_000,
      location: geocodedLocation("Along 4", { latitude: 13.0, longitude: 80.24 }, "p4"),
    },
    {
      id: "p-off-route-early",
      bikeTaxiEstimatePaise: 12_000,
      location: geocodedLocation("Off Route Early", { latitude: 13.03, longitude: 80.07 }, "po1"),
    },
    {
      id: "p-along-1",
      bikeTaxiEstimatePaise: 8_000,
      location: geocodedLocation("Along 1", { latitude: 13.0, longitude: 80.05 }, "p1"),
    },
    {
      id: "p-along-3",
      bikeTaxiEstimatePaise: 13_000,
      location: geocodedLocation("Along 3", { latitude: 13.0, longitude: 80.18 }, "p3"),
    },
    {
      id: "p-off-route-late",
      bikeTaxiEstimatePaise: 17_000,
      location: geocodedLocation("Off Route Late", { latitude: 13.03, longitude: 80.26 }, "po2"),
    },
    {
      id: "p-along-2",
      bikeTaxiEstimatePaise: 10_000,
      location: geocodedLocation("Along 2", { latitude: 13.0, longitude: 80.12 }, "p2"),
    },
  ];

  const firstRun = orderPassengerStopsAlongBaseline({
    geometry,
    origin: geocodedLocation("Origin", originCoord, "origin"),
    destination: geocodedLocation("Destination", destCoord, "destination"),
    passengers,
    maxCorridorDistanceMeters: 500,
  });
  const secondRun = orderPassengerStopsAlongBaseline({
    geometry,
    origin: geocodedLocation("Origin", originCoord, "origin"),
    destination: geocodedLocation("Destination", destCoord, "destination"),
    passengers: [...passengers].reverse(),
    maxCorridorDistanceMeters: 500,
  });

  assert.equal(firstRun.success, true);
  assert.equal(secondRun.success, true);
  assert.equal(firstRun.stops.length, 6);
  assert.deepEqual(
    firstRun.stops.map((stop) => stop.passengers[0].id),
    [
      "p-along-1",
      "p-off-route-early",
      "p-along-2",
      "p-along-3",
      "p-along-4",
      "p-off-route-late",
    ]
  );
  assert.deepEqual(
    secondRun.stops.map((stop) => stop.passengers[0].id),
    firstRun.stops.map((stop) => stop.passengers[0].id)
  );
  assert.equal(firstRun.reviewRequiredStopIds.length, 2);
});
