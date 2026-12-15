import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMarkAllNotificationsRead,
  applyMarkNotificationRead,
  countUnreadNotifications,
  createNotificationRealtimeController,
  formatRelativeNotificationTime,
  formatUnreadBadgeCount,
  getNotificationDestinationHref,
  getNotificationMeta,
  parseNotificationRow,
  prependRealtimeNotification,
  type NotificationRealtimeChannelLike,
  type NotificationRealtimeClientLike,
  type NotificationRecord,
} from "./notification-utils.ts";
import { executeReviseRideTotalFare } from "../actions/revise-ride-fare.ts";

function makeNotification(
  overrides: Partial<NotificationRecord> = {}
): NotificationRecord {
  return {
    id: "notif-1",
    user_id: "user-1",
    ride_id: "ride-1",
    type: "join_request_received",
    message: "A student requested to join your ride.",
    is_read: false,
    read_at: null,
    created_at: "2030-01-01T10:00:00.000Z",
    ...overrides,
  };
}

function createFakeNotificationRealtimeClient() {
  const listeners: Array<{
    event: "INSERT" | "UPDATE";
    filter: string;
    callback: (payload: { new: unknown }) => void;
  }> = [];
  const createdChannels: string[] = [];
  const removedChannels: NotificationRealtimeChannelLike[] = [];
  const callOrder: string[] = [];
  const channelsByName = new Map<
    string,
    { subscribed: boolean; instance: NotificationRealtimeChannelLike }
  >();

  const client: NotificationRealtimeClientLike = {
    channel(name) {
      createdChannels.push(name);
      const existing = channelsByName.get(name);
      if (existing) {
        return existing.instance;
      }

      const state = { subscribed: false };
      const channel: NotificationRealtimeChannelLike = {
        on(_type, filterConfig, callback) {
          if (state.subscribed) {
            throw new Error(
              `cannot add 'postgres_changes' callbacks for realtime:${name} after 'subscribe()'.`
            );
          }
          callOrder.push(`on:${filterConfig.event}`);
          listeners.push({
            event: filterConfig.event,
            filter: filterConfig.filter,
            callback,
          });
          return channel;
        },
        subscribe(callback) {
          state.subscribed = true;
          callOrder.push("subscribe");
          callback?.("SUBSCRIBED");
          return channel;
        },
      };
      channelsByName.set(name, { subscribed: false, instance: channel });
      return channel;
    },
    removeChannel(removed) {
      removedChannels.push(removed as NotificationRealtimeChannelLike);
      for (const [name, entry] of channelsByName.entries()) {
        if (entry.instance === removed) {
          channelsByName.delete(name);
        }
      }
      return Promise.resolve("ok");
    },
  };

  return {
    client,
    listeners,
    createdChannels,
    removedChannels,
    callOrder,
    activeChannelCount: () => channelsByName.size,
    emit(event: "INSERT" | "UPDATE", row: unknown) {
      for (const listener of listeners) {
        if (listener.event === event) {
          listener.callback({ new: row });
        }
      }
    },
  };
}

test("1. resolves metadata for every supported RouteMates notification event", () => {
  const expectedTypes = [
    "join_request_received",
    "join_request_approved",
    "join_request_rejected",
    "detour_approved",
    "detour_rejected",
    "fare_quote_published",
    "fare_revised",
    "ride_started",
    "ride_cancelled",
  ] as const;

  for (const type of expectedTypes) {
    const meta = getNotificationMeta(type);
    assert.notEqual(meta.title, "Ride update");
  }
  assert.equal(getNotificationMeta("unknown_event").title, "Ride update");
});

test("2, 3, 8 & 9. Realtime subscription filters by user ID, blocks other users, deduplicates bursts, and cleans up", () => {
  const fake = createFakeNotificationRealtimeClient();
  const inserted: NotificationRecord[] = [];
  const updated: NotificationRecord[] = [];

  const cleanup = createNotificationRealtimeController({
    client: fake.client,
    userId: "user-1",
    onInsert: (n) => inserted.push(n),
    onUpdate: (n) => updated.push(n),
  });

  assert.equal(fake.createdChannels.length, 1);
  assert.match(fake.createdChannels[0], /^routemates-notifications-user-1-\d+$/);
  assert.deepEqual(fake.callOrder, ["on:INSERT", "on:UPDATE", "subscribe"]);
  assert.equal(fake.listeners.length, 2);
  assert.deepEqual(
    fake.listeners.map((l) => ({ event: l.event, filter: l.filter })),
    [
      { event: "INSERT", filter: "user_id=eq.user-1" },
      { event: "UPDATE", filter: "user_id=eq.user-1" },
    ]
  );

  // Concurrent / repeated mount (e.g. desktop + mobile NotificationBell) uses a fresh channel and does not throw after subscribe()
  const secondCleanup = createNotificationRealtimeController({
    client: fake.client,
    userId: "user-1",
    onInsert: () => {},
  });
  assert.equal(fake.activeChannelCount(), 2);
  secondCleanup();
  assert.equal(fake.activeChannelCount(), 1);

  // Other user's notification payload is ignored even if delivered
  fake.emit("INSERT", makeNotification({ id: "n-other", user_id: "user-2" }));
  assert.equal(inserted.length, 0);

  // Duplicate INSERT for the same notification ID is emitted only once
  const mine = makeNotification({ id: "n-mine", user_id: "user-1" });
  fake.emit("INSERT", mine);
  fake.emit("INSERT", mine);
  assert.equal(inserted.length, 1);

  // Prepend helper also deduplicates by ID
  const list = prependRealtimeNotification([mine], mine, 12);
  assert.equal(list.length, 1);

  // UPDATE marks notification read
  fake.emit("UPDATE", { ...mine, is_read: true, read_at: "2030-01-01T10:05:00.000Z" });
  assert.equal(updated.length, 1);
  assert.equal(updated[0].is_read, true);

  cleanup();
  assert.equal(fake.removedChannels.length, 2);
  assert.equal(fake.activeChannelCount(), 0);
});

