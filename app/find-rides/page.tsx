import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, Car, MapPin, PlusCircle, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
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
import { JoinRideButton } from "./join-ride-button";
import { FindRidesRealtimeSync } from "./find-rides-realtime-sync";
import { LocalDepartureTime } from "./local-departure-time";

const collegeEmailDomain = "@rajalakshmi.edu.in";

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function RideQueryError() {
  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader eyebrow="RouteMates · Discovery" title="Find a Ride" />
          <Alert tone="danger" role="alert" className="mt-6">
            We couldn&apos;t load available rides. Please refresh the page to
            try again.
          </Alert>
        </div>
      </main>
    </>
  );
}

async function FindRidesContent() {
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
    !user.email?.toLowerCase().endsWith(collegeEmailDomain)
  ) {
    redirect("/login?error=email_not_verified");
  }

  const now = new Date().toISOString();
  const { data: rides, error: ridesError } = await supabase
    .from("rides")
    .select(
      "id, pickup_location, destination, departure_time, vehicle_type, capacity, estimated_total_fare, estimated_individual_fare"
    )
    .in("status", ["open", "ready_to_depart"])
    .gt("join_deadline", now)
    .gt("departure_time", now)
    .neq("host_id", user.id)
    .order("departure_time", { ascending: true });

  if (ridesError) {
    console.error("Failed to load available rides:", ridesError);
    return <RideQueryError />;
  }

  const availableRides = rides ?? [];
  const memberCounts = new Map<string, number>();

  if (availableRides.length > 0) {
    const { data: members, error: membersError } = await supabase
      .from("ride_members")
      .select("ride_id")
      .eq("membership_status", "active")
      .in(
        "ride_id",
        availableRides.map((ride) => ride.id)
      );

    if (membersError) {
      console.error("Failed to load active ride members:", membersError);
      return <RideQueryError />;
    }

    for (const member of members ?? []) {
      memberCounts.set(
        member.ride_id,
        (memberCounts.get(member.ride_id) ?? 0) + 1
      );
    }
  }

  return (
    <>
      <FindRidesRealtimeSync userId={user.id} />
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader
            eyebrow="RouteMates · Discovery"
            title="Find a Ride"
            description="Compare upcoming pickup times and fares, preview your drop-off's route impact, and request to join a compatible ride."
            actions={
              <Link href="/host-ride" className={ui.buttonSecondary}>
                <PlusCircle aria-hidden="true" className="h-4 w-4 text-[#2563EB]" />
                Host a Ride
              </Link>
            }
          />

          {availableRides.length === 0 ? (
            <section className="mt-6">
              <EmptyState
                icon={<Car aria-hidden="true" className="h-5 w-5" />}
                title="No rides available right now"
                description="Check back later for rides with upcoming planned pickup times, or host your own ride."
                action={
                  <Link href="/host-ride" className={ui.buttonPrimary}>
                    Host a Ride
                  </Link>
                }
              />
            </section>
          ) : (
            <section
              aria-label="Available rides"
              className="mt-6 grid gap-5 md:grid-cols-2"
            >
              {availableRides.map((ride) => {
                const activeMemberCount = memberCounts.get(ride.id) ?? 0;
                const availableSeats = ride.capacity - activeMemberCount;
                const vehicleType =
                  ride.vehicle_type.charAt(0).toUpperCase() +
                  ride.vehicle_type.slice(1);

                return (
                  <Card key={ride.id} className="flex flex-col justify-between p-5 sm:p-6">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge tone={availableSeats > 0 ? "info" : "neutral"}>
                          <Users aria-hidden="true" className="h-3.5 w-3.5" />
                          {availableSeats > 0
                            ? `${availableSeats} seat${availableSeats === 1 ? "" : "s"} open`
                            : "Ride full"}
                        </StatusBadge>
                        <StatusBadge tone="neutral">
                          <Car aria-hidden="true" className="h-3.5 w-3.5" />
                          {vehicleType}
                        </StatusBadge>
                      </div>

                      <div className="mt-4 grid gap-3 rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] p-4 sm:grid-cols-2">
                        <div>
                          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                            <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-[#2563EB]" />
                            Pickup
                          </p>
                          <p className="mt-1 break-words text-sm font-semibold text-[#101B35]">
                            {ride.pickup_location}
                          </p>
                        </div>
                        <div>
                          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                            <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-[#101B35]" />
                            Destination
                          </p>
                          <p className="mt-1 break-words text-sm font-semibold text-[#101B35]">
                            {ride.destination}
                          </p>
                        </div>
                      </div>

                      <p className="mt-4 flex items-center gap-2 text-sm text-[#475569]">
                        <CalendarClock
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-[#64748B]"
                        />
                        <span>
                          <span className="text-[#64748B]">
                            Planned pickup:{" "}
                          </span>
                          <span className="font-medium text-[#172033]">
                            <LocalDepartureTime value={ride.departure_time} />
                          </span>
                        </span>
                      </p>

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-[#E5EAF2] bg-white p-3.5">
                          <p className="text-xs text-[#64748B]">
                            Estimated total fare
                          </p>
                          <p className="mt-1 text-base font-bold text-[#101B35]">
                            {currencyFormatter.format(ride.estimated_total_fare)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#E5EAF2] bg-white p-3.5">
                          <p className="text-xs text-[#64748B]">
                            Host&apos;s solo bike-taxi estimate
                          </p>
                          <p className="mt-1 text-base font-bold text-[#101B35]">
                            {currencyFormatter.format(
                              ride.estimated_individual_fare
                            )}
                          </p>
                        </div>
                      </div>
                    </div>

                    <JoinRideButton
                      rideId={ride.id}
                      unavailableReason={
                        availableSeats <= 0 ? "Ride full" : undefined
                      }
                    />
                  </Card>
                );
              })}
            </section>
          )}
        </div>
      </main>
    </>
  );
}

export default function FindRidesPage() {
  return (
    <Suspense
      fallback={<LoadingIndicator message="Finding available rides..." />}
    >
      <FindRidesContent />
    </Suspense>
  );
}
