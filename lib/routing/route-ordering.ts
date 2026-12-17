import type { FareCalculationParticipant } from "../fare/fare-engine.ts";
import type {
  GeoCoordinate,
  GeocodingResult,
  RouteWaypoint,
} from "./provider.ts";

const earthRadiusMeters = 6_371_008.8;
const degreesToRadians = Math.PI / 180;

export interface PassengerDropoff {
  id: string;
  bikeTaxiEstimatePaise: number;
  location: GeocodingResult;
}

export interface OrderedPassengerStop {
  waypoint: RouteWaypoint;
  passengers: FareCalculationParticipant[];
  progressAlongRouteMeters: number;
  distanceFromRouteMeters: number;
  requiresReview: boolean;
}

export type PassengerStopOrderingResult =
  | {
      success: true;
      stops: OrderedPassengerStop[];
      destinationPassengers: FareCalculationParticipant[];
      reviewRequiredStopIds: string[];
    }
  | {
      success: false;
      errors: string[];
    };

export type RouteProgressResult =
  | {
      success: true;
      progressAlongRouteMeters: number;
      distanceFromRouteMeters: number;
    }
  | {
      success: false;
      errors: string[];
    };

interface StopGroup {
  location: GeocodingResult;
  passengers: FareCalculationParticipant[];
  firstInputIndex: number;
  progressAlongRouteMeters: number;
  distanceFromRouteMeters: number;
}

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

function isGeocodingResult(value: unknown): value is GeocodingResult {
  return (
    isCoordinate(value) &&
    isRecord(value) &&
    typeof value.displayAddress === "string" &&
    value.displayAddress.trim().length > 0 &&
    (value.providerPlaceId === null ||
      (typeof value.providerPlaceId === "string" &&
        value.providerPlaceId.trim().length > 0))
  );
}

function normalizeLongitudeDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

function haversineDistanceMeters(
  start: GeoCoordinate,
  end: GeoCoordinate
): number {
  const startLatitude = start.latitude * degreesToRadians;
  const endLatitude = end.latitude * degreesToRadians;
  const latitudeDelta = endLatitude - startLatitude;
  const longitudeDelta =
    normalizeLongitudeDelta(start.longitude, end.longitude) * degreesToRadians;
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(startLatitude) *
      Math.cos(endLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;

  return (
    2 *
    earthRadiusMeters *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(Math.max(0, 1 - haversine)))
  );
}

function projectPointToSegment(
  point: GeoCoordinate,
  start: GeoCoordinate,
  end: GeoCoordinate
): { fraction: number; distanceMeters: number } | null {
  const meanLatitude =
    ((point.latitude + start.latitude + end.latitude) / 3) * degreesToRadians;
  const metersPerLatitudeDegree = earthRadiusMeters * degreesToRadians;
  const metersPerLongitudeDegree =
    metersPerLatitudeDegree * Math.cos(meanLatitude);
  const startX =
    normalizeLongitudeDelta(point.longitude, start.longitude) *
    metersPerLongitudeDegree;
  const startY =
    (start.latitude - point.latitude) * metersPerLatitudeDegree;
  const endX =
    normalizeLongitudeDelta(point.longitude, end.longitude) *
    metersPerLongitudeDegree;
  const endY = (end.latitude - point.latitude) * metersPerLatitudeDegree;
  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const segmentLengthSquared = deltaX * deltaX + deltaY * deltaY;

  if (segmentLengthSquared === 0) {
    return null;
  }

  const fraction = Math.max(
    0,
    Math.min(
      1,
      -((startX * deltaX + startY * deltaY) / segmentLengthSquared)
    )
  );
  const closestX = startX + fraction * deltaX;
  const closestY = startY + fraction * deltaY;

  return {
    fraction,
    distanceMeters: Math.hypot(closestX, closestY),
  };
}

function validateGeometry(geometry: readonly GeoCoordinate[]): string[] {
  if (!Array.isArray(geometry) || geometry.length < 2) {
    return ["Baseline route geometry must contain at least two coordinates."];
  }

  for (let index = 0; index < geometry.length; index += 1) {
    if (!isCoordinate(geometry[index])) {
      return [`Baseline route geometry coordinate ${index + 1} is invalid.`];
    }
  }

  if (
    geometry.every(
      (coordinate, index) =>
        index === 0 ||
        (coordinate.latitude === geometry[index - 1].latitude &&
          coordinate.longitude === geometry[index - 1].longitude)
    )
  ) {
    return ["Baseline route geometry must have non-zero length."];
  }

  return [];
}