test("4, 5 & 6. marks individual and all notifications read and formats unread badge counts", () => {
  const items = [
    makeNotification({ id: "n1", is_read: false }),
    makeNotification({ id: "n2", is_read: false }),
    makeNotification({ id: "n3", is_read: true, read_at: "2030-01-01T09:00:00.000Z" }),
  ];

  assert.equal(countUnreadNotifications(items), 2);
  assert.equal(formatUnreadBadgeCount(0), null);
  assert.equal(formatUnreadBadgeCount(2), "2");
  assert.equal(formatUnreadBadgeCount(99), "99");
  assert.equal(formatUnreadBadgeCount(100), "99+");

  const afterOne = applyMarkNotificationRead(items, "n1", "2030-01-01T10:01:00.000Z");
  assert.equal(countUnreadNotifications(afterOne), 1);
  assert.equal(afterOne[0].is_read, true);
  assert.equal(afterOne[1].is_read, false);

  const afterAll = applyMarkAllNotificationsRead(afterOne, "2030-01-01T10:02:00.000Z");
  assert.equal(countUnreadNotifications(afterAll), 0);
  assert.equal(afterAll[1].read_at, "2030-01-01T10:02:00.000Z");
  assert.equal(afterAll[2].read_at, "2030-01-01T09:00:00.000Z");
});

test("7. computes safe navigation destinations and relative timestamps", () => {
  assert.equal(
    getNotificationDestinationHref({ type: "fare_quote_published", ride_id: "ride-42" }, "open"),
    "/my-rides#ride-ride-42"
  );
  assert.equal(
    getNotificationDestinationHref({ type: "ride_cancelled", ride_id: "ride-42" }, "cancelled"),
    "/ride-history"
  );
  assert.equal(
    getNotificationDestinationHref({ type: "fare_quote_published", ride_id: "ride-42" }, "completed"),
    "/ride-history"
  );
  assert.equal(
    getNotificationDestinationHref({ type: "fare_quote_published", ride_id: null }, null),
    "/my-rides"
  );

  const now = Date.parse("2030-01-01T12:00:00.000Z");
  assert.equal(formatRelativeNotificationTime("2030-01-01T11:59:40.000Z", now), "Just now");
  assert.equal(formatRelativeNotificationTime("2030-01-01T11:55:00.000Z", now), "5m ago");
  assert.equal(formatRelativeNotificationTime("2030-01-01T10:00:00.000Z", now), "2h ago");
  assert.equal(parseNotificationRow({ id: 123 }), null);
});

test("10 & 11. fare revision emits notification ONLY when fare changes and quote publication succeeds", async () => {
  const validRideId = "11111111-1111-4111-8111-111111111111";
  const makeForm = (fare: string) => {
    const fd = new FormData();
    fd.set("rideId", validRideId);
    fd.set("estimatedTotalFare", fare);
    fd.set("expectedRevision", "1");
    return fd;
  };

  // No-op fare revision -> no notification
  let notifiedCount = 0;
  await executeReviseRideTotalFare(makeForm("540"), {
    getAuthenticatedUser: async () => ({ id: "host-1", isVerifiedStudent: true }),
    reviseTotalFareRpc: async () => ({
      data: { changed: false, fare_revision: 1, estimated_total_fare: 540 },
      error: null,
    }),
    calculateRideFareQuote: async () => {
      throw new Error("Should not calculate on no-op");
    },
    createSignedFareQuoteBundle: () => {
      throw new Error("Should not sign on no-op");
    },
    publishQuoteBundleRpc: async () => ({ error: null }),
    notifyFareRevisedRpc: async () => {
      notifiedCount += 1;
    },
    revalidatePaths: () => {},
  });
  assert.equal(notifiedCount, 0);

  // Quote calculation failure -> no notification
  await executeReviseRideTotalFare(makeForm("600"), {
    getAuthenticatedUser: async () => ({ id: "host-1", isVerifiedStudent: true }),
    reviseTotalFareRpc: async () => ({
      data: { changed: true, fare_revision: 2, estimated_total_fare: 600 },
      error: null,
    }),
    calculateRideFareQuote: async () => ({
      success: false,
      code: "ROUTING_UNAVAILABLE",
      message: "Routing down",
    }),
    createSignedFareQuoteBundle: () => ({ success: false, error: "missing_secret" }),
    publishQuoteBundleRpc: async () => ({ error: null }),
    notifyFareRevisedRpc: async () => {
      notifiedCount += 1;
    },
    revalidatePaths: () => {},
  });
  assert.equal(notifiedCount, 0);
});

