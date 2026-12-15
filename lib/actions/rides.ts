"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isVerifiedCollegeStudent } from "@/lib/auth/student-verification";
import { buildCreateRideRecord } from "@/lib/actions/create-ride-record";
import { buildCreateJoinRequestRecord } from "@/lib/actions/create-join-request-record";
import { executeReviseRideTotalFare } from "@/lib/actions/revise-ride-fare";
import {
  createGooglePlacesProvider,
  GooglePlacesProviderError,
  type GooglePlaceDetails,
} from "@/lib/places/google-places-provider";
import { runWithSafeDataCache } from "@/lib/security/safe-cache";
import { enforceGoogleApiRateLimit } from "@/lib/security/server-rate-limit";
import { isUtcISOString } from "@/lib/utils/date-time";
import {
  calculateRideFareQuote,
  previewRideDetour,
  type DetourClassification,
} from "@/lib/routing/ride-fare-service";
import { createSignedFareQuoteBundle } from "@/lib/fare/quote-bundle";
import { formatSupabaseError, mapFareRpcError } from "@/lib/fare/quote-view";
import {
  createRideSchema,
  passengerJoinRequestSchema,
} from "@/lib/validations/ride";
import { z } from "zod";

type CreateRideResult =
  | { success: true }
  | {
      success: false;
      error: string;
      destinationNeedsReselection?: true;
    };

