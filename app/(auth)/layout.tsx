import type { ReactNode } from "react";
import { Suspense } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { createClient } from "@/lib/supabase/server";

const collegeEmailDomain = "@rajalakshmi.edu.in";

export default function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<LoadingIndicator message="Checking your account..." />}>
      <RedirectAuthenticatedUser>{children}</RedirectAuthenticatedUser>
    </Suspense>
  );
}

async function RedirectAuthenticatedUser({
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

  if (
    !error &&
    user?.email_confirmed_at &&
    user.email?.toLowerCase().endsWith(collegeEmailDomain)
  ) {
    redirect("/dashboard");
  }

  return children;
}
