import assert from "node:assert/strict";
import test from "node:test";
import { calculateSegmentWiseFare } from "./fare-engine.ts";

function mustCalculate(input) {
  const result = calculateSegmentWiseFare(input);
  assert.equal(result.success, true, result.errors?.join("; "));
  return result;
}

function findParticipant(result, participantId) {
  const participant = result.participants.find(
    (entry) => entry.participantId === participantId
  );
  assert.ok(participant, `Expected participant "${participantId}"`);
  return participant;
}

test("allocates an ₹800 fare over three different passenger drop-offs", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 80000,
    segments: [
      { distanceMeters: 3000 },
      { distanceMeters: 5000 },
      { distanceMeters: 2000 },
    ],
    host: { id: "host", bikeTaxiEstimatePaise: 25000 },
    passengers: [
      { id: "p1", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 9000 },
      { id: "p2", dropOffAfterSegment: 2, bikeTaxiEstimatePaise: 19333 },
      { id: "p3", dropOffAfterSegment: 3, bikeTaxiEstimatePaise: 40000 },
    ],
  });

  assert.deepEqual(
    result.segments.map((segment) => segment.allocatedVehicleFarePaise),
    [24000, 40000, 16000]
  );
  assert.equal(
    result.participants.reduce(
      (total, participant) => total + participant.sharedFarePaise,
      0
    ),
    80000
  );
  assert.equal(findParticipant(result, "host").sharedFarePaise, 27334);
  assert.equal(findParticipant(result, "p1").sharedFarePaise, 6000);
  assert.equal(findParticipant(result, "p2").sharedFarePaise, 19333);
  assert.equal(findParticipant(result, "p3").sharedFarePaise, 27333);
});

test("includes the host in every segment and drops passengers after their stop", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 10000,
    segments: [{ distanceMeters: 1000 }, { distanceMeters: 1000 }],
    host: { id: "host", bikeTaxiEstimatePaise: 10000 },
    passengers: [
      { id: "early", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 5000 },
      { id: "late", dropOffAfterSegment: 2, bikeTaxiEstimatePaise: 5000 },
    ],
  });

  assert.deepEqual(
    result.segments.map((segment) =>
      segment.travelerShares.map((share) => share.participantId).sort()
    ),
    [
      ["early", "host", "late"],
      ["host", "late"],
    ]
  );
});

test("shares a common drop-off segment between both passengers", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 101,
    segments: [{ distanceMeters: 1 }, { distanceMeters: 1 }],
    host: { id: "host", bikeTaxiEstimatePaise: 100 },
    passengers: [
      { id: "p1", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 100 },
      { id: "p2", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 100 },
    ],
  });

  assert.deepEqual(
    result.segments[0].travelerShares.map((share) => share.farePaise),
    [17, 17, 17]
  );
  assert.deepEqual(
    result.segments[1].travelerShares.map((share) => share.farePaise),
    [50]
  );
  assert.equal(findParticipant(result, "host").sharedFarePaise, 67);
});

test("keeps a passenger travelling through the final destination segment", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 200,
    segments: [{ distanceMeters: 500 }, { distanceMeters: 500 }],
    host: { id: "host", bikeTaxiEstimatePaise: 200 },
    passengers: [
      { id: "final", dropOffAfterSegment: 2, bikeTaxiEstimatePaise: 100 },
    ],
  });

  assert.deepEqual(
    result.segments[1].travelerShares.map((share) => share.participantId),
    ["host", "final"]
  );
});

test("distributes proportional leftover paise by largest remainder and route order", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 10,
    segments: [
      { distanceMeters: 1 },
      { distanceMeters: 1 },
      { distanceMeters: 1 },
    ],
    host: { id: "host", bikeTaxiEstimatePaise: 10 },
    passengers: [],
  });

  assert.deepEqual(
    result.segments.map((segment) => segment.allocatedVehicleFarePaise),
    [4, 3, 3]
  );
  assert.equal(findParticipant(result, "host").sharedFarePaise, 10);
});

test("distributes indivisible segment paise deterministically by participant ID", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 10,
    segments: [{ distanceMeters: 1000 }],
    host: { id: "host", bikeTaxiEstimatePaise: 10 },
    passengers: [
      { id: "p2", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 10 },
      { id: "p1", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 10 },
    ],
  });

  assert.deepEqual(
    result.segments[0].travelerShares.map((share) => [
      share.participantId,
      share.farePaise,
    ]),
    [
      ["host", 4],
      ["p2", 3],
      ["p1", 3],
    ]
  );
  assert.equal(
    result.participants.reduce(
      (total, participant) => total + participant.sharedFarePaise,
      0
    ),
    10
  );
});

test("reports cheaper, more expensive, and equal comparisons", () => {
  const result = mustCalculate({
    totalVehicleFarePaise: 300,
    segments: [{ distanceMeters: 1 }],
    host: { id: "host", bikeTaxiEstimatePaise: 100 },
    passengers: [
      { id: "cheaper", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 200 },
      { id: "more", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 50 },
      { id: "same", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 75 },
    ],
  });

  assert.equal(findParticipant(result, "cheaper").comparisonStatus, "savings");
  assert.equal(findParticipant(result, "cheaper").savingsPaise, 125);
  assert.equal(findParticipant(result, "more").comparisonStatus, "costs_more");
  assert.equal(findParticipant(result, "more").additionalCostPaise, 25);
  assert.equal(findParticipant(result, "same").comparisonStatus, "same_cost");
  assert.equal(findParticipant(result, "same").savingsPaise, 0);
  assert.equal(findParticipant(result, "same").additionalCostPaise, 0);
});

test("returns useful errors for invalid fare, distance, identity, estimates, and stops", () => {
  const baseInput = {
    totalVehicleFarePaise: 1000,
    segments: [{ distanceMeters: 1000 }],
    host: { id: "host", bikeTaxiEstimatePaise: 100 },
    passengers: [
      { id: "passenger", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 100 },
    ],
  };

  const cases = [
    { input: { ...baseInput, totalVehicleFarePaise: 0 }, message: "Total vehicle fare" },
    {
      input: { ...baseInput, segments: [{ distanceMeters: 0 }] },
      message: "Segment 1 distance",
    },
    {
      input: { ...baseInput, segments: [{ distanceMeters: -1 }] },
      message: "Segment 1 distance",
    },
    {
      input: { ...baseInput, host: undefined },
      message: "Host is required",
    },
    {
      input: {
        ...baseInput,
        passengers: [
          { id: "host", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: 100 },
        ],
      },
      message: 'Duplicate participant ID "host"',
    },
    {
      input: {
        ...baseInput,
        passengers: [
          { id: "passenger", dropOffAfterSegment: 0, bikeTaxiEstimatePaise: 100 },
        ],
      },
      message: "drop-off segment",
    },
    {
      input: {
        ...baseInput,
        passengers: [
          { id: "passenger", dropOffAfterSegment: 1, bikeTaxiEstimatePaise: -1 },
        ],
      },
      message: "bike-taxi estimate",
    },
    {
      input: { ...baseInput, totalVehicleFarePaise: -1 },
      message: "Total vehicle fare",
    },
  ];

  for (const { input, message } of cases) {
    const result = calculateSegmentWiseFare(input);
    assert.equal(result.success, false);
    assert.ok(
      result.errors.some((error) => error.includes(message)),
      `Expected a validation error containing "${message}", got ${result.errors.join("; ")}`
    );
  }
});
