"use client";

import { useMemo } from "react";
import { buildMyRidesRealtimeSubscriptions } from "@/lib/realtime/realtime-refresh-controller";
import { useRealtimeRefresh } from "@/lib/realtime/use-realtime-refresh";

export { buildMyRidesRealtimeSubscriptions };

export function MyRidesRealtimeSync({
  userId,
  rideIds,
}: {
  userId: string;
  rideIds: readonly string[];
}) {
  const subscriptions = useMemo(
    () => buildMyRidesRealtimeSubscriptions(userId, rideIds),
    [userId, rideIds]
  );

  useRealtimeRefresh({
    channelName: `routemates-my-rides-${userId}`,
    subscriptions,
    debounceMs: 300,
    enabled: Boolean(userId),
  });

  return null;
}
