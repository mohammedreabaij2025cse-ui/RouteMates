import { Suspense } from "react";
import { io } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  Car,
  Hash,
  History,
  Mail,
  MapPin,
  PlusCircle,
  Search,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { AuthenticatedNavigation } from "@/app/components/authenticated-navigation";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Card, StatusBadge, ui } from "@/app/components/ui";

const primaryActions = [
  {
    href: "/find-rides",
    title: "Find Rides",
    badge: "Passenger",
    description:
      "Discover upcoming shared rides from REC Main Gate and preview your drop-off's route impact.",
    cta: "Browse rides",
    icon: Search,
    featured: true,
  },
  {
    href: "/host-ride",
    title: "Host a Ride",
    badge: "Host",
    description:
      "Publish a ride from REC Main Gate and split the confirmed vehicle fare fairly by road segment.",
    cta: "Create a ride",
    icon: PlusCircle,
    featured: false,
  },
] as const;

const secondaryActions = [
  {
    href: "/my-rides",
    title: "My Rides",
    description:
      "Manage join requests, review detours, confirm fare quotes, and start your trip.",
    cta: "Manage rides",
    icon: Car,
  },
  {
    href: "/ride-history",
    title: "Ride History",
    description:
      "Review completed, cancelled, and expired rides from your past campus trips.",
    cta: "View history",
    icon: History,
  },
] as const;

async function DashboardContent() {
  await io();
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect("/login");
  }

  if (
    !user.email_confirmed_at ||
    !user.email?.toLowerCase().endsWith("@rajalakshmi.edu.in")
  ) {
    redirect("/login?error=email_not_verified");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, roll_number")
    .eq("id", user.id)
    .maybeSingle();

  const displayName = profile?.full_name ?? "Student";

  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {/* Welcome Hero */}
          <section
            aria-label="Welcome overview"
            className="overflow-hidden rounded-3xl border border-[#1E2E54] bg-[#101B35] p-6 text-white shadow-[0_12px_32px_-12px_rgba(16,27,53,0.35)] sm:p-8"
          >
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-300">
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                  RouteMates · Travel together. Save together.
                </span>
                <h1 className="mt-4 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  Welcome, {displayName}
                </h1>
                <p className="mt-2 text-sm leading-6 text-slate-300 sm:text-base">
                  Your verified campus ride-sharing hub for discovering rides,
                  hosting trips from REC Main Gate, and managing route-based
                  fares.
                </p>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:shrink-0">
                <Link
                  href="/find-rides"
                  className={`${ui.buttonPrimary} px-5`}
                >
                  <Search aria-hidden="true" className="h-4 w-4" />
                  Find a Ride
                </Link>
                <Link
                  href="/host-ride"
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition duration-150 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
                >
                  <PlusCircle aria-hidden="true" className="h-4 w-4" />
                  Host a Ride
                </Link>
              </div>
            </div>
          </section>

          {/* Student Profile Card */}
          <section aria-label="Student profile">
            <Card className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#101B35] to-[#1E3A70] text-white shadow-xs">
                    <UserCheck aria-hidden="true" className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#101B35]">
                      Student profile
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      Verified Rajalakshmi Engineering College account
                    </p>
                  </div>
                </div>
                <StatusBadge tone="success">
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                  Verified student
                </StatusBadge>
              </div>

              <dl className="mt-5 grid gap-4 border-t border-[#E5EAF2] pt-5 sm:grid-cols-3">
                <div className="rounded-xl border border-[#E5EAF2] bg-[#F7F9FC]/70 px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                    <Mail aria-hidden="true" className="h-3.5 w-3.5 text-[#2563EB]" />
                    College email
                  </dt>
                  <dd className="mt-1.5 break-all text-sm font-semibold text-[#172033]">
                    {user.email}
                  </dd>
                </div>

                <div className="rounded-xl border border-[#E5EAF2] bg-[#F7F9FC]/70 px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                    <Hash aria-hidden="true" className="h-3.5 w-3.5 text-[#2563EB]" />
                    Roll number
                  </dt>
                  <dd className="mt-1.5 text-sm font-semibold text-[#172033]">
                    {profile?.roll_number ?? "Profile pending"}
                  </dd>
                </div>

                <div className="rounded-xl border border-[#E5EAF2] bg-[#F7F9FC]/70 px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                    <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-[#2563EB]" />
                    Campus pickup hub
                  </dt>
                  <dd className="mt-1.5 text-sm font-semibold text-[#172033]">
                    REC Main Gate
                  </dd>
                </div>
              </dl>
            </Card>
          </section>

          {/* Primary Actions */}
          <section aria-label="Start a trip">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#64748B]">
                Start a trip
              </h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {primaryActions.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`group rounded-2xl border bg-white p-5 shadow-[0_1px_3px_rgba(16,27,53,0.04)] transition duration-150 hover:-translate-y-0.5 hover:border-[#2563EB]/50 hover:shadow-[0_10px_24px_-12px_rgba(37,99,235,0.22)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] sm:p-6 ${
                      item.featured
                        ? "border-[#2563EB]/25"
                        : "border-[#E5EAF2]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-10 w-10 items-center justify-center rounded-xl transition duration-150 ${
                            item.featured
                              ? "bg-[#2563EB] text-white shadow-xs"
                              : "bg-[#EFF6FF] text-[#2563EB]"
                          }`}
                        >
                          <Icon aria-hidden="true" className="h-5 w-5" />
                        </span>
                        <StatusBadge tone={item.featured ? "info" : "neutral"}>
                          {item.badge}
                        </StatusBadge>
                      </div>
                      <ArrowRight
                        aria-hidden="true"
                        className="h-4 w-4 text-[#94A3B8] transition duration-150 group-hover:translate-x-0.5 group-hover:text-[#2563EB]"
                      />
                    </div>

                    <h3 className="mt-4 text-lg font-semibold tracking-tight text-[#101B35] group-hover:text-[#2563EB]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-6 text-[#64748B]">
                      {item.description}
                    </p>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2563EB]">
                      {item.cta}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Ride Management & History */}
          <section aria-label="Manage your rides">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#64748B]">
              Manage your rides
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {secondaryActions.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="group flex items-start gap-4 rounded-2xl border border-[#E5EAF2] bg-white p-5 shadow-[0_1px_2px_rgba(16,27,53,0.03)] transition duration-150 hover:border-[#2563EB]/45 hover:shadow-[0_8px_20px_-12px_rgba(16,27,53,0.16)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] sm:p-6"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F7F9FC] text-[#101B35] ring-1 ring-[#E5EAF2] transition duration-150 group-hover:bg-[#EFF6FF] group-hover:text-[#2563EB] group-hover:ring-[#2563EB]/20">
                      <Icon aria-hidden="true" className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-semibold text-[#101B35] group-hover:text-[#2563EB]">
                          {item.title}
                        </h3>
                        <ArrowRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-[#94A3B8] transition duration-150 group-hover:translate-x-0.5 group-hover:text-[#2563EB]"
                        />
                      </div>
                      <p className="mt-1 text-sm leading-6 text-[#64748B]">
                        {item.description}
                      </p>
                      <span className="mt-3 inline-block text-xs font-semibold text-[#2563EB]">
                        {item.cta}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={<LoadingIndicator message="Loading your dashboard..." />}
    >
      <DashboardContent />
    </Suspense>
  );
}
