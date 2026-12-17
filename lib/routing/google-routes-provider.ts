import "server-only";
import type {
  DrivingRouteRequest,
  DrivingRouteResult,
  DrivingRouteWaypoint,
  GeoCoordinate,
  RouteWaypoint,
  RoutingProvider,
} from "./provider.ts";

const computeRoutesEndpoint =
  "https://routes.googleapis.com/directions/v2:computeRoutes";
const routeFieldMask = [
  "routes.distanceMeters",
  "routes.legs.distanceMeters",
  "routes.legs.duration",
  "routes.legs.startLocation",
  "routes.legs.endLocation",
  "routes.polyline.encodedPolyline",
].join(",");
const maximumIntermediateStops = 25;
const defaultTimeoutMs = 10_000;
// Both Google distance fields are integer meters; allow at most one meter
// of representation variance.
const maximumRouteLegRoundingDifferenceMeters = 1;

export type GoogleRoutesProviderErrorCode =
  | "SERVER_ONLY"
  | "MISSING_API_KEY"
  | "INVALID_INPUT"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "HTTP_ERROR"
  | "MALFORMED_RESPONSE"
  | "NO_ROUTE";

export type GoogleRoutesProviderDiagnosticCode =
  | "response.invalid_json"
  | "response.invalid_shape"
  | "route.invalid_shape"
  | "route.legs_missing"
  | "route.leg_count_mismatch"
  | "route.polyline_missing"
  | "route.distance_invalid"
  | "route.leg_invalid_shape"
  | "route.leg_distance_invalid"
  | "route.endpoint_coordinate_invalid"
  | "route.leg_distance_overflow"
  | "route.distance_mismatch"
  | "route.distance_rounding_difference"
  | "polyline.truncated"
  | "polyline.invalid_character"
  | "polyline.coordinate_out_of_bounds"
  | "polyline.no_usable_length";

export interface GoogleRoutesDistanceMismatchMetrics {
  routeDistanceMeters: number;
  summedLegDistanceMeters: number;
  differenceMeters: number;
  numberOfLegs: number;
}

export interface GoogleRoutesProviderErrorDetails {
  providerStatus?: string;
  providerReason?: string;
  retryAfterSeconds?: number;
}

export class GoogleRoutesProviderError extends Error {
  readonly code: GoogleRoutesProviderErrorCode;
  readonly status?: number;
  readonly diagnosticCode?: GoogleRoutesProviderDiagnosticCode;
  readonly distanceMismatchMetrics?: GoogleRoutesDistanceMismatchMetrics;
  readonly providerStatus?: string;
  readonly providerReason?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    code: GoogleRoutesProviderErrorCode,
    message: string,
    status?: number,
    diagnosticCode?: GoogleRoutesProviderDiagnosticCode,
    distanceMismatchMetrics?: GoogleRoutesDistanceMismatchMetrics,
    details?: GoogleRoutesProviderErrorDetails
  ) {
    super(message);
    this.name = "GoogleRoutesProviderError";
    this.code = code;
    this.status = status;
    this.diagnosticCode = diagnosticCode;
    this.distanceMismatchMetrics = distanceMismatchMetrics;
    this.providerStatus = details?.providerStatus;
    this.providerReason = details?.providerReason;
    this.retryAfterSeconds = details?.retryAfterSeconds;
  }
}

export interface GoogleRoutesProviderOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRateLimitRetries?: number;
  retryDelayFn?: (ms: number, signal: AbortSignal) => Promise<void>;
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

function isRouteWaypoint(value: unknown): value is DrivingRouteWaypoint {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) {
    return false;
  }

  const hasAddress = Object.prototype.hasOwnProperty.call(value, "address");
  const hasLocation = Object.prototype.hasOwnProperty.call(value, "location");
  const hasPlaceId = Object.prototype.hasOwnProperty.call(value, "placeId");
  if ([hasAddress, hasLocation, hasPlaceId].filter(Boolean).length !== 1) {
    return false;
  }

  if (hasAddress) {
    return typeof value.address === "string" && value.address.trim().length > 0;
  }
  if (hasPlaceId) {
    return typeof value.placeId === "string" && value.placeId.trim().length > 0;
  }

  return isCoordinate(value.location);
}

