import { mapFareRpcError } from "../fare/quote-view.ts";
import type {
  DetourPreviewResult,
  RideFareQuoteResult,
} from "../routing/ride-fare-service.ts";
import type { RateLimitDecision } from "../security/rate-limit.ts";
import type { ReviseRideFareActionState } from "./revise-ride-fare.ts";

export interface DetourDecisionUser {
  id: string;
  email?: string | null;
  emailConfirmed: boolean;
}

export interface DetourDecisionRpcError {
  message: string;
  code?: string | null;
}

export interface ManageDetourDecisionDependencies {
  getAuthenticatedUser: () => Promise<DetourDecisionUser | null>;
  isVerifiedStudent: (user: DetourDecisionUser) => boolean;
  getFareInputSnapshot: (rideId: string) => Promise<{
    data: unknown;
    error: DetourDecisionRpcError | null;
  }>;
  enforceRouteRateLimit: () => Promise<RateLimitDecision>;
  previewHostDetour: (input: {
    rideId: string;
    passengerId: string;
    dropoffAddress: string;
    dropoffPlaceId: string | null;
    bikeTaxiEstimatePaise: number;
  }) => Promise<DetourPreviewResult>;
  decideRideDetourRpc: (params: {
    p_ride_id: string;
    p_student_id: string;
    p_route_revision: number;
    p_decision: "approved" | "rejected";
    p_dropoff_location: string;
    p_dropoff_place_id: string | null;
    p_classification: string;
    p_baseline_distance_meters: number;
    p_proposed_distance_meters: number;
    p_additional_distance_meters: number;
    p_baseline_duration_seconds: number;
    p_proposed_duration_seconds: number;
    p_additional_duration_seconds: number;
    p_estimated_shared_fare_paise: number;
  }) => Promise<{ error: DetourDecisionRpcError | null }>;
  calculateRideFareQuote: (rideId: string) => Promise<RideFareQuoteResult>;
  signFareQuoteBundle: (
    quote: Extract<RideFareQuoteResult, { success: true }>["quote"]
  ) =>
    | {
        success: true;
        bundle: { payloadBase64: string; signatureHex: string };
      }
    | { success: false };
  publishQuoteBundleRpc: (params: {
    p_payload_base64: string;
    p_signature_hex: string;
  }) => Promise<{ error: DetourDecisionRpcError | null }>;
  revalidateMyRides: () => void;
  logError?: (label: string, error: unknown) => void;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates and persists a host detour approval/rejection for an off-route passenger,
 * rejecting along-route or unauthorized requests and republishing the fare quote on approval.
 */
export async function executeManageDetourDecision(
  formData: FormData,
  deps: ManageDetourDecisionDependencies
): Promise<ReviseRideFareActionState> {
  const rawRideId = formData.get("rideId");
  const rawStudentId = formData.get("studentId");
  const decision = formData.get("decision");

  const rideId =
    typeof rawRideId === "string" && uuidPattern.test(rawRideId.trim())
      ? rawRideId.trim()
      : null;
  const studentId =
    typeof rawStudentId === "string" && uuidPattern.test(rawStudentId.trim())
      ? rawStudentId.trim()
      : null;

  if (!rideId || !studentId || (decision !== "approve" && decision !== "reject")) {
    return { status: "error", message: "We couldn't identify this detour review." };
  }

  const user = await deps.getAuthenticatedUser();
  if (!user) {
    return {
      status: "error",
      message: "Please sign in before reviewing a detour.",
    };
  }
  if (!deps.isVerifiedStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can review detours.",
    };
  }

  const { data: snapshot, error: snapshotError } =
    await deps.getFareInputSnapshot(rideId);
  if (snapshotError || !isRecord(snapshot)) {
    if (snapshotError) {
      deps.logError?.("Failed to load detour snapshot:", snapshotError);
    }
    return {
      status: "error",
      message: snapshotError
        ? mapFareRpcError(snapshotError.message, snapshotError.code)
        : "We couldn't load this ride's route snapshot.",
    };
  }

