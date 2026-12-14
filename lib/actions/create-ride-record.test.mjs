import assert from "node:assert/strict";
import test from "node:test";
import { buildCreateRideRecord } from "./create-ride-record.ts";
import { recMainGate } from "../locations/rec-main-gate.ts";
import { createRideSchema } from "../validations/ride.ts";

const validRideInput = {
  destinationPlaceId: "ChIJ123456789",
  placesSessionToken: "123e4567-e89b-42d3-a456-426614174000",
  plannedPickupDate: "2030-01-02",
  timeZone: "UTC",
  departureTime: "2030-01-02T10:00:00.000Z",
  joinDeadline: "2030-01-02T09:00:00.000Z",
  vehicleType: "cab",
  capacity: 4,
  estimatedTotalFare: 600,
  estimatedIndividualFare: 350,
};

test("builds new ride records with the verified fixed pickup", () => {
  const parsedInput = createRideSchema.parse(validRideInput);
  const { destinationPlaceId, placesSessionToken, ...rideFields } = parsedInput;
  const record = buildCreateRideRecord("host-1", rideFields, {
    placeId: destinationPlaceId,
    formattedAddress: "Chennai International Airport, Chennai, Tamil Nadu, India",
  });

  assert.equal(record.pickup_location, recMainGate.displayName);
  assert.equal(record.pickup_latitude, recMainGate.latitude);
  assert.equal(record.pickup_longitude, recMainGate.longitude);
  assert.equal(
    record.destination,
    "Chennai International Airport, Chennai, Tamil Nadu, India"
  );
  assert.equal(record.destination_place_id, "ChIJ123456789");
  assert.equal(record.host_id, "host-1");
  assert.ok(placesSessionToken);
});

test("rejects client-supplied pickup overrides", () => {
  const result = createRideSchema.safeParse({
    ...validRideInput,
    pickupLocation: "Unverified pickup",
    pickup_latitude: 12.5,
    pickup_longitude: 77.5,
  });

  assert.equal(result.success, false);
  assert.ok(
    result.error.issues.some((issue) => issue.code === "unrecognized_keys")
  );
});

test("requires a selected Place ID and rejects free-text destination input", () => {
  const rideFields = { ...validRideInput };
  delete rideFields.destinationPlaceId;
  delete rideFields.placesSessionToken;
  const result = createRideSchema.safeParse({
    ...rideFields,
    destination: "Typed text without selecting a suggestion",
  });

  assert.equal(result.success, false);
});