export type JoinRideState =
  | { status: "idle"; message: "" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export type ManageJoinRequestState =
  | { status: "idle"; message: "" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export type CancelRideState =
  | { status: "idle"; message: "" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export type FareWorkflowState =
  | { status: "idle"; message: "" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

const rideIdSchema = z.string().uuid();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getRideId(formData: FormData): string | null {
  const result = rideIdSchema.safeParse(formData.get("rideId"));
  return result.success ? result.data : null;
}

function logRideActionError(context: string, error: unknown) {
  console.error(context, formatSupabaseError(error));
}

async function emitRideNotification(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rideId: string,
  eventType:
    | "join_request_received"
    | "join_request_approved"
    | "join_request_rejected"
    | "fare_revised"
    | "ride_cancelled",
  options?: {
    targetStudentId?: string;
    fareRevision?: number;
    requestId?: string;
  }
) {
  try {
    const { error } = await supabase.rpc("notify_ride_event", {
      p_ride_id: rideId,
      p_event_type: eventType,
      ...(options?.targetStudentId
        ? { p_target_student_id: options.targetStudentId }
        : {}),
      ...(typeof options?.fareRevision === "number"
        ? { p_fare_revision: options.fareRevision }
        : {}),
      ...(options?.requestId ? { p_request_id: options.requestId } : {}),
    });
    if (error) {
      logRideActionError(`Failed to emit ${eventType} notification:`, error);
    }
  } catch (error) {
    logRideActionError(`Unexpected ${eventType} notification failure:`, error);
  }
}

export async function createRide(input: unknown): Promise<CreateRideResult> {
  const result = createRideSchema.safeParse(input);

  if (!result.success) {
    return {
      success: false,
      error: result.error.issues[0]?.message ?? "Invalid ride details.",
    };
  }

  if (
    !isUtcISOString(result.data.departureTime) ||
    !isUtcISOString(result.data.joinDeadline)
  ) {
    return {
      success: false,
      error: "Submit a valid planned pickup time and joining deadline.",
    };
  }

  const {
    destinationPlaceId,
    placesSessionToken,
    ...rideFields
  } = result.data;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      success: false,
      error: "Please sign in before hosting a ride.",
    };
  }

  if (!isVerifiedCollegeStudent(user)) {
    return {
      success: false,
      error: "Only verified college students can host a ride.",
    };
  }

  const destinationRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "place_details"
  );
  if (!destinationRateLimit.allowed) {
    return {
      success: false,
      error: destinationRateLimit.message,
    };
  }

  let destination: GooglePlaceDetails;
  try {
    destination = await createGooglePlacesProvider().getPlaceDetails(
      destinationPlaceId,
      placesSessionToken
    );
  } catch (error) {
    if (!(error instanceof GooglePlacesProviderError)) {
      throw error;
    }

    console.error("Failed to verify ride destination:", {
      providerCode: error.code,
      httpStatus: error.status ?? null,
    });
    return {
      success: false,
      error:
        error.code === "MISSING_API_KEY"
          ? "Destination verification is not configured. Please try again later."
          : "We couldn't verify the selected destination. Please select it again.",
      destinationNeedsReselection: true,
    };
  }

  const { error } = await supabase
    .from("rides")
    .insert(buildCreateRideRecord(user.id, rideFields, destination));

  if (error) {
    console.error("Failed to create ride:", error);
    return {
      success: false,
      error: "We couldn't create your ride. Please try again.",
      destinationNeedsReselection: true,
    };
  }

  return { success: true };
}

export type JoinDetourPreviewResult =
  | {
      success: true;
      dropoffAddress: string;
      dropoffPlaceId: string;
      classification: DetourClassification;
      baselineDistanceMeters: number;
      proposedDistanceMeters: number;
      additionalDistanceMeters: number;
      baselineDurationSeconds: number;
      proposedDurationSeconds: number;
      additionalDurationSeconds: number;
      individualEstimatePaise: number;
      estimatedSharedFarePaise: number;
      savingsPaise: number;
      additionalCostPaise: number;
    }
  | {
      success: false;
      code?: string;
      message: string;
    };

export async function previewJoinDetourAction(input: {
  rideId: string;
  dropoffPlaceId: string;
  placesSessionToken: string;
  estimatedIndividualFare: string;
}): Promise<JoinDetourPreviewResult> {
  const parsed = passengerJoinRequestSchema.safeParse(input);
  if (!parsed.success) {
    console.warn("Detour preview selection validation failed:", {
      stage: "places.selection_missing",
    });
    return {
      success: false,
      code: "places.selection_missing",
      message:
        parsed.error.issues[0]?.message ?? "Enter valid join request details.",
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    console.warn("Detour preview authentication failed:", {
      stage: "preview.authentication",
      hasAuthError: Boolean(authError),
    });
    return {
      success: false,
      code: "AUTHENTICATION_REQUIRED",
      message: "Please sign in before previewing a ride.",
    };
  }
  if (!isVerifiedCollegeStudent(user)) {
    console.warn("Detour preview unauthorized student:", {
      stage: "preview.authentication",
    });
    return {
      success: false,
      code: "COLLEGE_VERIFICATION_REQUIRED",
      message: "Only verified college students can preview ride detours.",
    };
  }

  const placeRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "place_details"
  );
  if (!placeRateLimit.allowed) {
    return {
      success: false,
      code: "RATE_LIMITED",
      message: placeRateLimit.message,
    };
  }

  let dropoff: GooglePlaceDetails;
  try {
    dropoff = await createGooglePlacesProvider().getPlaceDetails(
      parsed.data.dropoffPlaceId,
      parsed.data.placesSessionToken
    );
  } catch (error) {
    if (!(error instanceof GooglePlacesProviderError)) {
      console.error("Detour preview place resolution unexpected error:", {
        stage: "preview.place_resolution",
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return {
        success: false,
        code: "PLACE_RESOLUTION_FAILED",
        message: "We couldn't verify the selected drop-off. Please select it again.",
      };
    }
    console.error("Detour preview place resolution failed:", {
      stage:
        error.code === "MISSING_API_KEY" ||
        error.code === "NETWORK_ERROR" ||
        error.code === "TIMEOUT"
          ? "places.provider_unavailable"
          : "places.details_failed",
      providerCode: error.code,
      httpStatus: error.status ?? null,
    });
    return {
      success: false,
      code:
        error.code === "MISSING_API_KEY" ||
        error.code === "NETWORK_ERROR" ||
        error.code === "TIMEOUT"
          ? "places.provider_unavailable"
          : "places.details_failed",
      message:
        error.code === "MISSING_API_KEY"
          ? "Drop-off verification is not configured. Please try again later."
          : "We couldn't verify the selected drop-off. Please select it again.",
    };
  }

  const routeRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "routes_compute"
  );
  if (!routeRateLimit.allowed) {
    return {
      success: false,
      code: "RATE_LIMITED",
      message: routeRateLimit.message,
    };
  }

  const preview = await previewRideDetour({
    rideId: parsed.data.rideId,
    passengerId: user.id,
    dropoffAddress: dropoff.formattedAddress,
    dropoffPlaceId: dropoff.placeId,
    dropoffCoordinate: dropoff.location,
    bikeTaxiEstimatePaise: Math.round(
      parsed.data.estimatedIndividualFare * 100
    ),
    mode: "passenger",
  });

  if (!preview.success) {
    console.warn("Detour preview route step failed:", {
      stage: "route.preview_failed",
      code: preview.code,
    });
    return {
      success: false,
      code: preview.code,
      message: preview.message,
    };
  }

  return {
    success: true,
    dropoffAddress: dropoff.formattedAddress,
    dropoffPlaceId: dropoff.placeId,
    classification: preview.comparison.classification,
    baselineDistanceMeters: preview.comparison.baselineDistanceMeters,
    proposedDistanceMeters: preview.comparison.proposedDistanceMeters,
    additionalDistanceMeters: preview.comparison.additionalDistanceMeters,
    baselineDurationSeconds: preview.comparison.baselineDurationSeconds,
    proposedDurationSeconds: preview.comparison.proposedDurationSeconds,
    additionalDurationSeconds: preview.comparison.additionalDurationSeconds,
    individualEstimatePaise:
      preview.comparison.participantFare.bikeTaxiEstimatePaise,
    estimatedSharedFarePaise:
      preview.comparison.participantFare.sharedFarePaise,
    savingsPaise: preview.comparison.participantFare.savingsPaise,
    additionalCostPaise: preview.comparison.participantFare.additionalCostPaise,
  };
}

export async function requestToJoinRide(
  _previousState: JoinRideState,
  formData: FormData
): Promise<JoinRideState> {
  const result = passengerJoinRequestSchema.safeParse({
    rideId: formData.get("rideId"),
    dropoffPlaceId: formData.get("dropoffPlaceId"),
    placesSessionToken: formData.get("placesSessionToken"),
    estimatedIndividualFare: formData.get("estimatedIndividualFare"),
  });

  if (!result.success) {
    return {
      status: "error",
      message: result.error.issues[0]?.message ?? "Enter valid join request details.",
    };
  }

  const {
    rideId,
    dropoffPlaceId,
    estimatedIndividualFare,
  } = result.data;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      status: "error",
      message: "Please sign in before requesting to join a ride.",
    };
  }

  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can request to join a ride.",
    };
  }

  const { data: ride, error: rideError } = await supabase
    .from("rides")
    .select("id, host_id, status, capacity, departure_time, join_deadline")
    .eq("id", rideId)
    .maybeSingle();

  if (rideError) {
    console.error("Failed to load ride for join request:", rideError);
    return {
      status: "error",
      message: "We couldn't check this ride. Please try again.",
    };
  }

  if (!ride) {
    return {
      status: "error",
      message: "This ride is no longer available.",
    };
  }

  if (ride.host_id === user.id) {
    return {
      status: "error",
      message: "You can't request to join a ride you host.",
    };
  }

  const now = Date.now();
  const joinDeadline = Date.parse(ride.join_deadline);
  const departureTime = Date.parse(ride.departure_time);

  if (
    !["open", "ready_to_depart"].includes(ride.status) ||
    !Number.isFinite(joinDeadline) ||
    joinDeadline <= now ||
    !Number.isFinite(departureTime) ||
    departureTime <= now
  ) {
    return {
      status: "error",
      message: "Joining for this ride is closed.",
    };
  }

  const { data: existingMembership, error: membershipError } = await supabase
    .from("ride_members")
    .select("ride_id")
    .eq("ride_id", rideId)
    .eq("student_id", user.id)
    .eq("membership_status", "active")
    .limit(1)
    .maybeSingle();

  if (membershipError) {
    console.error("Failed to check ride membership:", membershipError);
    return {
      status: "error",
      message: "We couldn't check your membership. Please try again.",
    };
  }

  if (existingMembership) {
    return {
      status: "error",
      message: "You're already a member of this ride.",
    };
  }

  const { count: activeMemberCount, error: countError } = await supabase
    .from("ride_members")
    .select("ride_id", { count: "exact", head: true })
    .eq("ride_id", rideId)
    .eq("membership_status", "active");

  if (countError) {
    console.error("Failed to count active ride members:", countError);
    return {
      status: "error",
      message: "We couldn't check whether this ride has seats available.",
    };
  }

  if ((activeMemberCount ?? 0) >= ride.capacity) {
    return {
      status: "error",
      message: "This ride is full and can't accept more requests.",
    };
  }

  const { data: existingRequest, error: requestCheckError } = await supabase
    .from("ride_join_requests")
    .select("ride_id")
    .eq("ride_id", rideId)
    .eq("student_id", user.id)
    .eq("status", "pending")
    .limit(1)
    .maybeSingle();

  if (requestCheckError) {
    console.error("Failed to check existing ride join request:", requestCheckError);
    return {
      status: "error",
      message: "We couldn't check your existing requests. Please try again.",
    };
  }

  if (existingRequest) {
    return {
      status: "error",
      message: "You already have a pending request for this ride.",
    };
  }

  let dropoff: GooglePlaceDetails;
  try {
    // Session token was already consumed during route preview; reuse cached Place Details when available.
    dropoff = await runWithSafeDataCache(
      ["google-place-details", dropoffPlaceId],
      3600,
      async () => {
        const placeRateLimit = await enforceGoogleApiRateLimit(
          supabase,
          "place_details"
        );
        if (!placeRateLimit.allowed) {
          throw new Error(`RATE_LIMITED:${placeRateLimit.message}`);
        }
        return createGooglePlacesProvider().getPlaceDetails(dropoffPlaceId);
      }
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("RATE_LIMITED:")) {
      return {
        status: "error",
        message: error.message.slice("RATE_LIMITED:".length),
      };
    }
    if (!(error instanceof GooglePlacesProviderError)) {
      throw error;
    }

    console.error("Failed to verify passenger drop-off:", {
      stage: "places.details_failed",
      providerCode: error.code,
      httpStatus: error.status ?? null,
    });
    return {
      status: "error",
      message:
        error.code === "MISSING_API_KEY"
          ? "Drop-off verification is not configured. Please try again later."
          : "We couldn't verify the selected drop-off. Please select it again.",
    };
  }

  const routeRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "routes_compute"
  );
  if (!routeRateLimit.allowed) {
    return {
      status: "error",
      message: routeRateLimit.message,
    };
  }

  const detourCheck = await previewRideDetour({
    rideId,
    passengerId: user.id,
    dropoffAddress: dropoff.formattedAddress,
    dropoffPlaceId: dropoff.placeId,
    dropoffCoordinate: dropoff.location,
    bikeTaxiEstimatePaise: Math.round(estimatedIndividualFare * 100),
    mode: "passenger",
  });

  if (!detourCheck.success) {
    return {
      status: "error",
      message: detourCheck.message,
    };
  }

  const { data: insertedRequest, error: insertError } = await supabase
    .from("ride_join_requests")
    .insert(
      buildCreateJoinRequestRecord(
        rideId,
        user.id,
        estimatedIndividualFare,
        dropoff
      )
    )
    .select("id")
    .single();

  if (insertError) {
    if (process.env.NODE_ENV === "development") {
      console.error("Failed to create ride join request:", {
        code: insertError.code,
        message: insertError.message,
        details: insertError.details,
      });
    }

    if (insertError.code === "23505") {
      return {
        status: "error",
        message: "You already have a pending request for this ride.",
      };
    }

    return {
      status: "error",
      message: "We couldn't send your request. Please try again.",
    };
  }

  const { data: snapshot } = await supabase.rpc(
    "get_ride_detour_preview_snapshot",
    { p_ride_id: rideId }
  );
  const routeRevision =
    isRecord(snapshot) && typeof snapshot.fare_revision === "number"
      ? snapshot.fare_revision
      : 1;

  const { error: detourDecisionError } = await supabase.rpc(
    "upsert_passenger_detour_decision",
    {
      p_ride_id: rideId,
      p_join_request_id: insertedRequest.id,
      p_dropoff_location: dropoff.formattedAddress,
      p_dropoff_place_id: dropoff.placeId,
      p_route_revision: routeRevision,
      p_classification: detourCheck.comparison.classification,
      p_baseline_distance_meters: detourCheck.comparison.baselineDistanceMeters,
      p_proposed_distance_meters: detourCheck.comparison.proposedDistanceMeters,
      p_additional_distance_meters:
        detourCheck.comparison.additionalDistanceMeters,
      p_baseline_duration_seconds:
        detourCheck.comparison.baselineDurationSeconds,
      p_proposed_duration_seconds:
        detourCheck.comparison.proposedDurationSeconds,
      p_additional_duration_seconds:
        detourCheck.comparison.additionalDurationSeconds,
      p_estimated_shared_fare_paise:
        detourCheck.comparison.participantFare.sharedFarePaise,
      p_passenger_decision: "accepted",
    }
  );
  if (detourDecisionError) {
    logRideActionError(
      "Failed to record passenger detour decision:",
      detourDecisionError
    );
  }

  await emitRideNotification(supabase, rideId, "join_request_received", {
    requestId: insertedRequest.id,
  });

  return {
    status: "success",
    message:
      detourCheck.comparison.classification === "detour_required"
        ? "Request sent with your detour acceptance. The host can now review the route impact."
        : "Request sent. The ride host can now review it.",
  };
}

