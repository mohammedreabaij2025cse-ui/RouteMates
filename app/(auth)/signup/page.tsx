"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, Card, ui } from "@/app/components/ui";
import { CANONICAL_AUTH_CALLBACK_PATH } from "@/lib/auth/callback";
import { createClient } from "@/lib/supabase/client";
import { signupSchema } from "@/lib/validations/auth";

export default function SignupPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;

    setError("");
    setSuccess("");

    const formData = new FormData(event.currentTarget);

    const result = signupSchema.safeParse(
      Object.fromEntries(formData.entries())
    );

    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }

    setLoading(true);

    try {
      const supabase = createClient();

      const { data, error: signupError } = await supabase.auth.signUp({
        email: result.data.email,
        password: result.data.password,
        options: {
          data: {
            full_name: result.data.fullName,
            roll_number: result.data.rollNumber,
            phone: result.data.phone,
          },
          emailRedirectTo: `${window.location.origin}${CANONICAL_AUTH_CALLBACK_PATH}?next=/login`,
        },
      });

      if (signupError) {
        setError(signupError.message);
        return;
      }

      if (data.session) {
        router.push("/dashboard");
        router.refresh();
        return;
      }

      setSuccess(
        "Registration successful! Please check your college email and verify your account before logging in."
      );

      form.reset();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] px-4 py-10 text-[#172033]">
      <div className="w-full max-w-xl">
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
              Create your student account
            </h1>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Join your verified campus ride-sharing community.
            </p>
          </div>

          <form onSubmit={handleSignup} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="fullName" className={ui.label}>
                  Full name
                </label>
                <input
                  id="fullName"
                  name="fullName"
                  type="text"
                  required
                  autoComplete="name"
                  placeholder="Enter your full name"
                  className={ui.input}
                />
              </div>

              <div>
                <label htmlFor="rollNumber" className={ui.label}>
                  College roll number
                </label>
                <input
                  id="rollNumber"
                  name="rollNumber"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={13}
                  placeholder="13-digit roll number"
                  className={ui.input}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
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
                  placeholder="you@rajalakshmi.edu.in"
                  className={ui.input}
                />
              </div>

              <div>
                <label htmlFor="phone" className={ui.label}>
                  Phone number
                </label>
                <input
                  id="phone"
                  name="phone"
                  type="tel"
                  required
                  autoComplete="tel"
                  placeholder="Enter your phone number"
                  className={ui.input}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="password" className={ui.label}>
                  Password
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  className={ui.input}
                />
              </div>

              <div>
                <label htmlFor="confirmPassword" className={ui.label}>
                  Confirm password
                </label>
                <input
                  id="confirmPassword"
                  name="confirmPassword"
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                  className={ui.input}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-[#F7F9FC] px-3.5 py-2.5 text-xs text-[#64748B]">
              <ShieldCheck
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-[#2563EB]"
              />
              <span>
                You will receive a verification link at your @rajalakshmi.edu.in
                address.
              </span>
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
                  message="Creating account..."
                  variant="inline"
                />
              ) : (
                "Create account"
              )}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-[#64748B]">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
            >
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </main>
  );
}
