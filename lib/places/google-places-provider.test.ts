import assert from "node:assert/strict";
import test from "node:test";
import {
  createGooglePlacesProvider,
  GooglePlacesProviderError,
} from "./google-places-provider.ts";

const validSessionToken = "2b9ba966-87e0-4ed8-b6dc-e66912a7bba2";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("verifies valid Indian locations including roads, localities, and landmarks", async () => {
  const cases = [
    {
      name: "Lakshmi Nagar, Porur",
      placeId: "ChIJlakshmi",
      formattedAddress: "Lakshmi Nagar, Porur, Chennai, Tamil Nadu 600116, India",
      location: { latitude: 13.033, longitude: 80.16 },
      addressComponents: [
        { shortText: "IN", types: ["country", "political"] },
      ],
    },
    {
      name: "Poonamallee Bypass Rd, Ettima Nagar (missing addressComponents)",
      placeId: "ChIJpoonamallee_bypass",
      formattedAddress:
        "Poonamallee Bypass Rd, Ettima Nagar, Poonamallee, Tamil Nadu, India",
      location: { latitude: 13.047, longitude: 80.095 },
      addressComponents: undefined,
    },
    {
      name: "Maduravoyal",
      placeId: "ChIJmaduravoyal",
      formattedAddress: "Maduravoyal, Chennai, Tamil Nadu, India",
      location: { latitude: 13.065, longitude: 80.165 },
      addressComponents: [],
    },
    {
      name: "Koyambedu",
      placeId: "ChIJkoyambedu",
      formattedAddress: "Koyambedu, Chennai, Tamil Nadu, India",
      location: { latitude: 13.069, longitude: 80.195 },
      addressComponents: [
        { shortText: "IN", types: ["country", "political"] },
      ],
    },
    {
      name: "Landmark without country component",
      placeId: "ChIJlandmark",
      formattedAddress: "Chennai Trade Centre, Nandambakkam, Chennai, India",
      location: { latitude: 13.01, longitude: 80.19 },
      addressComponents: [
        { shortText: "TN", types: ["administrative_area_level_1"] },
      ],
    },
  ];

  for (const entry of cases) {
    const provider = createGooglePlacesProvider({
      apiKey: "test-key",
      fetchImpl: async () =>
        makeJsonResponse({
          id: entry.placeId,
          formattedAddress: entry.formattedAddress,
          location: entry.location,
          ...(entry.addressComponents !== undefined
            ? { addressComponents: entry.addressComponents }
            : {}),
        }),
    });

    const details = await provider.getPlaceDetails(
      entry.placeId,
      validSessionToken
    );
    assert.equal(details.placeId, entry.placeId, entry.name);
    assert.equal(details.formattedAddress, entry.formattedAddress, entry.name);
    assert.deepEqual(details.location, entry.location, entry.name);
  }
});

test("supports getPlaceDetails without a session token after preview consumes it", async () => {
  let requestedUrl = "";
  const provider = createGooglePlacesProvider({
    apiKey: "test-key",
    fetchImpl: async (input) => {
      requestedUrl = String(input);
      return makeJsonResponse({
        id: "ChIJpoonamallee_bypass",
        formattedAddress:
          "Poonamallee Bypass Rd, Ettima Nagar, Poonamallee, Tamil Nadu, India",
        location: { latitude: 13.047, longitude: 80.095 },
      });
    },
  });

  const details = await provider.getPlaceDetails("ChIJpoonamallee_bypass");
  assert.equal(requestedUrl.includes("sessionToken"), false);
  assert.equal(details.location.latitude, 13.047);
});

test("rejects invalid Place ID, missing coordinates, foreign country, and API failures", async () => {
  const baseProvider = createGooglePlacesProvider({
    apiKey: "test-key",
    fetchImpl: async () => makeJsonResponse({}, 404),
  });

  await assert.rejects(
    () => baseProvider.getPlaceDetails("", validSessionToken),
    (error: unknown) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "INVALID_INPUT"
  );

  await assert.rejects(
    () => baseProvider.getPlaceDetails("bad-place-id", validSessionToken),
    (error: unknown) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "HTTP_ERROR" &&
      error.status === 404
  );

  const missingCoordsProvider = createGooglePlacesProvider({
    apiKey: "test-key",
    fetchImpl: async () =>
      makeJsonResponse({
        id: "ChIJmissingcoords",
        formattedAddress: "Some Road, Chennai, India",
      }),
  });
  await assert.rejects(
    () =>
      missingCoordsProvider.getPlaceDetails(
        "ChIJmissingcoords",
        validSessionToken
      ),
    (error: unknown) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "MALFORMED_RESPONSE"
  );

  const foreignProvider = createGooglePlacesProvider({
    apiKey: "test-key",
    fetchImpl: async () =>
      makeJsonResponse({
        id: "ChIJforeign",
        formattedAddress: "1600 Amphitheatre Pkwy, Mountain View, CA, USA",
        location: { latitude: 37.422, longitude: -122.084 },
        addressComponents: [{ shortText: "US", types: ["country"] }],
      }),
  });
  await assert.rejects(
    () => foreignProvider.getPlaceDetails("ChIJforeign", validSessionToken),
    (error: unknown) =>
      error instanceof GooglePlacesProviderError &&
      error.code === "MALFORMED_RESPONSE"
  );
});