function sameDropoffLocation(
  first: GeocodingResult,
  second: GeocodingResult
): boolean {
  return (
    (first.providerPlaceId !== null &&
      first.providerPlaceId === second.providerPlaceId) ||
    (first.latitude === second.latitude &&
      first.longitude === second.longitude)
  );
}

/**
 * Projects a point onto the supplied road-route geometry for ordering and
 * corridor checks only. These geometric measurements are never road distances.
 */
export function measureProgressAlongRoute(
  geometry: readonly GeoCoordinate[],
  point: GeoCoordinate
): RouteProgressResult {
  const errors = validateGeometry(geometry);
  if (errors.length > 0) {
    return { success: false, errors };
  }
  if (!isCoordinate(point)) {
    return {
      success: false,
      errors: ["Passenger drop-off coordinate is invalid."],
    };
  }

  let distanceAlongRouteMeters = 0;
  let bestDistanceFromRouteMeters = Number.POSITIVE_INFINITY;
  let bestProgressAlongRouteMeters = 0;

  for (let index = 0; index < geometry.length - 1; index += 1) {
    const start = geometry[index];
    const end = geometry[index + 1];
    const segmentLengthMeters = haversineDistanceMeters(start, end);

    if (segmentLengthMeters === 0) {
      continue;
    }

    const projection = projectPointToSegment(point, start, end);
    if (!projection) {
      distanceAlongRouteMeters += segmentLengthMeters;
      continue;
    }

    if (projection.distanceMeters < bestDistanceFromRouteMeters) {
      bestDistanceFromRouteMeters = projection.distanceMeters;
      bestProgressAlongRouteMeters =
        distanceAlongRouteMeters + projection.fraction * segmentLengthMeters;
    }

    distanceAlongRouteMeters += segmentLengthMeters;
  }

  if (!Number.isFinite(bestDistanceFromRouteMeters)) {
    return {
      success: false,
      errors: ["Baseline route geometry has no usable segments."],
    };
  }

  return {
    success: true,
    progressAlongRouteMeters: bestProgressAlongRouteMeters,
    distanceFromRouteMeters: bestDistanceFromRouteMeters,
  };
}

