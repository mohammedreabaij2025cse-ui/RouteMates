import { isVerifiedCollegeStudent } from "../auth/student-verification.ts";
import {
  GooglePlacesProviderError,
  type createGooglePlacesProvider,
} from "./google-places-provider.ts";
import type { RateLimitDecision } from "../security/rate-limit.ts";

export type AutocompleteSuggestions = Awaited<
  ReturnType<ReturnType<typeof createGooglePlacesProvider>["autocomplete"]>
>;

export interface AutocompleteHandlerDeps {
  getAuthenticatedUser: () => Promise<{
    user: { id: string; email?: string | null; email_confirmed_at?: string | null } | null;
    error: unknown | null;
  }>;
  checkRateLimit: () => Promise<RateLimitDecision>;
  autocomplete: (
    input: string,
    sessionToken: string
  ) => Promise<AutocompleteSuggestions>;
  logError?: (message: string, details?: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Executes the authenticated, verified-student, rate-limited Google Places autocomplete flow.
 * Input validation runs before rate-limit consumption or Google API calls.
 */
export async function handlePlacesAutocompleteRequest(
  request: Request,
  deps: AutocompleteHandlerDeps
): Promise<Response> {
  const { user, error: authError } = await deps.getAuthenticatedUser();

  if (authError || !user) {
    return Response.json(
      { error: "Please sign in to search destinations." },
      { status: 401 }
    );
  }

  if (!isVerifiedCollegeStudent(user)) {
    return Response.json(
      { error: "A verified college account is required." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid autocomplete request." },
      { status: 400 }
    );
  }

  if (!isRecord(body)) {
    return Response.json(
      { error: "Invalid autocomplete request." },
      { status: 400 }
    );
  }

  const input = typeof body.input === "string" ? body.input.trim() : "";
  const sessionToken =
    typeof body.sessionToken === "string" ? body.sessionToken.trim() : "";

  if (input.length < 3 || input.length > 200 || !sessionToken) {
    return Response.json(
      { error: "Enter at least 3 characters to search." },
      { status: 400 }
    );
  }

  const rateLimit = await deps.checkRateLimit();
  if (!rateLimit.allowed) {
    return Response.json(
      { error: rateLimit.message },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  try {
    const suggestions = await deps.autocomplete(input, sessionToken);
    return Response.json({ suggestions });
  } catch (error) {
    if (!(error instanceof GooglePlacesProviderError)) {
      throw error;
    }

    deps.logError?.("Google Places autocomplete failed:", {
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
