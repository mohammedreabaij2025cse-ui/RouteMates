import assert from "node:assert/strict";
import test from "node:test";
import {
  createGooglePlacesProvider,
  GooglePlacesProviderError,
} from "./google-places-provider.ts";

const sessionToken = "123e4567-e89b-42d3-a456-426614174000";
const placeId = "ChIJtestdestination123";

function makeResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProvider(fetchImpl, options = {}) {
  return createGooglePlacesProvider({
    apiKey: "test-google-key",
    fetchImpl,
    ...options,
  });
}

test("requests India-restricted autocomplete with session token and safe fields", async () => {
  let fetchUrl;
  let fetchOptions;
  const provider = makeProvider(async (url, options) => {
    fetchUrl = url;
    fetchOptions = options;
    return makeResponse({
      suggestions: [
        {
          placePrediction: {
            placeId,
            text: { text: "Chennai International Airport, Chennai, India" },
            structuredFormat: {
              mainText: { text: "Chennai International Airport" },
              secondaryText: { text: "Chennai, Tamil Nadu, India" },
            },
          },
        },
        { queryPrediction: { text: { text: "ignored query" } } },
      ],
    });
  });

  const suggestions = await provider.autocomplete("Chennai air", sessionToken);

  assert.equal(fetchUrl, "https://places.googleapis.com/v1/places:autocomplete");
  assert.equal(fetchOptions.method, "POST");
  assert.equal(fetchOptions.headers["X-Goog-Api-Key"], "test-google-key");
  assert.equal(
    fetchOptions.headers["X-Goog-FieldMask"],
    [
      "suggestions.placePrediction.placeId",
      "suggestions.placePrediction.text.text",
      "suggestions.placePrediction.structuredFormat.mainText.text",
      "suggestions.placePrediction.structuredFormat.secondaryText.text",
    ].join(",")
  );
  assert.deepEqual(JSON.parse(fetchOptions.body), {
    input: "Chennai air",
    includedRegionCodes: ["in"],
    languageCode: "en",
    regionCode: "in",
    sessionToken,
  });
  assert.deepEqual(suggestions, [
    {
      placeId,
      mainText: "Chennai International Airport",
      secondaryText: "Chennai, Tamil Nadu, India",
    },
  ]);
});

test("validates a selected Place ID with session Place Details Essentials fields", async () => {
  let fetchUrl;
  let fetchOptions;
  const provider = makeProvider(async (url, options) => {
    fetchUrl = url;
    fetchOptions = options;
    return makeResponse({
      id: placeId,
      formattedAddress: "Chennai International Airport, Chennai, Tamil Nadu, India",
      location: { latitude: 12.9941, longitude: 80.1709 },
      addressComponents: [
        { shortText: "IN", types: ["country"] },
      ],
    });
  });

  const details = await provider.getPlaceDetails(placeId, sessionToken);

  const parsedUrl = new URL(fetchUrl);
  assert.equal(parsedUrl.origin, "https://places.googleapis.com");
  assert.equal(parsedUrl.pathname, `/v1/places/${placeId}`);
  assert.equal(parsedUrl.searchParams.get("sessionToken"), sessionToken);
  assert.equal(fetchOptions.method, "GET");
  assert.equal(fetchOptions.headers["X-Goog-Api-Key"], "test-google-key");
  assert.equal(
    fetchOptions.headers["X-Goog-FieldMask"],
    "id,formattedAddress,addressComponents,location"
  );
  assert.deepEqual(details, {
    placeId,
    formattedAddress:
      "Chennai International Airport, Chennai, Tamil Nadu, India",
    location: { latitude: 12.9941, longitude: 80.1709 },
  });
  assert.equal(JSON.stringify(details).includes("test-google-key"), false);
});

test("rejects short autocomplete inputs and malformed session tokens before fetching", async () => {
  let fetchCount = 0;
  const provider = makeProvider(async () => {
    fetchCount += 1;
    return makeResponse({ suggestions: [] });
  });

  await assert.rejects(
    provider.autocomplete("ab", sessionToken),
    (error) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    provider.autocomplete("Chennai", "not-a-session-token"),
    (error) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "INVALID_INPUT"
  );
  assert.equal(fetchCount, 0);
});

test("rejects details responses that do not match the selected Place ID", async () => {
  const provider = makeProvider(async () =>
    makeResponse({
      id: "ChIJdifferentplace123",
      formattedAddress: "Another address",
      addressComponents: [{ shortText: "IN", types: ["country"] }],
    })
  );

  await assert.rejects(
    provider.getPlaceDetails(placeId, sessionToken),
    (error) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "MALFORMED_RESPONSE"
  );
});

test("rejects Place Details results outside India", async () => {
  const provider = makeProvider(async () =>
    makeResponse({
      id: placeId,
      formattedAddress: "Somewhere else",
      addressComponents: [{ shortText: "US", types: ["country"] }],
    })
  );

  await assert.rejects(
    provider.getPlaceDetails(placeId, sessionToken),
    (error) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "MALFORMED_RESPONSE"
  );
});
