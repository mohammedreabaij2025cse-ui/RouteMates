import "server-only";
import type { createClient } from "../supabase/server.ts";
import {
  calculateFareFromRoute,
  type RouteFareCalculationResult,
} from "./route-to-fare.ts";
import {
  orderPassengerStopsAlongBaseline,
  type PassengerDropoff,
} from "./route-ordering.ts";
import {
  createGoogleRoutesProvider,
  GoogleRoutesProviderError,
} from "./google-routes-provider.ts";
import { runWithSafeDataCache } from "../security/safe-cache.ts";
import type {
  DrivingRouteResult,
  DrivingRouteWaypoint,
  GeoCoordinate,
  GeocodingResult,
  RouteWaypoint,
  RoutingProvider,
} from "./provider.ts";
import type {
  FareParticipantResult,
  FareSegmentResult,
} from "../fare/fare-engine.ts";
import {
  formatSupabaseError,
  type SupabaseErrorDetails,
} from "../fare/quote-view.ts";
import {
  defaultDetourSafetyLimits,
  evaluateDetourSafetyLimits,
  getDetourSafetyLimits,
  type DetourSafetyEvaluation,
  type DetourSafetyLimits,
} from "./detour-config.ts";

const collegeEmailDomain = "@rajalakshmi.edu.in";
const eligibleRideStatuses = new Set(["open", "ready_to_depart"]);
export const maximumPassengerRouteCorridorDistanceMeters =
  defaultDetourSafetyLimits.alongRouteCorridorMeters;
const maximumIntermediateStops = 25;

interface AuthenticatedStudent {
  id: string;
  email: string | null;
  emailConfirmed: boolean;
}

interface DataResult<T> {
  data: T | null;
  error: boolean;
  errorDetails?: SupabaseErrorDetails | null;
}

export interface RideFareQuoteDataSource {
  getAuthenticatedStudent(): Promise<DataResult<AuthenticatedStudent>>;
  getFareInputSnapshot(rideId: string): Promise<DataResult<unknown>>;
}

export type RideFareQuoteFailureCode =
  | "INVALID_RIDE_ID"
  | "AUTHENTICATION_REQUIRED"
  | "COLLEGE_VERIFICATION_REQUIRED"
  | "DATABASE_MIGRATION_REQUIRED"
  | "RIDE_UNAVAILABLE"
  | "RIDE_NOT_ELIGIBLE"
  | "NO_APPROVED_PARTICIPANTS"
  | "DATA_UNAVAILABLE"
  | "INVALID_RIDE_DATA"
  | "INVALID_PARTICIPANT_DATA"
  | "MISSING_APPROVED_REQUEST"
  | "MISSING_DROPOFF"
  | "INVALID_FARE"
  | "TOO_MANY_STOPS"
  | "STOP_ORDERING_FAILED"
  | "DETOUR_REQUIRES_REVIEW"
  | "DETOUR_SAFETY_LIMIT_EXCEEDED"
  | "ROUTING_UNAVAILABLE"
  | "RATE_LIMITED"
  | "FARE_CALCULATION_FAILED"
  | "SERVER_ONLY";

export type DetourClassification =
  | "along_the_way"
  | "detour_required"
  | "safety_limit_exceeded";

export interface RouteDetourMetrics {
  classification: DetourClassification;
  baselineDistanceMeters: number;
  proposedDistanceMeters: number;
  additionalDistanceMeters: number;
  baselineDurationSeconds: number;
  proposedDurationSeconds: number;
  additionalDurationSeconds: number;
  maxDistanceFromBaselineMeters: number;
  safetyEvaluation: DetourSafetyEvaluation;
}

export type RideFareQuoteResult =
  | {
      success: true;
      quote: {
        rideId: string;
        fareRevision: number;
        totalVehicleFarePaise: number;
        activeParticipantIds: string[];
        totalDistanceMeters: number;
        segments: FareSegmentResult[];
        participants: FareParticipantResult[];
        detourMetrics?: RouteDetourMetrics;
      };
    }
  | {
      success: false;
      code: RideFareQuoteFailureCode;
      message: string;
      detourMetrics?: RouteDetourMetrics;
    };

export type DetourPreviewResult =
  | {
      success: true;
      comparison: RouteDetourMetrics & {
        participantFare: FareParticipantResult;
        otherParticipants: FareParticipantResult[];
      };
    }
  | {
      success: false;
      code: RideFareQuoteFailureCode;
      message: string;
      detourMetrics?: RouteDetourMetrics;
    };

export interface RideFareQuoteServiceDependencies {
  dataSource: RideFareQuoteDataSource;
  routingProvider: RoutingProvider;
  now?: () => number;
  maxCorridorDistanceMeters?: number;
  detourLimits?: DetourSafetyLimits;
}

interface RideRecord {
  id: string;
  hostId: string;
  pickupLocation: string;
  pickupLatitude: number | null;
  pickupLongitude: number | null;
  destination: string;
  destinationPlaceId: string | null;
  departureTime: string;
  status: string;
  totalVehicleFarePaise: number;
  hostBikeTaxiEstimatePaise: number;
}

interface PassengerRecord {
  id: string;
  bikeTaxiEstimatePaise: number;
  dropoffAddress: string;
  dropoffPlaceId: string | null;
  dropoffCoordinate?: GeoCoordinate | null;
}

function toPassengerStopWaypoint(
  id: string,
  passenger: PassengerRecord
): DrivingRouteWaypoint {
  if (passenger.dropoffCoordinate) {
    return { id, location: passenger.dropoffCoordinate };
  }
  if (passenger.dropoffPlaceId) {
    return { id, placeId: passenger.dropoffPlaceId };
  }
  return { id, address: passenger.dropoffAddress };
}

interface PassengerAddressGroup {
  waypointId: string;
  address: string;
  placeId: string | null;
  passengers: PassengerRecord[];
}

