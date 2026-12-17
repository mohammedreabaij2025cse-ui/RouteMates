"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { AuthCenteredShell } from "@/app/components/auth-shell";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, ui } from "@/app/components/ui";
import { isVerifiedCollegeStudent } from "@/lib/auth/student-verification";
import { createClient } from "@/lib/supabase/client";
import { resetPasswordSchema } from "@/lib/validations/auth";

export function ResetPasswordForm({
  hasValidSession,
  initialError,
}: {
  hasValidSession: boolean;
  initialError?: string;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError ?? "");
  const [success, setSuccess] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hasValidSession) {
      return;
    }

    setError("");
    setSuccess("");

    const parsed = resetPasswordSchema.safeParse({
      password,
      confirmPassword,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }

    setLoading(true);

    try {
      const supabase = createClient();
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user || !isVerifiedCollegeStudent(user)) {
        setError(
          "Your password recovery session is invalid or has expired. Please request a new reset link."
        );
        return;
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password: parsed.data.password,
      });

      if (updateError) {
        setError(updateError.message);
        return;
      }

      await supabase.auth.signOut();
      setPassword("");
      setConfirmPassword("");
      setSuccess(
        "Your password has been updated successfully. Redirecting to sign in..."
      );
      router.replace("/login?reset=success");
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCenteredShell
      title="Set a new password"
      description="Choose a strong password for your RouteMates student account."
      footer={
        !hasValidSession ? (
          <p className="text-center text-sm text-[#64748B]">
            <Link
              href="/login"
              className="font-semibold text-[#2563EB] transition hover:text-[#1D4ED8] hover:underline"
            >
              Back to sign in
            </Link>
          </p>
        ) : undefined
      }
    >
      {!hasValidSession ? (
        <div className="space-y-4">
          <Alert tone="danger" role="alert">
            {error ||
              "This password reset link is invalid or has expired. Please request a new one."}
          </Alert>
          <Link
            href="/forgot-password"
            className={`${ui.buttonPrimary} w-full`}
          >
            Request a new reset link
          </Link>
        </div>
      ) : success ? (
        <div className="space-y-4">
          <Alert tone="success" role="status">
            {success}
          </Alert>
          <Link href="/login" className={`${ui.buttonPrimary} w-full`}>
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="password" className={ui.label}>
              New password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              className={ui.input}
            />
          </div>

          <div>
            <label htmlFor="confirmPassword" className={ui.label}>
              Confirm new password
            </label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Re-enter your new password"
              className={ui.input}
            />
          </div>

          {error && (
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          )}

          <button
            type="submit"
            disabled={loading}
            aria-busy={loading}
            className={`${ui.buttonPrimary} w-full`}
          >
            {loading ? (
              <LoadingIndicator
                message="Updating password..."
                variant="inline"
              />
            ) : (
              "Update password"
            )}
          </button>

          <div className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] px-3.5 py-2.5 text-xs text-[#64748B]">
            <ShieldCheck
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#2563EB]"
            />
            <span>Verified @rajalakshmi.edu.in recovery session active.</span>
          </div>
        </form>
      )}
    </AuthCenteredShell>
  );
}
