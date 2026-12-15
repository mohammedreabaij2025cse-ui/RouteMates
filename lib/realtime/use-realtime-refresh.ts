"use client";

import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  createRealtimeRefreshController,
  serializeRealtimeSubscriptions,
  type RealtimePostgresSubscription,
} from "@/lib/realtime/realtime-refresh-controller";

export type { RealtimePostgresSubscription };

export function useRealtimeRefresh({
  channelName,
  subscriptions,
  debounceMs = 300,
  enabled = true,
}: {
  channelName: string;
  subscriptions: readonly RealtimePostgresSubscription[];
  debounceMs?: number;
  enabled?: boolean;
}) {
  const router = useRouter();
  const routerRef = useRef(router);

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const subscriptionKey = useMemo(
    () => serializeRealtimeSubscriptions(subscriptions),
    [subscriptions]
  );

  useEffect(() => {
    if (!enabled || subscriptions.length === 0) {
      return;
    }

    const supabase = createClient();

    return createRealtimeRefreshController({
      client: supabase,
      channelName,
      subscriptions,
      debounceMs,
      onRefresh: () => {
        routerRef.current.refresh();
      },
      onStatusError: (status, err) => {
        console.warn("Supabase Realtime subscription issue:", {
          channelName,
          status,
          message: err?.message ?? null,
        });
      },
    });
    // subscriptionKey captures exact subscription changes without recreating on array identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelName, debounceMs, enabled, subscriptionKey]);
}
