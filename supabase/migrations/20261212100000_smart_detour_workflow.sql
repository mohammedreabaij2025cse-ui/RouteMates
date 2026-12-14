-- Smart Detour Workflow:
-- Stores passenger detour decisions and host detour approvals tied to the
-- exact ride, passenger, drop-off location/Place ID, and route revision.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ride_detour_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides (id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  join_request_id uuid REFERENCES public.ride_join_requests (id) ON DELETE CASCADE,
  dropoff_location text NOT NULL,
  dropoff_place_id text,
  route_revision bigint NOT NULL CHECK (route_revision > 0),
  classification text NOT NULL CHECK (
    classification IN ('along_the_way', 'detour_required', 'safety_limit_exceeded')
  ),
  baseline_distance_meters integer NOT NULL CHECK (baseline_distance_meters > 0),
  proposed_distance_meters integer NOT NULL CHECK (proposed_distance_meters > 0),
  additional_distance_meters integer NOT NULL CHECK (additional_distance_meters >= 0),
  baseline_duration_seconds integer NOT NULL CHECK (baseline_duration_seconds >= 0),
  proposed_duration_seconds integer NOT NULL CHECK (proposed_duration_seconds >= 0),
  additional_duration_seconds integer NOT NULL CHECK (additional_duration_seconds >= 0),
  estimated_shared_fare_paise bigint NOT NULL CHECK (estimated_shared_fare_paise >= 0),
  passenger_decision text NOT NULL DEFAULT 'pending' CHECK (
    passenger_decision IN ('pending', 'accepted', 'cancelled')
  ),
  passenger_decided_at timestamptz,
  host_decision text NOT NULL DEFAULT 'pending' CHECK (
    host_decision IN ('pending', 'approved', 'rejected')
  ),
  host_decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id, student_id, route_revision)
);

CREATE INDEX IF NOT EXISTS ride_detour_reviews_ride_revision_idx
  ON public.ride_detour_reviews (ride_id, route_revision, host_decision);

CREATE INDEX IF NOT EXISTS ride_detour_reviews_student_idx
  ON public.ride_detour_reviews (student_id, ride_id);

ALTER TABLE public.ride_detour_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ride_detour_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_detour_reviews TO authenticated;

DO $detour_policies$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ride_detour_reviews'
      AND policyname = 'Verified participants and hosts can view ride detour reviews'
  ) THEN
    CREATE POLICY "Verified participants and hosts can view ride detour reviews"
      ON public.ride_detour_reviews
      FOR SELECT
      TO authenticated
      USING (
        public.is_verified_student()
        AND (
          student_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.rides AS ride
            WHERE ride.id = ride_detour_reviews.ride_id
              AND ride.host_id = auth.uid()
          )
        )
      );
  END IF;
END;
$detour_policies$;

