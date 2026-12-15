"use client";

import { useMemo } from "react";
import { buildRideHistoryRealtimeSubscriptions } from "@/lib/realtime/realtime-refresh-controller";
import { useRealtimeRefresh } from "@/lib/realtime/use-realtime-refresh";

export { buildRideHistoryRealtimeSubscriptions };

export function RideHistoryRealtimeSync({
  userId,
  rideIds,
}: {
  userId: string;
  rideIds: readonly string[];
}) {
  const subscriptions = useMemo(
    () => buildRideHistoryRealtimeSubscriptions(userId, rideIds),
    [userId, rideIds]
  );

  useRealtimeRefresh({
    channelName: `routemates-ride-history-${userId}`,
    subscriptions,
    debounceMs: 300,
    enabled: Boolean(userId),
  });

  return null;
}
