import type {
  RealtimeChannelLike,
  RealtimeClientLike,
} from "../realtime/realtime-refresh-controller.ts";

export const NOTIFICATIONS_UPDATED_EVENT = "routemates:notifications-updated";

export interface NotificationRideContext {
  id: string;
  pickup_location: string;
  destination: string;
  departure_time: string;
  status: string;
}

export interface NotificationRecord {
  id: string;
  user_id: string;
  ride_id: string | null;
  type: string;
  message: string;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
  ride?: NotificationRideContext | null;
}

export type NotificationIconKind =
  | "join_request"
  | "approved"
  | "rejected"
  | "detour"
  | "fare"
  | "started"
  | "cancelled"
  | "default";

export interface NotificationMeta {
  title: string;
  icon: NotificationIconKind;
  tone: "info" | "success" | "warning" | "danger" | "neutral";
}

export function formatUnreadBadgeCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) {
    return null;
  }
  if (count > 99) {
    return "99+";
  }
  return String(Math.floor(count));
}

export function formatRelativeNotificationTime(
  isoDate: string,
  nowMs = Date.now()
): string {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) {
    return "Just now";
  }

  const diffSeconds = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSeconds < 60) {
    return "Just now";
  }

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return `${diffDays}d ago`;
  }

  return new Date(timestamp).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

export function getNotificationMeta(type: string): NotificationMeta {
  switch (type) {
    case "join_request_received":
      return {
        title: "New join request",
        icon: "join_request",
        tone: "info",
      };
    case "join_request_approved":
      return {
        title: "Request approved",
        icon: "approved",
        tone: "success",
      };
    case "join_request_rejected":
      return {
        title: "Request declined",
        icon: "rejected",
        tone: "danger",
      };
    case "detour_approved":
      return {
        title: "Detour approved",
        icon: "detour",
        tone: "success",
      };
    case "detour_rejected":
      return {
        title: "Detour declined",
        icon: "detour",
        tone: "warning",
      };
    case "fare_quote_published":
      return {
        title: "Fare quote ready",
        icon: "fare",
        tone: "info",
      };
    case "fare_revised":
      return {
        title: "Total fare updated",
        icon: "fare",
        tone: "warning",
      };
    case "ride_started":
      return {
        title: "Ride started",
        icon: "started",
        tone: "success",
      };
    case "ride_cancelled":
      return {
        title: "Ride cancelled",
        icon: "cancelled",
        tone: "danger",
      };
    default:
      return {
        title: "Ride update",
        icon: "default",
        tone: "neutral",
      };
  }
}

export function getNotificationDestinationHref(
  notification: Pick<NotificationRecord, "type" | "ride_id">,
  rideStatus?: string | null
): string {
  const normalizedStatus = rideStatus?.toLowerCase() ?? "";
  if (
    notification.type === "ride_cancelled" ||
    normalizedStatus === "cancelled" ||
    normalizedStatus === "completed"
  ) {
    return "/ride-history";
  }

  if (notification.ride_id) {
    return `/my-rides#ride-${notification.ride_id}`;
  }

  return "/my-rides";
}

export function countUnreadNotifications(
  notifications: readonly Pick<NotificationRecord, "is_read">[]
): number {
  let unread = 0;
  for (const item of notifications) {
    if (!item.is_read) {
      unread += 1;
    }
  }
  return unread;
}

export function prependRealtimeNotification(
  current: readonly NotificationRecord[],
  incoming: NotificationRecord,
  limit = 20
): NotificationRecord[] {
  const existingIndex = current.findIndex((item) => item.id === incoming.id);
  if (existingIndex !== -1) {
    const updated = [...current];
    updated[existingIndex] = {
      ...updated[existingIndex],
      ...incoming,
    };
    return updated;
  }

  return [incoming, ...current].slice(0, limit);
}

export function applyMarkNotificationRead(
  current: readonly NotificationRecord[],
  notificationId: string,
  readAt = new Date().toISOString()
): NotificationRecord[] {
  return current.map((item) =>
    item.id === notificationId
      ? { ...item, is_read: true, read_at: item.read_at ?? readAt }
      : item
  );
}

export function applyMarkAllNotificationsRead(
  current: readonly NotificationRecord[],
  readAt = new Date().toISOString()
): NotificationRecord[] {
  return current.map((item) =>
    item.is_read ? item : { ...item, is_read: true, read_at: item.read_at ?? readAt }
  );
}

export function parseNotificationRow(row: unknown): NotificationRecord | null {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return null;
  }
  const record = row as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.user_id !== "string" ||
    typeof record.type !== "string" ||
    typeof record.message !== "string"
  ) {
    return null;
  }

  return {
    id: record.id,
    user_id: record.user_id,
    ride_id: typeof record.ride_id === "string" ? record.ride_id : null,
    type: record.type,
    message: record.message,
    is_read: record.is_read === true,
    read_at: typeof record.read_at === "string" ? record.read_at : null,
    created_at:
      typeof record.created_at === "string"
        ? record.created_at
        : new Date().toISOString(),
  };
}

export interface NotificationRealtimeChannelLike {
  on(
    type: "postgres_changes",
    filter: {
      event: "INSERT" | "UPDATE";
      schema: "public";
      table: "notifications";
      filter: string;
    },
    callback: (payload: { new: unknown }) => void
  ): NotificationRealtimeChannelLike;
  subscribe(
    callback?: (status: string, err?: Error) => void
  ): NotificationRealtimeChannelLike;
}

export interface NotificationRealtimeClientLike {
  channel(name: string): NotificationRealtimeChannelLike;
  removeChannel(channel: RealtimeChannelLike | NotificationRealtimeChannelLike): Promise<unknown> | unknown;
}

let nextNotificationChannelId = 0;

export function createNotificationRealtimeController(options: {
  client: NotificationRealtimeClientLike | RealtimeClientLike;
  userId: string;
  onInsert: (notification: NotificationRecord) => void;
  onUpdate?: (notification: NotificationRecord) => void;
  onStatusError?: (status: string, err?: Error) => void;
}): () => void {
  const userId = options.userId.trim();
  if (!userId) {
    return () => {};
  }

  let disposed = false;
  const seenEventKeys = new Set<string>();
  const instanceId = ++nextNotificationChannelId;
  const channelName = `routemates-notifications-${userId}-${instanceId}`;
  const filter = `user_id=eq.${userId}`;
  const client = options.client as NotificationRealtimeClientLike;

  const channel = client.channel(channelName);

  channel
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter,
      },
      (payload) => {
        if (disposed) {
          return;
        }
        const parsed = parseNotificationRow(payload?.new);
        if (!parsed || parsed.user_id !== userId) {
          return;
        }
        const eventKey = `insert:${parsed.id}`;
        if (seenEventKeys.has(eventKey)) {
          return;
        }
        seenEventKeys.add(eventKey);
        options.onInsert(parsed);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "notifications",
        filter,
      },
      (payload) => {
        if (disposed) {
          return;
        }
        const parsed = parseNotificationRow(payload?.new);
        if (!parsed || parsed.user_id !== userId) {
          return;
        }
        options.onUpdate?.(parsed);
      }
    )
    .subscribe((status, err) => {
      if (!disposed && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
        options.onStatusError?.(status, err);
      }
    });

  return () => {
    disposed = true;
    void client.removeChannel(channel);
  };
}
