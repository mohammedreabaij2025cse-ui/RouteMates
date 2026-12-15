import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveAuthCallbackResult } from "@/lib/auth/callback";

function resolveRedirectOrigin(request: Request, requestUrl: URL): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (process.env.NODE_ENV !== "development" && forwardedHost) {
    return `https://${forwardedHost}`;
  }
  return requestUrl.origin;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const cookieStore = await cookies();
  const pendingCookies: Array<{
    name: string;
    value: string;
    options?: Parameters<NextResponse["cookies"]["set"]>[2];
  }> = [];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            pendingCookies.push({ name, value, options });
            try {
              cookieStore.set(name, value, options);
            } catch {
              // Cookies will also be attached explicitly to the redirect response below.
            }
          });
        },
      },
    }
  );

  const { redirectPath, failureReason } = await resolveAuthCallbackResult(
    requestUrl,
    {
      exchangeCodeForSession: async (code) => {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) {
          console.warn("Auth callback PKCE exchange failed:", {
            code: error.code ?? null,
            status: error.status ?? null,
            hasCodeVerifierCookie: cookieStore
              .getAll()
              .some((cookie) => cookie.name.endsWith("-code-verifier")),
          });
        }
        return { error };
      },
      verifyOtp: async (params) => {
        const { error } = await supabase.auth.verifyOtp(params);
        if (error) {
          console.warn("Auth callback OTP verification failed:", {
            type: params.type,
            code: error.code ?? null,
            status: error.status ?? null,
          });
        }
        return { error };
      },
    }
  );

  if (failureReason) {
    console.warn("Auth callback redirected with failure:", {
      failureReason,
      hasCode: requestUrl.searchParams.has("code"),
      hasTokenHash: requestUrl.searchParams.has("token_hash"),
      type: requestUrl.searchParams.get("type") ?? null,
    });
  }

  const redirectOrigin = resolveRedirectOrigin(request, requestUrl);
  const response = NextResponse.redirect(new URL(redirectPath, redirectOrigin));

  for (const cookie of pendingCookies) {
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }

  return response;
}
