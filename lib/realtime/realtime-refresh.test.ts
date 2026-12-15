import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMyRidesRealtimeSubscriptions,
  buildRideHistoryRealtimeSubscriptions,
  createRealtimeRefreshController,
  isProtectedFareQuoteTable,
  serializeRealtimeSubscriptions,
  type RealtimeChannelLike,
  type RealtimeClientLike,
  type RealtimePostgresEvent,
} from "./realtime-refresh-controller.ts";

function createFakeRealtimeClient() {
  const createdChannels: string[] = [];
  const removedChannels: RealtimeChannelLike[] = [];
  const listeners: Array<{
    event: RealtimePostgresEvent;
    schema: string;
    table: string;
    filter?: string;
    callback: () => void;
  }> = [];
  let subscribeCallback: ((status: string, err?: Error) => void) | undefined;

  const channel: RealtimeChannelLike = {
    on(_type, filter, callback) {
      listeners.push({ ...filter, callback });
      return channel;
    },
    subscribe(callback) {
      subscribeCallback = callback;
      callback?.("SUBSCRIBED");
      return channel;
    },
  };

  const client: RealtimeClientLike = {
    channel(name) {
      createdChannels.push(name);
      return channel;
    },
    removeChannel(removed) {
      removedChannels.push(removed);
      return Promise.resolve("ok");
    },
  };

  return {
    client,
    channel,
    createdChannels,
    removedChannels,
    listeners,
    triggerAll() {
      for (const listener of listeners) {
        listener.callback();
      }
    },
    triggerStatus(status: string, err?: Error) {
      subscribeCallback?.(status, err);
    },
  };
}

test("sets up a single channel with multiple listeners and coalesces burst events into one refresh", async () => {
  const fake = createFakeRealtimeClient();
  let refreshCount = 0;

  const cleanup = createRealtimeRefreshController({
    client: fake.client,
    channelName: "routemates-my-rides-user-1",
    subscriptions: [
      { table: "rides", event: "UPDATE", filter: "id=eq.ride-1" },
      { table: "ride_join_requests", event: "*", filter: "ride_id=eq.ride-1" },
      { table: "ride_fare_consents", event: "*", filter: "ride_id=eq.ride-1" },
    ],
    debounceMs: 25,
    onRefresh: () => {
      refreshCount += 1;
    },
  });

  assert.deepEqual(fake.createdChannels, ["routemates-my-rides-user-1"]);
  assert.equal(fake.listeners.length, 3);

  // Fire multiple simultaneous events across tables
  fake.triggerAll();
  fake.triggerAll();
  assert.equal(refreshCount, 0);

  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(refreshCount, 1);

  cleanup();
  assert.equal(fake.removedChannels.length, 1);
  assert.equal(fake.removedChannels[0], fake.channel);
});

test("clears pending debounce timer and removes channel on unmount", async () => {
  const fake = createFakeRealtimeClient();
  let refreshCount = 0;

  const cleanup = createRealtimeRefreshController({
    client: fake.client,
    channelName: "routemates-find-rides-user-1",
    subscriptions: [{ table: "rides", event: "*" }],
    debounceMs: 30,
    onRefresh: () => {
      refreshCount += 1;
    },
  });

  fake.triggerAll();
  cleanup();

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(refreshCount, 0);
  assert.equal(fake.removedChannels.length, 1);
});

test("skips channel creation when subscription list is empty", () => {
  const fake = createFakeRealtimeClient();
  const cleanup = createRealtimeRefreshController({
    client: fake.client,
    channelName: "empty-channel",
    subscriptions: [],
    onRefresh: () => {},
  });

  assert.equal(fake.createdChannels.length, 0);
  cleanup();
  assert.equal(fake.removedChannels.length, 0);
});

test("rejects subscriptions to protected fare quote tables", () => {
  for (const protectedTable of [
    "ride_fare_quote_bundles",
    "ride_fare_quote_revisions",
    "ride_fare_quote_participants",
  ]) {
    assert.equal(isProtectedFareQuoteTable(protectedTable), true);
    const fake = createFakeRealtimeClient();
    assert.throws(
      () =>
        createRealtimeRefreshController({
          client: fake.client,
          channelName: "unsafe-channel",
          subscriptions: [{ table: protectedTable }],
          onRefresh: () => {},
        }),
      /not permitted/i
    );
    assert.equal(fake.createdChannels.length, 0);
  }
});

test("reports channel errors and timeouts to onStatusError", () => {
  const fake = createFakeRealtimeClient();
  const errors: string[] = [];

  const cleanup = createRealtimeRefreshController({
    client: fake.client,
    channelName: "error-channel",
    subscriptions: [{ table: "rides", event: "*" }],
    onRefresh: () => {},
    onStatusError: (status, err) => {
      errors.push(`${status}:${err?.message ?? ""}`);
    },
  });

  fake.triggerStatus("CHANNEL_ERROR", new Error("socket closed"));
  fake.triggerStatus("TIMED_OUT");
  assert.deepEqual(errors, ["CHANNEL_ERROR:socket closed", "TIMED_OUT:"]);
  cleanup();
});

test("serializeRealtimeSubscriptions is order-independent to prevent duplicate Strict Mode re-subscriptions", () => {
  const first = serializeRealtimeSubscriptions([
    { table: "rides", event: "UPDATE", filter: "id=eq.r2" },
    { table: "ride_members", event: "*", filter: "ride_id=eq.r1" },
  ]);
  const second = serializeRealtimeSubscriptions([
    { table: "ride_members", event: "*", filter: "ride_id=eq.r1" },
    { table: "rides", event: "UPDATE", filter: "id=eq.r2" },
  ]);

  assert.equal(first, second);
});

test("My Rides and Ride History subscriptions are strictly filtered and never subscribe globally or to protected tables", () => {
  const myRidesSubs = buildMyRidesRealtimeSubscriptions("user-1", [
    "ride-b",
    "ride-a",
    "ride-b",
    "",
  ]);

  assert.ok(myRidesSubs.length > 0);
  for (const sub of myRidesSubs) {
    assert.ok(
      sub.filter && sub.filter.length > 0,
      `Expected filter on ${sub.table}`
    );
    assert.equal(isProtectedFareQuoteTable(sub.table), false);
  }

  const notificationSub = myRidesSubs.find(
    (sub) => sub.table === "notifications"
  );
  assert.deepEqual(notificationSub, {
    table: "notifications",
    event: "INSERT",
    filter: "user_id=eq.user-1",
  });
  assert.equal(notificationSub?.filter?.includes("user-2"), false);

  const historySubs = buildRideHistoryRealtimeSubscriptions("user-1", [
    "ride-a",
    "ride-a",
  ]);
  assert.equal(historySubs.length, 3);
  for (const sub of historySubs) {
    assert.ok(sub.filter && sub.filter.length > 0);
    assert.equal(isProtectedFareQuoteTable(sub.table), false);
  }
});
