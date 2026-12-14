export type RideLifecycleSummary = {
  id: string;
  status: string;
  departure_time: string;
};

const activeStatuses = new Set(["open", "ready_to_depart", "confirmed"]);
const historyStatuses = new Set([
  "cancelled",
  "canceled",
  "completed",
  "expired",
]);

function getRideCategory(
  ride: RideLifecycleSummary,
  now: number
): "active" | "history" | null {
  const status = ride.status.trim().toLowerCase();

  if (historyStatuses.has(status)) {
    return "history";
  }

  const departureTime = Date.parse(ride.departure_time);
  if (!Number.isFinite(departureTime)) {
    return null;
  }
  if (departureTime <= now) {
    return "history";
  }
  if (activeStatuses.has(status)) {
    return "active";
  }

  return null;
}

export function partitionUserRides<T extends RideLifecycleSummary>(
  hostedRides: readonly T[],
  joinedRides: readonly T[],
  now = Date.now()
) {
  const hostedRideIds = new Set(hostedRides.map((ride) => ride.id));
  const uniqueJoinedRides = joinedRides.filter(
    (ride) => !hostedRideIds.has(ride.id)
  );
  const categoryMatches = (ride: T, category: "active" | "history") =>
    getRideCategory(ride, now) === category;

  return {
    hosted: {
      active: hostedRides.filter((ride) => categoryMatches(ride, "active")),
      history: hostedRides.filter((ride) => categoryMatches(ride, "history")),
    },
    joined: {
      active: uniqueJoinedRides.filter((ride) =>
        categoryMatches(ride, "active")
      ),
      history: uniqueJoinedRides.filter((ride) =>
        categoryMatches(ride, "history")
      ),
    },
  };
}

export function getRideHistoryStatusLabel(
  ride: RideLifecycleSummary,
  now = Date.now()
): string {
  const status = ride.status.trim().toLowerCase();

  if (status === "cancelled" || status === "canceled") {
    return "Cancelled";
  }
  if (status === "completed") {
    return "Completed";
  }
  if (
    status === "expired" ||
    (Number.isFinite(Date.parse(ride.departure_time)) &&
      Date.parse(ride.departure_time) <= now)
  ) {
    return "Expired";
  }

  return ride.status.replace(/_/g, " ");
}
