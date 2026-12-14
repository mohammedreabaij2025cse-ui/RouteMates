import assert from "node:assert/strict";
import test from "node:test";
import {
  createSignedFareQuoteBundle,
  isFareQuoteBundleCurrent,
  verifySignedFareQuoteBundle,
} from "./quote-bundle.ts";

const secret = Buffer.alloc(32, 7).toString("base64");
const quote = {
  rideId: "c6f83d91-ae7e-4e42-98be-6880a4fba5a2",
  fareRevision: 4,
  totalVehicleFarePaise: 1001,
  activeParticipantIds: [
    "b2e68e58-70a6-42f0-a2e1-51f7f84be900",
    "b0675f02-b6f7-4a46-8c39-7349d6c821e3",
  ],
  participants: [
    {
      participantId: "b2e68e58-70a6-42f0-a2e1-51f7f84be900",
      role: "passenger" as const,
      sharedFarePaise: 401,
      bikeTaxiEstimatePaise: 300,
      savingsPaise: 0,
      additionalCostPaise: 101,
      comparisonStatus: "costs_more" as const,
    },
    {
      participantId: "b0675f02-b6f7-4a46-8c39-7349d6c821e3",
      role: "host" as const,
      sharedFarePaise: 400,
      bikeTaxiEstimatePaise: 500,
      savingsPaise: 100,
      additionalCostPaise: 0,
      comparisonStatus: "savings" as const,
    },
  ],
};

test("signs a canonical participant-sorted bundle with a 15-minute expiry", () => {
  const result = createSignedFareQuoteBundle(
    quote,
    secret,
    Date.parse("2030-01-01T12:00:00.000Z")
  );

  assert.equal(result.success, true);
  if (!result.success) {
    return;
  }

  assert.equal(result.bundle.payload.participants[0].role, "host");
  assert.equal(
    Date.parse(result.bundle.payload.expires_at) -
      Date.parse(result.bundle.payload.issued_at),
    15 * 60 * 1000
  );
  assert.equal(
    verifySignedFareQuoteBundle(
      result.bundle.payloadBase64,
      result.bundle.signatureHex,
      secret
    ),
    true
  );
});

test("rejects a tampered signed quote payload", () => {
  const result = createSignedFareQuoteBundle(quote, secret, 1_893_456_000_000);
  assert.equal(result.success, true);
  if (!result.success) {
    return;
  }

  const tampered = JSON.parse(
    Buffer.from(result.bundle.payloadBase64, "base64").toString("utf8")
  ) as { participants: Array<{ shared_fare_paise: number }> };
  tampered.participants[0].shared_fare_paise += 1;
  const tamperedPayload = Buffer.from(JSON.stringify(tampered), "utf8").toString(
    "base64"
  );

  assert.equal(
    verifySignedFareQuoteBundle(
      tamperedPayload,
      result.bundle.signatureHex,
      secret
    ),
    false
  );
});

test("rejects duplicate participants and bundles without exactly one host", () => {
  const duplicateParticipantQuote = {
    ...quote,
    participants: [quote.participants[0], quote.participants[0]],
  };
  assert.deepEqual(
    createSignedFareQuoteBundle(duplicateParticipantQuote, secret, 1_893_456_000_000),
    { success: false, error: "invalid_quote" }
  );

  const noHostQuote = {
    ...quote,
    participants: [quote.participants[0]],
  };
  assert.deepEqual(
    createSignedFareQuoteBundle(noHostQuote, secret, 1_893_456_000_000),
    { success: false, error: "invalid_quote" }
  );
});

test("rejects quote bundles that do not exactly cover active participants", () => {
  const missingParticipantQuote = {
    ...quote,
    participants: [quote.participants[1]],
  };
  assert.deepEqual(
    createSignedFareQuoteBundle(missingParticipantQuote, secret, 1_893_456_000_000),
    { success: false, error: "invalid_quote" }
  );

  const unexpectedParticipantQuote = {
    ...quote,
    activeParticipantIds: [quote.activeParticipantIds[0], "unexpected"],
  };
  assert.deepEqual(
    createSignedFareQuoteBundle(unexpectedParticipantQuote, secret, 1_893_456_000_000),
    { success: false, error: "invalid_quote" }
  );
});

test("rejects expired bundles and bundles from an old fare revision", () => {
  const result = createSignedFareQuoteBundle(
    quote,
    secret,
    Date.parse("2030-01-01T12:00:00.000Z")
  );
  assert.equal(result.success, true);
  if (!result.success) {
    return;
  }

  assert.equal(
    isFareQuoteBundleCurrent(
      result.bundle.payload,
      quote.fareRevision,
      Date.parse("2030-01-01T12:14:59.999Z")
    ),
    true
  );
  assert.equal(
    isFareQuoteBundleCurrent(
      result.bundle.payload,
      quote.fareRevision,
      Date.parse("2030-01-01T12:15:00.000Z")
    ),
    false
  );
  assert.equal(
    isFareQuoteBundleCurrent(
      result.bundle.payload,
      quote.fareRevision + 1,
      Date.parse("2030-01-01T12:01:00.000Z")
    ),
    false
  );
});