function validateRequest(request: DrivingRouteRequest): DrivingRouteWaypoint[] {
  if (
    !isRecord(request) ||
    !isRouteWaypoint(request.origin) ||
    !isRouteWaypoint(request.destination) ||
    !Array.isArray(request.intermediateStops)
  ) {
    throw new GoogleRoutesProviderError(
      "INVALID_INPUT",
      "A valid origin, destination, and intermediate-stop list are required."
    );
  }

  if (request.intermediateStops.length > maximumIntermediateStops) {
    throw new GoogleRoutesProviderError(
      "INVALID_INPUT",
      `At most ${maximumIntermediateStops} intermediate stops are supported.`
    );
  }
  if (
    request.polylineQuality !== undefined &&
    request.polylineQuality !== "OVERVIEW" &&
    request.polylineQuality !== "HIGH_QUALITY"
  ) {
    throw new GoogleRoutesProviderError(
      "INVALID_INPUT",
      "A supported route polyline quality is required."
    );
  }

  const waypoints = [
    request.origin,
    ...request.intermediateStops,
    request.destination,
  ];
  const waypointIds = new Set<string>();
  for (const [index, waypoint] of waypoints.entries()) {
    if (!isRouteWaypoint(waypoint)) {
      throw new GoogleRoutesProviderError(
        "INVALID_INPUT",
        `Waypoint ${index + 1} must have a unique ID and one valid address, Place ID, or coordinate.`
      );
    }

    if (waypointIds.has(waypoint.id)) {
      throw new GoogleRoutesProviderError(
        "INVALID_INPUT",
        `Waypoint ID "${waypoint.id}" is duplicated.`
      );
    }
    waypointIds.add(waypoint.id);
  }

  return waypoints;
}

function toGoogleWaypoint(waypoint: DrivingRouteWaypoint) {
  if ("address" in waypoint && waypoint.address !== undefined) {
    return { address: waypoint.address.trim() };
  }
  if ("placeId" in waypoint && waypoint.placeId !== undefined) {
    return { placeId: waypoint.placeId.trim() };
  }

  return {
    location: {
      latLng: {
        latitude: waypoint.location.latitude,
        longitude: waypoint.location.longitude,
      },
    },
  };
}

function readResponseCoordinate(value: unknown): GeoCoordinate | null {
  if (!isRecord(value) || !isRecord(value.latLng)) {
    return null;
  }
  const coordinate = {
    latitude: value.latLng.latitude,
    longitude: value.latLng.longitude,
  };
  return isCoordinate(coordinate) ? coordinate : null;
}

function decodePolyline(encoded: string): GeoCoordinate[] {
  const coordinates: GeoCoordinate[] = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;

  function decodeDelta(): number {
    let result = 0;
    let shift = 0;
    let byte: number;

    do {
      if (index >= encoded.length || shift > 50) {
        throw new GoogleRoutesProviderError(
          "MALFORMED_RESPONSE",
          "Google Routes returned an invalid encoded route geometry.",
          undefined,
          "polyline.truncated"
        );
      }

      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      if (byte < 0 || byte > 63) {
        throw new GoogleRoutesProviderError(
          "MALFORMED_RESPONSE",
          "Google Routes returned an invalid encoded route geometry.",
          undefined,
          "polyline.invalid_character"
        );
      }

      result += (byte & 0x1f) * 2 ** shift;
      shift += 5;
    } while (byte >= 0x20);

    return result % 2 === 1 ? -(result + 1) / 2 : result / 2;
  }

  while (index < encoded.length) {
    latitude += decodeDelta();
    longitude += decodeDelta();

    const coordinate = {
      latitude: latitude / 100_000,
      longitude: longitude / 100_000,
    };
    if (!isCoordinate(coordinate)) {
      throw new GoogleRoutesProviderError(
        "MALFORMED_RESPONSE",
        "Google Routes returned route geometry outside valid coordinate bounds.",
        undefined,
        "polyline.coordinate_out_of_bounds"
      );
    }
    coordinates.push(coordinate);
  }

  if (
    coordinates.length < 2 ||
    coordinates.every(
      (coordinate, coordinateIndex) =>
        coordinateIndex === 0 ||
        (coordinate.latitude === coordinates[coordinateIndex - 1].latitude &&
          coordinate.longitude ===
            coordinates[coordinateIndex - 1].longitude)
    )
  ) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned route geometry with no usable length.",
      undefined,
      "polyline.no_usable_length"
    );
  }

  return coordinates;
}

