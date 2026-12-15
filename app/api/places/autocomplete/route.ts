import { createClient } from "@/lib/supabase/server";
import { handlePlacesAutocompleteRequest } from "@/lib/places/autocomplete-handler";
import { createGooglePlacesProvider } from "@/lib/places/google-places-provider";
import { enforceGoogleApiRateLimit } from "@/lib/security/server-rate-limit";

export async function POST(request: Request) {
  const supabase = await createClient();

  return handlePlacesAutocompleteRequest(request, {
    getAuthenticatedUser: async () => {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      return { user, error };
    },
    checkRateLimit: () =>
      enforceGoogleApiRateLimit(supabase, "places_autocomplete"),
    autocomplete: (input, sessionToken) =>
      createGooglePlacesProvider().autocomplete(input, sessionToken),
    logError: (message, details) => console.error(message, details),
  });
}
