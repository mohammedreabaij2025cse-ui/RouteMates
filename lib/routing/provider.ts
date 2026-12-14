export interface GeoCoordinate {
  latitude: number;
  longitude: number;
}

export interface GeocodingResult extends GeoCoordinate {
  displayAddress: string;
  providerPlaceId: string | null;
}

export interface RouteWaypoint {
  id: string;
  location: GeoCoordinate;
}

export type DrivingRouteWaypoint =
  | {
      id: string;
      address: string;
      location?: never;
      placeId?: never;
    }
  | {
      id: string;
      location: GeoCoordinate;
      address?: never;
      placeId?: never;
    }
  | {
      id: string;
      placeId: string;
      address?: never;
      location?: never;
    };

export interface DrivingRouteRequest {
  origin: DrivingRouteWaypoint;
  destination: DrivingRouteWaypoint;
  intermediateStops: readonly DrivingRouteWaypoint[];
  polylineQuality?: "OVERVIEW" | "HIGH_QUALITY";
}

export interface DrivingRouteLeg {
  startLocation: RouteWaypoint;
  endLocation: RouteWaypoint;
  distanceMeters: number;
  durationSeconds?: number;
}

export interface DrivingRouteResult {
  /** Ordered coordinates describing the returned road route. */
  geometry: readonly GeoCoordinate[];
  /** Must equal the sum of the normalized, integer-meter leg distances. */
  totalDistanceMeters: number;
  /** Ordered origin-to-destination legs, with the input waypoint IDs preserved. */
  legs: readonly DrivingRouteLeg[];
}

export interface RoutingProvider {
  geocodeLocation?(query: string): Promise<GeocodingResult>;
  calculateDrivingRoute(
    request: DrivingRouteRequest
  ): Promise<DrivingRouteResult>;
}