export async function manageRideJoinRequest(
  _previousState: ManageJoinRequestState,
  formData: FormData
): Promise<ManageJoinRequestState> {
  const requestId = formData.get("requestId");
  const decision = formData.get("decision");

  if (
    typeof requestId !== "string" ||
    !requestId.trim() ||
    (decision !== "approve" && decision !== "reject")
  ) {
    return { status: "error", message: "We couldn't identify this request." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      status: "error",
      message: "Please sign in before managing ride requests.",
    };
  }

  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can manage ride requests.",
    };
  }

  const { data: request, error: requestError } = await supabase
    .from("ride_join_requests")
    .select("id, ride_id, student_id, status")
    .eq("id", requestId)
    .maybeSingle();

  if (requestError) {
    logRideActionError("Failed to load join request for host action:", requestError);
    return {
      status: "error",
      message: "We couldn't check this request. Please try again.",
    };
  }

  if (!request) {
    return {
      status: "error",
      message: "This request is no longer available.",
    };
  }

  const { data: ride, error: rideError } = await supabase
    .from("rides")
    .select("id")
    .eq("id", request.ride_id)
    .eq("host_id", user.id)
    .maybeSingle();

  if (rideError) {
    logRideActionError("Failed to verify ride host for join request:", rideError);
    return {
      status: "error",
      message: "We couldn't verify that you host this ride. Please try again.",
    };
  }

  if (!ride) {
    return {
      status: "error",
      message: "You can only manage requests for rides you host.",
    };
  }

  if (request.status !== "pending") {
    revalidatePath("/my-rides");
    return {
      status: "success",
      message: "This request has already been processed.",
    };
  }

  const rpcName =
    decision === "approve" ? "approve_ride_request" : "reject_ride_request";
  const { error: rpcError } = await supabase.rpc(rpcName, {
    p_request_id: requestId,
  });

  if (rpcError) {
    logRideActionError("Failed to process ride join request:", rpcError);

    const { data: currentRequest, error: currentRequestError } = await supabase
      .from("ride_join_requests")
      .select("status")
      .eq("id", requestId)
      .maybeSingle();

    if (
      !currentRequestError &&
      currentRequest &&
      currentRequest.status !== "pending"
    ) {
      revalidatePath("/my-rides");
      return {
        status: "success",
        message: "This request has already been processed.",
      };
    }

    return {
      status: "error",
      message: "We couldn't update this request. Please try again.",
    };
  }

  await emitRideNotification(
    supabase,
    request.ride_id,
    decision === "approve" ? "join_request_approved" : "join_request_rejected",
    {
      targetStudentId: request.student_id,
      requestId: request.id,
    }
  );

  revalidatePath("/my-rides");
  return {
    status: "success",
    message: decision === "approve" ? "Request approved." : "Request rejected.",
  };
}