  const routeRevision =
    typeof snapshot.fare_revision === "number" ? snapshot.fare_revision : null;
  const approvedRequests = Array.isArray(snapshot.approved_join_requests)
    ? snapshot.approved_join_requests
    : [];
  const passengerRequest = approvedRequests.find(
    (item): item is Record<string, unknown> =>
      isRecord(item) && item.student_id === studentId
  );

  if (
    routeRevision === null ||
    !passengerRequest ||
    typeof passengerRequest.dropoff_location !== "string"
  ) {
    return {
      status: "error",
      message: "The passenger's approved drop-off could not be verified.",
    };
  }

  const estimateRupees = Number(passengerRequest.estimated_individual_fare);
  const bikeTaxiEstimatePaise = Number.isFinite(estimateRupees)
    ? Math.round(estimateRupees * 100)
    : 0;
  const dropoffPlaceId =
    typeof passengerRequest.dropoff_place_id === "string" &&
    passengerRequest.dropoff_place_id.trim()
      ? passengerRequest.dropoff_place_id.trim()
      : null;

  const routeRateLimit = await deps.enforceRouteRateLimit();
  if (!routeRateLimit.allowed) {
    return { status: "error", message: routeRateLimit.message };
  }

  const preview = await deps.previewHostDetour({
    rideId,
    passengerId: studentId,
    dropoffAddress: passengerRequest.dropoff_location,
    dropoffPlaceId,
    bikeTaxiEstimatePaise,
  });

  if (!preview.success) {
    return { status: "error", message: preview.message };
  }

  if (preview.comparison.classification === "along_the_way") {
    return {
      status: "error",
      message:
        "This passenger's drop-off is along the route and does not require detour approval.",
    };
  }

  if (
    preview.comparison.classification === "safety_limit_exceeded" &&
    decision === "approve"
  ) {
    return {
      status: "error",
      message:
        preview.comparison.safetyEvaluation.reason ??
        "Host approval cannot override mandatory detour safety limits.",
    };
  }

  const { error: decideError } = await deps.decideRideDetourRpc({
    p_ride_id: rideId,
    p_student_id: studentId,
    p_route_revision: routeRevision,
    p_decision: decision === "approve" ? "approved" : "rejected",
    p_dropoff_location: passengerRequest.dropoff_location,
    p_dropoff_place_id: dropoffPlaceId,
    p_classification: preview.comparison.classification,
    p_baseline_distance_meters: preview.comparison.baselineDistanceMeters,
    p_proposed_distance_meters: preview.comparison.proposedDistanceMeters,
    p_additional_distance_meters: preview.comparison.additionalDistanceMeters,
    p_baseline_duration_seconds: preview.comparison.baselineDurationSeconds,
    p_proposed_duration_seconds: preview.comparison.proposedDurationSeconds,
    p_additional_duration_seconds: preview.comparison.additionalDurationSeconds,
    p_estimated_shared_fare_paise:
      preview.comparison.participantFare.sharedFarePaise,
  });

  if (decideError) {
    deps.logError?.("Failed to record host detour decision:", decideError);
    return {
      status: "error",
      message: mapFareRpcError(decideError.message, decideError.code),
    };
  }

  if (decision === "reject") {
    deps.revalidateMyRides();
    return {
      status: "success",
      message:
        "Detour rejected. The passenger has been notified to choose another drop-off or withdraw.",
    };
  }

  const quoteRouteRateLimit = await deps.enforceRouteRateLimit();
  if (!quoteRouteRateLimit.allowed) {
    return { status: "error", message: quoteRouteRateLimit.message };
  }

  const quoteResult = await deps.calculateRideFareQuote(rideId);
  if (quoteResult.success && quoteResult.quote) {
    const signedResult = deps.signFareQuoteBundle(quoteResult.quote);
    if (signedResult.success) {
      const { error: publishError } = await deps.publishQuoteBundleRpc({
        p_payload_base64: signedResult.bundle.payloadBase64,
        p_signature_hex: signedResult.bundle.signatureHex,
      });
      if (publishError) {
        deps.logError?.(
          "Failed to publish fare quote after detour approval:",
          publishError
        );
      }
    }
  }

  deps.revalidateMyRides();
  return {
    status: "success",
    message: quoteResult.success
      ? "Detour approved and route-based fare quote recalculated."
      : "Detour approved. Click Generate Fare Quote once all detours are approved.",
  };
}
