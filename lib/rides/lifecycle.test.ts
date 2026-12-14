import assert from "node:assert/strict";
import test from "node:test";
import { partitionUserRides } from "./lifecycle.ts";

const now = Date.parse("2030-01-01T12:00:00.000Z");
const upcomingDeparture = "2030-01-02T17:00:00.000Z";
const pastDeparture = "2029-12-31T17:00:00.000Z";

function ride(id: string, status: string, departure_time: string) {
  return { id, status, departure_time };
}

test("partitions active and historical rides without overlap", () => {
  const result = partitionUserRides(
    [
      ride("host-open", "open", upcomingDeparture),
      ride("host-ready", "ready_to_depart", upcomingDeparture),
      ride("host-cancelled", "cancelled", upcomingDeparture),
      ride("host-completed", "completed", pastDeparture),
      ride("host-expired", "open", pastDeparture),
    ],
    [
      ride("joined-confirmed", "confirmed", upcomingDeparture),
      ride("joined-expired-status", "expired", upcomingDeparture),
    ],
    now
  );

  assert.deepEqual(
    result.hosted.active.map(({ id }) => id),
    ["host-open", "host-ready"]
  );
  assert.deepEqual(
    result.hosted.history.map(({ id }) => id),
    ["host-cancelled", "host-completed", "host-expired"]
  );
  assert.deepEqual(
    result.joined.active.map(({ id }) => id),
    ["joined-confirmed"]
  );
  assert.deepEqual(
    result.joined.history.map(({ id }) => id),
    ["joined-expired-status"]
  );
});

test("lists a ride only as hosted when the user is also a participant", () => {
  const hosted = ride("same-ride", "open", upcomingDeparture);
  const result = partitionUserRides(
    [hosted],
    [hosted, ride("joined-ride", "open", upcomingDeparture)],
    now
  );

  assert.deepEqual(result.hosted.active.map(({ id }) => id), ["same-ride"]);
  assert.deepEqual(result.joined.active.map(({ id }) => id), ["joined-ride"]);
});

test("does not show unknown upcoming statuses in either section", () => {
  const result = partitionUserRides(
    [ride("unknown", "pending_review", upcomingDeparture)],
    [],
    now
  );

  assert.deepEqual(result.hosted.active, []);
  assert.deepEqual(result.hosted.history, []);
});
