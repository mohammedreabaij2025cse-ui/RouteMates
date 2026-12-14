import type { GooglePlaceDetails } from "../places/google-places-provider.ts";

export function buildCreateJoinRequestRecord(
  rideId: string,
  studentId: string,
  estimatedIndividualFare: number,
  dropoff: GooglePlaceDetails
) {
  return {
    ride_id: rideId,
    student_id: studentId,
    status: "pending",
    dropoff_location: dropoff.formattedAddress,
    dropoff_place_id: dropoff.placeId,
    estimated_individual_fare: estimatedIndividualFare,
  };
}