function failure(
  code: RideFareQuoteFailureCode,
  message: string
): { success: false; code: RideFareQuoteFailureCode; message: string } {
  return { success: false, code, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidCoordinate(value: unknown): value is GeoCoordinate {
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

function parseCurrencyToPaise(
  value: unknown,
  allowZero: boolean
): number | null {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }

  const amount = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) {
    return null;
  }

  const wholeRupees = BigInt(match[1]);
  const paise = wholeRupees * BigInt(100) +
    BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  const result = Number(paise);

  if (!Number.isSafeInteger(result) || (!allowZero && result <= 0)) {
    return null;
  }
  return result;
}

function parseRide(value: unknown): RideRecord | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = typeof value.id === "string" ? value.id.trim() : "";
  const hostId = typeof value.host_id === "string" ? value.host_id.trim() : "";
  const pickupLocation =
    typeof value.pickup_location === "string"
      ? value.pickup_location.trim()
      : "";
  const hasPickupLatitudeField = Object.prototype.hasOwnProperty.call(
    value,
    "pickup_latitude"
  );
  const hasPickupLongitudeField = Object.prototype.hasOwnProperty.call(
    value,
    "pickup_longitude"
  );
  const hasPickupLatitude =
    value.pickup_latitude !== null && value.pickup_latitude !== undefined;
  const hasPickupLongitude =
    value.pickup_longitude !== null && value.pickup_longitude !== undefined;
  const destination =
    typeof value.destination === "string" ? value.destination.trim() : "";
  let destinationPlaceId: string | null = null;
  if (
    value.destination_place_id !== null &&
    value.destination_place_id !== undefined
  ) {
    if (
      typeof value.destination_place_id !== "string" ||
      !value.destination_place_id.trim() ||
      value.destination_place_id.trim().length > 256
    ) {
      return null;
    }
    destinationPlaceId = value.destination_place_id.trim();
  }
  const departureTime =
    typeof value.departure_time === "string" ? value.departure_time : "";
  const status = typeof value.status === "string" ? value.status : "";
  const totalVehicleFarePaise = parseCurrencyToPaise(
    value.estimated_total_fare,
    false
  );
  const hostBikeTaxiEstimatePaise = parseCurrencyToPaise(
    value.estimated_individual_fare,
    true
  );
  let pickupLatitude: number | null = null;
  let pickupLongitude: number | null = null;

  if (
    hasPickupLatitudeField !== hasPickupLongitudeField ||
    hasPickupLatitude !== hasPickupLongitude
  ) {
    return null;
  }
  if (hasPickupLatitude && hasPickupLongitude) {
    const latitude = value.pickup_latitude;
    const longitude = value.pickup_longitude;
    if (
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      return null;
    }

    pickupLatitude = latitude;
    pickupLongitude = longitude;
  }

  if (
    !id ||
    !hostId ||
    pickupLocation.length < 3 ||
    destination.length < 3 ||
    !Number.isFinite(Date.parse(departureTime)) ||
    !status ||
    totalVehicleFarePaise === null ||
    hostBikeTaxiEstimatePaise === null
  ) {
    return null;
  }

  return {
    id,
    hostId,
    pickupLocation,
    pickupLatitude,
    pickupLongitude,
    destination,
    destinationPlaceId,
    departureTime,
    status,
    totalVehicleFarePaise,
    hostBikeTaxiEstimatePaise,
  };
}

function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

function toGeocodingResult(
  displayAddress: string,
  location: RouteWaypoint["location"]
): GeocodingResult {
  return {
    displayAddress,
    latitude: location.latitude,
    longitude: location.longitude,
    providerPlaceId: null,
  };
}

function isCoordinateWaypoint(value: RouteWaypoint): boolean {
  return (
    Number.isFinite(value.location.latitude) &&
    value.location.latitude >= -90 &&
    value.location.latitude <= 90 &&
    Number.isFinite(value.location.longitude) &&
    value.location.longitude >= -180 &&
    value.location.longitude <= 180
  );
}

function validateSingleLegRoute(
  route: DrivingRouteResult,
  originId: string,
  destinationId: string
): string | null {
  if (!Array.isArray(route.legs) || route.legs.length !== 1) {
    return "baseline.leg_count_mismatch";
  }
  if (
    route.legs[0].startLocation.id !== originId ||
    route.legs[0].endLocation.id !== destinationId
  ) {
    return "baseline.waypoint_order_mismatch";
  }
  if (
    !isCoordinateWaypoint(route.legs[0].startLocation) ||
    !isCoordinateWaypoint(route.legs[0].endLocation)
  ) {
    return "baseline.endpoint_coordinate_invalid";
  }
  return null;
}

function validateResolutionRoute(
  route: DrivingRouteResult,
  groups: readonly PassengerAddressGroup[]
): string | null {
  if (!Array.isArray(route.legs) || route.legs.length !== groups.length + 1) {
    return "resolution.leg_count_mismatch";
  }

  const expectedIds = [
    "origin",
    ...groups.map((group) => group.waypointId),
    "destination",
  ];

  for (const [index, leg] of route.legs.entries()) {
    if (
      leg.startLocation.id !== expectedIds[index] ||
      leg.endLocation.id !== expectedIds[index + 1]
    ) {
      return "resolution.waypoint_order_mismatch";
    }
    if (
      !isCoordinateWaypoint(leg.startLocation) ||
      !isCoordinateWaypoint(leg.endLocation)
    ) {
      return "resolution.endpoint_coordinate_invalid";
    }
  }
  return null;
}

function classifySnapshotError(
  stage: string,
  errorDetails?: SupabaseErrorDetails | null
): { success: false; code: RideFareQuoteFailureCode; message: string } {
  const code = errorDetails?.code ?? null;
  const message = errorDetails?.message ?? "";

  console.error("Ride snapshot RPC failure:", {
    stage,
    code,
    message: message || null,
    details: errorDetails?.details ?? null,
    hint: errorDetails?.hint ?? null,
    name: errorDetails?.name ?? null,
  });

  if (
    code === "PGRST202" ||
    code === "42883" ||
    code === "42P01" ||
    /could not find the function|schema cache|does not exist/i.test(message)
  ) {
    return failure(
      "DATABASE_MIGRATION_REQUIRED",
      "Route preview is temporarily unavailable because the smart detour database update has not been deployed yet."
    );
  }

  if (/verified student|authentication required/i.test(message)) {
    return failure(
      "COLLEGE_VERIFICATION_REQUIRED",
      "Only verified college students can preview ride detours."
    );
  }

  if (/ride is unavailable|ride not found/i.test(message)) {
    return failure(
      "RIDE_UNAVAILABLE",
      "This ride is unavailable or no longer open for joining."
    );
  }

  return failure(
    "DATA_UNAVAILABLE",
    "Ride route inputs could not be loaded. Please try again."
  );
}

function mapRoutingError(
  error: GoogleRoutesProviderError
): { success: false; code: RideFareQuoteFailureCode; message: string } {
  if (error.code === "MISSING_API_KEY") {
    return failure(
      "ROUTING_UNAVAILABLE",
      "Route calculation is not configured on the server."
    );
  }
  if (error.code === "NO_ROUTE") {
    return failure(
      "ROUTING_UNAVAILABLE",
      "No driving route is available for this ride."
    );
  }
  if (error.code === "INVALID_INPUT") {
    return failure(
      "ROUTING_UNAVAILABLE",
      "The ride locations could not be routed."
    );
  }
  if (error.code === "MALFORMED_RESPONSE") {
    return failure(
      "ROUTING_UNAVAILABLE",
      "The routing service returned invalid route data."
    );
  }
  if (error.code === "HTTP_ERROR" && error.status === 429) {
    const retryHint =
      error.retryAfterSeconds !== undefined &&
      error.retryAfterSeconds > 0 &&
      error.retryAfterSeconds <= 120
        ? ` Please wait about ${error.retryAfterSeconds} seconds and try again.`
        : " Please wait a moment and try again.";
    return failure(
      "ROUTING_UNAVAILABLE",
      `The route service is experiencing high demand right now.${retryHint}`
    );
  }
  return failure(
    "ROUTING_UNAVAILABLE",
    "The routing service is temporarily unavailable. Please try again."
  );
}

type RouteRequestStage = "baseline" | "dropoff_resolution" | "final_route";

