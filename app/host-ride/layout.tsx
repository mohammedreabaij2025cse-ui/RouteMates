import type { ReactNode } from "react";
import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { AuthenticatedNavigation } from "@/app/components/authenticated-navigation";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { createClient } from "@/lib/supabase/server";

const collegeEmailDomain = "@rajalakshmi.edu.in";

export default function HostRideLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense
      fallback={<LoadingIndicator message="Preparing your ride form..." />}
    >
      <HostRideAccess>{children}</HostRideAccess>
    </Suspense>
  );
}

async function HostRideAccess({
  children,
}: {
  children: ReactNode;
}) {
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
    !user.email?.toLowerCase().endsWith(collegeEmailDomain)
  ) {
    redirect("/login?error=email_not_verified");
  }

  return (
    <>
      <AuthenticatedNavigation />
      {children}
    </>
  );
}
