"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  IndianRupee,
  Play,
  Route,
  UserPlus,
  XCircle,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/lib/actions/notifications";
import {
  NOTIFICATIONS_UPDATED_EVENT,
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
  type NotificationIconKind,
  type NotificationRecord,
  type NotificationRideContext,
} from "@/lib/notifications/notification-utils";

const DROPDOWN_LIMIT = 12;

export function NotificationTypeIcon({
  kind,
  className = "h-4 w-4",
}: {
  kind: NotificationIconKind;
  className?: string;
}) {
  switch (kind) {
    case "join_request":
      return <UserPlus aria-hidden="true" className={className} />;
    case "approved":
      return <CheckCircle2 aria-hidden="true" className={className} />;
    case "rejected":
      return <XCircle aria-hidden="true" className={className} />;
    case "detour":
      return <Route aria-hidden="true" className={className} />;
    case "fare":
      return <IndianRupee aria-hidden="true" className={className} />;
    case "started":
      return <Play aria-hidden="true" className={className} />;
    case "cancelled":
      return <Ban aria-hidden="true" className={className} />;
    default:
      return <Bell aria-hidden="true" className={className} />;
  }
}

export function NotificationBell({
  align = "right",
}: {
  align?: "left" | "right";
}) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let cleanupRealtime: (() => void) | null = null;

    async function loadInitialNotifications() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!active || !user) {
        setLoading(false);
        return;
      }

      setUserId(user.id);

      const [{ data, error: listError }, { count }] = await Promise.all([
        supabase
          .from("notifications")
          .select("id, user_id, ride_id, type, message, is_read, read_at, created_at")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(DROPDOWN_LIMIT),
        supabase
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .eq("is_read", false),
      ]);

      if (!active) {
        return;
      }

      if (listError) {
        setError("Couldn't load notifications.");
        setLoading(false);
      } else {
        const parsed = (data ?? [])
          .map(parseNotificationRow)
          .filter((item): item is NotificationRecord => item !== null);
        const rideIds = [
          ...new Set(
            parsed.map((n) => n.ride_id).filter((id): id is string => Boolean(id))
          ),
        ];

        const ridesById = new Map<string, NotificationRideContext>();
        if (rideIds.length > 0) {
          const { data: ridesData } = await supabase
            .from("rides")
            .select("id, pickup_location, destination, departure_time, status")
            .in("id", rideIds);
          for (const ride of ridesData ?? []) {
            ridesById.set(ride.id, ride);
          }
        }

        if (!active) {
          return;
        }

        setNotifications(
          parsed.map((item) => ({
            ...item,
            ride: item.ride_id ? ridesById.get(item.ride_id) ?? null : null,
          }))
        );
        setUnreadCount(
          typeof count === "number" ? count : countUnreadNotifications(parsed)
        );
        setLoading(false);
      }

      if (!active) {
        return;
      }

      cleanupRealtime?.();
      cleanupRealtime = createNotificationRealtimeController({
        client: supabase,
        userId: user.id,
        onInsert: (incoming) => {
          setNotifications((prev) => prependRealtimeNotification(prev, incoming, DROPDOWN_LIMIT));
          if (!incoming.is_read) {
            setUnreadCount((prev) => prev + 1);
          }
          if (incoming.ride_id) {
            void supabase
              .from("rides")
              .select("id, pickup_location, destination, departure_time, status")
              .eq("id", incoming.ride_id)
              .maybeSingle()
              .then(({ data: rideData }) => {
                if (!active || !rideData) {
                  return;
                }
                setNotifications((prev) =>
                  prev.map((item) =>
                    item.id === incoming.id ? { ...item, ride: rideData } : item
                  )
                );
              });
          }
        },
        onUpdate: (updated) => {
          setNotifications((prev) => {
            const existing = prev.find((item) => item.id === updated.id);
            if (existing && !existing.is_read && updated.is_read) {
              setUnreadCount((c) => Math.max(0, c - 1));
            }
            return prev.map((item) =>
              item.id === updated.id ? { ...item, ...updated } : item
            );
          });
        },
        onStatusError: (status, err) => {
          console.warn("Notification Realtime error:", {
            status,
            message: err?.message ?? null,
          });
        },
      });
    }

    void loadInitialNotifications();

    const {
      data: { subscription: authSubscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        cleanupRealtime?.();
        cleanupRealtime = null;
        setUserId(null);
        setNotifications([]);
        setUnreadCount(0);
        setOpen(false);
      }
    });

    const handleSyncEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ unreadCount?: number }>).detail;
      if (typeof detail?.unreadCount === "number") {
        setUnreadCount(detail.unreadCount);
      }
      void loadInitialNotifications();
    };
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, handleSyncEvent);

    return () => {
      active = false;
      cleanupRealtime?.();
      authSubscription.unsubscribe();
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, handleSyncEvent);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (!loading && !userId) {
    return null;
  }

  const badgeText = formatUnreadBadgeCount(unreadCount);

  async function handleMarkRead(notification: NotificationRecord) {
    if (notification.is_read || busyId === notification.id) {
      return;
    }

    const previousNotifications = notifications;
    const previousUnread = unreadCount;
    setBusyId(notification.id);
    setNotifications((prev) => applyMarkNotificationRead(prev, notification.id));
    setUnreadCount((prev) => Math.max(0, prev - 1));

    const result = await markNotificationReadAction(notification.id);
    setBusyId(null);

    if (!result.success) {
      setNotifications(previousNotifications);
      setUnreadCount(previousUnread);
      setError(result.error ?? "Couldn't mark notification as read.");
      return;
    }

    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_UPDATED_EVENT));
  }

  async function handleMarkAllRead() {
    if (unreadCount === 0 || markingAll) {
      return;
    }

    const previousNotifications = notifications;
    const previousUnread = unreadCount;
    setMarkingAll(true);
    setNotifications((prev) => applyMarkAllNotificationsRead(prev));
    setUnreadCount(0);

    const result = await markAllNotificationsReadAction();
    setMarkingAll(false);

    if (!result.success) {
      setNotifications(previousNotifications);
      setUnreadCount(previousUnread);
      setError(result.error ?? "Couldn't mark all notifications as read.");
      return;
    }

    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_UPDATED_EVENT));
  }

  function handleNavigate(notification: NotificationRecord) {
    if (!notification.is_read) {
      void handleMarkRead(notification);
    }
    setOpen(false);
    router.push(
      getNotificationDestinationHref(notification, notification.ride?.status)
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        aria-expanded={open}
        aria-haspopup="menu"
        className="relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-[rgba(120,170,255,0.2)] bg-[rgba(18,39,75,0.78)] text-[#F8FAFC] shadow-[0_2px_8px_rgba(2,6,23,0.3)] transition duration-150 hover:border-[#60A5FA]/45 hover:bg-[rgba(26,53,94,0.88)] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]"
      >
        <Bell aria-hidden="true" className="h-4 w-4" />
        {badgeText && (
          <span className="absolute -right-1.5 -top-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white ring-2 ring-[#08142B]">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Recent notifications"
          className={`fixed left-3 right-3 top-16 z-50 w-[calc(100vw-1.5rem)] max-w-full overflow-hidden rounded-2xl border border-[rgba(120,170,255,0.22)] bg-[rgba(10,24,52,0.96)] text-[#F8FAFC] shadow-[0_20px_48px_-12px_rgba(2,6,23,0.75)] backdrop-blur-xl sm:absolute sm:left-auto sm:right-auto sm:top-11 sm:w-96 sm:max-w-[calc(100vw-2rem)] ${
            align === "left" ? "sm:left-0" : "sm:right-0"
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[rgba(120,170,255,0.16)] bg-[rgba(18,39,75,0.85)] px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Notifications
              </h2>
              <p className="text-[11px] text-[#A9BAD3]">
                {unreadCount > 0
                  ? `${unreadCount} unread update${unreadCount === 1 ? "" : "s"}`
                  : "You are all caught up"}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#60A5FA] transition hover:bg-[#2563EB]/20 disabled:opacity-50"
              >
                <CheckCheck aria-hidden="true" className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {error && (
            <p className="border-b border-red-400/20 bg-red-500/15 px-4 py-2 text-xs text-red-200">
              {error}
            </p>
          )}

          <div className="max-h-[min(24rem,calc(100dvh-11rem))] divide-y divide-[rgba(120,170,255,0.12)] overflow-y-auto sm:max-h-96">
            {loading ? (
              <div className="px-4 py-6 text-center text-xs text-[#A9BAD3]">
                Loading notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell
                  aria-hidden="true"
                  className="mx-auto h-6 w-6 text-[#7C93B6]"
                />
                <p className="mt-2 text-sm font-medium text-[#F8FAFC]">
                  No notifications yet
                </p>
                <p className="mt-1 text-xs text-[#A9BAD3]">
                  Join requests, detour updates, fare quotes, and ride status
                  alerts will appear here.
                </p>
              </div>
            ) : (
              notifications.map((notification) => {
                const meta = getNotificationMeta(notification.type);
                const toneClasses =
                  meta.tone === "success"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : meta.tone === "danger"
                      ? "bg-red-500/20 text-red-300"
                      : meta.tone === "warning"
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-[#2563EB]/25 text-[#60A5FA]";

                return (
                  <div
                    key={notification.id}
                    className={`flex items-start gap-3 px-4 py-3 transition hover:bg-white/[0.04] ${
                      notification.is_read ? "bg-transparent" : "bg-[#2563EB]/16"
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${toneClasses}`}
                    >
                      <NotificationTypeIcon kind={meta.icon} />
                    </span>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => handleNavigate(notification)}
                        className="block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#F8FAFC]">
                            {meta.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-[#A9BAD3]">
                            {formatRelativeNotificationTime(
                              notification.created_at
                            )}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#CBD5E1]">
                          {notification.message}
                        </p>
                        {notification.ride && (
                          <p className="mt-1 truncate text-[11px] font-medium text-[#94A3B8]">
                            {notification.ride.pickup_location} →{" "}
                            {notification.ride.destination}
                          </p>
                        )}
                      </button>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 pt-1">
                      {!notification.is_read && (
                        <>
                          <span
                            aria-label="Unread"
                            className="h-2 w-2 rounded-full bg-[#60A5FA]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleMarkRead(notification)}
                            disabled={busyId === notification.id}
                            aria-label="Mark notification as read"
                            title="Mark as read"
                            className="rounded-lg p-1 text-[#A9BAD3] transition hover:bg-white/10 hover:text-white disabled:opacity-50"
                          >
                            <Check aria-hidden="true" className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="border-t border-[rgba(120,170,255,0.16)] bg-[rgba(18,39,75,0.85)] px-4 py-2.5 text-center">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-[#60A5FA] hover:underline"
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