async function calculateRouteForStage(
  dependencies: RideFareQuoteServiceDependencies,
  request: Parameters<RoutingProvider["calculateDrivingRoute"]>[0],
  stage: RouteRequestStage
): Promise<DrivingRouteResult> {
  try {
    return await dependencies.routingProvider.calculateDrivingRoute(request);
  } catch (error) {
    if (error instanceof GoogleRoutesProviderError) {
      const metrics = error.distanceMismatchMetrics;
      console.warn(
        "Ride fare route provider failure",
        `stage=${stage}`,
        `providerCode=${error.code}`,
        `diagnosticCode=${error.diagnosticCode ?? "none"}`,
        `httpStatus=${error.status ?? "none"}`,
        `providerStatus=${error.providerStatus ?? "none"}`,
        `providerReason=${error.providerReason ?? "none"}`,
        `retryAfterSeconds=${error.retryAfterSeconds ?? "none"}`,
        `routeDistanceMeters=${metrics?.routeDistanceMeters ?? "none"}`,
        `summedLegDistanceMeters=${metrics?.summedLegDistanceMeters ?? "none"}`,
        `differenceMeters=${metrics?.differenceMeters ?? "none"}`,
        `numberOfLegs=${metrics?.numberOfLegs ?? "none"}`
      );
    }
    throw error;
  }
}

function buildPassengerRecords(
  activeMembershipRows: readonly unknown[],
  approvedRequestRows: readonly unknown[],
  hostId: string
):
  | { success: true; passengers: PassengerRecord[] }
  | { success: false; result: RideFareQuoteResult } {
  const activeStudentIds: string[] = [];
  const seenActiveStudentIds = new Set<string>();

  for (const row of activeMembershipRows) {
    if (!isRecord(row) || row.membership_status !== "active") {
      continue;
    }
    if (typeof row.student_id !== "string" || !row.student_id.trim()) {
      return {
        success: false,
        result: failure(
          "INVALID_PARTICIPANT_DATA",
          "An active ride member has invalid participant data."
        ),
      };
    }

    const studentId = row.student_id.trim();
    if (studentId === hostId) {
      continue;
    }
    if (seenActiveStudentIds.has(studentId)) {
      return {
        success: false,
        result: failure(
          "INVALID_PARTICIPANT_DATA",
          "Ride membership data contains a duplicate participant."
        ),
      };
    }

    seenActiveStudentIds.add(studentId);
    activeStudentIds.push(studentId);
  }

  const activeStudentIdSet = new Set(activeStudentIds);
  const approvedRequestsByStudentId = new Map<string, Record<string, unknown>>();
  for (const row of approvedRequestRows) {
    if (
      !isRecord(row) ||
      row.status !== "approved" ||
      typeof row.student_id !== "string"
    ) {
      continue;
    }
    const studentId = row.student_id.trim();
    if (!activeStudentIdSet.has(studentId)) {
      continue;
    }
    if (approvedRequestsByStudentId.has(studentId)) {
      return {
        success: false,
        result: failure(
          "INVALID_PARTICIPANT_DATA",
          "Ride request data contains duplicate approved participants."
        ),
      };
    }
    approvedRequestsByStudentId.set(studentId, row);
  }

  const passengers: PassengerRecord[] = [];
  for (const studentId of activeStudentIds) {
    const request = approvedRequestsByStudentId.get(studentId);
    if (!request) {
      return {
        success: false,
        result: failure(
          "MISSING_APPROVED_REQUEST",
          "An active ride member has no matching approved join request."
        ),
      };
    }

    if (
      typeof request.dropoff_location !== "string" ||
      !request.dropoff_location.trim()
    ) {
      return {
        success: false,
        result: failure(
          "MISSING_DROPOFF",
          "Every active passenger must have a saved drop-off location."
        ),
      };
    }

    const bikeTaxiEstimatePaise = parseCurrencyToPaise(
      request.estimated_individual_fare,
      false
    );
    if (bikeTaxiEstimatePaise === null) {
      return {
        success: false,
        result: failure(
          "INVALID_FARE",
          "An active passenger has an invalid individual bike-taxi fare estimate."
        ),
      };
    }
    let dropoffPlaceId: string | null = null;
    if (
      request.dropoff_place_id !== null &&
      request.dropoff_place_id !== undefined
    ) {
      if (
        typeof request.dropoff_place_id !== "string" ||
        !request.dropoff_place_id.trim() ||
        request.dropoff_place_id.trim().length > 256
      ) {
        return {
          success: false,
          result: failure(
            "INVALID_PARTICIPANT_DATA",
            "An active passenger has an invalid drop-off Place ID."
          ),
        };
      }
      dropoffPlaceId = request.dropoff_place_id.trim();
    }

    passengers.push({
      id: studentId,
      bikeTaxiEstimatePaise,
      dropoffAddress: request.dropoff_location.trim(),
      dropoffPlaceId,
    });
  }

  return { success: true, passengers };
}

function createPassengerAddressGroups(
  passengers: readonly PassengerRecord[],
  pickupLocation: string,
  destination: string,
  destinationPlaceId: string | null
): PassengerAddressGroup[] {
  const groupsByKey = new Map<string, PassengerAddressGroup>();

  for (const passenger of passengers) {
    const normalizedAddress = normalizeAddress(passenger.dropoffAddress);
    if (
      normalizedAddress === normalizeAddress(pickupLocation) ||
      normalizedAddress === normalizeAddress(destination) ||
      (passenger.dropoffPlaceId !== null &&
        passenger.dropoffPlaceId === destinationPlaceId)
    ) {
      continue;
    }

    const groupKey = passenger.dropoffPlaceId
      ? `place:${passenger.dropoffPlaceId}`
      : `address:${normalizedAddress}`;
    const existingGroup = groupsByKey.get(groupKey);
    if (existingGroup) {
      existingGroup.passengers.push(passenger);
      continue;
    }

    const waypointId = `dropoff-${groupsByKey.size + 1}`;
    groupsByKey.set(groupKey, {
      waypointId,
      address: passenger.dropoffAddress,
      placeId: passenger.dropoffPlaceId,
      passengers: [passenger],
    });
  }

  return [...groupsByKey.values()];
}

function sumRouteDurationSeconds(route: DrivingRouteResult): number {
  return route.legs.reduce(
    (total, leg) => total + Math.round(leg.durationSeconds ?? 0),
    0
  );
}

function parseApprovedDetourStudentIds(
  rawReviews: unknown,
  fareRevision: number,
  passengers: readonly PassengerRecord[]
): Set<string> {
  const approved = new Set<string>();
  if (!Array.isArray(rawReviews)) {
    return approved;
  }

  const passengerById = new Map(
    passengers.map((passenger) => [passenger.id, passenger] as const)
  );

  for (const row of rawReviews) {
    if (!isRecord(row)) {
      continue;
    }
    if (
      typeof row.student_id !== "string" ||
      row.route_revision !== fareRevision ||
      row.host_decision !== "approved" ||
      row.passenger_decision !== "accepted" ||
      typeof row.dropoff_location !== "string"
    ) {
      continue;
    }

    const passenger = passengerById.get(row.student_id);
    if (!passenger) {
      continue;
    }

    const reviewPlaceId =
      typeof row.dropoff_place_id === "string" && row.dropoff_place_id.trim()
        ? row.dropoff_place_id.trim()
        : null;
    if (
      normalizeAddress(row.dropoff_location) ===
        normalizeAddress(passenger.dropoffAddress) &&
      reviewPlaceId === passenger.dropoffPlaceId
    ) {
      approved.add(passenger.id);
    }
  }

  return approved;
}