export async function cancelRide(
  _previousState: CancelRideState,
  formData: FormData
): Promise<CancelRideState> {
  const rideId = formData.get("rideId");

  if (typeof rideId !== "string" || !rideId.trim()) {
    return { status: "error", message: "We couldn't identify this ride." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      status: "error",
      message: "Please sign in before cancelling a ride.",
    };
  }

  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can cancel rides.",
    };
  }

  const { data: ride, error: rideError } = await supabase
    .from("rides")
    .select("id, status")
    .eq("id", rideId)
    .eq("host_id", user.id)
    .maybeSingle();

  if (rideError) {
    logRideActionError("Failed to verify ride host for cancellation:", rideError);
    return {
      status: "error",
      message: "We couldn't verify that you host this ride. Please try again.",
    };
  }

  if (!ride) {
    return {
      status: "error",
      message: "You can only cancel rides that you host.",
    };
  }

  if (!["open", "ready_to_depart"].includes(ride.status)) {
    return {
      status: "error",
      message: "This ride is no longer eligible for cancellation.",
    };
  }

  const { error: cancelError } = await supabase.rpc("cancel_ride", {
    p_ride_id: rideId,
  });

  if (cancelError) {
    logRideActionError("Failed to cancel ride:", cancelError);

    const { data: currentRide, error: currentRideError } = await supabase
      .from("rides")
      .select("status")
      .eq("id", rideId)
      .eq("host_id", user.id)
      .maybeSingle();

    if (!currentRideError && currentRide?.status === "cancelled") {
      revalidatePath("/my-rides");
      return { status: "success", message: "This ride is already cancelled." };
    }

    return {
      status: "error",
      message: "We couldn't cancel this ride. Please try again.",
    };
  }

  await emitRideNotification(supabase, rideId, "ride_cancelled");

  revalidatePath("/my-rides");
  return { status: "success", message: "Ride cancelled successfully." };
}

