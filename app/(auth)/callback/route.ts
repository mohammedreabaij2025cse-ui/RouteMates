
import { NextResponse } from "next/server";
import { resolveAuthCallbackRedirect } from "@/lib/auth/callback";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const supabase = await createClient();

  const redirectPath = await resolveAuthCallbackRedirect(requestUrl, {
    exchangeCodeForSession: (code) => supabase.auth.exchangeCodeForSession(code),
    verifyOtp: (params) => supabase.auth.verifyOtp(params),
  });

  return NextResponse.redirect(new URL(redirectPath, requestUrl.origin));
}
