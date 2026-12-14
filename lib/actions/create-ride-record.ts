import type { CreateRideInput } from "../validations/ride.ts";
import { recMainGate } from "../locations/rec-main-gate.ts";
import type { GooglePlaceDetails } from "../places/google-places-provider.ts";

type RideCreationFields = Omit<
  CreateRideInput,
  "destinationPlaceId" | "placesSessionToken"
>;

export function buildCreateRideRecord(
  hostId: string,
  input: RideCreationFields,
  destination: GooglePlaceDetails
) {
  return {
    host_id: hostId,
    pickup_location: recMainGate.displayName,
    pickup_latitude: recMainGate.latitude,
    pickup_longitude: recMainGate.longitude,
    destination: destination.formattedAddress,
    destination_place_id: destination.placeId,
    departure_time: input.departureTime,
    vehicle_type: input.vehicleType,
    capacity: input.capacity,
    estimated_total_fare: input.estimatedTotalFare,
    estimated_individual_fare: input.estimatedIndividualFare,
    join_deadline: input.joinDeadline,
    minimum_group_size: input.minimumGroupSize ?? null,
  };
}
