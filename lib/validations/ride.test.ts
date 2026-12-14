import assert from "node:assert/strict";
import test from "node:test";
import {
  calendarDateInTimeZone,
  dateTimeLocalToISOString,
  time12HourTo24Hour,
} from "../utils/date-time.ts";
import { createRideSchema } from "./ride.ts";

const validRide = {
  destinationPlaceId: "place-id",
  placesSessionToken: "2b9ba966-87e0-4ed8-b6dc-e66912a7bba2",
  plannedPickupDate: "2030-01-02",
  timeZone: "Asia/Kolkata",
  departureTime: "2030-01-01T19:30:00.000Z",
  joinDeadline: "2030-01-01T19:00:00.000Z",
  vehicleType: "auto",
  capacity: "4",
  estimatedTotalFare: "800",
  estimatedIndividualFare: "300",
  minimumGroupSize: "",
};

test("accepts a future join deadline on the planned local pickup date", () => {
  assert.equal(createRideSchema.safeParse(validRide).success, true);
});

test("rejects a join deadline that falls on another local calendar date", () => {
  const result = createRideSchema.safeParse({
    ...validRide,
    plannedPickupDate: "2030-01-03",
  });

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.includes("planned pickup date")
      )
    );
  }
});

test("rejects a join deadline after the planned pickup time", () => {
  const result = createRideSchema.safeParse({
    ...validRide,
    joinDeadline: "2030-01-01T20:00:00.000Z",
  });

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.includes("before the planned pickup time")
      )
    );
  }
});

test("rejects a join deadline that is no longer in the future", () => {
  const result = createRideSchema.safeParse({
    ...validRide,
    departureTime: "2020-01-01T19:30:00.000Z",
    joinDeadline: "2020-01-01T19:00:00.000Z",
  });

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.includes("Joining deadline must be in the future")
      )
    );
  }
});

test("rejects an invalid selected pickup date or time zone", () => {
  assert.equal(
    createRideSchema.safeParse({
      ...validRide,
      plannedPickupDate: "2030-02-30",
    }).success,
    false
  );
  assert.equal(
    createRideSchema.safeParse({
      ...validRide,
      timeZone: "Invalid/Zone",
    }).success,
    false
  );
});

test("accepts 12-hour local pickup and deadline times converted to UTC ISO strings", () => {
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const plannedPickupDate = calendarDateInTimeZone(
    tomorrow.toISOString(),
    localZone
  );
  assert.ok(plannedPickupDate);

  const departureClock = time12HourTo24Hour("5", "30", "PM");
  const deadlineClock = time12HourTo24Hour("4", "45", "PM");
  assert.equal(departureClock, "17:30");
  assert.equal(deadlineClock, "16:45");

  const departureTime = dateTimeLocalToISOString(
    `${plannedPickupDate}T${departureClock}`
  );
  const joinDeadline = dateTimeLocalToISOString(
    `${plannedPickupDate}T${deadlineClock}`
  );
  assert.ok(departureTime);
  assert.ok(joinDeadline);

  const result = createRideSchema.safeParse({
    ...validRide,
    plannedPickupDate,
    timeZone: localZone,
    departureTime,
    joinDeadline,
  });

  assert.equal(result.success, true);
});

test("rejects 12-hour local pickup time in the past", () => {
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const plannedPickupDate = calendarDateInTimeZone(
    yesterday.toISOString(),
    localZone
  );
  assert.ok(plannedPickupDate);

  const departureTime = dateTimeLocalToISOString(`${plannedPickupDate}T17:30`);
  const joinDeadline = dateTimeLocalToISOString(`${plannedPickupDate}T16:45`);
  assert.ok(departureTime);
  assert.ok(joinDeadline);

  const result = createRideSchema.safeParse({
    ...validRide,
    plannedPickupDate,
    timeZone: localZone,
    departureTime,
    joinDeadline,
  });

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.includes("Planned pickup date and time must be in the future")
      )
    );
  }
});
