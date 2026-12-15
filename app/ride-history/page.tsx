import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { ArrowLeft, History } from "lucide-react";
import { AuthenticatedNavigation } from "@/app/components/authenticated-navigation";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import {
  Alert,
  Card,
  EmptyState,
  PageHeader,
  StatusBadge,
  ui,
} from "@/app/components/ui";
import { LocalDepartureTime } from "@/app/find-rides/local-departure-time";
import { createClient } from "@/lib/supabase/server";
import {
  getRideHistoryStatusLabel,
  partitionUserRides,
} from "@/lib/rides/lifecycle";
import { RideHistoryRealtimeSync } from "./ride-history-realtime-sync";

type RideSummary = {
  id: string;
  pickup_location: string;
  destination: string;
  departure_time: string;
  vehicle_type: string;
  capacity: number;
  estimated_total_fare: number;
  estimated_individual_fare: number;
  status: string;
};

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function getHistoryStatusTone(statusLabel: string) {
  const normalized = statusLabel.toLowerCase();
  if (normalized.includes("cancel")) {
    return "danger" as const;
  }
  if (normalized.includes("complete") || normalized.includes("finish")) {
    return "success" as const;
  }
  return "neutral" as const;
}

function RideHistorySection({
  title,
  rides,
  isHosted,
}: {
  title: string;
  rides: RideSummary[];
  isHosted: boolean;
}) {
  return (
    <section className="mt-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-[#101B35] sm:text-xl">{title}</h2>
        <StatusBadge tone="neutral">{rides.length}</StatusBadge>
      </div>

      {rides.length === 0 ? (
        <EmptyState
          icon={<History aria-hidden="true" className="h-5 w-5" />}
          title="No rides to show"
          description="Completed, cancelled, and expired rides in this section will appear here."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rides.map((ride) => {
            const statusLabel = getRideHistoryStatusLabel(ride);

            return (
              <Card key={ride.id} className="p-5 sm:p-6">
                <div className="flex items-center justify-between gap-2 border-b border-[#E5EAF2] pb-3">
                  <span className="text-xs font-medium text-[#64748B]">
                    <LocalDepartureTime value={ride.departure_time} />
                  </span>
                  <StatusBadge
                    tone={getHistoryStatusTone(statusLabel)}
                    className="capitalize"
                  >
                    {statusLabel}
                  </StatusBadge>
                </div>

                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">Pickup</dt>
                    <dd className="mt-0.5 font-medium text-[#172033]">
                      {ride.pickup_location}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Destination
                    </dt>
                    <dd className="mt-0.5 font-medium text-[#172033]">
                      {ride.destination}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">Vehicle</dt>
                    <dd className="mt-0.5 capitalize text-[#172033]">
                      {ride.vehicle_type}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Vehicle capacity
                    </dt>
                    <dd className="mt-0.5 text-[#172033]">{ride.capacity}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[#64748B]">
                      Estimated total fare
                    </dt>
                    <dd className="mt-0.5 font-semibold text-[#101B35]">
                      {currencyFormatter.format(ride.estimated_total_fare)}
                    </dd>
                  </div>
                  {isHosted && (
                    <div>
                      <dt className="text-xs font-medium text-[#64748B]">
                        Host&apos;s individual estimate
                      </dt>
                      <dd className="mt-0.5 font-semibold text-[#101B35]">
                        {currencyFormatter.format(
                          ride.estimated_individual_fare
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RideHistoryError() {
  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-[#F7F9FC] pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader eyebrow="RouteMates · Archive" title="Ride History" />
          <Alert tone="danger" role="alert" className="mt-6">
            We couldn&apos;t load your ride history. Please refresh to try
            again.
          </Alert>
        </div>
      </main>
    </>
  );
}

async function RideHistoryContent() {
  await io();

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

  const rideFields =
    "id, pickup_location, destination, departure_time, vehicle_type, capacity, estimated_total_fare, estimated_individual_fare, status";
  const { data: hostedRidesData, error: hostedRidesError } = await supabase
    .from("rides")
    .select(rideFields)
    .eq("host_id", user.id);

  if (hostedRidesError) {
    console.error("Failed to load hosted ride history:", hostedRidesError);
    return <RideHistoryError />;
  }

  const hostedRides: RideSummary[] = hostedRidesData ?? [];
  const { data: memberships, error: membershipsError } = await supabase
    .from("ride_members")
    .select("ride_id")
    .eq("student_id", user.id);

  if (membershipsError) {
    console.error("Failed to load joined ride history:", membershipsError);
    return <RideHistoryError />;
  }

  const joinedRideIds = [
    ...new Set((memberships ?? []).map((membership) => membership.ride_id)),
  ];
  let joinedRides: RideSummary[] = [];

  if (joinedRideIds.length > 0) {
    const { data: joinedRideData, error: joinedRidesError } = await supabase
      .from("rides")
      .select(rideFields)
      .in("id", joinedRideIds)
      .neq("host_id", user.id);

    if (joinedRidesError) {
      console.error(
        "Failed to load joined ride history details:",
        joinedRidesError
      );
      return <RideHistoryError />;
    }

    joinedRides = joinedRideData ?? [];
  }

  const rideSections = partitionUserRides(hostedRides, joinedRides);

  return (
    <>
      <RideHistoryRealtimeSync
        userId={user.id}
        rideIds={[...hostedRides, ...joinedRides].map((ride) => ride.id)}
      />
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-[#F7F9FC] pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader
            eyebrow="RouteMates · Archive"
            title="Ride History"
            description="Review cancelled, completed, and expired rides from your past trips."
            actions={
              <Link href="/my-rides" className={ui.buttonSecondary}>
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                Back to My Rides
              </Link>
            }
          />

          <RideHistorySection
            title="Hosted Rides"
            rides={rideSections.hosted.history}
            isHosted
          />
          <RideHistorySection
            title="Joined Rides"
            rides={rideSections.joined.history}
            isHosted={false}
          />
        </div>
      </main>
    </>
  );
}

export default function RideHistoryPage() {
  return (
    <Suspense fallback={<LoadingIndicator message="Loading ride history..." />}>
      <RideHistoryContent />
    </Suspense>
  );
}
