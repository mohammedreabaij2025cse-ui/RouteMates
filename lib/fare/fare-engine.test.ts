import assert from "node:assert/strict";
import test from "node:test";
import { calculateSegmentWiseFare } from "./fare-engine.ts";

test("allocates different fares to passengers with different drop-off segments", () => {
  const result = calculateSegmentWiseFare({
    totalVehicleFarePaise: 1001,
    segments: [{ distanceMeters: 600 }, { distanceMeters: 400 }],
    host: { id: "host", bikeTaxiEstimatePaise: 500 },
    passengers: [
      {
        id: "near",
        bikeTaxiEstimatePaise: 250,
        dropOffAfterSegment: 1,
      },
      {
        id: "far",
        bikeTaxiEstimatePaise: 450,
        dropOffAfterSegment: 2,
      },
    ],
  });

  assert.equal(result.success, true);
  if (!result.success) {
    return;
  }

  assert.deepEqual(
    result.segments.map((segment) => segment.allocatedVehicleFarePaise),
    [601, 400]
  );
  assert.deepEqual(
    Object.fromEntries(
      result.participants.map(({ participantId, sharedFarePaise }) => [
        participantId,
        sharedFarePaise,
      ])
    ),
    { host: 400, near: 200, far: 401 }
  );
});

test("distributes remaining paise deterministically by participant ID", () => {
  const input = {
    totalVehicleFarePaise: 10,
    segments: [{ distanceMeters: 1000 }],
    host: { id: "b-host", bikeTaxiEstimatePaise: 10 },
    passengers: [
      {
        id: "c-passenger",
        bikeTaxiEstimatePaise: 10,
        dropOffAfterSegment: 1,
      },
      {
        id: "a-passenger",
        bikeTaxiEstimatePaise: 10,
        dropOffAfterSegment: 1,
      },
    ],
  };

  const first = calculateSegmentWiseFare(input);
  const second = calculateSegmentWiseFare(input);

  assert.equal(first.success, true);
  assert.equal(second.success, true);
  if (!first.success || !second.success) {
    return;
  }

  assert.deepEqual(
    first.participants.map(({ participantId, sharedFarePaise }) => [
      participantId,
      sharedFarePaise,
    ]),
    [
      ["b-host", 3],
      ["c-passenger", 3],
      ["a-passenger", 4],
    ]
  );
  assert.deepEqual(second.participants, first.participants);
  assert.equal(
    first.participants.reduce(
      (total, participant) => total + participant.sharedFarePaise,
      0
    ),
    input.totalVehicleFarePaise
  );
});
