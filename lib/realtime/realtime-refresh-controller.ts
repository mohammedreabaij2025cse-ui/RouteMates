export const protectedFareQuoteTables = new Set([
  "ride_fare_quote_bundles",
  "ride_fare_quote_revisions",
  "ride_fare_quote_participants",
]);

export type RealtimePostgresEvent = "*" | "INSERT" | "UPDATE" | "DELETE";

export interface RealtimePostgresSubscription {
  schema?: string;
  table: string;
  event?: RealtimePostgresEvent;
  filter?: string;
}

export interface RealtimeChannelLike {
  on(
    type: "postgres_changes",
    filter: {
      event: RealtimePostgresEvent;
      schema: string;
      table: string;
      filter?: string;
    },
    callback: () => void
  ): RealtimeChannelLike;
  subscribe(
    callback?: (status: string, err?: Error) => void
  ): RealtimeChannelLike;
}

export interface RealtimeClientLike {
  channel(name: string): RealtimeChannelLike;
  removeChannel(channel: RealtimeChannelLike): Promise<unknown> | unknown;
}

export interface RealtimeRefreshControllerOptions {
  client: RealtimeClientLike;
  channelName: string;
  subscriptions: readonly RealtimePostgresSubscription[];
  onRefresh: () => void;
  debounceMs?: number;
  onStatusError?: (status: string, err?: Error) => void;
}

export function isProtectedFareQuoteTable(tableName: string): boolean {
  return protectedFareQuoteTables.has(tableName.trim().toLowerCase());
}

export function serializeRealtimeSubscriptions(
  subscriptions: readonly RealtimePostgresSubscription[]
): string {
  return subscriptions
    .map((sub) =>
      [
        sub.schema ?? "public",
        sub.table.trim(),
        sub.event ?? "*",
        sub.filter ?? "",
      ].join(":")
    )
    .sort()
    .join("|");
}

export function createRealtimeRefreshController(
  options: RealtimeRefreshControllerOptions
): () => void {
  const {
    client,
    channelName,
    subscriptions,
    onRefresh,
    debounceMs = 300,
    onStatusError,
  } = options;

  if (subscriptions.length === 0) {
    return () => {};
  }

  for (const subscription of subscriptions) {
    if (isProtectedFareQuoteTable(subscription.table)) {
      throw new Error(
        `Subscribing to protected fare quote table "${subscription.table}" is not permitted.`
      );
    }
  }

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const scheduleRefresh = () => {
    if (disposed) {
      return;
    }
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!disposed) {
        onRefresh();
      }
    }, debounceMs);
  };

  let channel = client.channel(channelName);

  for (const subscription of subscriptions) {
    const filterConfig: {
      event: RealtimePostgresEvent;
      schema: string;
      table: string;
      filter?: string;
    } = {
      event: subscription.event ?? "*",
      schema: subscription.schema ?? "public",
      table: subscription.table.trim(),
    };

    if (subscription.filter) {
      filterConfig.filter = subscription.filter;
    }

    channel = channel.on("postgres_changes", filterConfig, scheduleRefresh);
  }

  channel.subscribe((status, err) => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      onStatusError?.(status, err);
    }
  });

  return () => {
    disposed = true;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    void client.removeChannel(channel);
  };
}

export function buildMyRidesRealtimeSubscriptions(
  userId: string,
  rideIds: readonly string[]
): RealtimePostgresSubscription[] {
  const uniqueRideIds = [
    ...new Set(rideIds.map((id) => id.trim()).filter(Boolean)),
  ].sort();

  const subscriptions: RealtimePostgresSubscription[] = [
    { table: "rides", event: "*", filter: `host_id=eq.${userId}` },
    { table: "ride_join_requests", event: "*", filter: `student_id=eq.${userId}` },
    { table: "ride_members", event: "*", filter: `student_id=eq.${userId}` },
    { table: "notifications", event: "INSERT", filter: `user_id=eq.${userId}` },
  ];

  for (const rideId of uniqueRideIds) {
    subscriptions.push(
      { table: "rides", event: "UPDATE", filter: `id=eq.${rideId}` },
      { table: "ride_join_requests", event: "*", filter: `ride_id=eq.${rideId}` },
      { table: "ride_members", event: "*", filter: `ride_id=eq.${rideId}` },
      { table: "ride_detour_reviews", event: "*", filter: `ride_id=eq.${rideId}` },
      { table: "ride_fare_consents", event: "*", filter: `ride_id=eq.${rideId}` }
    );
  }

  return subscriptions;
}

export function buildRideHistoryRealtimeSubscriptions(
  userId: string,
  rideIds: readonly string[]
): RealtimePostgresSubscription[] {
  const uniqueRideIds = [
    ...new Set(rideIds.map((id) => id.trim()).filter(Boolean)),
  ].sort();
  const subscriptions: RealtimePostgresSubscription[] = [
    { table: "rides", event: "UPDATE", filter: `host_id=eq.${userId}` },
    { table: "ride_members", event: "*", filter: `student_id=eq.${userId}` },
  ];

  for (const rideId of uniqueRideIds) {
    subscriptions.push({
      table: "rides",
      event: "UPDATE",
      filter: `id=eq.${rideId}`,
    });
  }

  return subscriptions;
}