function parseDurationSeconds(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const match = /^(\d+(?:\.\d+)?)s$/.exec(value);
  if (!match) {
    return undefined;
  }

  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function normalizeRoute(
  payload: unknown,
  waypoints: readonly DrivingRouteWaypoint[]
): DrivingRouteResult {
  if (!isRecord(payload) || !Array.isArray(payload.routes)) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned an invalid response.",
      undefined,
      "response.invalid_shape"
    );
  }

  if (payload.routes.length === 0) {
    throw new GoogleRoutesProviderError(
      "NO_ROUTE",
      "Google Routes could not find a driving route for these locations."
    );
  }

  const route = payload.routes[0];
  if (!isRecord(route)) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned missing or inconsistent route data.",
      undefined,
      "route.invalid_shape"
    );
  }
  if (!Array.isArray(route.legs)) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned missing or inconsistent route data.",
      undefined,
      "route.legs_missing"
    );
  }
  if (route.legs.length !== waypoints.length - 1) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned missing or inconsistent route data.",
      undefined,
      "route.leg_count_mismatch"
    );
  }
  if (
    !isRecord(route.polyline) ||
    typeof route.polyline.encodedPolyline !== "string"
  ) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned missing or inconsistent route data.",
      undefined,
      "route.polyline_missing"
    );
  }
  if (
    typeof route.distanceMeters !== "number" ||
    !Number.isSafeInteger(route.distanceMeters) ||
    route.distanceMeters <= 0
  ) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes returned missing or inconsistent route data.",
      undefined,
      "route.distance_invalid"
    );
  }

  let totalLegDistanceMeters = 0;
  const legs = route.legs.map((leg, index) => {
    if (!isRecord(leg)) {
      throw new GoogleRoutesProviderError(
        "MALFORMED_RESPONSE",
        `Google Routes returned an invalid leg at index ${index + 1}.`,
        undefined,
        "route.leg_invalid_shape"
      );
    }
    if (
      typeof leg.distanceMeters !== "number" ||
      !Number.isSafeInteger(leg.distanceMeters) ||
      leg.distanceMeters <= 0
    ) {
      throw new GoogleRoutesProviderError(
        "MALFORMED_RESPONSE",
        `Google Routes returned an invalid distance for leg ${index + 1}.`,
        undefined,
        "route.leg_distance_invalid"
      );
    }

    const startCoordinate = readResponseCoordinate(leg.startLocation);
    const endCoordinate = readResponseCoordinate(leg.endLocation);
    if (!startCoordinate || !endCoordinate) {
      throw new GoogleRoutesProviderError(
        "MALFORMED_RESPONSE",
        `Google Routes returned invalid endpoint coordinates for leg ${index + 1}.`,
        undefined,
        "route.endpoint_coordinate_invalid"
      );
    }

    totalLegDistanceMeters += leg.distanceMeters;
    if (!Number.isSafeInteger(totalLegDistanceMeters)) {
      throw new GoogleRoutesProviderError(
        "MALFORMED_RESPONSE",
        "Google Routes returned a total leg distance outside the safe integer range.",
        undefined,
        "route.leg_distance_overflow"
      );
    }
    const normalizedLeg: {
      startLocation: RouteWaypoint;
      endLocation: RouteWaypoint;
      distanceMeters: number;
      durationSeconds?: number;
    } = {
      startLocation: { id: waypoints[index].id, location: startCoordinate },
      endLocation: { id: waypoints[index + 1].id, location: endCoordinate },
      distanceMeters: leg.distanceMeters,
    };
    const durationSeconds = parseDurationSeconds(leg.duration);
    if (durationSeconds !== undefined) {
      normalizedLeg.durationSeconds = durationSeconds;
    }
    return normalizedLeg;
  });

  const differenceMeters = route.distanceMeters - totalLegDistanceMeters;
  const distanceMismatchMetrics = {
    routeDistanceMeters: route.distanceMeters,
    summedLegDistanceMeters: totalLegDistanceMeters,
    differenceMeters,
    numberOfLegs: legs.length,
  };
  if (Math.abs(differenceMeters) > maximumRouteLegRoundingDifferenceMeters) {
    throw new GoogleRoutesProviderError(
      "MALFORMED_RESPONSE",
      "Google Routes total distance differs from the sum of its leg distances beyond the one-meter tolerance.",
      undefined,
      "route.distance_mismatch",
      distanceMismatchMetrics
    );
  }
  if (differenceMeters !== 0) {
    console.warn(
      "Google Routes route distance rounding difference",
      "diagnosticCode=route.distance_rounding_difference",
      `routeDistanceMeters=${distanceMismatchMetrics.routeDistanceMeters}`,
      `summedLegDistanceMeters=${distanceMismatchMetrics.summedLegDistanceMeters}`,
      `differenceMeters=${distanceMismatchMetrics.differenceMeters}`,
      `numberOfLegs=${distanceMismatchMetrics.numberOfLegs}`
    );
  }

  return {
    geometry: decodePolyline(route.polyline.encodedPolyline),
    totalDistanceMeters: totalLegDistanceMeters,
    legs,
  };
}