async function calculateWithProvider(
  dependencies: RideFareQuoteServiceDependencies,
  ride: RideRecord,
  passengers: PassengerRecord[],
  fareRevision: number,
  options?: {
    approvedDetourStudentIds?: ReadonlySet<string>;
    bypassHostApprovalCheck?: boolean;
    targetPassengerId?: string;
    onDetourEvaluated?: (info: {
      reviewRequiredPassengerIds: ReadonlySet<string>;
    }) => void;
  }
): Promise<RideFareQuoteResult> {
  const originRequestWaypoint: DrivingRouteWaypoint = {
    id: "origin",
    ...(ride.pickupLatitude !== null && ride.pickupLongitude !== null
      ? {
          location: {
            latitude: ride.pickupLatitude,
            longitude: ride.pickupLongitude,
          },
        }
      : { address: ride.pickupLocation }),
  };
  const destinationRequestWaypoint: DrivingRouteWaypoint = {
    id: "destination",
    ...(ride.destinationPlaceId
      ? { placeId: ride.destinationPlaceId }
      : { address: ride.destination }),
  };
  const baselineRoute = await calculateRouteForStage(
    dependencies,
    {
      origin: originRequestWaypoint,
      destination: destinationRequestWaypoint,
      intermediateStops: [],
      polylineQuality: "HIGH_QUALITY",
    },
    "baseline"
  );

  const baselineValidation = validateSingleLegRoute(
    baselineRoute,
    "origin",
    "destination"
  );
  if (baselineValidation) {
    console.error("Ride fare route validation failure:", {
      stage: "baseline",
      validationCode: baselineValidation,
    });
    return failure(
      "ROUTING_UNAVAILABLE",
      "The routing service returned invalid host route data."
    );
  }

  const baselineLeg = baselineRoute.legs[0];
  const origin = baselineLeg.startLocation;
  const destination = baselineLeg.endLocation;
  const originLocation = toGeocodingResult(ride.pickupLocation, origin.location);
  const destinationLocation = toGeocodingResult(
    ride.destination,
    destination.location
  );

  const resolvedLocations = new Map<string, GeocodingResult>();
  const unresolvedPassengers: PassengerRecord[] = [];
  const normalizedPickup = normalizeAddress(ride.pickupLocation);
  const normalizedDestination = normalizeAddress(ride.destination);
  for (const passenger of passengers) {
    const normalizedDropoff = normalizeAddress(passenger.dropoffAddress);
    if (normalizedDropoff === normalizedPickup) {
      resolvedLocations.set(
        passenger.id,
        toGeocodingResult(passenger.dropoffAddress, origin.location)
      );
    } else if (
      normalizedDropoff === normalizedDestination ||
      (passenger.dropoffPlaceId !== null &&
        passenger.dropoffPlaceId === ride.destinationPlaceId)
    ) {
      resolvedLocations.set(
        passenger.id,
        toGeocodingResult(passenger.dropoffAddress, destination.location)
      );
    } else if (
      passenger.dropoffCoordinate &&
      isValidCoordinate(passenger.dropoffCoordinate)
    ) {
      resolvedLocations.set(
        passenger.id,
        toGeocodingResult(passenger.dropoffAddress, passenger.dropoffCoordinate)
      );
    } else {
      unresolvedPassengers.push(passenger);
    }
  }

  const addressGroups = createPassengerAddressGroups(
    unresolvedPassengers,
    ride.pickupLocation,
    ride.destination,
    ride.destinationPlaceId
  );
  if (addressGroups.length > maximumIntermediateStops) {
    return failure(
      "TOO_MANY_STOPS",
      `This ride has more than ${maximumIntermediateStops} unique passenger drop-off addresses.`
    );
  }

  let resolutionRoute: DrivingRouteResult | null = null;
  if (addressGroups.length > 0) {
    // Routes API has no standalone geocoder; only its snapped waypoint coordinates are used here.
    const resolvedRoute = await calculateRouteForStage(
      dependencies,
      {
        origin: originRequestWaypoint,
        destination: destinationRequestWaypoint,
        intermediateStops: addressGroups.map((group) =>
          toPassengerStopWaypoint(group.waypointId, group.passengers[0])
        ),
      },
      "dropoff_resolution"
    );
    resolutionRoute = resolvedRoute;

    const resolutionValidation = validateResolutionRoute(
      resolvedRoute,
      addressGroups
    );
    if (resolutionValidation) {
      console.error("Ride fare route validation failure:", {
        stage: "dropoff_resolution",
        validationCode: resolutionValidation,
      });
      return failure(
        "ROUTING_UNAVAILABLE",
        "The routing service could not resolve every passenger drop-off."
      );
    }

    addressGroups.forEach((group, index) => {
      const location = resolvedRoute.legs[index].endLocation.location;
      for (const passenger of group.passengers) {
        resolvedLocations.set(
          passenger.id,
          toGeocodingResult(passenger.dropoffAddress, location)
        );
      }
    });
  }

  const passengersForOrdering: PassengerDropoff[] = [];
  for (const passenger of passengers) {
    const location = resolvedLocations.get(passenger.id);
    if (!location) {
      return failure(
        "ROUTING_UNAVAILABLE",
        "The routing service could not resolve every passenger drop-off."
      );
    }

    passengersForOrdering.push({
      id: passenger.id,
      bikeTaxiEstimatePaise: passenger.bikeTaxiEstimatePaise,
      location,
    });
  }
  const limits = getDetourSafetyLimits({
    ...(dependencies.detourLimits ?? {}),
    ...(dependencies.maxCorridorDistanceMeters !== undefined
      ? { alongRouteCorridorMeters: dependencies.maxCorridorDistanceMeters }
      : {}),
  });
  const maxCorridorDistanceMeters = limits.alongRouteCorridorMeters;
  const ordering = orderPassengerStopsAlongBaseline({
    geometry: baselineRoute.geometry,
    origin: originLocation,
    destination: destinationLocation,
    passengers: passengersForOrdering,
    maxCorridorDistanceMeters,
  });

  if (!ordering.success) {
    return failure(
      "STOP_ORDERING_FAILED",
      "Passenger drop-offs could not be ordered along the host route."
    );
  }

  const orderedStops = ordering.stops;
  let finalRoute = baselineRoute;
  if (orderedStops.length > 0) {
    const passengersById = new Map(
      passengers.map((passenger) => [passenger.id, passenger] as const)
    );
    const buildStopsPayload = (
      stopsToRoute: typeof orderedStops
    ): DrivingRouteWaypoint[] =>
      stopsToRoute.map((stop, index) => {
        const firstPassenger = stop.passengers[0];
        const passenger = passengersById.get(firstPassenger.id);
        if (!passenger) {
          throw new Error("Ordered route stop references an unknown passenger.");
        }
        return toPassengerStopWaypoint(`dropoff-${index + 1}`, passenger);
      });

    const canReuseResolutionRoute =
      orderedStops.length === 1 &&
      resolutionRoute !== null &&
      ordering.destinationPassengers.length === 0 &&
      orderedStops.length === addressGroups.length &&
      orderedStops.every((stop, index) => {
        const orderedPassengerIds = stop.passengers
          .map((passenger) => passenger.id)
          .sort();
        const resolvedPassengerIds = addressGroups[index].passengers
          .map((passenger) => passenger.id)
          .sort();
        return (
          orderedPassengerIds.length === resolvedPassengerIds.length &&
          orderedPassengerIds.every(
            (passengerId, passengerIndex) =>
              passengerId === resolvedPassengerIds[passengerIndex]
          )
        );
      });

    if (canReuseResolutionRoute && resolutionRoute) {
      finalRoute = resolutionRoute;
    } else {
      finalRoute = await calculateRouteForStage(
        dependencies,
        {
          origin: originRequestWaypoint,
          destination: destinationRequestWaypoint,
          intermediateStops: buildStopsPayload(orderedStops),
        },
        "final_route"
      );
    }
  }

  const baselineDistanceMeters = baselineRoute.totalDistanceMeters;
  const proposedDistanceMeters = finalRoute.totalDistanceMeters;
  const additionalDistanceMeters = Math.max(
    0,
    proposedDistanceMeters - baselineDistanceMeters
  );
  const baselineDurationSeconds = sumRouteDurationSeconds(baselineRoute);
  const proposedDurationSeconds = sumRouteDurationSeconds(finalRoute);
  const additionalDurationSeconds = Math.max(
    0,
    proposedDurationSeconds - baselineDurationSeconds
  );
  const maxDistanceFromBaselineMeters = orderedStops.reduce(
    (max, stop) => Math.max(max, stop.distanceFromRouteMeters),
    0
  );
  const safetyEvaluation = evaluateDetourSafetyLimits({
    baselineDistanceMeters,
    additionalDistanceMeters,
    additionalDurationSeconds,
    limits,
  });

  const reviewRequiredStops = orderedStops
    .map((stop, index) => ({ stop, ordinal: index + 1 }))
    .filter(({ stop }) => stop.requiresReview);
  const reviewRequiredPassengerIds = new Set<string>();
  for (const { stop } of reviewRequiredStops) {
    for (const passenger of stop.passengers) {
      reviewRequiredPassengerIds.add(passenger.id);
    }
  }
  options?.onDetourEvaluated?.({ reviewRequiredPassengerIds });

  const isDetourRequired = options?.targetPassengerId
    ? reviewRequiredPassengerIds.has(options.targetPassengerId)
    : reviewRequiredStops.length > 0 ||
      additionalDistanceMeters > maxCorridorDistanceMeters;
  const classification: DetourClassification = !safetyEvaluation.withinSafetyLimits
    ? "safety_limit_exceeded"
    : isDetourRequired
      ? "detour_required"
      : "along_the_way";
  const detourMetrics: RouteDetourMetrics = {
    classification,
    baselineDistanceMeters,
    proposedDistanceMeters,
    additionalDistanceMeters,
    baselineDurationSeconds,
    proposedDurationSeconds,
    additionalDurationSeconds,
    maxDistanceFromBaselineMeters,
    safetyEvaluation,
  };

  if (!safetyEvaluation.withinSafetyLimits) {
    return {
      success: false,
      code: "DETOUR_SAFETY_LIMIT_EXCEEDED",
      message:
        safetyEvaluation.reason ??
        "This drop-off exceeds the mandatory detour safety limits and cannot proceed.",
      detourMetrics,
    };
  }

  if (reviewRequiredStops.length > 0 && !options?.bypassHostApprovalCheck) {
    const approvedSet = options?.approvedDetourStudentIds;
    const unapprovedStops = reviewRequiredStops.filter(({ stop }) =>
      stop.passengers.some((passenger) => !approvedSet?.has(passenger.id))
    );

    if (unapprovedStops.length > 0) {
      console.warn(
        "Ride fare route corridor validation failure",
        "validationCode=dropoff.outside_baseline_corridor",
        `stage=baseline`,
        `corridorThresholdMeters=${maxCorridorDistanceMeters}`,
        `baselineGeometryPointCount=${baselineRoute.geometry.length}`,
        `baselineDistanceMeters=${baselineRoute.totalDistanceMeters}`,
        `reviewDropoffCount=${reviewRequiredStops.length}`,
        ...reviewRequiredStops.flatMap(({ stop, ordinal }) => [
          `dropoffOrdinal=${ordinal}`,
          `distanceFromRouteMeters=${stop.distanceFromRouteMeters.toFixed(1)}`,
          `progressAlongRouteMeters=${stop.progressAlongRouteMeters.toFixed(1)}`,
          `passengerCount=${stop.passengers.length}`,
        ])
      );
      return {
        success: false,
        code: "DETOUR_REQUIRES_REVIEW",
        message:
          "At least one passenger drop-off requires host detour approval before generating the fare quote.",
        detourMetrics,
      };
    }
  }

  const fareCalculation: RouteFareCalculationResult = calculateFareFromRoute({
    totalVehicleFarePaise: ride.totalVehicleFarePaise,
    host: {
      id: ride.hostId,
      bikeTaxiEstimatePaise: ride.hostBikeTaxiEstimatePaise,
    },
    origin,
    destination,
    orderedStops,
    destinationPassengers: ordering.destinationPassengers,
    route: finalRoute,
  });

  if (!fareCalculation.success) {
    return failure(
      "FARE_CALCULATION_FAILED",
      "The route could not be converted into a valid fare calculation."
    );
  }

  const quote = fareCalculation.fare;
  return {
    success: true,
    quote: {
      rideId: ride.id,
      fareRevision,
      totalVehicleFarePaise: quote.totalVehicleFarePaise,
      activeParticipantIds: [
        ride.hostId,
        ...passengers.map((passenger) => passenger.id),
      ],
      totalDistanceMeters: finalRoute.totalDistanceMeters,
      segments: quote.segments,
      participants: quote.participants,
      detourMetrics,
    },
  };
}

