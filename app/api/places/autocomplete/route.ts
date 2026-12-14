import { createClient } from "@/lib/supabase/server";
import {
  createGooglePlacesProvider,
  GooglePlacesProviderError,
} from "@/lib/places/google-places-provider";

const collegeEmailDomain = "@rajalakshmi.edu.in";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json({ error: "Please sign in to search destinations." }, {
      status: 401,
    });
  }
  if (
    !user.email_confirmed_at ||
    !user.email?.toLowerCase().endsWith(collegeEmailDomain)
  ) {
    return Response.json({ error: "A verified college account is required." }, {
      status: 403,
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid autocomplete request." }, {
      status: 400,
    });
  }
  if (!isRecord(body)) {
    return Response.json({ error: "Invalid autocomplete request." }, {
      status: 400,
    });
  }

  const input = typeof body.input === "string" ? body.input.trim() : "";
  const sessionToken =
    typeof body.sessionToken === "string" ? body.sessionToken : "";
  if (
    input.length < 3 ||
    input.length > 200 ||
    !sessionToken
  ) {
    return Response.json({ error: "Enter at least 3 characters to search." }, {
      status: 400,
    });
  }

  try {
    const suggestions = await createGooglePlacesProvider().autocomplete(
      input,
      sessionToken
    );
    return Response.json({ suggestions });
  } catch (error) {
    if (!(error instanceof GooglePlacesProviderError)) {
      throw error;
    }

    console.error("Google Places autocomplete failed:", {
      providerCode: error.code,
      httpStatus: error.status ?? null,
    });
    const status =
      error.code === "INVALID_INPUT"
        ? 400
        : error.code === "MISSING_API_KEY"
          ? 503
          : error.code === "HTTP_ERROR"
            ? 502
            : 500;
    return Response.json(
      { error: "Destination suggestions are temporarily unavailable." },
      { status }
    );
  }
}
