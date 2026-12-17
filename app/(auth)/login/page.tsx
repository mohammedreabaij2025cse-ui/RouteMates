"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthSplitShell } from "@/app/components/auth-shell";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, ui } from "@/app/components/ui";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const resetSuccess = searchParams.get("reset") === "success";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const supabase = createClient();

      const { error: loginError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (loginError) {
        setError(loginError.message);
        return;
      }

      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthSplitShell
      headline="Verified campus rides with transparent route-based fares."
      subheadline="Share cabs and autos from REC Main Gate with fellow verified students, review detours upfront, and split fares fairly by road segment."
      title="Welcome back"
      description="Sign in with your college email to continue."
      footer={
        <p className="text-center text-sm text-[#64748B]">
          Don&apos;t have an account?{" "}
          <Link
            href="/signup"
            className="font-semibold text-[#2563EB] transition hover:text-[#1D4ED8] hover:underline"
          >
            Create account
          </Link>
        </p>
      }
    >
      <form onSubmit={handleLogin} className="space-y-5">
        {resetSuccess && (
          <Alert tone="success" role="status">
            Your password has been updated. Please sign in with your new
            password.
          </Alert>
        )}

        <div>
          <label htmlFor="email" className={ui.label}>
            College email
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@rajalakshmi.edu.in"
            className={ui.input}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="password"
              className="block text-sm font-medium text-[#172033]"
            >
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-xs font-semibold text-[#2563EB] transition hover:text-[#1D4ED8] hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Enter your password"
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
            <LoadingIndicator message="Logging in..." variant="inline" />
          ) : (
            "Sign in"
          )}
        </button>
      </form>
    </AuthSplitShell>
  );
}
