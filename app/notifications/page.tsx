import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { AuthenticatedNavigation } from "@/app/components/authenticated-navigation";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, PageHeader, ui } from "@/app/components/ui";
import {
  parseNotificationRow,
  type NotificationRecord,
  type NotificationRideContext,
} from "@/lib/notifications/notification-utils";
import { NotificationsClient } from "./notifications-client";

const PAGE_SIZE = 20;

function NotificationsLoadError() {
  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader
            eyebrow="RouteMates · Updates"
            title="Notifications"
          />
          <Alert tone="danger" role="alert" className="mt-6">
            We couldn&apos;t load your notifications. Please refresh to try again.
          </Alert>
        </div>
      </main>
    </>
  );
}

async function NotificationsContent({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await io();

  const resolvedParams = await searchParams;
  const rawPage = Number(resolvedParams.page ?? "1");
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const offset = (page - 1) * PAGE_SIZE;

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login");
  }

  if (
    !user.email_confirmed_at ||
    !user.email?.toLowerCase().endsWith("@rajalakshmi.edu.in")
  ) {
    redirect("/login?error=email_not_verified");
  }

  const [{ data, error }, { count: unreadCount }] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, user_id, ride_id, type, message, is_read, read_at, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_read", false),
  ]);

  if (error) {
    console.error("Failed to load notifications page:", {
      code: error.code,
      message: error.message,
    });
    return <NotificationsLoadError />;
  }

  const rows = data ?? [];
  const hasNextPage = rows.length > PAGE_SIZE;
  const pageRows = rows
    .slice(0, PAGE_SIZE)
    .map(parseNotificationRow)
    .filter((item): item is NotificationRecord => item !== null);

  const rideIds = [
    ...new Set(
      pageRows.map((item) => item.ride_id).filter((id): id is string => Boolean(id))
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

  const enriched = pageRows.map((item) => ({
    ...item,
    ride: item.ride_id ? ridesById.get(item.ride_id) ?? null : null,
  }));

  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader
            eyebrow="RouteMates · Updates"
            title="Notifications"
            description="Track join requests, detour decisions, revised fare quotes, and ride status updates."
            actions={
              <Link href="/my-rides" className={ui.buttonSecondary}>
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                Back to My Rides
              </Link>
            }
          />

          <NotificationsClient
            key={page}
            userId={user.id}
            initialNotifications={enriched}
            initialUnreadCount={typeof unreadCount === "number" ? unreadCount : 0}
            page={page}
            hasNextPage={hasNextPage}
          />
        </div>
      </main>
    </>
  );
}

export default function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  return (
    <Suspense
      fallback={<LoadingIndicator message="Loading notifications..." />}
    >
      <NotificationsContent searchParams={searchParams} />
    </Suspense>
  );
}
