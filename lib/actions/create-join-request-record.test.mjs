import assert from "node:assert/strict";
import test from "node:test";
import { buildCreateJoinRequestRecord } from "./create-join-request-record.ts";
import { passengerJoinRequestSchema } from "../validations/ride.ts";

const validInput = {
  rideId: "ride-1",
  dropoffPlaceId: "ChIJtestdropoff123",
  placesSessionToken: "123e4567-e89b-42d3-a456-426614174000",
  estimatedIndividualFare: "120.50",
};

test("requires a selected Place ID and rejects free-text drop-offs", () => {
  const withoutPlaceId = { ...validInput, dropoffPlaceId: "" };
  const typedOnly = passengerJoinRequestSchema.safeParse({
    ...validInput,
    dropoffLocation: "Free-text drop-off",
  });

  assert.equal(passengerJoinRequestSchema.safeParse(withoutPlaceId).success, false);
  assert.equal(typedOnly.success, false);
});

test("persists verified formatted drop-off address and Place ID", () => {
  const input = passengerJoinRequestSchema.parse(validInput);
  const record = buildCreateJoinRequestRecord(
    input.rideId,
    "student-1",
    input.estimatedIndividualFare,
    {
      placeId: input.dropoffPlaceId,
      formattedAddress: "Anna Nagar, Chennai, Tamil Nadu, India",
    }
  );

  assert.deepEqual(record, {
    ride_id: "ride-1",
    student_id: "student-1",
    status: "pending",
    dropoff_location: "Anna Nagar, Chennai, Tamil Nadu, India",
    dropoff_place_id: "ChIJtestdropoff123",
    estimated_individual_fare: 120.5,
  });
});