export async function publishRideFareQuote(
  _previousState: FareWorkflowState,
  formData: FormData
): Promise<FareWorkflowState> {
  const rideId = getRideId(formData);
  if (!rideId) {
    return { status: "error", message: "We couldn't identify this ride." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { status: "error", message: "Please sign in to refresh this quote." };
  }
  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can publish fare quotes.",
    };
  }

  const { data: currentQuote, error: currentQuoteError } = await supabase.rpc(
    "get_ride_fare_quote",
    { p_ride_id: rideId }
  );
  if (currentQuoteError) {
    logRideActionError("Failed to load current fare quote:", currentQuoteError);
    return {
      status: "error",
      message: mapFareRpcError(
        currentQuoteError.message,
        currentQuoteError.code
      ),
    };
  }
  if (
    isRecord(currentQuote) &&
    currentQuote.status === "current" &&
    typeof currentQuote.expires_at === "string" &&
    Date.parse(currentQuote.expires_at) > Date.now()
  ) {
    return { status: "success", message: "The current fare quote is still valid." };
  }

  const quoteRouteRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "routes_compute"
  );
  if (!quoteRouteRateLimit.allowed) {
    return { status: "error", message: quoteRouteRateLimit.message };
  }

  const quoteResult = await calculateRideFareQuote(rideId);
  if (!quoteResult.success) {
    return { status: "error", message: quoteResult.message };
  }

  const signedResult = createSignedFareQuoteBundle(
    quoteResult.quote,
    process.env.ROUTEMATES_FARE_QUOTE_HMAC_SECRET
  );
  if (!signedResult.success) {
    return {
      status: "error",
      message:
        signedResult.error === "missing_secret" ||
        signedResult.error === "invalid_secret"
          ? "Fare quote signing is not configured. Please contact support."
          : "The fare quote could not be signed. Please try again.",
    };
  }

  const { error: publishError } = await supabase.rpc(
    "publish_ride_fare_quote_bundle",
    {
      p_payload_base64: signedResult.bundle.payloadBase64,
      p_signature_hex: signedResult.bundle.signatureHex,
    }
  );
  if (publishError) {
    logRideActionError("Failed to publish fare quote:", publishError);
    return {
      status: "error",
      message: mapFareRpcError(publishError.message, publishError.code),
    };
  }

  revalidatePath("/my-rides");
  return { status: "success", message: "The route-based fare quote is ready." };
}

