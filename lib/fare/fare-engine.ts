export interface FareCalculationParticipant {
  id: string;
  bikeTaxiEstimatePaise: number;
}

export interface FareCalculationSegment {
  distanceMeters: number;
}

export interface FareCalculationPassenger extends FareCalculationParticipant {
  /** One-based segment number; the passenger leaves after travelling this segment. */
  dropOffAfterSegment: number;
}

export interface FareCalculationInput {
  totalVehicleFarePaise: number;
  segments: readonly FareCalculationSegment[];
  host: FareCalculationParticipant;
  passengers: readonly FareCalculationPassenger[];
}

export type FareComparisonStatus = "savings" | "same_cost" | "costs_more";

export interface FareParticipantResult {
  participantId: string;
  role: "host" | "passenger";
  sharedFarePaise: number;
  bikeTaxiEstimatePaise: number;
  savingsPaise: number;
  additionalCostPaise: number;
  comparisonStatus: FareComparisonStatus;
}

export interface FareSegmentResult {
  segmentNumber: number;
  distanceMeters: number;
  allocatedVehicleFarePaise: number;
  travelerShares: Array<{
    participantId: string;
    farePaise: number;
  }>;
}

export type FareCalculationResult =
  | {
      success: true;
      totalVehicleFarePaise: number;
      segments: FareSegmentResult[];
      participants: FareParticipantResult[];
    }
  | {
      success: false;
      errors: string[];
    };

interface ValidatedParticipant {
  id: string;
  bikeTaxiEstimatePaise: number;
}

interface ValidatedPassenger extends ValidatedParticipant {
  dropOffAfterSegment: number;
}

interface ValidatedFareCalculation {
  totalVehicleFarePaise: number;
  segments: FareCalculationSegment[];
  host: ValidatedParticipant;
  passengers: ValidatedPassenger[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveSafeInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
  );
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function parseParticipant(
  value: unknown,
  label: string,
  errors: string[]
): ValidatedParticipant | null {
  if (!isRecord(value)) {
    errors.push(`${label} is required.`);
    return null;
  }

  const id =
    typeof value.id === "string" && value.id.trim()
      ? value.id.trim()
      : null;
  if (!id) {
    errors.push(`${label} must have a non-empty ID.`);
  }

  const estimate = value.bikeTaxiEstimatePaise;
  if (!isNonNegativeSafeInteger(estimate)) {
    errors.push(
      `${label} bike-taxi estimate must be a non-negative whole number of paise.`
    );
  }

  if (!id || !isNonNegativeSafeInteger(estimate)) {
    return null;
  }

  return { id, bikeTaxiEstimatePaise: estimate };
}

function validateInput(input: unknown): {
  value: ValidatedFareCalculation | null;
  errors: string[];
} {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return { value: null, errors: ["Fare calculation input must be an object."] };
  }

  const totalVehicleFarePaise = input.totalVehicleFarePaise;
  if (!isPositiveSafeInteger(totalVehicleFarePaise)) {
    errors.push(
      "Total vehicle fare must be a positive whole number of paise."
    );
  }

  const segments: FareCalculationSegment[] = [];
  if (!Array.isArray(input.segments)) {
    errors.push("Route segments must be provided as an array.");
  } else if (input.segments.length === 0) {
    errors.push("At least one route segment is required.");
  } else {
    input.segments.forEach((segment, index) => {
      if (!isRecord(segment) || !isPositiveSafeInteger(segment.distanceMeters)) {
        errors.push(
          `Segment ${index + 1} distance must be a positive whole number of meters.`
        );
        return;
      }

      segments.push({ distanceMeters: segment.distanceMeters });
    });
  }

  const host = parseParticipant(input.host, "Host", errors);
  const passengers: ValidatedPassenger[] = [];

  if (!Array.isArray(input.passengers)) {
    errors.push("Passengers must be provided as an array.");
  } else {
    input.passengers.forEach((passenger, index) => {
      const label = `Passenger ${index + 1}`;
      const participant = parseParticipant(passenger, label, errors);

      if (!isRecord(passenger)) {
        return;
      }

      const dropOffAfterSegment = passenger.dropOffAfterSegment;
      const segmentCount = Array.isArray(input.segments)
        ? input.segments.length
        : 0;
      if (
        !Number.isSafeInteger(dropOffAfterSegment) ||
        typeof dropOffAfterSegment !== "number" ||
        dropOffAfterSegment < 1 ||
        dropOffAfterSegment > segmentCount
      ) {
        errors.push(
          `${label} drop-off segment must be a whole number from 1 to ${segmentCount}.`
        );
      }

      if (
        participant &&
        Number.isSafeInteger(dropOffAfterSegment) &&
        typeof dropOffAfterSegment === "number" &&
        dropOffAfterSegment >= 1 &&
        dropOffAfterSegment <= segmentCount
      ) {
        passengers.push({ ...participant, dropOffAfterSegment });
      }
    });
  }

  const participantIds = new Set<string>();
  const participants = [...(host ? [host] : []), ...passengers];
  for (const participant of participants) {
    if (participantIds.has(participant.id)) {
      errors.push(`Duplicate participant ID "${participant.id}".`);
    } else {
      participantIds.add(participant.id);
    }
  }

