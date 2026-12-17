import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, Car, History, MapPin, Users } from "lucide-react";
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
import { LocalDepartureTime } from "@/app/find-rides/local-departure-time";
import {
  formatSupabaseError,
  parseFareQuoteView,
  type FareQuoteView,
} from "@/lib/fare/quote-view";
import { CancelRideButton } from "./cancel-ride-button";
import { MyRidesRealtimeSync } from "./my-rides-realtime-sync";
import {
  FareConsentPanel,
  type HostDetourReviewItem,
} from "./fare-consent-panel";
import { JoinRequestManager } from "./join-request-manager";
import { partitionUserRides } from "@/lib/rides/lifecycle";
import { previewRideDetour } from "@/lib/routing/ride-fare-service";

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

type DisplayRide = RideSummary & {
  activeMemberCount: number;
  fareQuote: FareQuoteView | null;
  fareQuoteLoadError: boolean;
  expectedFareRevision: number | null;
  detourReviews: HostDetourReviewItem[];
};

type HostJoinRequest = {
  id: string;
  status: string;
  studentName: string;
  pickupLocation: string;
  destination: string;
  departureTime: string;
  dropoffLocation: string | null;
  estimatedIndividualFare: number | null;
};

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function RequestLoadError() {
  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader eyebrow="RouteMates · Trips" title="My Rides" />
          <Alert tone="danger" role="alert" className="mt-6">
            We couldn&apos;t load your join requests. Please refresh to try
            again.
          </Alert>
        </div>
      </main>
    </>
  );
}

function getRideStatusTone(status: string) {
  if (status === "cancelled" || status === "canceled") {
    return "danger" as const;
  }
  if (status === "ready_to_depart" || status === "started") {
    return "success" as const;
  }
  return "info" as const;
}

