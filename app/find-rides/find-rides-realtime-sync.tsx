"use client";

import { useMemo } from "react";
import {
  useRealtimeRefresh,
  type RealtimePostgresSubscription,
} from "@/lib/realtime/use-realtime-refresh";

export function FindRidesRealtimeSync({ userId }: { userId: string }) {
  const subscriptions = useMemo<RealtimePostgresSubscription[]>(
    () => [
      { table: "rides", event: "*" },
      { table: "ride_members", event: "*" },
    ],
    []
  );

  useRealtimeRefresh({
    channelName: `routemates-find-rides-${userId}`,
    subscriptions,
    debounceMs: 300,
    enabled: Boolean(userId),
  });

  return null;
}