  if (errors.length > 0 || !host || !isPositiveSafeInteger(totalVehicleFarePaise)) {
    return { value: null, errors };
  }

  return {
    value: {
      totalVehicleFarePaise,
      segments,
      host,
      passengers,
    },
    errors: [],
  };
}

function toSafeNumber(value: bigint): number {
  const numberValue = Number(value);
  if (!Number.isSafeInteger(numberValue)) {
    throw new Error("Fare calculation exceeded the safe integer range.");
  }
  return numberValue;
}

/**
 * Allocates an estimated vehicle fare by road-distance segments, then divides
 * each segment only among the host and passengers travelling on that segment.
 * All monetary input and output values are integer paise.
 */
export function calculateSegmentWiseFare(
  input: FareCalculationInput
): FareCalculationResult {
  const validation = validateInput(input);
  if (!validation.value) {
    return { success: false, errors: validation.errors };
  }

  const { totalVehicleFarePaise, segments, host, passengers } = validation.value;
  const totalDistanceMeters = segments.reduce(
    (total, segment) => total + BigInt(segment.distanceMeters),
    BigInt(0)
  );
  const totalFare = BigInt(totalVehicleFarePaise);

  const segmentAllocations = segments.map((segment, index) => {
    const proportionalNumerator =
      totalFare * BigInt(segment.distanceMeters);
    return {
      segmentNumber: index + 1,
      distanceMeters: segment.distanceMeters,
      farePaise: proportionalNumerator / totalDistanceMeters,
      fractionalRemainder: proportionalNumerator % totalDistanceMeters,
    };
  });

  const allocatedBaseFare = segmentAllocations.reduce(
    (total, segment) => total + segment.farePaise,
    BigInt(0)
  );
  const leftoverPaise = Number(totalFare - allocatedBaseFare);
  const remainderOrder = [...segmentAllocations].sort((left, right) => {
    if (left.fractionalRemainder > right.fractionalRemainder) {
      return -1;
    }
    if (left.fractionalRemainder < right.fractionalRemainder) {
      return 1;
    }
    return left.segmentNumber - right.segmentNumber;
  });

  for (let index = 0; index < leftoverPaise; index += 1) {
    remainderOrder[index].farePaise += BigInt(1);
  }

  const participantTotals = new Map<string, FareParticipantResult>();
  participantTotals.set(host.id, {
    participantId: host.id,
    role: "host",
    sharedFarePaise: 0,
    bikeTaxiEstimatePaise: host.bikeTaxiEstimatePaise,
    savingsPaise: 0,
    additionalCostPaise: 0,
    comparisonStatus: "same_cost",
  });
  for (const passenger of passengers) {
    participantTotals.set(passenger.id, {
      participantId: passenger.id,
      role: "passenger",
      sharedFarePaise: 0,
      bikeTaxiEstimatePaise: passenger.bikeTaxiEstimatePaise,
      savingsPaise: 0,
      additionalCostPaise: 0,
      comparisonStatus: "same_cost",
    });
  }

  const segmentResults: FareSegmentResult[] = segmentAllocations.map(
    (segment) => {
      const activeParticipants = [
        host,
        ...passengers.filter(
          (passenger) => passenger.dropOffAfterSegment >= segment.segmentNumber
        ),
      ];
      const segmentFare = segment.farePaise;
      const participantCount = BigInt(activeParticipants.length);
      const equalShare = segmentFare / participantCount;
      const shareRemainder = Number(segmentFare % participantCount);
      const remainderOrder = [...activeParticipants].sort((left, right) =>
        left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      );
      const extraPaiseRecipients = new Set(
        remainderOrder.slice(0, shareRemainder).map((participant) => participant.id)
      );

      const travelerShares = activeParticipants.map((participant) => {
        const farePaise = toSafeNumber(
          equalShare +
            (extraPaiseRecipients.has(participant.id) ? BigInt(1) : BigInt(0))
        );
        const total = participantTotals.get(participant.id);
        if (!total) {
          throw new Error("Fare allocation references an unknown participant.");
        }
        total.sharedFarePaise += farePaise;

        return { participantId: participant.id, farePaise };
      });

      return {
        segmentNumber: segment.segmentNumber,
        distanceMeters: segment.distanceMeters,
        allocatedVehicleFarePaise: toSafeNumber(segmentFare),
        travelerShares,
      };
    }
  );

  const participantResults = [...participantTotals.values()].map((participant) => {
    const difference =
      participant.bikeTaxiEstimatePaise - participant.sharedFarePaise;
    return {
      ...participant,
      savingsPaise: Math.max(0, difference),
      additionalCostPaise: Math.max(0, -difference),
      comparisonStatus:
        difference > 0
          ? "savings"
          : difference < 0
            ? "costs_more"
            : "same_cost",
    } satisfies FareParticipantResult;
  });

  const totalAllocatedFare = participantResults.reduce(
    (total, participant) => total + participant.sharedFarePaise,
    0
  );
  if (totalAllocatedFare !== totalVehicleFarePaise) {
    return {
      success: false,
      errors: [
        "Fare allocation did not reconcile to the total vehicle fare.",
      ],
    };
  }

  return {
    success: true,
    totalVehicleFarePaise,
    segments: segmentResults,
    participants: participantResults,
  };
}
