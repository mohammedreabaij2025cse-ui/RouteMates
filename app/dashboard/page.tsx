import { Suspense } from "react";
import { io } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  Car,
  History,
  PlusCircle,
  Search,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { AuthenticatedNavigation } from "@/app/components/authenticated-navigation";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Card, PageHeader, StatusBadge } from "@/app/components/ui";

const quickActions = [
  {
    href: "/find-rides",
    title: "Find Rides",
    description:
      "Discover upcoming shared rides heading your way and preview detour impact.",
    cta: "Browse rides",
    icon: Search,
  },
  {
    href: "/host-ride",
    title: "Host a Ride",
    description:
      "Publish a trip from REC Main Gate and split the fare fairly by route segment.",
    cta: "Create a ride",
    icon: PlusCircle,
  },
  {
    href: "/my-rides",
    title: "My Rides",
    description:
      "Approve join requests, review detours, generate quotes, and start rides.",
    cta: "Manage rides",
    icon: Car,
  },
  {
    href: "/ride-history",
    title: "Ride History",
    description:
      "Review completed, cancelled, and expired rides from past trips.",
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

  return (
    <>
      <AuthenticatedNavigation />
      <main className="min-h-screen bg-[#F7F9FC] pb-24 text-[#172033] lg:pb-12 lg:pl-64">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <PageHeader
            eyebrow="Dashboard · Travel together. Save together."
            title={`Welcome, ${profile?.full_name ?? "Student"}`}
            description="Your verified campus ride-sharing hub for discovering rides, hosting trips, and managing route-based fares."
          />

          <section aria-label="Student profile" className="mt-6">
            <Card className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#101B35] text-white">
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

              <dl className="mt-5 grid gap-4 border-t border-[#E5EAF2] pt-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-[#64748B]">
                    College email
                  </dt>
                  <dd className="mt-1 break-all text-sm font-medium text-[#172033]">
                    {user.email}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#64748B]">
                    Roll number
                  </dt>
                  <dd className="mt-1 text-sm font-medium text-[#172033]">
                    {profile?.roll_number ?? "Profile pending"}
                  </dd>
                </div>
              </dl>
            </Card>
          </section>

          <section aria-label="Quick actions" className="mt-6">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[#64748B]">
              Quick actions
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {quickActions.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="group rounded-2xl border border-[#E5EAF2] bg-white p-5 shadow-xs transition hover:border-[#2563EB]/50 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] sm:p-6"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB]">
                        <Icon aria-hidden="true" className="h-5 w-5" />
                      </span>
                      <ArrowRight
                        aria-hidden="true"
                        className="h-4 w-4 text-[#94A3B8] transition group-hover:translate-x-0.5 group-hover:text-[#2563EB]"
                      />
                    </div>

                    <h3 className="mt-4 text-base font-semibold text-[#101B35] group-hover:text-[#2563EB]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-6 text-[#64748B]">
                      {item.description}
                    </p>
                    <span className="mt-4 inline-block text-sm font-semibold text-[#2563EB]">
                      {item.cta}
                    </span>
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
