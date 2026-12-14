import {
  calculateSegmentWiseFare,
  type FareCalculationInput,
  type FareCalculationPassenger,
  type FareCalculationParticipant,
  type FareCalculationResult,
} from "../fare/fare-engine.ts";
import type { OrderedPassengerStop } from "./route-ordering.ts";
import type {
  DrivingRouteResult,
  GeoCoordinate,
  RouteWaypoint,
} from "./provider.ts";

export interface RouteToFareInput {
  totalVehicleFarePaise: number;
  host: FareCalculationParticipant;
  origin: RouteWaypoint;
  destination: RouteWaypoint;
  orderedStops: readonly OrderedPassengerStop[];
  destinationPassengers: readonly FareCalculationParticipant[];
  route: DrivingRouteResult;
}

export type FareInputBuildResult =
  | { success: true; input: FareCalculationInput }
  | { success: false; errors: string[] };

export type RouteFareCalculationResult =
  | { success: true; fare: Extract<FareCalculationResult, { success: true }> }
  | { success: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCoordinate(value: unknown): value is GeoCoordinate {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.latitude === "number" &&
    Number.isFinite(value.latitude) &&
    value.latitude >= -90 &&
    value.latitude <= 90 &&
    typeof value.longitude === "number" &&
    Number.isFinite(value.longitude) &&
    value.longitude >= -180 &&
    value.longitude <= 180
  );
}

function isWaypoint(value: unknown): value is RouteWaypoint {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.trim().length > 0 &&
    isCoordinate(value.location)
  );
}

function sameCoordinate(first: GeoCoordinate, second: GeoCoordinate): boolean {
  return (
    first.latitude === second.latitude &&
    first.longitude === second.longitude
  );
}

function validateParticipant(
  participant: unknown,
  label: string,
  ids: Set<string>,
  errors: string[]
): participant is FareCalculationParticipant {
  if (!isRecord(participant)) {
    errors.push(`${label} is invalid.`);
    return false;
  }

  if (typeof participant.id !== "string" || !participant.id.trim()) {
    errors.push(`${label} must have a non-empty ID.`);
    return false;
  }

  const id = participant.id.trim();
  if (ids.has(id)) {
    errors.push(`Duplicate participant ID "${id}".`);
    return false;
  }
  ids.add(id);

  if (
    typeof participant.bikeTaxiEstimatePaise !== "number" ||
    !Number.isSafeInteger(participant.bikeTaxiEstimatePaise) ||
    participant.bikeTaxiEstimatePaise < 0
  ) {
    errors.push(
      `${label} bike-taxi estimate must be a non-negative whole number of paise.`
    );
    return false;
  }

  return true;
}

function validateRouteGeometry(route: DrivingRouteResult, errors: string[]) {
  if (!Array.isArray(route.geometry) || route.geometry.length < 2) {
    errors.push("Route geometry must contain at least two coordinates.");
    return;
  }

  if (!route.geometry.every(isCoordinate)) {
    errors.push("Route geometry contains an invalid coordinate.");
    return;
  }

  if (
    route.geometry.every(
      (coordinate, index) =>
        index === 0 ||
        sameCoordinate(coordinate, route.geometry[index - 1])
    )
  ) {
    errors.push("Route geometry must have non-zero length.");
  }
}