export async function consentToRideFare(
  _previousState: FareWorkflowState,
  formData: FormData
): Promise<FareWorkflowState> {
  const bundleId = rideIdSchema.safeParse(formData.get("quoteBundleId"));
  if (!bundleId.success) {
    return { status: "error", message: "We couldn't identify this fare quote." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return { status: "error", message: "Please sign in to consent to this fare." };
  }
  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can consent to fares.",
    };
  }

  const { error } = await supabase.rpc("consent_to_ride_fare", {
    p_bundle_id: bundleId.data,
  });
  if (error) {
    logRideActionError("Failed to record fare consent:", error);
    return { status: "error", message: mapFareRpcError(error.message, error.code) };
  }

  revalidatePath("/my-rides");
  return { status: "success", message: "Your consent to this fare was recorded." };
}

export async function startRide(
  _previousState: FareWorkflowState,
  formData: FormData
): Promise<FareWorkflowState> {
  const rideId = getRideId(formData);
  if (!rideId) {
    return { status: "error", message: "We couldn't identify this ride." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return { status: "error", message: "Please sign in before starting the ride." };
  }
  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can start rides.",
    };
  }

  const { error } = await supabase.rpc("start_ride", { p_ride_id: rideId });
  if (error) {
    logRideActionError("Failed to start ride:", error);
    return { status: "error", message: mapFareRpcError(error.message, error.code) };
  }

  revalidatePath("/my-rides");
  revalidatePath("/ride-history");
  return { status: "success", message: "Ride started." };
}

