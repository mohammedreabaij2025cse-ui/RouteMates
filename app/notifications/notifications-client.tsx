"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Bell, Check, CheckCheck } from "lucide-react";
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
  getNotificationDestinationHref,
  getNotificationMeta,
  prependRealtimeNotification,
  type NotificationRecord,
} from "@/lib/notifications/notification-utils";
import { NotificationTypeIcon } from "@/app/components/notification-bell";
import { Alert, Card, EmptyState, StatusBadge, ui } from "@/app/components/ui";

export function NotificationsClient({
  userId,
  initialNotifications,
  initialUnreadCount,
  page,
  hasNextPage,
}: {
  userId: string;
  initialNotifications: NotificationRecord[];
  initialUnreadCount: number;
  page: number;
  hasNextPage: boolean;
}) {
  const router = useRouter();
  const [notifications, setNotifications] =
    useState<NotificationRecord[]>(initialNotifications);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (page !== 1) {
      return;
    }

    const supabase = createClient();
    let active = true;

    const cleanup = createNotificationRealtimeController({
      client: supabase,
      userId,
      onInsert: (incoming) => {
        setNotifications((prev) => prependRealtimeNotification(prev, incoming, 20));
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
          const next = prev.map((item) =>
            item.id === updated.id ? { ...item, ...updated } : item
          );
          setUnreadCount(countUnreadNotifications(next));
          return next;
        });
      },
    });

    return () => {
      active = false;
      cleanup();
    };
  }, [page, userId]);

  async function handleMarkRead(notification: NotificationRecord) {
    if (notification.is_read || busyId === notification.id) {
      return;
    }

    const previous = notifications;
    const previousUnread = unreadCount;
    setError("");
    setBusyId(notification.id);
    setNotifications((prev) => applyMarkNotificationRead(prev, notification.id));
    setUnreadCount((prev) => Math.max(0, prev - 1));

    const result = await markNotificationReadAction(notification.id);
    setBusyId(null);

    if (!result.success) {
      setNotifications(previous);
      setUnreadCount(previousUnread);
      setError(result.error ?? "We couldn't update that notification.");
      return;
    }

    window.dispatchEvent(
      new CustomEvent(NOTIFICATIONS_UPDATED_EVENT, {
        detail: { unreadCount: Math.max(0, previousUnread - 1) },
      })
    );
  }

  async function handleMarkAllRead() {
    if (unreadCount === 0 || markingAll) {
      return;
    }

    const previous = notifications;
    const previousUnread = unreadCount;
    setError("");
    setMarkingAll(true);
    setNotifications((prev) => applyMarkAllNotificationsRead(prev));
    setUnreadCount(0);

    const result = await markAllNotificationsReadAction();
    setMarkingAll(false);

    if (!result.success) {
      setNotifications(previous);
      setUnreadCount(previousUnread);
      setError(result.error ?? "We couldn't mark all notifications as read.");
      return;
    }

    window.dispatchEvent(
      new CustomEvent(NOTIFICATIONS_UPDATED_EVENT, {
        detail: { unreadCount: 0 },
      })
    );
  }

  function handleOpenNotification(notification: NotificationRecord) {
    if (!notification.is_read) {
      void handleMarkRead(notification);
    }
    router.push(
      getNotificationDestinationHref(notification, notification.ride?.status)
    );
  }

  const unreadItems = notifications.filter((item) => !item.is_read);
  const readItems = notifications.filter((item) => item.is_read);

  function renderCard(notification: NotificationRecord) {
    const meta = getNotificationMeta(notification.type);
    return (
      <Card
        key={notification.id}
        className={`p-4 sm:p-5 transition ${
          notification.is_read
            ? "bg-white"
            : "border-blue-200 bg-[#EFF6FF]/45"
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                notification.is_read
                  ? "bg-slate-100 text-[#475569]"
                  : "bg-[#2563EB] text-white"
              }`}
            >
              <NotificationTypeIcon kind={meta.icon} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[#101B35]">
                  {meta.title}
                </h3>
                <StatusBadge tone={meta.tone}>
                  {notification.is_read ? "Read" : "Unread"}
                </StatusBadge>
                <span className="text-xs text-[#64748B]">
                  {formatRelativeNotificationTime(notification.created_at)}
                </span>
              </div>
              <p className="mt-1 text-sm text-[#172033]">
                {notification.message}
              </p>
              {notification.ride ? (
                <p className="mt-1.5 text-xs font-medium text-[#64748B]">
                  Ride: {notification.ride.pickup_location} →{" "}
                  {notification.ride.destination}
                </p>
              ) : notification.ride_id ? (
                <p className="mt-1.5 text-xs text-[#64748B]">
                  Ride details are no longer available.
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            {!notification.is_read && (
              <button
                type="button"
                onClick={() => void handleMarkRead(notification)}
                disabled={busyId === notification.id}
                className={ui.buttonSecondary}
              >
                <Check aria-hidden="true" className="h-3.5 w-3.5" />
                Mark read
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenNotification(notification)}
              className={ui.buttonPrimary}
            >
              Open
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#64748B]">
          {unreadCount > 0
            ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}`
            : "All notifications read"}
        </p>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            disabled={markingAll}
            className={ui.buttonSecondary}
          >
            <CheckCheck aria-hidden="true" className="h-4 w-4 text-[#2563EB]" />
            {markingAll ? "Marking all..." : "Mark all as read"}
          </button>
        )}
      </div>

      {error && (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      )}

      {notifications.length === 0 ? (
        <EmptyState
          icon={<Bell aria-hidden="true" className="h-5 w-5" />}
          title="No notifications yet"
          description="You will see live updates here for join requests, detour approvals, fare quotes, and ride status changes."
          action={
            <Link href="/find-rides" className={ui.buttonPrimary}>
              Browse Available Rides
            </Link>
          }
        />
      ) : (
        <>
          {unreadItems.length > 0 && (
            <section aria-label="Unread notifications" className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#2563EB]">
                Unread ({unreadItems.length})
              </h2>
              <div className="space-y-3">{unreadItems.map(renderCard)}</div>
            </section>
          )}

          {readItems.length > 0 && (
            <section aria-label="Earlier notifications" className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                Read ({readItems.length})
              </h2>
              <div className="space-y-3">{readItems.map(renderCard)}</div>
            </section>
          )}
        </>
      )}

      {(page > 1 || hasNextPage) && (
        <nav
          aria-label="Notification pagination"
          className="flex items-center justify-between border-t border-[#E5EAF2] pt-4"
        >
          {page > 1 ? (
            <Link
              href={`/notifications?page=${page - 1}`}
              className={ui.buttonSecondary}
            >
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs font-medium text-[#64748B]">Page {page}</span>
          {hasNextPage ? (
            <Link
              href={`/notifications?page=${page + 1}`}
              className={ui.buttonSecondary}
            >
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