function RideSection({
  title,
  rides,
  isHosted,
}: {
  title: string;
  rides: DisplayRide[];
  isHosted: boolean;
}) {
  return (
    <section className="mt-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-white sm:text-xl">{title}</h2>
        <StatusBadge tone="neutral">{rides.length}</StatusBadge>
      </div>
      {rides.length === 0 ? (
        <EmptyState
          icon={<Car aria-hidden="true" className="h-5 w-5" />}
          title="No rides to show"
          description={
            isHosted
              ? "Rides you host will appear here so you can manage requests, detours, and fares."
              : "Rides you join will appear here with your route-based fare breakdown."
          }
        />
      ) : (
        <div className="grid gap-5">
          {rides.map((ride) => {
            const isCancelled =
              ride.status === "cancelled" || ride.status === "canceled";
            const statusLabel = isCancelled
              ? "Cancelled"
              : ride.status.replace(/_/g, " ");

            return (
              <Card key={ride.id} className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] pb-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                    <CalendarClock aria-hidden="true" className="h-4 w-4" />
                    <span className="font-medium text-[#172033]">
                      <LocalDepartureTime value={ride.departure_time} />
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="neutral">
                      <Users aria-hidden="true" className="h-3.5 w-3.5" />
                      {ride.activeMemberCount}/{ride.capacity} members
                    </StatusBadge>
                    <StatusBadge
                      tone={getRideStatusTone(ride.status)}
                      className="capitalize"
                    >
                      {statusLabel}
                    </StatusBadge>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] p-4 sm:grid-cols-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                      <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-[#2563EB]" />
                      Pickup
                    </p>
                    <p className="mt-1 font-semibold text-[#101B35]">
                      {ride.pickup_location}
                    </p>
                  </div>
                  <div>
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                      <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-[#101B35]" />
                      Destination
                    </p>
                    <p className="mt-1 font-semibold text-[#101B35]">
                      {ride.destination}
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-[#E5EAF2] bg-white p-3.5">
                    <p className="text-xs text-[#64748B]">Vehicle</p>
                    <p className="mt-1 text-sm font-semibold capitalize text-[#101B35]">
                      {ride.vehicle_type}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E5EAF2] bg-white p-3.5">
                    <p className="text-xs text-[#64748B]">Estimated total fare</p>
                    <p className="mt-1 text-sm font-semibold text-[#101B35]">
                      {currencyFormatter.format(ride.estimated_total_fare)}
                    </p>
                  </div>
                  {isHosted && (
                    <div className="rounded-xl border border-[#E5EAF2] bg-white p-3.5">
                      <p className="text-xs text-[#64748B]">
                        Host&apos;s individual estimate
                      </p>
                      <p className="mt-1 text-sm font-semibold text-[#101B35]">
                        {currencyFormatter.format(
                          ride.estimated_individual_fare
                        )}
                      </p>
                    </div>
                  )}
                </div>

                <FareConsentPanel
                  rideId={ride.id}
                  rideStatus={ride.status}
                  isHosted={isHosted}
                  estimatedTotalFare={ride.estimated_total_fare}
                  expectedFareRevision={ride.expectedFareRevision}
                  quote={ride.fareQuote}
                  quoteLoadError={ride.fareQuoteLoadError}
                  detourReviews={ride.detourReviews}
                />

                {isHosted && (
                  <CancelRideButton
                    rideId={ride.id}
                    canCancel={["open", "ready_to_depart"].includes(ride.status)}
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}

async function MyRidesContent() {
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

  const { data: rides, error: ridesError } = await supabase
    .from("rides")
    .select(
      "id, pickup_location, destination, departure_time, vehicle_type, capacity, estimated_total_fare, estimated_individual_fare, status"
    )
    .eq("host_id", user.id);

  if (ridesError) {
    console.error("Failed to load hosted rides:", {
      code: ridesError.code,
      message: ridesError.message,
      details: ridesError.details,
    });
    return <RequestLoadError />;
  }

  const hostedRides: RideSummary[] = rides ?? [];
  const { data: memberships, error: membershipsError } = await supabase
    .from("ride_members")
    .select("ride_id")
    .eq("student_id", user.id)
    .eq("membership_status", "active");

  if (membershipsError) {
    console.error("Failed to load joined rides:", {
      code: membershipsError.code,
      message: membershipsError.message,
      details: membershipsError.details,
    });
    return <RequestLoadError />;
  }

  const joinedRideIds = [
    ...new Set((memberships ?? []).map((membership) => membership.ride_id)),
  ];
  let joinedRides: RideSummary[] = [];

  if (joinedRideIds.length > 0) {
    const { data: joinedRideData, error: joinedRidesError } = await supabase
      .from("rides")
      .select(
        "id, pickup_location, destination, departure_time, vehicle_type, capacity, estimated_total_fare, estimated_individual_fare, status"
      )
      .in("id", joinedRideIds)
      .neq("host_id", user.id);

    if (joinedRidesError) {
      console.error("Failed to load joined ride details:", {
        code: joinedRidesError.code,
        message: joinedRidesError.message,
        details: joinedRidesError.details,
      });
      return <RequestLoadError />;
    }

    joinedRides = joinedRideData ?? [];
  }

  const rideSections = partitionUserRides(hostedRides, joinedRides);
  const activeHostedRides = rideSections.hosted.active;
  const activeJoinedRides = rideSections.joined.active;
  const allRides = [...activeHostedRides, ...activeJoinedRides];
  const fareQuotes = await Promise.all(
    allRides.map(async (ride) => {
      const { data, error } = await supabase.rpc("get_ride_fare_quote", {
        p_ride_id: ride.id,
      });

      if (error) {
        console.error("Failed to load ride fare quote:", {
          rideId: ride.id,
          ...formatSupabaseError(error),
        });
        return [ride.id, { quote: null, loadError: true }] as const;
      }

      const parsedQuote = parseFareQuoteView(data);
      if (data !== null && parsedQuote === null) {
        console.error("Failed to parse ride fare quote:", {
          rideId: ride.id,
        });
        return [ride.id, { quote: null, loadError: true }] as const;
      }

      return [ride.id, { quote: parsedQuote, loadError: false }] as const;
    })
  );
  const fareQuotesByRideId = new Map<
    string,
    { quote: FareQuoteView | null; loadError: boolean }
  >(fareQuotes);
  const memberCounts = new Map<string, number>();

  if (allRides.length > 0) {
    const { data: activeMembers, error: membersError } = await supabase
      .from("ride_members")
      .select("ride_id")
      .eq("membership_status", "active")
      .in(
        "ride_id",
        allRides.map((ride) => ride.id)
      );

    if (membersError) {
      console.error("Failed to count active ride members:", {
        code: membersError.code,
        message: membersError.message,
        details: membersError.details,
      });
      return <RequestLoadError />;
    }

    for (const member of activeMembers ?? []) {
      memberCounts.set(
        member.ride_id,
        (memberCounts.get(member.ride_id) ?? 0) + 1
      );
    }
  }

  let pendingRequests: {
    id: string;
    ride_id: string;
    student_id: string;
    status: string;
    dropoff_location: string | null;
    estimated_individual_fare: number | null;
  }[] = [];

  if (activeHostedRides.length > 0) {
    const { data: joinRequests, error: requestsError } = await supabase
      .from("ride_join_requests")
      .select(
        "id, ride_id, student_id, status, dropoff_location, estimated_individual_fare"
      )
      .in(
        "ride_id",
        activeHostedRides.map((ride) => ride.id)
      )
      .eq("status", "pending");

    if (requestsError) {
      console.error("Failed to load hosted ride join requests:", {
        code: requestsError.code,
        message: requestsError.message,
        details: requestsError.details,
      });
      return <RequestLoadError />;
    }

    pendingRequests = joinRequests ?? [];
  }

  const requestRows: HostJoinRequest[] = [];
  if (pendingRequests.length > 0) {
    const studentIds = [
      ...new Set(pendingRequests.map((request) => request.student_id)),
    ];
    const { data: profiles, error: profilesError } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", studentIds);

    if (profilesError) {
      console.error("Failed to load join-request student names:", {
        code: profilesError.code,
        message: profilesError.message,
        details: profilesError.details,
      });
      return <RequestLoadError />;
    }

    const ridesById = new Map(
      activeHostedRides.map((ride) => [ride.id, ride] as const)
    );
    const namesByStudentId = new Map(
      (profiles ?? []).map((profile) => [profile.id, profile.full_name] as const)
    );

    for (const request of pendingRequests) {
      const ride = ridesById.get(request.ride_id);
      if (!ride) {
        continue;
      }

      requestRows.push({
        id: request.id,
        status: request.status,
        studentName:
          namesByStudentId.get(request.student_id) ?? "Name unavailable",
        pickupLocation: ride.pickup_location,
        destination: ride.destination,
        departureTime: ride.departure_time,
        dropoffLocation: request.dropoff_location,
        estimatedIndividualFare: request.estimated_individual_fare,
      });
    }
  }

  const hostedRevisionByRideId = new Map<string, number>();
  const hostedRidesNeedingRevision = activeHostedRides.filter(
    (ride) => ["open", "ready_to_depart"].includes(ride.status)
  );
  await Promise.all(
    hostedRidesNeedingRevision.map(async (ride) => {
      const existingQuoteRevision = fareQuotesByRideId.get(ride.id)?.quote?.fareRevision;
      if (typeof existingQuoteRevision === "number") {
        hostedRevisionByRideId.set(ride.id, existingQuoteRevision);
        return;
      }
      const { data: snapshot } = await supabase.rpc(
        "get_ride_fare_input_snapshot",
        { p_ride_id: ride.id }
      );
      if (
        snapshot &&
        typeof snapshot === "object" &&
        "fare_revision" in snapshot &&
        typeof snapshot.fare_revision === "number"
      ) {
        hostedRevisionByRideId.set(ride.id, snapshot.fare_revision);
      }
    })
  );

  const detourReviewsByRideId = new Map<string, HostDetourReviewItem[]>();
  const hostedRidesNeedingDetourCheck = activeHostedRides.filter(
    (ride) =>
      ["open", "ready_to_depart"].includes(ride.status) &&
      fareQuotesByRideId.get(ride.id)?.quote?.status !== "current"
  );

  if (hostedRidesNeedingDetourCheck.length > 0) {
    const rideIdsToCheck = hostedRidesNeedingDetourCheck.map((ride) => ride.id);
    const { data: approvedRequests } = await supabase
      .from("ride_join_requests")
      .select(
        "ride_id, student_id, dropoff_location, dropoff_place_id, estimated_individual_fare"
      )
      .in("ride_id", rideIdsToCheck)
      .eq("status", "approved");

    if (approvedRequests && approvedRequests.length > 0) {
      const detourStudentIds = [
        ...new Set(approvedRequests.map((request) => request.student_id)),
      ];
      const { data: detourProfiles } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", detourStudentIds);
      const detourNames = new Map(
        (detourProfiles ?? []).map((p) => [p.id, p.full_name] as const)
      );

      const { data: persistedReviews } = await supabase
        .from("ride_detour_reviews")
        .select(
          "ride_id, student_id, route_revision, dropoff_location, dropoff_place_id, host_decision"
        )
        .in("ride_id", rideIdsToCheck);

      await Promise.all(
        approvedRequests.map(async (request) => {
          if (!request.dropoff_location?.trim()) {
            return;
          }
          const estimatePaise =
            typeof request.estimated_individual_fare === "number"
              ? Math.round(request.estimated_individual_fare * 100)
              : 0;
          const preview = await previewRideDetour({
            rideId: request.ride_id,
            passengerId: request.student_id,
            dropoffAddress: request.dropoff_location,
            dropoffPlaceId: request.dropoff_place_id ?? null,
            bikeTaxiEstimatePaise: estimatePaise,
            mode: "host",
          });

          if (!preview.success) {
            if (
              preview.code === "DETOUR_SAFETY_LIMIT_EXCEEDED" &&
              preview.detourMetrics
            ) {
              const list = detourReviewsByRideId.get(request.ride_id) ?? [];
              list.push({
                studentId: request.student_id,
                studentName:
                  detourNames.get(request.student_id) ?? "Passenger",
                dropoffLocation: request.dropoff_location,
                classification: "safety_limit_exceeded",
                baselineDistanceMeters:
                  preview.detourMetrics.baselineDistanceMeters,
                proposedDistanceMeters:
                  preview.detourMetrics.proposedDistanceMeters,
                additionalDistanceMeters:
                  preview.detourMetrics.additionalDistanceMeters,
                baselineDurationSeconds:
                  preview.detourMetrics.baselineDurationSeconds,
                proposedDurationSeconds:
                  preview.detourMetrics.proposedDurationSeconds,
                additionalDurationSeconds:
                  preview.detourMetrics.additionalDurationSeconds,
                estimatedSharedFarePaise: 0,
                individualEstimatePaise: estimatePaise,
                hostDecision: "pending",
                safetyReason: preview.message,
              });
              detourReviewsByRideId.set(request.ride_id, list);
            }
            return;
          }
          if (preview.comparison.classification === "along_the_way") {
            return;
          }

          const currentRevision = hostedRevisionByRideId.get(request.ride_id);
          const existingReview = (persistedReviews ?? []).find(
            (review) =>
              review.ride_id === request.ride_id &&
              review.student_id === request.student_id &&
              (currentRevision === undefined ||
                review.route_revision === currentRevision) &&
              review.dropoff_location === request.dropoff_location &&
              (review.dropoff_place_id ?? null) ===
                (request.dropoff_place_id ?? null)
          );
          const hostDecision =
            existingReview?.host_decision === "approved" ||
            existingReview?.host_decision === "rejected"
              ? existingReview.host_decision
              : "pending";

          if (hostDecision === "approved") {
            return;
          }

          const list = detourReviewsByRideId.get(request.ride_id) ?? [];
          list.push({
            studentId: request.student_id,
            studentName:
              detourNames.get(request.student_id) ?? "Passenger",
            dropoffLocation: request.dropoff_location,
            classification: preview.comparison.classification,
            baselineDistanceMeters: preview.comparison.baselineDistanceMeters,
            proposedDistanceMeters: preview.comparison.proposedDistanceMeters,
            additionalDistanceMeters:
              preview.comparison.additionalDistanceMeters,
            baselineDurationSeconds: preview.comparison.baselineDurationSeconds,
            proposedDurationSeconds: preview.comparison.proposedDurationSeconds,
            additionalDurationSeconds:
              preview.comparison.additionalDurationSeconds,
            estimatedSharedFarePaise:
              preview.comparison.participantFare.sharedFarePaise,
            individualEstimatePaise:
              preview.comparison.participantFare.bikeTaxiEstimatePaise,
            hostDecision,
            safetyReason: preview.comparison.safetyEvaluation.reason,
          });
          detourReviewsByRideId.set(request.ride_id, list);
        })
      );
    }
  }

  const addActiveMemberCount = (ride: RideSummary): DisplayRide => {
    const fareQuoteResult = fareQuotesByRideId.get(ride.id);
    return {
      ...ride,
      activeMemberCount: memberCounts.get(ride.id) ?? 0,
      fareQuote: fareQuoteResult?.quote ?? null,
      fareQuoteLoadError: fareQuoteResult?.loadError ?? false,
      expectedFareRevision:
        hostedRevisionByRideId.get(ride.id) ??
        fareQuoteResult?.quote?.fareRevision ??
        null,
      detourReviews: detourReviewsByRideId.get(ride.id) ?? [],
    };
  };

  return (
    <>
      <MyRidesRealtimeSync
        userId={user.id}
        rideIds={allRides.map((ride) => ride.id)}
      />
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader
            eyebrow="RouteMates · Trips"
            title="My Rides"
            description="Manage upcoming hosted and joined rides, approve detours and join requests, and review route-based fare quotes."
            actions={
              <Link href="/ride-history" className={ui.buttonSecondary}>
                <History aria-hidden="true" className="h-4 w-4 text-[#64748B]" />
                View Ride History
              </Link>
            }
          />

          <RideSection
            title="Hosted Rides"
            rides={activeHostedRides.map(addActiveMemberCount)}
            isHosted
          />
          <RideSection
            title="Joined Rides"
            rides={activeJoinedRides.map(addActiveMemberCount)}
            isHosted={false}
          />
          <JoinRequestManager requests={requestRows} />
        </div>
      </main>
    </>
  );
}

export default function MyRidesPage() {
  return (
    <Suspense
      fallback={
        <LoadingIndicator message="Loading your rides and fare breakdowns..." />
      }
    >
      <MyRidesContent />
    </Suspense>
  );
}