export function createRideFareQuoteService(
  dependencies: RideFareQuoteServiceDependencies
) {
  return {
    async calculate(rideIdInput: unknown): Promise<RideFareQuoteResult> {
      if (typeof window !== "undefined") {
        return failure(
          "SERVER_ONLY",
          "Ride fare quotes can only be calculated on the server."
        );
      }
      if (typeof rideIdInput !== "string" || !rideIdInput.trim()) {
        return failure("INVALID_RIDE_ID", "A valid ride ID is required.");
      }

      const authenticated = await dependencies.dataSource.getAuthenticatedStudent();
      if (authenticated.error) {
        return failure(
          "DATA_UNAVAILABLE",
          "Your account could not be verified. Please try again."
        );
      }
      const student = authenticated.data;
      if (!student) {
        return failure(
          "AUTHENTICATION_REQUIRED",
          "Please sign in before calculating a ride fare."
        );
      }
      if (
        !student.emailConfirmed ||
        !student.email?.toLowerCase().endsWith(collegeEmailDomain)
      ) {
        return failure(
          "COLLEGE_VERIFICATION_REQUIRED",
          "Only verified college students can calculate ride fares."
        );
      }

      const snapshotResult =
        await dependencies.dataSource.getFareInputSnapshot(rideIdInput.trim());
      if (snapshotResult.error) {
        return classifySnapshotError(
          "quote.snapshot_rpc",
          snapshotResult.errorDetails
        );
      }
      if (!isRecord(snapshotResult.data)) {
        return failure(
          "RIDE_UNAVAILABLE",
          "This ride is unavailable or you are not authorized to view it."
        );
      }

      const fareRevision = snapshotResult.data.fare_revision;
      const ride = parseRide(snapshotResult.data.ride);
      const activeMemberships = snapshotResult.data.active_members;
      const approvedRequests = snapshotResult.data.approved_join_requests;
      if (
        typeof fareRevision !== "number" ||
        !Number.isSafeInteger(fareRevision) ||
        fareRevision < 1 ||
        !Array.isArray(activeMemberships) ||
        !Array.isArray(approvedRequests)
      ) {
        return failure(
          "INVALID_RIDE_DATA",
          "This ride is missing a valid fare input snapshot."
        );
      }
      if (!ride) {
        return failure(
          "INVALID_RIDE_DATA",
          "This ride is missing valid route or fare details."
        );
      }
      const isHost = ride.hostId === student.id;
      if (!isHost) {
        return failure(
          "RIDE_UNAVAILABLE",
          "Only the ride host can generate the authoritative fare quote."
        );
      }
      if (
        !eligibleRideStatuses.has(ride.status) ||
        Date.parse(ride.departureTime) <= (dependencies.now ?? Date.now)()
      ) {
        return failure(
          "RIDE_NOT_ELIGIBLE",
          "Fare quotes are only available for upcoming open or ready-to-depart rides."
        );
      }

      const participants = buildPassengerRecords(
        activeMemberships,
        approvedRequests,
        ride.hostId
      );
      if (!participants.success) {
        return participants.result.success
          ? failure("INVALID_PARTICIPANT_DATA", "Invalid participant data.")
          : {
              success: false,
              code: participants.result.code,
              message: participants.result.message,
            };
      }

      const addressGroups = createPassengerAddressGroups(
        participants.passengers,
        ride.pickupLocation,
        ride.destination,
        ride.destinationPlaceId
      );
      if (addressGroups.length > maximumIntermediateStops) {
        return failure(
          "TOO_MANY_STOPS",
          `This ride has more than ${maximumIntermediateStops} unique passenger drop-off addresses.`
        );
      }

      const approvedDetourStudentIds = parseApprovedDetourStudentIds(
        snapshotResult.data.approved_detour_reviews,
        fareRevision,
        participants.passengers
      );

      try {
        const quoteResult = await calculateWithProvider(
          dependencies,
          ride,
          participants.passengers,
          fareRevision,
          { approvedDetourStudentIds }
        );
        if (!quoteResult.success) {
          return quoteResult;
        }

        return {
          success: true,
          quote: {
            ...quoteResult.quote,
            fareRevision,
          },
        };
      } catch (error) {
        if (error instanceof GoogleRoutesProviderError) {
          return mapRoutingError(error);
        }
        console.error("Unexpected ride fare quote calculation failure:", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return failure(
          "FARE_CALCULATION_FAILED",
          "Fare calculation failed unexpectedly. Please try again."
        );
      }
    },

    async previewDetour(input: {
      rideId: string;
      passengerId: string;
      dropoffAddress: string;
      dropoffPlaceId: string | null;
      dropoffCoordinate?: GeoCoordinate | null;
      bikeTaxiEstimatePaise: number;
    }): Promise<DetourPreviewResult> {
      if (typeof window !== "undefined") {
        return failure(
          "SERVER_ONLY",
          "Detour previews can only be calculated on the server."
        );
      }
      if (!input.rideId.trim() || !input.dropoffAddress.trim()) {
        return failure("INVALID_RIDE_ID", "A valid ride and drop-off are required.");
      }

      const authenticated = await dependencies.dataSource.getAuthenticatedStudent();
      if (authenticated.error) {
        console.error("Detour preview authentication failure:", {
          stage: "preview.authentication",
          code: authenticated.errorDetails?.code ?? null,
          message: authenticated.errorDetails?.message ?? null,
        });
        return failure(
          "DATA_UNAVAILABLE",
          "Your account could not be verified. Please try again."
        );
      }
      const student = authenticated.data;
      if (!student) {
        console.warn("Detour preview rejected: unauthenticated user", {
          stage: "preview.authentication",
        });
        return failure(
          "AUTHENTICATION_REQUIRED",
          "Please sign in before previewing a ride detour."
        );
      }
      if (
        !student.emailConfirmed ||
        !student.email?.toLowerCase().endsWith(collegeEmailDomain)
      ) {
        console.warn("Detour preview rejected: unverified college student", {
          stage: "preview.authentication",
        });
        return failure(
          "COLLEGE_VERIFICATION_REQUIRED",
          "Only verified college students can preview ride detours."
        );
      }

      const snapshotResult =
        await dependencies.dataSource.getFareInputSnapshot(input.rideId.trim());
      if (snapshotResult.error) {
        return classifySnapshotError(
          "preview.snapshot_rpc",
          snapshotResult.errorDetails
        );
      }
      if (!isRecord(snapshotResult.data)) {
        console.warn("Detour preview ride unavailable:", {
          stage: "preview.ride_lookup",
        });
        return failure(
          "RIDE_UNAVAILABLE",
          "This ride is unavailable or you are not authorized to view it."
        );
      }

      const fareRevision = snapshotResult.data.fare_revision;
      const ride = parseRide(snapshotResult.data.ride);
      const activeMemberships = snapshotResult.data.active_members;
      const approvedRequests = snapshotResult.data.approved_join_requests;
      if (
        typeof fareRevision !== "number" ||
        !Number.isSafeInteger(fareRevision) ||
        fareRevision < 1 ||
        !Array.isArray(activeMemberships) ||
        !Array.isArray(approvedRequests) ||
        !ride
      ) {
        console.error("Detour preview invalid ride snapshot:", {
          stage: "preview.ride_lookup",
          hasRide: Boolean(ride),
          hasActiveMemberships: Array.isArray(activeMemberships),
          hasApprovedRequests: Array.isArray(approvedRequests),
        });
        return failure(
          "INVALID_RIDE_DATA",
          "This ride is missing valid route or fare details."
        );
      }

      const participants = buildPassengerRecords(
        activeMemberships,
        approvedRequests,
        ride.hostId
      );
      if (!participants.success) {
        console.warn("Detour preview invalid participant data:", {
          stage: "preview.ride_lookup",
          code: !participants.result.success ? participants.result.code : null,
        });
        return participants.result.success
          ? failure("INVALID_PARTICIPANT_DATA", "Invalid participant data.")
          : {
              success: false,
              code: participants.result.code,
              message: participants.result.message,
            };
      }

      if (
        input.dropoffCoordinate !== undefined &&
        input.dropoffCoordinate !== null &&
        !isValidCoordinate(input.dropoffCoordinate)
      ) {
        console.error("Detour preview invalid drop-off coordinates:", {
          stage: "places.invalid_coordinates",
        });
        return failure(
          "INVALID_RIDE_DATA",
          "The selected drop-off location does not have valid coordinates."
        );
      }

      const candidatePassenger: PassengerRecord = {
        id: input.passengerId,
        bikeTaxiEstimatePaise: input.bikeTaxiEstimatePaise,
        dropoffAddress: input.dropoffAddress.trim(),
        dropoffPlaceId: input.dropoffPlaceId?.trim() || null,
        dropoffCoordinate: input.dropoffCoordinate ?? null,
      };
      const mergedPassengers = [
        ...participants.passengers.filter((p) => p.id !== candidatePassenger.id),
        candidatePassenger,
      ];

      try {
        const quoteResult = await calculateWithProvider(
          dependencies,
          ride,
          mergedPassengers,
          fareRevision,
          {
            bypassHostApprovalCheck: true,
            targetPassengerId: candidatePassenger.id,
          }
        );
        if (!quoteResult.success) {
          console.warn("Detour preview route/fare check failed:", {
            stage: "preview.route_calculation",
            code: quoteResult.code,
          });
          return {
            success: false,
            code: quoteResult.code,
            message: quoteResult.message,
            detourMetrics: quoteResult.detourMetrics,
          };
        }

        const participantFare = quoteResult.quote.participants.find(
          (participant) => participant.participantId === candidatePassenger.id
        );
        if (!participantFare || !quoteResult.quote.detourMetrics) {
          console.error("Detour preview missing participant fare:", {
            stage: "preview.fare_calculation",
          });
          return failure(
            "FARE_CALCULATION_FAILED",
            "Detour comparison could not be computed for this participant."
          );
        }

        return {
          success: true,
          comparison: {
            ...quoteResult.quote.detourMetrics,
            participantFare,
            otherParticipants: quoteResult.quote.participants.filter(
              (participant) => participant.participantId !== candidatePassenger.id
            ),
          },
        };
      } catch (error) {
        if (error instanceof GoogleRoutesProviderError) {
          console.error("Detour preview Google Routes failure:", {
            stage: "preview.route_calculation",
            providerCode: error.code,
            httpStatus: error.status ?? null,
            diagnosticCode: error.diagnosticCode ?? null,
            providerStatus: error.providerStatus ?? null,
            providerReason: error.providerReason ?? null,
            retryAfterSeconds: error.retryAfterSeconds ?? null,
          });
          return mapRoutingError(error);
        }
        console.error("Detour preview unexpected failure:", {
          stage: "preview.fare_calculation",
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return failure(
          "FARE_CALCULATION_FAILED",
          "Detour preview failed unexpectedly. Please try again."
        );
      }
    },

    async evaluateHostDetourReviews(rideIdInput: unknown): Promise<
      | {
          success: true;
          fareRevision: number;
          reviews: Array<{
            studentId: string;
            dropoffLocation: string;
            dropoffPlaceId: string | null;
            classification: "detour_required" | "safety_limit_exceeded";
            baselineDistanceMeters: number;
            proposedDistanceMeters: number;
            additionalDistanceMeters: number;
            baselineDurationSeconds: number;
            proposedDurationSeconds: number;
            additionalDurationSeconds: number;
            estimatedSharedFarePaise: number;
            individualEstimatePaise: number;
            safetyReason: string | null;
          }>;
        }
      | { success: false; code: RideFareQuoteFailureCode; message: string }
    > {
      if (typeof window !== "undefined") {
        return failure(
          "SERVER_ONLY",
          "Host detour reviews can only be evaluated on the server."
        );
      }
      if (typeof rideIdInput !== "string" || !rideIdInput.trim()) {
        return failure("INVALID_RIDE_ID", "A valid ride ID is required.");
      }

      const authenticated = await dependencies.dataSource.getAuthenticatedStudent();
      if (authenticated.error) {
        return failure(
          "DATA_UNAVAILABLE",
          "Your account could not be verified. Please try again."
        );
      }
      const student = authenticated.data;
      if (!student) {
        return failure(
          "AUTHENTICATION_REQUIRED",
          "Please sign in before reviewing ride detours."
        );
      }
      if (
        !student.emailConfirmed ||
        !student.email?.toLowerCase().endsWith(collegeEmailDomain)
      ) {
        return failure(
          "COLLEGE_VERIFICATION_REQUIRED",
          "Only verified college students can review ride detours."
        );
      }

      const snapshotResult =
        await dependencies.dataSource.getFareInputSnapshot(rideIdInput.trim());
      if (snapshotResult.error) {
        return classifySnapshotError(
          "host_detour.snapshot_rpc",
          snapshotResult.errorDetails
        );
      }
      if (!isRecord(snapshotResult.data)) {
        return failure(
          "RIDE_UNAVAILABLE",
          "This ride is unavailable or you are not authorized to view it."
        );
      }

      const fareRevision = snapshotResult.data.fare_revision;
      const ride = parseRide(snapshotResult.data.ride);
      const activeMemberships = snapshotResult.data.active_members;
      const approvedRequests = snapshotResult.data.approved_join_requests;
      if (
        typeof fareRevision !== "number" ||
        !Number.isSafeInteger(fareRevision) ||
        fareRevision < 1 ||
        !Array.isArray(activeMemberships) ||
        !Array.isArray(approvedRequests) ||
        !ride
      ) {
        return failure(
          "INVALID_RIDE_DATA",
          "This ride is missing a valid fare input snapshot."
        );
      }
      if (ride.hostId !== student.id) {
        return failure(
          "RIDE_UNAVAILABLE",
          "Only the ride host can review passenger detours."
        );
      }
      if (!eligibleRideStatuses.has(ride.status)) {
        return failure(
          "RIDE_NOT_ELIGIBLE",
          "Detour reviews are only available for open or ready-to-depart rides."
        );
      }

      const participants = buildPassengerRecords(
        activeMemberships,
        approvedRequests,
        ride.hostId
      );
      if (!participants.success) {
        return participants.result.success
          ? failure("INVALID_PARTICIPANT_DATA", "Invalid participant data.")
          : {
              success: false,
              code: participants.result.code,
              message: participants.result.message,
            };
      }

      if (participants.passengers.length === 0) {
        return { success: true, fareRevision, reviews: [] };
      }

      let reviewRequiredPassengerIds: ReadonlySet<string> = new Set();
      try {
        const quoteResult = await calculateWithProvider(
          dependencies,
          ride,
          participants.passengers,
          fareRevision,
          {
            bypassHostApprovalCheck: true,
            onDetourEvaluated: (info) => {
              reviewRequiredPassengerIds = info.reviewRequiredPassengerIds;
            },
          }
        );

        if (!quoteResult.success) {
          if (
            quoteResult.code === "DETOUR_SAFETY_LIMIT_EXCEEDED" &&
            quoteResult.detourMetrics
          ) {
            const metrics = quoteResult.detourMetrics;
            const targetPassengers =
              reviewRequiredPassengerIds.size > 0
                ? participants.passengers.filter((p) =>
                    reviewRequiredPassengerIds.has(p.id)
                  )
                : participants.passengers;

            return {
              success: true,
              fareRevision,
              reviews: targetPassengers.map((passenger) => ({
                studentId: passenger.id,
                dropoffLocation: passenger.dropoffAddress,
                dropoffPlaceId: passenger.dropoffPlaceId,
                classification: "safety_limit_exceeded" as const,
                baselineDistanceMeters: metrics.baselineDistanceMeters,
                proposedDistanceMeters: metrics.proposedDistanceMeters,
                additionalDistanceMeters: metrics.additionalDistanceMeters,
                baselineDurationSeconds: metrics.baselineDurationSeconds,
                proposedDurationSeconds: metrics.proposedDurationSeconds,
                additionalDurationSeconds: metrics.additionalDurationSeconds,
                estimatedSharedFarePaise: 0,
                individualEstimatePaise: passenger.bikeTaxiEstimatePaise,
                safetyReason: quoteResult.message,
              })),
            };
          }
          return {
            success: false,
            code: quoteResult.code,
            message: quoteResult.message,
          };
        }

        const metrics = quoteResult.quote.detourMetrics;
        if (!metrics) {
          return { success: true, fareRevision, reviews: [] };
        }

        const participantFareById = new Map(
          quoteResult.quote.participants.map((p) => [p.participantId, p] as const)
        );
        const reviews = participants.passengers
          .filter((passenger) => reviewRequiredPassengerIds.has(passenger.id))
          .map((passenger) => {
            const participantFare = participantFareById.get(passenger.id);
            return {
              studentId: passenger.id,
              dropoffLocation: passenger.dropoffAddress,
              dropoffPlaceId: passenger.dropoffPlaceId,
              classification: "detour_required" as const,
              baselineDistanceMeters: metrics.baselineDistanceMeters,
              proposedDistanceMeters: metrics.proposedDistanceMeters,
              additionalDistanceMeters: metrics.additionalDistanceMeters,
              baselineDurationSeconds: metrics.baselineDurationSeconds,
              proposedDurationSeconds: metrics.proposedDurationSeconds,
              additionalDurationSeconds: metrics.additionalDurationSeconds,
              estimatedSharedFarePaise: participantFare?.sharedFarePaise ?? 0,
              individualEstimatePaise: passenger.bikeTaxiEstimatePaise,
              safetyReason: metrics.safetyEvaluation.reason,
            };
          });

        return { success: true, fareRevision, reviews };
      } catch (error) {
        if (error instanceof GoogleRoutesProviderError) {
          return mapRoutingError(error);
        }
        console.error("Unexpected host detour review evaluation failure:", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return failure(
          "FARE_CALCULATION_FAILED",
          "Detour reviews could not be evaluated. Please try again."
        );
      }
    },
  };
}

function createSupabaseDataSource(
  supabase: Awaited<ReturnType<typeof createClient>>,
  snapshotRpc: "get_ride_fare_input_snapshot" | "get_ride_detour_preview_snapshot" = "get_ride_fare_input_snapshot"
): RideFareQuoteDataSource {
  return {
    async getAuthenticatedStudent() {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();

      return {
        data: user
          ? {
              id: user.id,
              email: user.email ?? null,
              emailConfirmed: Boolean(user.email_confirmed_at),
            }
          : null,
        error: Boolean(error),
        errorDetails: error ? formatSupabaseError(error) : null,
      };
    },
    async getFareInputSnapshot(rideId) {
      const { data, error } = await supabase.rpc(snapshotRpc, {
        p_ride_id: rideId,
      });

      return {
        data,
        error: Boolean(error),
        errorDetails: error ? formatSupabaseError(error) : null,
      };
    },
  };
}

function waypointCacheKey(waypoint: DrivingRouteWaypoint): string {
  if (waypoint.location) {
    return `${waypoint.id}:loc:${waypoint.location.latitude.toFixed(6)},${waypoint.location.longitude.toFixed(6)}`;
  }
  if (waypoint.placeId) {
    return `${waypoint.id}:place:${waypoint.placeId}`;
  }
  return `${waypoint.id}:addr:${waypoint.address ?? "unknown"}`;
}

function createCachedGoogleRoutesProvider(): RoutingProvider {
  const provider = createGoogleRoutesProvider();
  return {
    async calculateDrivingRoute(request) {
      const stopKeys = request.intermediateStops.map(waypointCacheKey);
      const cacheKey = [
        "google-routes-v2",
        `pq:${request.polylineQuality ?? "default"}`,
        waypointCacheKey(request.origin),
        waypointCacheKey(request.destination),
        ...stopKeys,
      ];

      return runWithSafeDataCache(cacheKey, 300, () =>
        provider.calculateDrivingRoute(request)
      );
    },
  };
}

export async function calculateRideFareQuote(
  rideId: unknown
): Promise<RideFareQuoteResult> {
  if (typeof window !== "undefined") {
    return failure(
      "SERVER_ONLY",
      "Ride fare quotes can only be calculated on the server."
    );
  }

  const { createClient } = await import("../supabase/server.ts");
  const supabase = await createClient();
  const service = createRideFareQuoteService({
    dataSource: createSupabaseDataSource(supabase, "get_ride_fare_input_snapshot"),
    routingProvider: createCachedGoogleRoutesProvider(),
  });
  return service.calculate(rideId);
}

export async function previewRideDetour(input: {
  rideId: string;
  passengerId: string;
  dropoffAddress: string;
  dropoffPlaceId: string | null;
  dropoffCoordinate?: GeoCoordinate | null;
  bikeTaxiEstimatePaise: number;
  mode?: "host" | "passenger";
}): Promise<DetourPreviewResult> {
  if (typeof window !== "undefined") {
    return failure(
      "SERVER_ONLY",
      "Detour previews can only be calculated on the server."
    );
  }

  const { createClient } = await import("../supabase/server.ts");
  const supabase = await createClient();
  const rpcName =
    input.mode === "host"
      ? "get_ride_fare_input_snapshot"
      : "get_ride_detour_preview_snapshot";
  const service = createRideFareQuoteService({
    dataSource: createSupabaseDataSource(supabase, rpcName),
    routingProvider: createCachedGoogleRoutesProvider(),
  });
  return service.previewDetour(input);
}

export async function evaluateRideHostDetourReviews(rideId: string) {
  if (typeof window !== "undefined") {
    return failure(
      "SERVER_ONLY",
      "Host detour reviews can only be evaluated on the server."
    );
  }

  const { createClient } = await import("../supabase/server.ts");
  const supabase = await createClient();
  const service = createRideFareQuoteService({
    dataSource: createSupabaseDataSource(
      supabase,
      "get_ride_fare_input_snapshot"
    ),
    routingProvider: createCachedGoogleRoutesProvider(),
  });
  return service.evaluateHostDetourReviews(rideId);
}
