import "server-only";

const autocompleteEndpoint =
  "https://places.googleapis.com/v1/places:autocomplete";
const placesEndpoint = "https://places.googleapis.com/v1/places";
const autocompleteFieldMask = [
  "suggestions.placePrediction.placeId",
  "suggestions.placePrediction.text.text",
  "suggestions.placePrediction.structuredFormat.mainText.text",
  "suggestions.placePrediction.structuredFormat.secondaryText.text",
].join(",");
const placeDetailsFieldMask = "id,formattedAddress,addressComponents,location";
const defaultTimeoutMs = 8_000;
const minimumInputLength = 3;
const maximumInputLength = 200;
const sessionTokenPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type GooglePlacesProviderErrorCode =
  | "SERVER_ONLY"
  | "MISSING_API_KEY"
  | "INVALID_INPUT"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "HTTP_ERROR"
  | "MALFORMED_RESPONSE";

export class GooglePlacesProviderError extends Error {
  readonly code: GooglePlacesProviderErrorCode;
  readonly status?: number;

  constructor(
    code: GooglePlacesProviderErrorCode,
    message: string,
    status?: number
  ) {
    super(message);
    this.name = "GooglePlacesProviderError";
    this.code = code;
    this.status = status;
  }
}

export interface GooglePlacesSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
}

export interface GooglePlaceLocation {
  latitude: number;
  longitude: number;
}

export interface GooglePlaceDetails {
  placeId: string;
  formattedAddress: string;
  location: GooglePlaceLocation;
}

export interface GooglePlacesProviderOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidSessionToken(value: string): boolean {
  return sessionTokenPattern.test(value);
}

function validateInput(input: string, sessionToken: string): void {
  if (
    input.trim().length < minimumInputLength ||
    input.trim().length > maximumInputLength ||
    !isValidSessionToken(sessionToken)
  ) {
    throw new GooglePlacesProviderError(
      "INVALID_INPUT",
      "A valid search input and autocomplete session token are required."
    );
  }
}

function validateSessionToken(sessionToken: string): void {
  if (!isValidSessionToken(sessionToken)) {
    throw new GooglePlacesProviderError(
      "INVALID_INPUT",
      "A valid autocomplete session token is required."
    );
  }
}

function getApiKey(options: GooglePlacesProviderOptions): string {
  if (typeof window !== "undefined") {
    throw new GooglePlacesProviderError(
      "SERVER_ONLY",
      "Google Places requests are available only on the server."
    );
  }

  const apiKey = options.apiKey ?? process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey?.trim()) {
    throw new GooglePlacesProviderError(
      "MISSING_API_KEY",
      "GOOGLE_MAPS_API_KEY is not configured on the server."
    );
  }
  return apiKey.trim();
}

async function requestJson(
  options: GooglePlacesProviderOptions,
  url: string,
  fieldMask: string,
  init: RequestInit
): Promise<unknown> {
  const apiKey = getApiKey(options);
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new GooglePlacesProviderError(
      "INVALID_INPUT",
      "The Google Places request timeout must be a positive whole number of milliseconds."
    );
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new GooglePlacesProviderError(
      "NETWORK_ERROR",
      "Fetch is unavailable in this server runtime."
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": fieldMask,
          ...init.headers,
        },
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) {
        throw new GooglePlacesProviderError(
          "TIMEOUT",
          `Google Places request timed out after ${timeoutMs} milliseconds.`
        );
      }
      throw new GooglePlacesProviderError(
        "NETWORK_ERROR",
        "Google Places request failed before a response was received."
      );
    }

    if (!response.ok) {
      throw new GooglePlacesProviderError(
        "HTTP_ERROR",
        `Google Places returned HTTP ${response.status}.`,
        response.status
      );
    }

    try {
      return await response.json();
    } catch {
      throw new GooglePlacesProviderError(
        "MALFORMED_RESPONSE",
        "Google Places returned a response that was not valid JSON.",
        response.status
      );
    }
  } finally {
    clearTimeout(timeout);
  }
}

