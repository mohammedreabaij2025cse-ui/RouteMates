import { Suspense } from "react";
import { io } from "next/cache";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { ResetPasswordForm } from "@/app/reset-password/reset-password-form";
import { isVerifiedCollegeStudent } from "@/lib/auth/student-verification";
import { createClient } from "@/lib/supabase/server";

export default function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense
      fallback={<LoadingIndicator message="Verifying your reset link..." />}
    >
      <ResetPasswordContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ResetPasswordContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await io();

  const resolvedParams = await searchParams;
  if (resolvedParams.error === "invalid_or_expired") {
    return (
      <ResetPasswordForm
        hasValidSession={false}
        initialError="This password reset link is invalid or has expired. Please request a new one."
      />
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  const hasValidSession = !error && isVerifiedCollegeStudent(user);

  return (
    <ResetPasswordForm
      hasValidSession={hasValidSession}
      initialError={
        hasValidSession
          ? undefined
          : "A valid verified @rajalakshmi.edu.in recovery session is required to reset your password."
      }
    />
  );
}