CREATE OR REPLACE FUNCTION public.get_ride_detour_preview_snapshot(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_snapshot jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;

  SELECT jsonb_build_object(
    'fare_revision', COALESCE(revision.revision, 1),
    'ride', jsonb_build_object(
      'id', ride.id,
      'host_id', ride.host_id,
      'pickup_location', ride.pickup_location,
      'pickup_latitude', ride.pickup_latitude,
      'pickup_longitude', ride.pickup_longitude,
      'destination', ride.destination,
      'destination_place_id', ride.destination_place_id,
      'departure_time', ride.departure_time,
      'status', ride.status,
      'estimated_total_fare', ride.estimated_total_fare,
      'estimated_individual_fare', ride.estimated_individual_fare
    ),
    'active_members', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'student_id', member.student_id,
            'role', member.role,
            'membership_status', member.membership_status
          ) ORDER BY member.student_id
        ),
        '[]'::jsonb
      )
      FROM public.ride_members AS member
      WHERE member.ride_id = ride.id
        AND member.membership_status = 'active'
    ),
    'approved_join_requests', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'student_id', request.student_id,
            'status', request.status,
            'dropoff_location', request.dropoff_location,
            'dropoff_place_id', request.dropoff_place_id,
            'estimated_individual_fare', request.estimated_individual_fare
          ) ORDER BY request.student_id
        ),
        '[]'::jsonb
      )
      FROM public.ride_join_requests AS request
      WHERE request.ride_id = ride.id
        AND request.status = 'approved'
    )
  )
  INTO v_snapshot
  FROM public.rides AS ride
  LEFT JOIN public.ride_fare_quote_revisions AS revision
    ON revision.ride_id = ride.id
  WHERE ride.id = p_ride_id
    AND ride.status IN ('open', 'ready_to_depart')
    AND ride.departure_time > now();

  IF v_snapshot IS NULL THEN
    RAISE EXCEPTION 'Ride is unavailable for detour preview';
  END IF;

  RETURN v_snapshot;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_ride_fare_input_snapshot(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_snapshot jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;

  SELECT jsonb_build_object(
    'fare_revision', revision.revision,
    'ride', jsonb_build_object(
      'id', ride.id,
      'host_id', ride.host_id,
      'pickup_location', ride.pickup_location,
      'pickup_latitude', ride.pickup_latitude,
      'pickup_longitude', ride.pickup_longitude,
      'destination', ride.destination,
      'destination_place_id', ride.destination_place_id,
      'departure_time', ride.departure_time,
      'status', ride.status,
      'estimated_total_fare', ride.estimated_total_fare,
      'estimated_individual_fare', ride.estimated_individual_fare
    ),
    'active_members', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'student_id', member.student_id,
            'role', member.role,
            'membership_status', member.membership_status
          ) ORDER BY member.student_id
        ),
        '[]'::jsonb
      )
      FROM public.ride_members AS member
      WHERE member.ride_id = ride.id
        AND member.membership_status = 'active'
    ),
    'approved_join_requests', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'student_id', request.student_id,
            'status', request.status,
            'dropoff_location', request.dropoff_location,
            'dropoff_place_id', request.dropoff_place_id,
            'estimated_individual_fare', request.estimated_individual_fare
          ) ORDER BY request.student_id
        ),
        '[]'::jsonb
      )
      FROM public.ride_join_requests AS request
      WHERE request.ride_id = ride.id
        AND request.status = 'approved'
    ),
    'approved_detour_reviews', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'student_id', review.student_id,
            'dropoff_location', review.dropoff_location,
            'dropoff_place_id', review.dropoff_place_id,
            'route_revision', review.route_revision,
            'classification', review.classification,
            'passenger_decision', review.passenger_decision,
            'host_decision', review.host_decision
          ) ORDER BY review.student_id
        ),
        '[]'::jsonb
      )
      FROM public.ride_detour_reviews AS review
      WHERE review.ride_id = ride.id
        AND review.route_revision = revision.revision
    )
  )
  INTO v_snapshot
  FROM public.rides AS ride
  JOIN public.ride_fare_quote_revisions AS revision
    ON revision.ride_id = ride.id
  WHERE ride.id = p_ride_id
    AND ride.host_id = auth.uid()
    AND ride.status IN ('open', 'ready_to_depart')
    AND ride.departure_time > now();

  IF v_snapshot IS NULL THEN
    RAISE EXCEPTION 'Ride is unavailable for quote calculation';
  END IF;

  RETURN v_snapshot;
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_passenger_detour_decision(
  p_ride_id uuid,
  p_join_request_id uuid,
  p_dropoff_location text,
  p_dropoff_place_id text,
  p_route_revision bigint,
  p_classification text,
  p_baseline_distance_meters integer,
  p_proposed_distance_meters integer,
  p_additional_distance_meters integer,
  p_baseline_duration_seconds integer,
  p_proposed_duration_seconds integer,
  p_additional_duration_seconds integer,
  p_estimated_shared_fare_paise bigint,
  p_passenger_decision text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_review_id uuid;
  v_host_decision text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  IF p_classification NOT IN ('along_the_way', 'detour_required') THEN
    RAISE EXCEPTION 'Detours exceeding safety limits cannot be accepted';
  END IF;
  IF p_passenger_decision NOT IN ('accepted', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid passenger detour decision';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;
  IF v_ride.host_id = auth.uid() THEN
    RAISE EXCEPTION 'Host cannot submit a passenger detour decision';
  END IF;
  IF v_ride.status NOT IN ('open', 'ready_to_depart')
     OR v_ride.departure_time <= now() THEN
    RAISE EXCEPTION 'Ride is no longer open for detour decisions';
  END IF;

  IF p_join_request_id IS NULL THEN
    RAISE EXCEPTION 'Join request is required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.ride_join_requests AS request
    WHERE request.id = p_join_request_id
      AND request.ride_id = p_ride_id
      AND request.student_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Join request does not belong to this ride and passenger';
  END IF;

  INSERT INTO public.ride_fare_quote_revisions (ride_id, revision)
  VALUES (p_ride_id, 1)
  ON CONFLICT (ride_id) DO NOTHING;

  SELECT * INTO v_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = p_ride_id
  FOR UPDATE;

  IF v_revision.revision <> p_route_revision THEN
    RAISE EXCEPTION 'Route inputs changed; refresh the detour preview';
  END IF;

  v_host_decision := CASE
    WHEN p_classification = 'along_the_way' THEN 'approved'
    ELSE 'pending'
  END;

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
    auth.uid(),
    p_join_request_id,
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
    p_passenger_decision,
    now(),
    v_host_decision,
    CASE WHEN v_host_decision = 'approved' THEN now() ELSE NULL END,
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
    passenger_decision = EXCLUDED.passenger_decision,
    passenger_decided_at = now(),
    host_decision = CASE
      WHEN EXCLUDED.classification = 'along_the_way' THEN 'approved'
      ELSE 'pending'
    END,
    host_decided_at = CASE
      WHEN EXCLUDED.classification = 'along_the_way' THEN now()
      ELSE NULL
    END,
    updated_at = now()
  RETURNING id INTO v_review_id;

  RETURN v_review_id;
END;
$function$;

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
  v_review_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid host detour decision';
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

  IF p_decision = 'rejected' THEN
    INSERT INTO public.notifications (user_id, ride_id, type, message)
    VALUES (
      p_student_id,
      p_ride_id,
      'detour_rejected',
      'The host declined your requested detour. Please choose another drop-off or withdraw your request.'
    );
  END IF;

  RETURN v_review_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.start_ride(p_ride_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_bundle public.ride_fare_quote_bundles%ROWTYPE;
  v_member_count integer;
  v_quote_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  SELECT * INTO v_ride
  FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ride not found'; END IF;
  IF v_ride.host_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the host can start this ride';
  END IF;
  IF v_ride.status NOT IN ('open', 'ready_to_depart') THEN
    RAISE EXCEPTION 'Ride cannot be started in its current status';
  END IF;
  IF v_ride.departure_time > now() THEN
    RAISE EXCEPTION 'Scheduled departure time has not arrived';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ride_members
    WHERE ride_id = v_ride.id
      AND student_id = v_ride.host_id
      AND role = 'host'
      AND membership_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Host membership is not active';
  END IF;

  SELECT count(*)::integer INTO v_member_count
  FROM public.ride_members
  WHERE ride_id = v_ride.id AND membership_status = 'active';
  IF v_member_count = 0 THEN
    RAISE EXCEPTION 'No active ride members found';
  END IF;

  SELECT * INTO v_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = v_ride.id FOR UPDATE;
  IF NOT FOUND OR v_revision.current_bundle_id IS NULL THEN
    RAISE EXCEPTION 'A current fare quote is required before starting';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.ride_detour_reviews AS review
    JOIN public.ride_members AS member
      ON member.ride_id = review.ride_id
     AND member.student_id = review.student_id
     AND member.membership_status = 'active'
    WHERE review.ride_id = v_ride.id
      AND review.route_revision = v_revision.revision
      AND review.classification = 'safety_limit_exceeded'
  ) THEN
    RAISE EXCEPTION 'A passenger drop-off exceeds mandatory detour safety limits';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.ride_detour_reviews AS review
    JOIN public.ride_members AS member
      ON member.ride_id = review.ride_id
     AND member.student_id = review.student_id
     AND member.membership_status = 'active'
    WHERE review.ride_id = v_ride.id
      AND review.route_revision = v_revision.revision
      AND review.classification = 'detour_required'
      AND review.host_decision IS DISTINCT FROM 'approved'
  ) THEN
    RAISE EXCEPTION 'All required host detour approvals must be completed before starting';
  END IF;

  SELECT * INTO v_bundle
  FROM public.ride_fare_quote_bundles
  WHERE bundle_id = v_revision.current_bundle_id
    AND ride_id = v_ride.id FOR UPDATE;
  IF NOT FOUND
     OR v_bundle.fare_revision <> v_revision.revision
     OR v_bundle.expires_at <= now() THEN
    RAISE EXCEPTION 'Fare quote is stale or expired; refresh it before starting';
  END IF;

  SELECT count(*)::integer INTO v_quote_count
  FROM public.ride_fare_quote_participants
  WHERE bundle_id = v_bundle.bundle_id AND ride_id = v_ride.id;
  IF v_quote_count <> v_member_count
     OR EXISTS (
       SELECT 1
       FROM public.ride_members AS member
       LEFT JOIN public.ride_fare_quote_participants AS participant
         ON participant.bundle_id = v_bundle.bundle_id
        AND participant.ride_id = member.ride_id
        AND participant.student_id = member.student_id
       WHERE member.ride_id = v_ride.id
         AND member.membership_status = 'active'
         AND (
           participant.student_id IS NULL
           OR participant.role IS DISTINCT FROM
             CASE WHEN member.role = 'host' THEN 'host' ELSE 'passenger' END
         )
     )
     OR EXISTS (
       SELECT 1
       FROM public.ride_fare_quote_participants AS participant
       LEFT JOIN public.ride_members AS member
         ON member.ride_id = participant.ride_id
        AND member.student_id = participant.student_id
        AND member.membership_status = 'active'
       WHERE participant.bundle_id = v_bundle.bundle_id
         AND member.student_id IS NULL
     ) THEN
    RAISE EXCEPTION 'Fare quote does not cover the current active members';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.ride_members AS member
    JOIN public.ride_fare_quote_participants AS participant
      ON participant.bundle_id = v_bundle.bundle_id
     AND participant.ride_id = member.ride_id
     AND participant.student_id = member.student_id
    LEFT JOIN public.ride_fare_consents AS consent
      ON consent.ride_id = member.ride_id
     AND consent.student_id = member.student_id
     AND consent.quote_bundle_id = v_bundle.bundle_id
     AND consent.agreed_shared_fare =
       participant.shared_fare_paise::numeric / 100
    WHERE member.ride_id = v_ride.id
      AND member.membership_status = 'active'
      AND member.role = 'member'
      AND participant.shared_fare_paise >
        participant.individual_estimate_paise
      AND consent.student_id IS NULL
  ) THEN
    RAISE EXCEPTION 'All passengers with a higher shared fare must consent to this quote';
  END IF;

  INSERT INTO public.notifications (user_id, ride_id, type, message)
  SELECT student_id, v_ride.id, 'ride_started',
    'Your RouteMates ride has started.'
  FROM public.ride_members
  WHERE ride_id = v_ride.id
    AND membership_status = 'active'
    AND student_id <> v_ride.host_id;
  INSERT INTO public.notifications (user_id, ride_id, type, message)
  SELECT student_id, v_ride.id, 'ride_started',
    'The ride has started. New joining requests are no longer accepted.'
  FROM public.ride_join_requests
  WHERE ride_id = v_ride.id AND status = 'pending';
  UPDATE public.ride_join_requests
  SET status = 'rejected', updated_at = now()
  WHERE ride_id = v_ride.id AND status = 'pending';
  UPDATE public.rides
  SET status = 'started', updated_at = now()
  WHERE id = v_ride.id;
  RETURN v_ride.id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_ride_detour_preview_snapshot(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.upsert_passenger_detour_decision(
  uuid, uuid, text, text, bigint, text, integer, integer, integer, integer, integer, integer, bigint, text
) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.decide_ride_detour_review(
  uuid, uuid, bigint, text, text, text, text, integer, integer, integer, integer, integer, integer, bigint
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_ride_detour_preview_snapshot(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_passenger_detour_decision(
  uuid, uuid, text, text, bigint, text, integer, integer, integer, integer, integer, integer, bigint, text
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decide_ride_detour_review(
  uuid, uuid, bigint, text, text, text, text, integer, integer, integer, integer, integer, integer, bigint
) TO authenticated;

COMMIT;
