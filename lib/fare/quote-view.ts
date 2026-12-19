export type FareQuoteStatus = "current" | "stale" | "expired";

export interface FareQuoteParticipantView {
  studentId: string;
  role: "host" | "passenger";
  sharedFarePaise: number;
  individualEstimatePaise: number;
  consentRequired: boolean;
  consented: boolean;
}

export interface FareQuoteView {
  bundleId: string;
  fareRevision: number;
  issuedAt: string;
  expiresAt: string;
  status: FareQuoteStatus;
  participants: FareQuoteParticipantView[];
}

export function isFareConsentRequired(
  sharedFarePaise: number,
  individualEstimatePaise: number
): boolean {
  return sharedFarePaise > individualEstimatePaise;
}

export const defaultFareDisplayTolerancePaise = 500;

export type FareAffordabilityCategory =
  | "cheaper"
  | "similar_price"
  | "more_expensive";

export interface FareAffordabilityClassification {
  category: FareAffordabilityCategory;
  differencePaise: number;
  savingsPaise: number;
  additionalCostPaise: number;
}

export function getFareDisplayTolerancePaise(overridePaise?: number): number {
  if (
    typeof overridePaise === "number" &&
    Number.isSafeInteger(overridePaise) &&
    overridePaise >= 0
  ) {
    return overridePaise;
  }

  if (typeof process !== "undefined" && process.env) {
    const raw = process.env.ROUTEMATES_FARE_DISPLAY_TOLERANCE_PAISE;
    if (raw) {
      const parsed = Number(raw);
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }

  return defaultFareDisplayTolerancePaise;
}

/**
 * Presentation-only affordability classification using integer paise.
 * Never alters actual fare allocation or suppresses mandatory fare consent.
 */
export function classifyFareAffordability(
  sharedFarePaise: number,
  individualEstimatePaise: number | null | undefined,
  tolerancePaise = getFareDisplayTolerancePaise()
): FareAffordabilityClassification | null {
  if (
    !Number.isSafeInteger(sharedFarePaise) ||
    sharedFarePaise < 0 ||
    typeof individualEstimatePaise !== "number" ||
    !Number.isSafeInteger(individualEstimatePaise) ||
    individualEstimatePaise < 0
  ) {
    return null;
  }

  const safeTolerance =
    Number.isSafeInteger(tolerancePaise) && tolerancePaise >= 0
      ? tolerancePaise
      : defaultFareDisplayTolerancePaise;
  const differencePaise = individualEstimatePaise - sharedFarePaise;
  const savingsPaise = Math.max(0, differencePaise);
  const additionalCostPaise = Math.max(0, -differencePaise);

  const category: FareAffordabilityCategory =
    Math.abs(differencePaise) <= safeTolerance
      ? "similar_price"
      : differencePaise > 0
        ? "cheaper"
        : "more_expensive";

  return {
    category,
    differencePaise,
    savingsPaise,
    additionalCostPaise,
  };
}

export function canStartRideWithQuote(quote: FareQuoteView | null): boolean {
  return Boolean(
    quote?.status === "current" &&
      !quote.participants.some(
        (participant) =>
          participant.consentRequired && !participant.consented
      )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

export function parseFareQuoteView(value: unknown): FareQuoteView | null {
  if (
    !isRecord(value) ||
    typeof value.bundle_id !== "string" ||
    !Number.isSafeInteger(value.fare_revision) ||
    typeof value.issued_at !== "string" ||
    typeof value.expires_at !== "string" ||
    (value.status !== "current" &&
      value.status !== "stale" &&
      value.status !== "expired") ||
    !Array.isArray(value.participants)
  ) {
    return null;
  }

  const participants: FareQuoteParticipantView[] = [];
  for (const valueParticipant of value.participants) {
    if (
      !isRecord(valueParticipant) ||
      typeof valueParticipant.student_id !== "string" ||
      (valueParticipant.role !== "host" &&
        valueParticipant.role !== "passenger") ||
      !isNonNegativeSafeInteger(valueParticipant.shared_fare_paise) ||
      !isNonNegativeSafeInteger(valueParticipant.individual_estimate_paise) ||
      typeof valueParticipant.consented !== "boolean"
    ) {
      return null;
    }

    participants.push({
      studentId: valueParticipant.student_id,
      role: valueParticipant.role,
      sharedFarePaise: valueParticipant.shared_fare_paise,
      individualEstimatePaise: valueParticipant.individual_estimate_paise,
      consentRequired: valueParticipant.role === "passenger" &&
        isFareConsentRequired(
          valueParticipant.shared_fare_paise,
          valueParticipant.individual_estimate_paise
        ),
      consented: valueParticipant.consented,
    });
  }

  return {
    bundleId: value.bundle_id,
    fareRevision: value.fare_revision as number,
    issuedAt: value.issued_at,
    expiresAt: value.expires_at,
    status: value.status,
    participants,
  };
}

export interface SupabaseErrorDetails {
  code: string | null;
  message: string | null;
  details: string | null;
  hint: string | null;
  name: string | null;
}

export function formatSupabaseError(error: unknown): SupabaseErrorDetails {
  if (error instanceof Error) {
    const record = error as Error &
      Partial<Record<"code" | "details" | "hint", unknown>>;
    return {
      code: typeof record.code === "string" ? record.code : null,
      message: error.message || null,
      details: typeof record.details === "string" ? record.details : null,
      hint: typeof record.hint === "string" ? record.hint : null,
      name: error.name || null,
    };
  }

  if (isRecord(error)) {
    return {
      code: typeof error.code === "string" ? error.code : null,
      message: typeof error.message === "string" ? error.message : null,
      details: typeof error.details === "string" ? error.details : null,
      hint: typeof error.hint === "string" ? error.hint : null,
      name: typeof error.name === "string" ? error.name : null,
    };
  }

  return {
    code: null,
    message: error == null ? null : String(error),
    details: null,
    hint: null,
    name: null,
  };
}

export function mapFareRpcError(
  message: string,
  code?: string | null
): string {
  if (
    code === "PGRST202" ||
    code === "42883" ||
    code === "42P01" ||
    /could not find the function|schema cache|does not exist/i.test(message)
  ) {
    return "The fare quote service is not deployed in the database yet. Please run the fare-consent recovery migration and refresh.";
  }
  if (
    /signing secret|vault|invalid fare quote signature|invalid fare quote payload/i.test(
      message
    )
  ) {
    return "Fare quote signing is misconfigured between the server and database. Please verify the Vault HMAC secret.";
  }
  if (/mandatory detour safety limits/i.test(message)) {
    return "A passenger drop-off exceeds mandatory detour safety limits and cannot proceed.";
  }
  if (/along-the-way drop-offs do not require/i.test(message)) {
    return "This passenger's drop-off is along the route and does not require detour approval.";
  }
  if (
    /already been (approved|rejected)|conflicting detour decision/i.test(
      message
    )
  ) {
    return "A detour decision has already been recorded for this route revision. Please refresh.";
  }
  if (/host detour approvals/i.test(message)) {
    return "Every required passenger detour must be approved by the host before starting.";
  }
  if (/route inputs changed/i.test(message)) {
    return "Route inputs changed. Please refresh and try again.";
  }
  if (/stale|expired|inputs changed/i.test(message)) {
    return "This fare quote is stale or expired. Ask the host to refresh it.";
  }
  if (/consent.*not required/i.test(message)) {
    return "No additional fare consent is required for this quote.";
  }
  if (/must consent|must agree/i.test(message)) {
    return "Every passenger with a higher shared fare must consent before the ride can start.";
  }
  if (/scheduled departure time has not arrived/i.test(message)) {
    return "The planned pickup time has not arrived yet.";
  }
  if (/only the ride host/i.test(message)) {
    return "Only the ride host can revise the total vehicle fare.";
  }
  if (/cannot be revised after the ride starts/i.test(message)) {
    return "The total vehicle fare cannot be revised after the ride has started or been cancelled.";
  }
  if (/cannot be revised after the scheduled departure time/i.test(message)) {
    return "The total vehicle fare cannot be revised after the scheduled departure time.";
  }
  if (/at most two decimal places/i.test(message)) {
    return "Enter a valid non-negative fare with at most two decimal places.";
  }
  if (/fare quote|quote/i.test(message)) {
    return "The fare quote is unavailable or no longer current. Please refresh it.";
  }
  return "We couldn't complete this fare action. Please try again.";
}

export interface EvaluatedHostDetourReviewInput {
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
}

export interface PersistedDetourReviewRow {
  ride_id: string;
  student_id: string;
  route_revision: number;
  dropoff_location: string;
  dropoff_place_id: string | null;
  host_decision: string | null;
}

/**
 * Returns the quote's fare revision only when the quote is current;
 * stale or expired quotes must not mask a newer route revision.
 */
export function resolveCurrentQuoteRevision(
  quote: Pick<FareQuoteView, "status" | "fareRevision"> | null | undefined
): number | null {
  if (
    quote &&
    quote.status === "current" &&
    typeof quote.fareRevision === "number"
  ) {
    return quote.fareRevision;
  }
  return null;
}

/**
 * Builds pending/rejected host detour review cards using the authoritative route revision
 * from the evaluation snapshot, hiding items already approved for that exact revision and drop-off.
 */
export function buildHostDetourReviewItems(params: {
  rideId: string;
  authoritativeRevision: number;
  evaluatedReviews: readonly EvaluatedHostDetourReviewInput[];
  persistedReviews: readonly PersistedDetourReviewRow[];
  studentNamesById: ReadonlyMap<string, string>;
}) {
  const items: Array<{
    studentId: string;
    studentName: string;
    dropoffLocation: string;
    classification: "detour_required" | "safety_limit_exceeded";
    baselineDistanceMeters: number;
    proposedDistanceMeters: number;
    additionalDistanceMeters: number;
    baselineDurationSeconds: number;
    proposedDurationSeconds: number;
    additionalDurationSeconds: number;
    estimatedSharedFarePaise: number;
    individualEstimatePaise: number;
    hostDecision: "pending" | "approved" | "rejected";
    safetyReason: string | null;
  }> = [];

  for (const review of params.evaluatedReviews) {
    if (review.classification === "safety_limit_exceeded") {
      items.push({
        studentId: review.studentId,
        studentName: params.studentNamesById.get(review.studentId) ?? "Passenger",
        dropoffLocation: review.dropoffLocation,
        classification: "safety_limit_exceeded",
        baselineDistanceMeters: review.baselineDistanceMeters,
        proposedDistanceMeters: review.proposedDistanceMeters,
        additionalDistanceMeters: review.additionalDistanceMeters,
        baselineDurationSeconds: review.baselineDurationSeconds,
        proposedDurationSeconds: review.proposedDurationSeconds,
        additionalDurationSeconds: review.additionalDurationSeconds,
        estimatedSharedFarePaise: 0,
        individualEstimatePaise: review.individualEstimatePaise,
        hostDecision: "pending",
        safetyReason: review.safetyReason,
      });
      continue;
    }

    const existingReview = params.persistedReviews.find(
      (persisted) =>
        persisted.ride_id === params.rideId &&
        persisted.student_id === review.studentId &&
        persisted.route_revision === params.authoritativeRevision &&
        persisted.dropoff_location === review.dropoffLocation &&
        (persisted.dropoff_place_id ?? null) === (review.dropoffPlaceId ?? null)
    );

    const hostDecision =
      existingReview?.host_decision === "approved" ||
      existingReview?.host_decision === "rejected"
        ? existingReview.host_decision
        : "pending";

    if (hostDecision === "approved") {
      continue;
    }

    items.push({
      studentId: review.studentId,
      studentName: params.studentNamesById.get(review.studentId) ?? "Passenger",
      dropoffLocation: review.dropoffLocation,
      classification: "detour_required",
      baselineDistanceMeters: review.baselineDistanceMeters,
      proposedDistanceMeters: review.proposedDistanceMeters,
      additionalDistanceMeters: review.additionalDistanceMeters,
      baselineDurationSeconds: review.baselineDurationSeconds,
      proposedDurationSeconds: review.proposedDurationSeconds,
      additionalDurationSeconds: review.additionalDurationSeconds,
      estimatedSharedFarePaise: review.estimatedSharedFarePaise,
      individualEstimatePaise: review.individualEstimatePaise,
      hostDecision,
      safetyReason: review.safetyReason,
    });
  }

  return items;
}
