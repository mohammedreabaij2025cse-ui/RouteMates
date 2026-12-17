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
import { Card, ui } from "@/app/components/ui";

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
            className="overflow-hidden rounded-3xl border border-[rgba(120,170,255,0.24)] bg-gradient-to-br from-[rgba(14,32,68,0.92)] via-[rgba(18,39,75,0.88)] to-[rgba(26,53,94,0.84)] p-6 text-[#F8FAFC] shadow-[0_20px_48px_-14px_rgba(2,6,23,0.7),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl sm:p-8"
          >
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(96,165,250,0.3)] bg-[#2563EB]/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#93C5FD]">
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                  RouteMates · Travel together. Save together.
                </span>
                <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#F8FAFC] sm:text-3xl">
                  Welcome, {displayName}
                </h1>
                <p className="mt-2 text-sm leading-6 text-[#A9BAD3] sm:text-base">
                  Your verified campus ride-sharing hub for discovering rides,
                  hosting trips from REC Main Gate, and managing route-based
                  fares.
                </p>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:shrink-0">
                <Link
                  href="/find-rides"
                  className={`${ui.buttonPrimary} px-5 shadow-[0_6px_20px_-4px_rgba(37,99,235,0.6)]`}
                >
                  <Search aria-hidden="true" className="h-4 w-4" />
                  Find a Ride
                </Link>
                <Link
                  href="/host-ride"
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[rgba(120,170,255,0.28)] bg-[rgba(26,53,94,0.72)] px-5 py-2.5 text-sm font-semibold text-[#F8FAFC] transition duration-150 hover:border-[#60A5FA]/60 hover:bg-[rgba(37,99,235,0.25)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]"
                >
                  <PlusCircle aria-hidden="true" className="h-4 w-4" />
                  Host a Ride
                </Link>
              </div>
            </div>
          </section>

          {/* Student Profile Card */}
          <section aria-label="Student profile">
            <Card variant="glass" className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-[0_4px_14px_rgba(37,99,235,0.45)]">
                    <UserCheck aria-hidden="true" className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#F8FAFC]">
                      Student profile
                    </h2>
                    <p className="text-xs text-[#A9BAD3]">
                      Verified Rajalakshmi Engineering College account
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                  Verified student
                </span>
              </div>

              <dl className="mt-5 grid gap-4 border-t border-[rgba(120,170,255,0.14)] pt-5 sm:grid-cols-3">
                <div className="rounded-xl border border-[rgba(120,170,255,0.14)] bg-[rgba(26,53,94,0.72)] px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-[#A9BAD3]">
                    <Mail aria-hidden="true" className="h-3.5 w-3.5 text-[#60A5FA]" />
                    College email
                  </dt>
                  <dd className="mt-1.5 break-all text-sm font-semibold text-[#F8FAFC]">
                    {user.email}
                  </dd>
                </div>

                <div className="rounded-xl border border-[rgba(120,170,255,0.14)] bg-[rgba(26,53,94,0.72)] px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-[#A9BAD3]">
                    <Hash aria-hidden="true" className="h-3.5 w-3.5 text-[#60A5FA]" />
                    Roll number
                  </dt>
                  <dd className="mt-1.5 text-sm font-semibold text-[#F8FAFC]">
                    {profile?.roll_number ?? "Profile pending"}
                  </dd>
                </div>

                <div className="rounded-xl border border-[rgba(120,170,255,0.14)] bg-[rgba(26,53,94,0.72)] px-4 py-3">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-[#A9BAD3]">
                    <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-[#60A5FA]" />
                    Campus pickup hub
                  </dt>
                  <dd className="mt-1.5 text-sm font-semibold text-[#F8FAFC]">
                    REC Main Gate
                  </dd>
                </div>
              </dl>
            </Card>
          </section>

          {/* Primary Actions */}
          <section aria-label="Start a trip">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#A9BAD3]">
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
                    className={`group rounded-2xl border bg-[rgba(18,39,75,0.78)] p-5 text-[#F8FAFC] shadow-[0_14px_34px_-12px_rgba(2,6,23,0.6),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-md transition duration-150 hover:-translate-y-0.5 hover:border-[#60A5FA]/50 hover:bg-[rgba(26,53,94,0.88)] hover:shadow-[0_18px_36px_-12px_rgba(37,99,235,0.38)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA] sm:p-6 ${
                      item.featured
                        ? "border-[#60A5FA]/35"
                        : "border-[rgba(120,170,255,0.18)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-10 w-10 items-center justify-center rounded-xl transition duration-150 ${
                            item.featured
                              ? "bg-[#2563EB] text-white shadow-[0_4px_12px_rgba(37,99,235,0.45)]"
                              : "bg-[#2563EB]/20 text-[#60A5FA] ring-1 ring-[#60A5FA]/30"
                          }`}
                        >
                          <Icon aria-hidden="true" className="h-5 w-5" />
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            item.featured
                              ? "border-[#60A5FA]/35 bg-[#2563EB]/25 text-[#93C5FD]"
                              : "border-[rgba(120,170,255,0.22)] bg-[rgba(26,53,94,0.75)] text-[#A9BAD3]"
                          }`}
                        >
                          {item.badge}
                        </span>
                      </div>
                      <ArrowRight
                        aria-hidden="true"
                        className="h-4 w-4 text-[#7C93B6] transition duration-150 group-hover:translate-x-0.5 group-hover:text-[#60A5FA]"
                      />
                    </div>

                    <h3 className="mt-4 text-lg font-semibold tracking-tight text-[#F8FAFC] group-hover:text-[#60A5FA]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-6 text-[#A9BAD3]">
                      {item.description}
                    </p>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#60A5FA]">
                      {item.cta}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Ride Management & History */}
          <section aria-label="Manage your rides">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#A9BAD3]">
              Manage your rides
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {secondaryActions.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="group flex items-start gap-4 rounded-2xl border border-[rgba(120,170,255,0.16)] bg-[rgba(26,53,94,0.72)] p-5 text-[#F8FAFC] shadow-[0_12px_28px_-12px_rgba(2,6,23,0.55),inset_0_1px_0_rgba(255,255,255,0.05)] backdrop-blur-md transition duration-150 hover:border-[#60A5FA]/45 hover:bg-[rgba(26,53,94,0.9)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA] sm:p-6"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2563EB]/20 text-[#60A5FA] ring-1 ring-[#60A5FA]/25 transition duration-150 group-hover:bg-[#2563EB] group-hover:text-white">
                      <Icon aria-hidden="true" className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-semibold text-[#F8FAFC] group-hover:text-[#60A5FA]">
                          {item.title}
                        </h3>
                        <ArrowRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-[#7C93B6] transition duration-150 group-hover:translate-x-0.5 group-hover:text-[#60A5FA]"
                        />
                      </div>
                      <p className="mt-1 text-sm leading-6 text-[#A9BAD3]">
                        {item.description}
                      </p>
                      <span className="mt-3 inline-block text-xs font-semibold text-[#60A5FA]">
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
