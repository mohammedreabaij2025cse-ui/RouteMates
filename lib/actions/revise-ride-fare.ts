import { z } from "zod";
import type { RideFareQuoteResult } from "../routing/ride-fare-service.ts";
import type { SignedFareQuoteBundle } from "../fare/quote-bundle.ts";
import { mapFareRpcError } from "../fare/quote-view.ts";

const rideIdSchema = z.string().uuid();
const currencyInputPattern = /^(?:\d+)(?:\.\d{1,2})?$/;
const positiveIntegerPattern = /^[1-9]\d*$/;

export type ReviseRideFareActionState =
  | { status: "idle"; message: "" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export interface ReviseRideFareRpcResult {
  changed: boolean;
  fare_revision: number;
  estimated_total_fare: number;
}

export interface ReviseRideFareDependencies {
  getAuthenticatedUser: () => Promise<{
    id: string;
    isVerifiedStudent: boolean;
  } | null>;
  reviseTotalFareRpc: (params: {
    p_ride_id: string;
    p_estimated_total_fare: number;
    p_expected_revision: number;
  }) => Promise<{ data: unknown; error: { code?: string | null; message: string } | null }>;
  calculateRideFareQuote: (rideId: string) => Promise<RideFareQuoteResult>;
  createSignedFareQuoteBundle: (
    quote: Extract<RideFareQuoteResult, { success: true }>["quote"]
  ) =>
    | { success: true; bundle: SignedFareQuoteBundle }
    | { success: false; error: string };
  publishQuoteBundleRpc: (params: {
    p_payload_base64: string;
    p_signature_hex: string;
  }) => Promise<{ error: { code?: string | null; message: string } | null }>;
  notifyFareRevisedRpc?: (rideId: string, fareRevision: number) => Promise<void>;
  revalidatePaths: () => void;
  logError?: (context: string, error: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseRevisedTotalFareInput(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (
      !Number.isFinite(raw) ||
      raw < 0 ||
      raw > 1_000_000 ||
      Math.round(raw * 100) !== raw * 100
    ) {
      return null;
    }
    return raw;
  }

  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();
  if (!currencyInputPattern.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > 1_000_000 ||
    Math.round(parsed * 100) !== parsed * 100
  ) {
    return null;
  }

  return parsed;
}

export function parseExpectedRevisionInput(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 1 ? raw : null;
  }

  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();
  if (!positiveIntegerPattern.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export async function executeReviseRideTotalFare(
  formData: FormData,
  deps: ReviseRideFareDependencies
): Promise<ReviseRideFareActionState> {
  const rideIdResult = rideIdSchema.safeParse(formData.get("rideId"));
  if (!rideIdResult.success) {
    return { status: "error", message: "We couldn't identify this ride." };
  }

  const estimatedTotalFare = parseRevisedTotalFareInput(
    formData.get("estimatedTotalFare")
  );
  if (estimatedTotalFare === null) {
    return {
      status: "error",
      message:
        "Enter a valid non-negative total vehicle fare with at most two decimal places.",
    };
  }

  const expectedRevision = parseExpectedRevisionInput(
    formData.get("expectedRevision")
  );
  if (expectedRevision === null) {
    return {
      status: "error",
      message: "Fare revision state is missing or stale. Refresh and try again.",
    };
  }

  const user = await deps.getAuthenticatedUser();
  if (!user) {
    return {
      status: "error",
      message: "Please sign in to revise the total vehicle fare.",
    };
  }
  if (!user.isVerifiedStudent) {
    return {
      status: "error",
      message: "Only verified college students can revise ride fares.",
    };
  }

  const rideId = rideIdResult.data;
  const { data: rpcData, error: rpcError } = await deps.reviseTotalFareRpc({
    p_ride_id: rideId,
    p_estimated_total_fare: estimatedTotalFare,
    p_expected_revision: expectedRevision,
  });

  if (rpcError) {
    deps.logError?.("Failed to revise ride total fare:", rpcError);
    return {
      status: "error",
      message: mapFareRpcError(rpcError.message, rpcError.code),
    };
  }

  if (isRecord(rpcData) && rpcData.changed === false) {
    return {
      status: "success",
      message:
        "The total vehicle fare is unchanged; the existing quote and consents remain valid.",
    };
  }

  const quoteResult = await deps.calculateRideFareQuote(rideId);
  if (!quoteResult.success) {
    deps.revalidatePaths();
    return {
      status: "error",
      message: `Total vehicle fare updated, but the new fare quote could not be generated: ${quoteResult.message}`,
    };
  }

  const signedResult = deps.createSignedFareQuoteBundle(quoteResult.quote);
  if (!signedResult.success) {
    deps.revalidatePaths();
    return {
      status: "error",
      message:
        signedResult.error === "missing_secret" ||
        signedResult.error === "invalid_secret"
          ? "Total vehicle fare updated, but fare quote signing is not configured."
          : "Total vehicle fare updated, but the new fare quote could not be signed.",
    };
  }

  const { error: publishError } = await deps.publishQuoteBundleRpc({
    p_payload_base64: signedResult.bundle.payloadBase64,
    p_signature_hex: signedResult.bundle.signatureHex,
  });

  if (publishError) {
    deps.logError?.(
      "Failed to publish fare quote after total fare revision:",
      publishError
    );
    deps.revalidatePaths();
    return {
      status: "error",
      message: `Total vehicle fare updated, but the new fare quote could not be published: ${mapFareRpcError(publishError.message, publishError.code)}`,
    };
  }

  await deps.notifyFareRevisedRpc?.(rideId, quoteResult.quote.fareRevision);

  deps.revalidatePaths();
  return {
    status: "success",
    message:
      "Total vehicle fare updated, participant contributions recalculated, and a fresh fare quote was published.",
  };
}