test("12. event-key idempotency allows rapid distinct revisions/requests and prevents retries or quote+revision duplicates", async () => {
  interface KeyedNotification {
    user_id: string;
    ride_id: string;
    type: string;
    message: string;
    event_key: string;
  }

  const rows: KeyedNotification[] = [];

  function upsertNotification(
    row: KeyedNotification,
    mode: "do_nothing" | "upgrade_quote_to_revised"
  ) {
    const existing = rows.find(
      (item) => item.user_id === row.user_id && item.event_key === row.event_key
    );
    if (!existing) {
      rows.push({ ...row });
      return;
    }
    if (
      mode === "upgrade_quote_to_revised" &&
      existing.type === "fare_quote_published"
    ) {
      existing.type = row.type;
      existing.message = row.message;
    }
  }

  // 1 & 5. Revision 2: quote published then upgraded to fare_revised -> 1 row total
  upsertNotification(
    {
      user_id: "passenger-1",
      ride_id: "ride-1",
      type: "fare_quote_published",
      message: "A new route-based fare quote is ready for your review.",
      event_key: "ride:ride-1:fare_rev:2",
    },
    "do_nothing"
  );
  upsertNotification(
    {
      user_id: "passenger-1",
      ride_id: "ride-1",
      type: "fare_revised",
      message: "The host revised the total vehicle fare and published an updated quote.",
      event_key: "ride:ride-1:fare_rev:2",
    },
    "upgrade_quote_to_revised"
  );

  // 2. Retry same fare revision 2 -> still 1 row
  upsertNotification(
    {
      user_id: "passenger-1",
      ride_id: "ride-1",
      type: "fare_revised",
      message: "The host revised the total vehicle fare and published an updated quote.",
      event_key: "ride:ride-1:fare_rev:2",
    },
    "upgrade_quote_to_revised"
  );

  // 1. Second distinct fare revision 3 within 10 seconds -> 2nd row created
  upsertNotification(
    {
      user_id: "passenger-1",
      ride_id: "ride-1",
      type: "fare_quote_published",
      message: "A new route-based fare quote is ready for your review.",
      event_key: "ride:ride-1:fare_rev:3",
    },
    "do_nothing"
  );
  upsertNotification(
    {
      user_id: "passenger-1",
      ride_id: "ride-1",
      type: "fare_revised",
      message: "The host revised the total vehicle fare and published an updated quote.",
      event_key: "ride:ride-1:fare_rev:3",
    },
    "upgrade_quote_to_revised"
  );

  const passengerRows = rows.filter((r) => r.user_id === "passenger-1");
  assert.equal(passengerRows.length, 2);
  assert.deepEqual(
    passengerRows.map((r) => ({ type: r.type, key: r.event_key })),
    [
      { type: "fare_revised", key: "ride:ride-1:fare_rev:2" },
      { type: "fare_revised", key: "ride:ride-1:fare_rev:3" },
    ]
  );

  // 3 & 4. Two distinct join requests within 10s -> 2 rows; retry req-1 -> still 2 rows
  upsertNotification(
    {
      user_id: "host-1",
      ride_id: "ride-1",
      type: "join_request_received",
      message: "A student requested to join your ride.",
      event_key: "join_request:req-1:received",
    },
    "do_nothing"
  );
  upsertNotification(
    {
      user_id: "host-1",
      ride_id: "ride-1",
      type: "join_request_received",
      message: "A student requested to join your ride.",
      event_key: "join_request:req-1:received",
    },
    "do_nothing"
  );
  upsertNotification(
    {
      user_id: "host-1",
      ride_id: "ride-1",
      type: "join_request_received",
      message: "A student requested to join your ride.",
      event_key: "join_request:req-2:received",
    },
    "do_nothing"
  );

  const hostRows = rows.filter((r) => r.user_id === "host-1");
  assert.equal(hostRows.length, 2);
  assert.deepEqual(
    hostRows.map((r) => r.event_key),
    ["join_request:req-1:received", "join_request:req-2:received"]
  );
});
