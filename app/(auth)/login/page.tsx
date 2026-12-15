"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { LoadingIndicator } from "@/app/components/loading-indicator";
import { Alert, Card, ui } from "@/app/components/ui";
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
    <main className="flex min-h-screen items-center justify-center bg-[#F7F9FC] px-4 py-10 text-[#172033]">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#E5EAF2] bg-white shadow-sm lg:grid-cols-[1.05fr_1fr]">
        <section className="flex flex-col justify-between bg-[#101B35] p-8 text-white sm:p-10">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#2563EB] text-sm font-bold text-white">
                R
              </span>
              <span className="text-lg font-bold tracking-tight">
                Route<span className="text-blue-400">Mates</span>
              </span>
            </div>
            <p className="mt-2 text-xs font-medium uppercase tracking-[0.14em] text-slate-400">
              Travel together. Save together.
            </p>
            <h1 className="mt-8 text-2xl font-bold tracking-tight sm:text-3xl">
              Verified campus rides with transparent route-based fares.
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Share cabs and autos from REC Main Gate with fellow verified
              students, review detours upfront, and split fares fairly by road
              segment.
            </p>
          </div>

          <div className="mt-8 flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-slate-200">
            <ShieldCheck
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-blue-400"
            />
            <span>Restricted to verified @rajalakshmi.edu.in accounts</span>
          </div>
        </section>

        <Card className="rounded-none border-0 p-8 shadow-none sm:p-10">
          <div className="mb-7">
            <h2 className="text-xl font-bold text-[#101B35]">Welcome back</h2>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Sign in with your college email to continue.
            </p>
          </div>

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
                  className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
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

          <p className="mt-6 text-center text-sm text-[#64748B]">
            Don&apos;t have an account?{" "}
            <Link
              href="/signup"
              className="font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
            >
              Create account
            </Link>
          </p>
        </Card>
      </div>
    </main>
  );
}
