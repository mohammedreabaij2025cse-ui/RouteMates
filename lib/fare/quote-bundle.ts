import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FareParticipantResult } from "./fare-engine.ts";

export const fareQuoteLifetimeMs = 15 * 60 * 1000;

export interface FareQuoteForSigning {
  rideId: string;
  fareRevision: number;
  totalVehicleFarePaise: number;
  activeParticipantIds: readonly string[];
  participants: readonly FareParticipantResult[];
}

export interface FareQuoteBundlePayload {
  format_version: 1;
  algorithm_version: "route-segment-v1";
  bundle_id: string;
  ride_id: string;
  fare_revision: number;
  issued_at: string;
  expires_at: string;
  total_vehicle_fare_paise: number;
  participants: Array<{
    student_id: string;
    role: "host" | "passenger";
    shared_fare_paise: number;
    individual_estimate_paise: number;
  }>;
}

export interface SignedFareQuoteBundle {
  payload: FareQuoteBundlePayload;
  payloadBase64: string;
  signatureHex: string;
}

export type FareQuoteSigningResult =
  | { success: true; bundle: SignedFareQuoteBundle }
  | { success: false; error: "missing_secret" | "invalid_secret" | "invalid_quote" };

function isNonNegativeSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function readSecret(secretBase64: string): Buffer | null {
  const secret = Buffer.from(secretBase64, "base64");
  if (secret.length !== 32 || secret.toString("base64") !== secretBase64) {
    return null;
  }
  return secret;
}

function canonicalPayload(payload: FareQuoteBundlePayload): string {
  return JSON.stringify({
    format_version: payload.format_version,
    algorithm_version: payload.algorithm_version,
    bundle_id: payload.bundle_id,
    ride_id: payload.ride_id,
    fare_revision: payload.fare_revision,
    issued_at: payload.issued_at,
    expires_at: payload.expires_at,
    total_vehicle_fare_paise: payload.total_vehicle_fare_paise,
    participants: payload.participants.map((participant) => ({
      student_id: participant.student_id,
      role: participant.role,
      shared_fare_paise: participant.shared_fare_paise,
      individual_estimate_paise: participant.individual_estimate_paise,
    })),
  });
}

export function createSignedFareQuoteBundle(
  quote: FareQuoteForSigning,
  secretBase64: string | undefined,
  now = Date.now()
): FareQuoteSigningResult {
  if (!secretBase64) {
    return { success: false, error: "missing_secret" };
  }
  const secret = readSecret(secretBase64);
  if (!secret) {
    return { success: false, error: "invalid_secret" };
  }
  if (
    !quote.rideId ||
    !Number.isSafeInteger(quote.fareRevision) ||
    quote.fareRevision < 1 ||
    !isNonNegativeSafeInteger(quote.totalVehicleFarePaise) ||
    !Array.isArray(quote.activeParticipantIds) ||
    !Array.isArray(quote.participants) ||
    quote.participants.length === 0 ||
    quote.activeParticipantIds.length !== quote.participants.length ||
    !Number.isFinite(now)
  ) {
    return { success: false, error: "invalid_quote" };
  }

  const participantIds = new Set<string>();
  const activeParticipantIds = new Set<string>();
  for (const participantId of quote.activeParticipantIds) {
    if (
      typeof participantId !== "string" ||
      !participantId ||
      activeParticipantIds.has(participantId)
    ) {
      return { success: false, error: "invalid_quote" };
    }
    activeParticipantIds.add(participantId);
  }

  const participants: FareQuoteBundlePayload["participants"] = [];
  let hostCount = 0;
  for (const participant of [...quote.participants].sort((left, right) =>
    left.participantId < right.participantId
      ? -1
      : left.participantId > right.participantId
        ? 1
        : 0
  )) {
    if (
      !participant.participantId ||
      participantIds.has(participant.participantId) ||
      !activeParticipantIds.has(participant.participantId) ||
      (participant.role !== "host" && participant.role !== "passenger") ||
      !isNonNegativeSafeInteger(participant.sharedFarePaise) ||
      !isNonNegativeSafeInteger(participant.bikeTaxiEstimatePaise)
    ) {
      return { success: false, error: "invalid_quote" };
    }

    participantIds.add(participant.participantId);
    if (participant.role === "host") {
      hostCount += 1;
    }
    participants.push({
      student_id: participant.participantId,
      role: participant.role,
      shared_fare_paise: participant.sharedFarePaise,
      individual_estimate_paise: participant.bikeTaxiEstimatePaise,
    });
  }

  if (hostCount !== 1) {
    return { success: false, error: "invalid_quote" };
  }

  const issuedAt = new Date(now);
  const expiresAt = new Date(now + fareQuoteLifetimeMs);
  const payload: FareQuoteBundlePayload = {
    format_version: 1,
    algorithm_version: "route-segment-v1",
    bundle_id: randomUUID(),
    ride_id: quote.rideId,
    fare_revision: quote.fareRevision,
    issued_at: issuedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
    total_vehicle_fare_paise: quote.totalVehicleFarePaise,
    participants,
  };
  const payloadBytes = Buffer.from(canonicalPayload(payload), "utf8");
  const signature = createHmac("sha256", secret).update(payloadBytes).digest();

  return {
    success: true,
    bundle: {
      payload,
      payloadBase64: payloadBytes.toString("base64"),
      signatureHex: signature.toString("hex"),
    },
  };
}

export function verifySignedFareQuoteBundle(
  payloadBase64: string,
  signatureHex: string,
  secretBase64: string
): boolean {
  const secret = readSecret(secretBase64);
  if (!secret || !/^[0-9a-f]{64}$/i.test(signatureHex)) {
    return false;
  }

  const payloadBytes = Buffer.from(payloadBase64, "base64");
  if (payloadBytes.toString("base64") !== payloadBase64) {
    return false;
  }

  const expected = createHmac("sha256", secret).update(payloadBytes).digest();
  const supplied = Buffer.from(signatureHex, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function isFareQuoteBundleCurrent(
  payload: Pick<FareQuoteBundlePayload, "fare_revision" | "expires_at">,
  currentRevision: number,
  now = Date.now()
): boolean {
  const expiresAt = Date.parse(payload.expires_at);
  return (
    Number.isSafeInteger(currentRevision) &&
    payload.fare_revision === currentRevision &&
    Number.isFinite(expiresAt) &&
    expiresAt > now
  );
}