const defaultMaxRateLimitRetries = 1;
const maxRetryAfterDelayMs = 2_000;
const defaultRateLimitRetryDelayMs = 500;

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined;
  }
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const deltaSeconds = Math.ceil((parsedDateMs - Date.now()) / 1000);
    return deltaSeconds >= 0 ? deltaSeconds : 0;
  }
  return undefined;
}

async function parseGoogleErrorDetails(
  response: Response
): Promise<{ providerStatus?: string; providerReason?: string }> {
  try {
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !isRecord(payload.error)) {
      return {};
    }
    const providerStatus =
      typeof payload.error.status === "string" && payload.error.status.trim()
        ? payload.error.status.trim().slice(0, 64)
        : undefined;
    let providerReason: string | undefined;
    if (Array.isArray(payload.error.details)) {
      for (const detail of payload.error.details) {
        if (
          isRecord(detail) &&
          typeof detail.reason === "string" &&
          detail.reason.trim()
        ) {
          providerReason = detail.reason.trim().slice(0, 64);
          break;
        }
      }
    }
    return { providerStatus, providerReason };
  } catch {
    return {};
  }
}

function defaultRetryDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new Error("Aborted"));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createGoogleRoutesProvider(
  options: GoogleRoutesProviderOptions = {}
): RoutingProvider {
  const maxRateLimitRetries =
    options.maxRateLimitRetries ?? defaultMaxRateLimitRetries;
  const retryDelayFn = options.retryDelayFn ?? defaultRetryDelay;

  return {
    async calculateDrivingRoute(
      request: DrivingRouteRequest
    ): Promise<DrivingRouteResult> {
      if (typeof window !== "undefined") {
        throw new GoogleRoutesProviderError(
          "SERVER_ONLY",
          "Google Routes requests are available only on the server."
        );
      }

      const waypoints = validateRequest(request);
      const apiKey = options.apiKey ?? process.env.GOOGLE_MAPS_API_KEY;
      if (!apiKey?.trim()) {
        throw new GoogleRoutesProviderError(
          "MISSING_API_KEY",
          "GOOGLE_MAPS_API_KEY is not configured on the server."
        );
      }

      const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
        throw new GoogleRoutesProviderError(
          "INVALID_INPUT",
          "The Google Routes request timeout must be a positive whole number of milliseconds."
        );
      }

      const fetchImpl = options.fetchImpl ?? globalThis.fetch;
      if (typeof fetchImpl !== "function") {
        throw new GoogleRoutesProviderError(
          "NETWORK_ERROR",
          "Fetch is unavailable in this server runtime."
        );
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const requestBody = JSON.stringify({
        origin: toGoogleWaypoint(request.origin),
        destination: toGoogleWaypoint(request.destination),
        intermediates: request.intermediateStops.map(toGoogleWaypoint),
        ...(request.polylineQuality
          ? { polylineQuality: request.polylineQuality }
          : {}),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        optimizeWaypointOrder: false,
      });

      try {
        let response: Response | null = null;
        for (let attempt = 0; attempt <= maxRateLimitRetries; attempt += 1) {
          try {
            response = await fetchImpl(computeRoutesEndpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Goog-Api-Key": apiKey.trim(),
                "X-Goog-FieldMask": routeFieldMask,
              },
              body: requestBody,
              signal: controller.signal,
            });
          } catch {
            if (controller.signal.aborted) {
              throw new GoogleRoutesProviderError(
                "TIMEOUT",
                `Google Routes request timed out after ${timeoutMs} milliseconds.`
              );
            }
            throw new GoogleRoutesProviderError(
              "NETWORK_ERROR",
              "Google Routes request failed before a response was received."
            );
          }

          if (response.ok) {
            break;
          }

          const retryAfterSeconds = parseRetryAfterSeconds(
            response.headers?.get?.("retry-after") ?? null
          );
          const errorDetails = await parseGoogleErrorDetails(response);

          const canRetryRateLimit =
            response.status === 429 &&
            attempt < maxRateLimitRetries &&
            (retryAfterSeconds === undefined ||
              retryAfterSeconds * 1000 <= maxRetryAfterDelayMs);

          if (canRetryRateLimit) {
            const delayMs =
              retryAfterSeconds !== undefined
                ? Math.min(
                    Math.max(retryAfterSeconds * 1000, 250),
                    maxRetryAfterDelayMs
                  )
                : defaultRateLimitRetryDelayMs;
            try {
              await retryDelayFn(delayMs, controller.signal);
            } catch {
              if (controller.signal.aborted) {
                throw new GoogleRoutesProviderError(
                  "TIMEOUT",
                  `Google Routes request timed out after ${timeoutMs} milliseconds.`
                );
              }
              throw new GoogleRoutesProviderError(
                "HTTP_ERROR",
                `Google Routes returned HTTP ${response.status}.`,
                response.status,
                undefined,
                undefined,
                {
                  ...errorDetails,
                  retryAfterSeconds,
                }
              );
            }
            continue;
          }

          throw new GoogleRoutesProviderError(
            "HTTP_ERROR",
            `Google Routes returned HTTP ${response.status}.`,
            response.status,
            undefined,
            undefined,
            {
              ...errorDetails,
              retryAfterSeconds,
            }
          );
        }

        if (!response) {
          throw new GoogleRoutesProviderError(
            "NETWORK_ERROR",
            "Google Routes request failed before a response was received."
          );
        }

        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          throw new GoogleRoutesProviderError(
            "MALFORMED_RESPONSE",
            "Google Routes returned a response that was not valid JSON.",
            response.status,
            "response.invalid_json"
          );
        }

        try {
          return normalizeRoute(payload, waypoints);
        } catch (error) {
          if (
            error instanceof GoogleRoutesProviderError &&
            error.status === undefined
          ) {
            throw new GoogleRoutesProviderError(
              error.code,
              error.message,
              response.status,
              error.diagnosticCode,
              error.distanceMismatchMetrics
            );
          }
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