export function buildFareCalculationInputFromRoute(
  input: RouteToFareInput
): FareInputBuildResult {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return {
      success: false,
      errors: ["Route-to-fare input must be an object."],
    };
  }
  if (
    !Number.isSafeInteger(input.totalVehicleFarePaise) ||
    input.totalVehicleFarePaise <= 0
  ) {
    errors.push("Total vehicle fare must be a positive whole number of paise.");
  }
  if (!isWaypoint(input.origin)) {
    errors.push("Route origin waypoint is invalid.");
  }
  if (!isWaypoint(input.destination)) {
    errors.push("Route destination waypoint is invalid.");
  }
  if (!Array.isArray(input.orderedStops)) {
    errors.push("Ordered passenger stops must be provided as an array.");
  }
  if (!Array.isArray(input.destinationPassengers)) {
    errors.push("Destination passengers must be provided as an array.");
  }
  if (!isRecord(input.route)) {
    errors.push("Driving route result is invalid.");
  }

  if (
    errors.length > 0 ||
    !Array.isArray(input.orderedStops) ||
    !Array.isArray(input.destinationPassengers) ||
    !isRecord(input.route)
  ) {
    return { success: false, errors };
  }

  if (!Array.isArray(input.route.legs)) {
    return {
      success: false,
      errors: ["Route legs must be provided as an array."],
    };
  }

  validateRouteGeometry(input.route, errors);
  if (
    !Number.isSafeInteger(input.route.totalDistanceMeters) ||
    input.route.totalDistanceMeters <= 0
  ) {
    errors.push("Route total distance must be a positive whole number of meters.");
  }

  for (let index = 0; index < input.orderedStops.length; index += 1) {
    const stop = input.orderedStops[index];
    if (
      !isRecord(stop) ||
      !isWaypoint(stop.waypoint) ||
      !Array.isArray(stop.passengers) ||
      stop.passengers.length === 0
    ) {
      errors.push(`Passenger stop ${index + 1} is invalid or has no passengers.`);
    }
  }

  if (errors.length > 0) {
    return { success: false, errors };
  }

  const expectedWaypoints = [
    input.origin,
    ...input.orderedStops.map((stop) => stop.waypoint),
    input.destination,
  ];
  const waypointIds = new Set<string>();
  for (const waypoint of expectedWaypoints) {
    if (!isWaypoint(waypoint)) {
      errors.push("Route contains an invalid waypoint.");
      continue;
    }
    if (waypointIds.has(waypoint.id)) {
      errors.push(`Duplicate route waypoint ID "${waypoint.id}".`);
    }
    waypointIds.add(waypoint.id);
  }

  if (errors.length > 0) {
    return { success: false, errors };
  }

  for (let index = 0; index < expectedWaypoints.length - 1; index += 1) {
    if (
      isWaypoint(expectedWaypoints[index]) &&
      isWaypoint(expectedWaypoints[index + 1]) &&
      sameCoordinate(
        expectedWaypoints[index].location,
        expectedWaypoints[index + 1].location
      )
    ) {
      errors.push(
        `Consecutive route waypoints "${expectedWaypoints[index].id}" and "${expectedWaypoints[index + 1].id}" are identical.`
      );
    }
  }

  for (let firstIndex = 0; firstIndex < input.orderedStops.length; firstIndex += 1) {
    for (
      let secondIndex = firstIndex + 1;
      secondIndex < input.orderedStops.length;
      secondIndex += 1
    ) {
      if (
        sameCoordinate(
          input.orderedStops[firstIndex].waypoint.location,
          input.orderedStops[secondIndex].waypoint.location
        )
      ) {
        errors.push(
          "Identical passenger drop-offs must be merged into one route stop."
        );
      }
    }
  }

  const participantIds = new Set<string>();
  validateParticipant(input.host, "Host", participantIds, errors);
  const passengers: FareCalculationPassenger[] = [];

  input.orderedStops.forEach((stop, index) => {
    if (!isRecord(stop) || !isWaypoint(stop.waypoint)) {
      errors.push(`Passenger stop ${index + 1} is invalid.`);
      return;
    }
    if (!Array.isArray(stop.passengers) || stop.passengers.length === 0) {
      errors.push(`Passenger stop ${index + 1} has no assigned passengers.`);
      return;
    }

    stop.passengers.forEach((passenger, passengerIndex) => {
      const label = `Passenger ${passengerIndex + 1} at stop ${index + 1}`;
      if (validateParticipant(passenger, label, participantIds, errors)) {
        passengers.push({
          ...passenger,
          dropOffAfterSegment: index + 1,
        });
      }
    });
  });

  input.destinationPassengers.forEach((passenger, index) => {
    if (
      validateParticipant(
        passenger,
        `Passenger ${index + 1} at the destination`,
        participantIds,
        errors
      )
    ) {
      passengers.push({
        ...passenger,
        dropOffAfterSegment: input.route.legs.length,
      });
    }
  });

  const expectedLegCount = expectedWaypoints.length - 1;
  if (input.route.legs.length !== expectedLegCount) {
    errors.push(
      `Route must contain ${expectedLegCount} ordered legs for its waypoints; received ${input.route.legs.length}.`
    );
  }

  if (input.route.legs.length === expectedLegCount) {
    let totalLegDistanceMeters = BigInt(0);

    input.route.legs.forEach((leg, index) => {
      if (!isRecord(leg)) {
        errors.push(`Route leg ${index + 1} is invalid.`);
        return;
      }
      if (
        !Number.isSafeInteger(leg.distanceMeters) ||
        typeof leg.distanceMeters !== "number" ||
        leg.distanceMeters <= 0
      ) {
        errors.push(
          `Route leg ${index + 1} distance must be a positive whole number of meters.`
        );
      } else {
        totalLegDistanceMeters += BigInt(leg.distanceMeters);
      }

      if (
        !isWaypoint(leg.startLocation) ||
        !isWaypoint(leg.endLocation) ||
        leg.startLocation.id !== expectedWaypoints[index].id ||
        leg.endLocation.id !== expectedWaypoints[index + 1].id
      ) {
        errors.push(
          `Route leg ${index + 1} does not match the requested waypoint order.`
        );
      }
    });

    if (
      input.route.legs.every(
        (leg) =>
          isRecord(leg) &&
          typeof leg.distanceMeters === "number" &&
          Number.isSafeInteger(leg.distanceMeters) &&
          leg.distanceMeters > 0
      ) &&
      Number.isSafeInteger(input.route.totalDistanceMeters) &&
      totalLegDistanceMeters !== BigInt(input.route.totalDistanceMeters)
    ) {
      errors.push(
        "Route total distance does not equal the sum of its leg distances."
      );
    }
  }

  if (errors.length > 0) {
    return { success: false, errors };
  }

  return {
    success: true,
    input: {
      totalVehicleFarePaise: input.totalVehicleFarePaise,
      segments: input.route.legs.map((leg) => ({
        distanceMeters: leg.distanceMeters,
      })),
      host: input.host,
      passengers,
    },
  };
}

export function calculateFareFromRoute(
  input: RouteToFareInput
): RouteFareCalculationResult {
  const fareInput = buildFareCalculationInputFromRoute(input);
  if (!fareInput.success) {
    return { success: false, errors: fareInput.errors };
  }

  const fare = calculateSegmentWiseFare(fareInput.input);
  if (!fare.success) {
    return { success: false, errors: fare.errors };
  }

  return { success: true, fare };
}
