export interface DetourSafetyLimits {
  alongRouteCorridorMeters: number;
  maxAdditionalDistanceMeters: number;
  maxAdditionalDurationSeconds: number;
  maxDetourDistanceRatio: number;
  shortTripRatioFloorMeters: number;
}

export const defaultDetourSafetyLimits: DetourSafetyLimits = {
  alongRouteCorridorMeters: 500,
  maxAdditionalDistanceMeters: 10_000,
  maxAdditionalDurationSeconds: 1_800,
  maxDetourDistanceRatio: 0.5,
  shortTripRatioFloorMeters: 5_000,
};

function readPositiveNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getDetourSafetyLimits(
  overrides?: Partial<DetourSafetyLimits>
): DetourSafetyLimits {
  return {
    alongRouteCorridorMeters:
      overrides?.alongRouteCorridorMeters ??
      readPositiveNumberEnv(
        "ROUTEMATES_ALONG_ROUTE_CORRIDOR_METERS",
        defaultDetourSafetyLimits.alongRouteCorridorMeters
      ),
    maxAdditionalDistanceMeters:
      overrides?.maxAdditionalDistanceMeters ??
      readPositiveNumberEnv(
        "ROUTEMATES_MAX_DETOUR_DISTANCE_METERS",
        defaultDetourSafetyLimits.maxAdditionalDistanceMeters
      ),
    maxAdditionalDurationSeconds:
      overrides?.maxAdditionalDurationSeconds ??
      readPositiveNumberEnv(
        "ROUTEMATES_MAX_DETOUR_DURATION_SECONDS",
        defaultDetourSafetyLimits.maxAdditionalDurationSeconds
      ),
    maxDetourDistanceRatio:
      overrides?.maxDetourDistanceRatio ??
      readPositiveNumberEnv(
        "ROUTEMATES_MAX_DETOUR_DISTANCE_RATIO",
        defaultDetourSafetyLimits.maxDetourDistanceRatio
      ),
    shortTripRatioFloorMeters:
      overrides?.shortTripRatioFloorMeters ??
      defaultDetourSafetyLimits.shortTripRatioFloorMeters,
  };
}

export interface DetourSafetyEvaluation {
  withinSafetyLimits: boolean;
  maxAllowedAdditionalDistanceMeters: number;
  maxAllowedAdditionalDurationSeconds: number;
  reason: string | null;
}

export function evaluateDetourSafetyLimits(input: {
  baselineDistanceMeters: number;
  additionalDistanceMeters: number;
  additionalDurationSeconds: number;
  limits?: DetourSafetyLimits;
}): DetourSafetyEvaluation {
  const limits = input.limits ?? getDetourSafetyLimits();
  const ratioAllowanceMeters = Math.round(
    Math.max(
      limits.shortTripRatioFloorMeters,
      input.baselineDistanceMeters * limits.maxDetourDistanceRatio
    )
  );
  const maxAllowedAdditionalDistanceMeters = Math.min(
    limits.maxAdditionalDistanceMeters,
    ratioAllowanceMeters
  );
  const maxAllowedAdditionalDurationSeconds =
    limits.maxAdditionalDurationSeconds;

  if (input.additionalDistanceMeters > maxAllowedAdditionalDistanceMeters) {
    const extraKm = (input.additionalDistanceMeters / 1000).toFixed(1);
    const limitKm = (maxAllowedAdditionalDistanceMeters / 1000).toFixed(1);
    return {
      withinSafetyLimits: false,
      maxAllowedAdditionalDistanceMeters,
      maxAllowedAdditionalDurationSeconds,
      reason: `This drop-off adds ${extraKm} km to the ride, exceeding the maximum allowed detour of ${limitKm} km.`,
    };
  }

  if (input.additionalDurationSeconds > maxAllowedAdditionalDurationSeconds) {
    const extraMinutes = Math.ceil(input.additionalDurationSeconds / 60);
    const limitMinutes = Math.floor(maxAllowedAdditionalDurationSeconds / 60);
    return {
      withinSafetyLimits: false,
      maxAllowedAdditionalDistanceMeters,
      maxAllowedAdditionalDurationSeconds,
      reason: `This drop-off adds ${extraMinutes} minutes to the ride, exceeding the maximum allowed detour of ${limitMinutes} minutes.`,
    };
  }

  return {
    withinSafetyLimits: true,
    maxAllowedAdditionalDistanceMeters,
    maxAllowedAdditionalDurationSeconds,
    reason: null,
  };
}