export async function manageDetourDecision(
  _previousState: FareWorkflowState,
  formData: FormData
): Promise<FareWorkflowState> {
  const rideId = getRideId(formData);
  const studentIdResult = rideIdSchema.safeParse(formData.get("studentId"));
  const decision = formData.get("decision");

  if (
    !rideId ||
    !studentIdResult.success ||
    (decision !== "approve" && decision !== "reject")
  ) {
    return { status: "error", message: "We couldn't identify this detour review." };
  }

  const studentId = studentIdResult.data;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return {
      status: "error",
      message: "Please sign in before reviewing a detour.",
    };
  }
  if (!isVerifiedCollegeStudent(user)) {
    return {
      status: "error",
      message: "Only verified college students can review detours.",
    };
  }

  const { data: snapshot, error: snapshotError } = await supabase.rpc(
    "get_ride_fare_input_snapshot",
    { p_ride_id: rideId }
  );
  if (snapshotError || !isRecord(snapshot)) {
    if (snapshotError) {
      logRideActionError("Failed to load detour snapshot:", snapshotError);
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

  const routeRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "routes_compute"
  );
  if (!routeRateLimit.allowed) {
    return {
      status: "error",
      message: routeRateLimit.message,
    };
  }

  const preview = await previewRideDetour({
    rideId,
    passengerId: studentId,
    dropoffAddress: passengerRequest.dropoff_location,
    dropoffPlaceId,
    bikeTaxiEstimatePaise,
    mode: "host",
  });

  if (!preview.success) {
    return { status: "error", message: preview.message };
  }

  const { error: decideError } = await supabase.rpc(
    "decide_ride_detour_review",
    {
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
    }
  );

  if (decideError) {
    logRideActionError("Failed to record host detour decision:", decideError);
    return {
      status: "error",
      message: mapFareRpcError(decideError.message, decideError.code),
    };
  }

  if (decision === "reject") {
    revalidatePath("/my-rides");
    return {
      status: "success",
      message:
        "Detour rejected. The passenger has been notified to choose another drop-off or withdraw.",
    };
  }

  const quoteRouteRateLimit = await enforceGoogleApiRateLimit(
    supabase,
    "routes_compute"
  );
  if (!quoteRouteRateLimit.allowed) {
    return { status: "error", message: quoteRouteRateLimit.message };
  }

  const quoteResult = await calculateRideFareQuote(rideId);
  if (quoteResult.success) {
    const signedResult = createSignedFareQuoteBundle(
      quoteResult.quote,
      process.env.ROUTEMATES_FARE_QUOTE_HMAC_SECRET
    );
    if (signedResult.success) {
      const { error: publishError } = await supabase.rpc(
        "publish_ride_fare_quote_bundle",
        {
          p_payload_base64: signedResult.bundle.payloadBase64,
          p_signature_hex: signedResult.bundle.signatureHex,
        }
      );
      if (publishError) {
        logRideActionError(
          "Failed to publish fare quote after detour approval:",
          publishError
        );
      }
    }
  }

  revalidatePath("/my-rides");
  return {
    status: "success",
    message: quoteResult.success
      ? "Detour approved and route-based fare quote recalculated."
      : "Detour approved. Click Generate Fare Quote once all detours are approved.",
  };
}