function readSuggestions(payload: unknown): GooglePlacesSuggestion[] {
  if (!isRecord(payload) || !Array.isArray(payload.suggestions)) {
    throw new GooglePlacesProviderError(
      "MALFORMED_RESPONSE",
      "Google Places returned an invalid autocomplete response."
    );
  }

  const suggestions: GooglePlacesSuggestion[] = [];
  for (const item of payload.suggestions) {
    if (!isRecord(item) || !isRecord(item.placePrediction)) {
      continue;
    }

    const prediction = item.placePrediction;
    const structuredFormat = isRecord(prediction.structuredFormat)
      ? prediction.structuredFormat
      : null;
    const mainTextValue =
      structuredFormat && isRecord(structuredFormat.mainText)
        ? structuredFormat.mainText.text
        : null;
    const secondaryTextValue =
      structuredFormat && isRecord(structuredFormat.secondaryText)
        ? structuredFormat.secondaryText.text
        : null;
    const textValue = isRecord(prediction.text) ? prediction.text.text : null;
    const placeId =
      typeof prediction.placeId === "string" ? prediction.placeId.trim() : "";
    const mainText =
      typeof mainTextValue === "string" && mainTextValue.trim()
        ? mainTextValue.trim()
        : typeof textValue === "string"
          ? textValue.trim()
          : "";
    const secondaryText =
      typeof secondaryTextValue === "string"
        ? secondaryTextValue.trim()
        : "";

    if (placeId && mainText) {
      suggestions.push({ placeId, mainText, secondaryText });
    }
  }

  return suggestions;
}

function readPlaceLocation(value: unknown): GooglePlaceLocation | null {
  if (!isRecord(value)) {
    return null;
  }

  const { latitude, longitude } = value;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return { latitude, longitude };
}

function readPlaceDetails(payload: unknown): GooglePlaceDetails {
  if (!isRecord(payload) || typeof payload.id !== "string" || !payload.id.trim()) {
    throw new GooglePlacesProviderError(
      "MALFORMED_RESPONSE",
      "Google Places returned invalid place details."
    );
  }

  const countryComponent = Array.isArray(payload.addressComponents)
    ? payload.addressComponents.find(
        (component) =>
          isRecord(component) &&
          Array.isArray(component.types) &&
          component.types.includes("country")
      )
    : undefined;
  if (
    isRecord(countryComponent) &&
    typeof countryComponent.shortText === "string" &&
    countryComponent.shortText !== "IN"
  ) {
    throw new GooglePlacesProviderError(
      "MALFORMED_RESPONSE",
      "Selected location must be within India."
    );
  }

  const location = readPlaceLocation(payload.location);
  if (
    !location ||
    typeof payload.formattedAddress !== "string" ||
    !payload.formattedAddress.trim()
  ) {
    throw new GooglePlacesProviderError(
      "MALFORMED_RESPONSE",
      "Google Places could not verify the selected destination coordinates."
    );
  }

  return {
    placeId: payload.id.trim(),
    formattedAddress: payload.formattedAddress.trim(),
    location,
  };
}

export function createGooglePlacesProvider(
  options: GooglePlacesProviderOptions = {}
) {
  return {
    async autocomplete(
      input: string,
      sessionToken: string
    ): Promise<GooglePlacesSuggestion[]> {
      validateInput(input, sessionToken);
      const payload = await requestJson(
        options,
        autocompleteEndpoint,
        autocompleteFieldMask,
        {
          method: "POST",
          body: JSON.stringify({
            input: input.trim(),
            includedRegionCodes: ["in"],
            languageCode: "en",
            regionCode: "in",
            sessionToken,
          }),
        }
      );
      return readSuggestions(payload);
    },

    async getPlaceDetails(
      placeIdInput: string,
      sessionToken?: string
    ): Promise<GooglePlaceDetails> {
      const placeId = placeIdInput.trim();
      if (sessionToken !== undefined) {
        validateSessionToken(sessionToken);
      }
      if (!placeId || placeId.length > 256) {
        throw new GooglePlacesProviderError(
          "INVALID_INPUT",
          "A valid Google Place ID is required."
        );
      }
      const url = new URL(
        `${placesEndpoint}/${encodeURIComponent(placeId)}`
      );
      if (sessionToken !== undefined) {
        url.searchParams.set("sessionToken", sessionToken);
      }
      const payload = await requestJson(
        options,
        url.toString(),
        placeDetailsFieldMask,
        { method: "GET" }
      );
      return readPlaceDetails(payload);
    },
  };
}
