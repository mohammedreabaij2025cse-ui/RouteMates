-- Host Fare Revision:
-- Allows a ride host to revise the confirmed total vehicle fare before ride
-- departure, bumping fare_revision via the existing rides UPDATE trigger while
-- preserving still-valid approved detour reviews for unchanged drop-offs.

BEGIN;

CREATE OR REPLACE FUNCTION public.revise_ride_total_fare(
  p_ride_id uuid,
  p_estimated_total_fare numeric,
  p_expected_revision bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_previous_revision bigint;
  v_new_revision bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;

  IF p_estimated_total_fare IS NULL
     OR p_estimated_total_fare = 'NaN'::numeric
     OR p_estimated_total_fare < 0
     OR p_estimated_total_fare > 1000000
     OR p_estimated_total_fare * 100 <> trunc(p_estimated_total_fare * 100) THEN
    RAISE EXCEPTION 'Total vehicle fare must be a valid non-negative amount with at most two decimal places';
  END IF;

  SELECT *
  INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;

  IF v_ride.host_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the ride host can revise the total vehicle fare';
  END IF;

  IF v_ride.status NOT IN ('open', 'ready_to_depart') THEN
    RAISE EXCEPTION 'Total vehicle fare cannot be revised after the ride starts or is cancelled';
  END IF;

  IF v_ride.departure_time <= now() THEN
    RAISE EXCEPTION 'Total vehicle fare cannot be revised after the scheduled departure time';
  END IF;

  SELECT *
  INTO v_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = p_ride_id
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.ride_fare_quote_revisions (ride_id, revision)
    VALUES (p_ride_id, 1)
    ON CONFLICT (ride_id) DO NOTHING;

    SELECT *
    INTO v_revision
    FROM public.ride_fare_quote_revisions
    WHERE ride_id = p_ride_id
    FOR UPDATE;
  END IF;

  IF p_expected_revision IS NULL OR v_revision.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Fare inputs changed; refresh before revising the total fare';
  END IF;

  IF v_ride.estimated_total_fare = p_estimated_total_fare THEN
    RETURN jsonb_build_object(
      'changed', false,
      'fare_revision', v_revision.revision,
      'estimated_total_fare', v_ride.estimated_total_fare
    );
  END IF;

  v_previous_revision := v_revision.revision;

  -- Updating estimated_total_fare fires routemates_fare_revision_rides_updated,
  -- which increments ride_fare_quote_revisions.revision and clears current_bundle_id.
  UPDATE public.rides
  SET estimated_total_fare = p_estimated_total_fare
  WHERE id = p_ride_id;

  SELECT revision
  INTO v_new_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = p_ride_id;

  -- Preserve already-approved detour reviews across this fare-only revision
  -- only when the passenger is still active, their approved join request still
  -- matches the exact drop-off, and no safety limit was exceeded.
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
  SELECT
    prev.ride_id,
    prev.student_id,
    req.id,
    prev.dropoff_location,
    prev.dropoff_place_id,
    v_new_revision,
    prev.classification,
    prev.baseline_distance_meters,
    prev.proposed_distance_meters,
    prev.additional_distance_meters,
    prev.baseline_duration_seconds,
    prev.proposed_duration_seconds,
    prev.additional_duration_seconds,
    prev.estimated_shared_fare_paise,
    prev.passenger_decision,
    prev.passenger_decided_at,
    prev.host_decision,
    prev.host_decided_at,
    now()
  FROM public.ride_detour_reviews AS prev
  JOIN public.ride_members AS member
    ON member.ride_id = prev.ride_id
   AND member.student_id = prev.student_id
   AND member.membership_status = 'active'
   AND member.role = 'member'
  JOIN public.ride_join_requests AS req
    ON req.ride_id = prev.ride_id
   AND req.student_id = prev.student_id
   AND req.status = 'approved'
   AND req.dropoff_location IS NOT DISTINCT FROM prev.dropoff_location
   AND req.dropoff_place_id IS NOT DISTINCT FROM prev.dropoff_place_id
  WHERE prev.ride_id = p_ride_id
    AND prev.route_revision = v_previous_revision
    AND prev.host_decision = 'approved'
    AND prev.passenger_decision = 'accepted'
    AND prev.classification <> 'safety_limit_exceeded'
  ON CONFLICT (ride_id, student_id, route_revision) DO NOTHING;

  RETURN jsonb_build_object(
    'changed', true,
    'fare_revision', v_new_revision,
    'estimated_total_fare', p_estimated_total_fare
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.revise_ride_total_fare(uuid, numeric, bigint)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revise_ride_total_fare(uuid, numeric, bigint)
  TO authenticated;

COMMIT;
