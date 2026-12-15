"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, Card, ui } from "@/app/components/ui";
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
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] px-4 py-10 text-[#172033]">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="inline-flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#101B35] text-sm font-bold text-white">
              R
            </span>
            <span className="text-xl font-bold tracking-tight text-[#101B35]">
              Route<span className="text-[#2563EB]">Mates</span>
            </span>
          </div>
          <p className="mt-1.5 text-xs font-medium uppercase tracking-[0.14em] text-[#64748B]">
            Travel together. Save together.
          </p>
        </div>

        <Card className="p-6 sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-bold text-[#101B35]">
              Reset your password
            </h1>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Enter your @rajalakshmi.edu.in email and we&apos;ll send you a
              recovery link.
            </p>
          </div>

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
          </form>

          <div className="mt-5 flex items-center gap-2 rounded-xl border border-[#E5EAF2] bg-[#F7F9FC] px-3.5 py-2.5 text-xs text-[#64748B]">
            <ShieldCheck
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#2563EB]"
            />
            <span>Only verified @rajalakshmi.edu.in accounts can recover access.</span>
          </div>

          <p className="mt-6 text-center text-sm text-[#64748B]">
            Remembered your password?{" "}
            <Link
              href="/login"
              className="font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
            >
              Back to sign in
            </Link>
          </p>
        </Card>
      </div>
    </main>
  );
}