export function orderPassengerStopsAlongBaseline(input: {
  geometry: readonly GeoCoordinate[];
  origin: GeocodingResult;
  destination: GeocodingResult;
  passengers: readonly PassengerDropoff[];
  maxCorridorDistanceMeters: number;
}): PassengerStopOrderingResult {
  const errors = validateGeometry(input.geometry);

  if (!isGeocodingResult(input.origin)) {
    errors.push("Host pickup geocoding result is invalid.");
  }
  if (!isGeocodingResult(input.destination)) {
    errors.push("Host destination geocoding result is invalid.");
  }
  if (!Array.isArray(input.passengers)) {
    errors.push("Passengers must be provided as an array.");
  }
  if (
    typeof input.maxCorridorDistanceMeters !== "number" ||
    !Number.isFinite(input.maxCorridorDistanceMeters) ||
    input.maxCorridorDistanceMeters < 0
  ) {
    errors.push("Maximum route-corridor distance must be a non-negative number.");
  }

  if (errors.length > 0) {
    return { success: false, errors };
  }

  const groups: StopGroup[] = [];
  const destinationPassengers: FareCalculationParticipant[] = [];
  const participantIds = new Set<string>();

  input.passengers.forEach((passenger, index) => {
    if (!isRecord(passenger)) {
      errors.push(`Passenger ${index + 1} is invalid.`);
      return;
    }
    if (typeof passenger.id !== "string" || !passenger.id.trim()) {
      errors.push(`Passenger ${index + 1} must have a non-empty ID.`);
      return;
    }

    const id = passenger.id.trim();
    if (participantIds.has(id)) {
      errors.push(`Duplicate passenger ID "${id}".`);
      return;
    }
    participantIds.add(id);

    if (
      typeof passenger.bikeTaxiEstimatePaise !== "number" ||
      !Number.isSafeInteger(passenger.bikeTaxiEstimatePaise) ||
      passenger.bikeTaxiEstimatePaise < 0
    ) {
      errors.push(
        `Passenger "${id}" bike-taxi estimate must be a non-negative whole number of paise.`
      );
      return;
    }
    if (!isGeocodingResult(passenger.location)) {
      errors.push(`Passenger "${id}" drop-off geocoding result is invalid.`);
      return;
    }

    const participant = {
      id,
      bikeTaxiEstimatePaise: passenger.bikeTaxiEstimatePaise,
    };

    if (sameDropoffLocation(passenger.location, input.origin)) {
      errors.push(
        `Passenger "${id}" drop-off matches the host pickup and has no travel segment.`
      );
      return;
    }
    if (sameDropoffLocation(passenger.location, input.destination)) {
      destinationPassengers.push(participant);
      return;
    }

    const projection = measureProgressAlongRoute(
      input.geometry,
      passenger.location
    );
    if (!projection.success) {
      errors.push(...projection.errors);
      return;
    }

    const existingGroup = groups.find((group) =>
      sameDropoffLocation(group.location, passenger.location)
    );
    if (existingGroup) {
      existingGroup.passengers.push(participant);
      return;
    }

    groups.push({
      location: passenger.location,
      passengers: [participant],
      firstInputIndex: index,
      progressAlongRouteMeters: projection.progressAlongRouteMeters,
      distanceFromRouteMeters: projection.distanceFromRouteMeters,
    });
  });

  if (errors.length > 0) {
    return { success: false, errors };
  }

  const alongRouteGroups: StopGroup[] = [];
  const offRouteGroups: StopGroup[] = [];
  for (const group of groups) {
    if (group.distanceFromRouteMeters > input.maxCorridorDistanceMeters) {
      offRouteGroups.push(group);
    } else {
      alongRouteGroups.push(group);
    }
  }

  alongRouteGroups.sort(
    (first, second) =>
      first.progressAlongRouteMeters - second.progressAlongRouteMeters ||
      first.firstInputIndex - second.firstInputIndex
  );
  offRouteGroups.sort(
    (first, second) =>
      first.progressAlongRouteMeters - second.progressAlongRouteMeters ||
      first.firstInputIndex - second.firstInputIndex
  );

  const orderedGroups: StopGroup[] = [...alongRouteGroups];
  for (const offRouteGroup of offRouteGroups) {
    let bestInsertIndex = orderedGroups.length;
    let bestInsertionCost = Number.POSITIVE_INFINITY;

    for (let index = 0; index <= orderedGroups.length; index += 1) {
      const prevCoord =
        index === 0 ? input.origin : orderedGroups[index - 1].location;
      const nextCoord =
        index === orderedGroups.length
          ? input.destination
          : orderedGroups[index].location;
      const directMeters = haversineDistanceMeters(prevCoord, nextCoord);
      const viaStopMeters =
        haversineDistanceMeters(prevCoord, offRouteGroup.location) +
        haversineDistanceMeters(offRouteGroup.location, nextCoord);
      const insertionCost = viaStopMeters - directMeters;

      if (insertionCost < bestInsertionCost - 1e-6) {
        bestInsertionCost = insertionCost;
        bestInsertIndex = index;
      }
    }

    orderedGroups.splice(bestInsertIndex, 0, offRouteGroup);
  }

  const stops = orderedGroups.map((group, index): OrderedPassengerStop => ({
    waypoint: {
      id: `dropoff-${index + 1}`,
      location: {
        latitude: group.location.latitude,
        longitude: group.location.longitude,
      },
    },
    passengers: group.passengers,
    progressAlongRouteMeters: group.progressAlongRouteMeters,
    distanceFromRouteMeters: group.distanceFromRouteMeters,
    requiresReview:
      group.distanceFromRouteMeters > input.maxCorridorDistanceMeters,
  }));

  return {
    success: true,
    stops,
    destinationPassengers,
    reviewRequiredStopIds: stops
      .filter((stop) => stop.requiresReview)
      .map((stop) => stop.waypoint.id),
  };
}
