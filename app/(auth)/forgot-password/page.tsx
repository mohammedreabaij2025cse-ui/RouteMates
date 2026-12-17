"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { AuthCenteredShell } from "@/app/components/auth-shell";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, ui } from "@/app/components/ui";
import { CANONICAL_AUTH_CALLBACK_PATH } from "@/lib/auth/callback";
import { createClient } from "@/lib/supabase/client";
import { forgotPasswordSchema } from "@/lib/validations/auth";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }

    setLoading(true);

    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}${CANONICAL_AUTH_CALLBACK_PATH}?next=/reset-password`;

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        parsed.data.email,
        { redirectTo }
      );

      if (resetError) {
        if (resetError.status === 429) {
          setError(
            "Too many reset requests. Please wait a moment before trying again."
          );
          return;
        }
        setError(
          "We could not process your request right now. Please try again."
        );
        return;
      }

      setSuccess(
        "If an account exists for that college email, we have sent a password reset link. Please check your inbox."
      );
      setEmail("");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCenteredShell
      title="Reset your password"
      description="Enter your @rajalakshmi.edu.in email and we'll send you a recovery link."
      footer={
        <p className="text-center text-sm text-[#64748B]">
          Remembered your password?{" "}
          <Link
            href="/login"
            className="font-semibold text-[#2563EB] transition hover:text-[#1D4ED8] hover:underline"
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="email" className={ui.label}>
            College email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@rajalakshmi.edu.in"
            className={ui.input}
          />
        </div>

        {error && (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        )}

        {success && (
          <Alert tone="success" role="status">
            {success}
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
              message="Sending reset link..."
              variant="inline"
            />
          ) : (
            "Send reset link"
          )}
        </button>

        <div className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] px-3.5 py-2.5 text-xs text-[#64748B]">
          <ShieldCheck
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[#2563EB]"
          />
          <span>Only verified @rajalakshmi.edu.in accounts can recover access.</span>
        </div>
      </form>
    </AuthCenteredShell>
  );
}
