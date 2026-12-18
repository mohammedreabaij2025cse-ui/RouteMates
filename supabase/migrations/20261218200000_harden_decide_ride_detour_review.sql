-- Harden public.decide_ride_detour_review(...) against along-the-way decisions
-- and duplicate/conflicting host decisions for the same (ride_id, student_id, route_revision).

BEGIN;

CREATE OR REPLACE FUNCTION public.decide_ride_detour_review(
  p_ride_id uuid,
  p_student_id uuid,
  p_route_revision bigint,
  p_decision text,
  p_dropoff_location text,
  p_dropoff_place_id text,
  p_classification text,
  p_baseline_distance_meters integer,
  p_proposed_distance_meters integer,
  p_additional_distance_meters integer,
  p_baseline_duration_seconds integer,
  p_proposed_duration_seconds integer,
  p_additional_duration_seconds integer,
  p_estimated_shared_fare_paise bigint
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_request public.ride_join_requests%ROWTYPE;
  v_existing_review public.ride_detour_reviews%ROWTYPE;
  v_review_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid host detour decision';
  END IF;
  IF p_classification = 'along_the_way' THEN
    RAISE EXCEPTION 'Along-the-way drop-offs do not require host detour decisions';
  END IF;
  IF p_classification = 'safety_limit_exceeded' AND p_decision = 'approved' THEN
    RAISE EXCEPTION 'Host approval cannot override mandatory detour safety limits';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;
  IF v_ride.host_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the ride host can approve or reject detours';
  END IF;
  IF v_ride.status NOT IN ('open', 'ready_to_depart')
     OR v_ride.departure_time <= now() THEN
    RAISE EXCEPTION 'Ride is no longer eligible for detour decisions';
  END IF;

  SELECT * INTO v_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_revision.revision <> p_route_revision THEN
    RAISE EXCEPTION 'Route inputs changed; refresh before deciding on this detour';
  END IF;

  SELECT * INTO v_request
  FROM public.ride_join_requests
  WHERE ride_id = p_ride_id
    AND student_id = p_student_id
    AND status IN ('approved', 'pending')
  ORDER BY requested_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Passenger join request not found';
  END IF;

  IF v_request.dropoff_location IS DISTINCT FROM p_dropoff_location
     OR v_request.dropoff_place_id IS DISTINCT FROM p_dropoff_place_id THEN
    RAISE EXCEPTION 'Passenger drop-off changed; refresh before deciding on this detour';
  END IF;

  SELECT * INTO v_existing_review
  FROM public.ride_detour_reviews
  WHERE ride_id = p_ride_id
    AND student_id = p_student_id
    AND route_revision = v_revision.revision
  FOR UPDATE;

  IF FOUND AND v_existing_review.host_decision IN ('approved', 'rejected') THEN
    IF v_existing_review.host_decision = p_decision THEN
      RAISE EXCEPTION 'This detour has already been % for the current route revision', p_decision;
    END IF;
    RAISE EXCEPTION 'Conflicting detour decision: passenger detour was already % for this route revision', v_existing_review.host_decision;
  END IF;

  INSERT INTO public.ride_detour_reviews (
    ride_id,
    student_id,
    join_request_id,
    dropoff_location,
    dropoff_place_id,
    route_revision,
    classification,
    baseline_distance_meters,
    proposed_distance_meters,
    additional_distance_meters,
    baseline_duration_seconds,
    proposed_duration_seconds,
    additional_duration_seconds,
    estimated_shared_fare_paise,
    passenger_decision,
    passenger_decided_at,
    host_decision,
    host_decided_at,
    updated_at
  )
  VALUES (
    p_ride_id,
    p_student_id,
    v_request.id,
    p_dropoff_location,
    p_dropoff_place_id,
    v_revision.revision,
    p_classification,
    p_baseline_distance_meters,
    p_proposed_distance_meters,
    p_additional_distance_meters,
    p_baseline_duration_seconds,
    p_proposed_duration_seconds,
    p_additional_duration_seconds,
    p_estimated_shared_fare_paise,
    'accepted',
    now(),
    p_decision,
    now(),
    now()
  )
  ON CONFLICT (ride_id, student_id, route_revision)
  DO UPDATE SET
    join_request_id = EXCLUDED.join_request_id,
    dropoff_location = EXCLUDED.dropoff_location,
    dropoff_place_id = EXCLUDED.dropoff_place_id,
    classification = EXCLUDED.classification,
    baseline_distance_meters = EXCLUDED.baseline_distance_meters,
    proposed_distance_meters = EXCLUDED.proposed_distance_meters,
    additional_distance_meters = EXCLUDED.additional_distance_meters,
    baseline_duration_seconds = EXCLUDED.baseline_duration_seconds,
    proposed_duration_seconds = EXCLUDED.proposed_duration_seconds,
    additional_duration_seconds = EXCLUDED.additional_duration_seconds,
    estimated_shared_fare_paise = EXCLUDED.estimated_shared_fare_paise,
    host_decision = EXCLUDED.host_decision,
    host_decided_at = now(),
    updated_at = now()
  RETURNING id INTO v_review_id;

  IF p_student_id <> v_ride.host_id THEN
    IF p_decision = 'approved' THEN
      INSERT INTO public.notifications (user_id, ride_id, type, message)
      VALUES (
        p_student_id,
        p_ride_id,
        'detour_approved',
        'The host approved your requested detour. Review your updated fare quote.'
      );
    ELSE
      INSERT INTO public.notifications (user_id, ride_id, type, message)
      VALUES (
        p_student_id,
        p_ride_id,
        'detour_rejected',
        'The host declined your requested detour. Please choose another drop-off or withdraw your request.'
      );
    END IF;
  END IF;

  RETURN v_review_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.decide_ride_detour_review(
  uuid, uuid, bigint, text, text, text, text,
  integer, integer, integer, integer, integer, integer, bigint
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.decide_ride_detour_review(
  uuid, uuid, bigint, text, text, text, text,
  integer, integer, integer, integer, integer, integer, bigint
) TO authenticated;

COMMIT;