export async function reviseRideTotalFare(
  _previousState: FareWorkflowState,
  formData: FormData
): Promise<FareWorkflowState> {
  const supabase = await createClient();

  return executeReviseRideTotalFare(formData, {
    getAuthenticatedUser: async () => {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        return null;
      }

      return {
        id: user.id,
        isVerifiedStudent: isVerifiedCollegeStudent(user),
      };
    },
    reviseTotalFareRpc: async (params) => {
      const { data, error } = await supabase.rpc(
        "revise_ride_total_fare",
        params
      );
      return {
        data,
        error: error ? { code: error.code, message: error.message } : null,
      };
    },
    calculateRideFareQuote: async (id) => {
      const routeRateLimit = await enforceGoogleApiRateLimit(
        supabase,
        "routes_compute"
      );
      if (!routeRateLimit.allowed) {
        return {
          success: false,
          code: "RATE_LIMITED",
          message: routeRateLimit.message,
        };
      }
      return calculateRideFareQuote(id);
    },
    createSignedFareQuoteBundle: (quote) =>
      createSignedFareQuoteBundle(
        quote,
        process.env.ROUTEMATES_FARE_QUOTE_HMAC_SECRET
      ),
    publishQuoteBundleRpc: async (params) => {
      const { error } = await supabase.rpc(
        "publish_ride_fare_quote_bundle",
        params
      );
      return {
        error: error ? { code: error.code, message: error.message } : null,
      };
    },
    notifyFareRevisedRpc: async (id, fareRevision) => {
      await emitRideNotification(supabase, id, "fare_revised", {
        fareRevision,
      });
    },
    revalidatePaths: () => {
      revalidatePath("/my-rides");
      revalidatePath("/find-rides");
    },
    logError: logRideActionError,
  });
}
