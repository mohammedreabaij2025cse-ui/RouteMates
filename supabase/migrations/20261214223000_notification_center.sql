-- RouteMates Notification Center:
-- 1. Ensures public.notifications has is_read, read_at, created_at, and index.
-- 2. Adds secure SECURITY DEFINER RPCs for mark-as-read and server-verified
--    ride event notifications (join request, approval/rejection, fare revision,
--    detour approval, ride cancellation) without duplicating existing events.
-- 3. Ensures public.notifications is included in supabase_realtime idempotently.

BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS is_read boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS notifications_user_read_created_idx
  ON public.notifications (user_id, is_read, created_at DESC);

DO $notification_policies$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'notifications'
      AND cmd = 'UPDATE'
  ) THEN
    CREATE POLICY "Verified students can update their own notifications"
      ON public.notifications
      FOR UPDATE
      TO authenticated
      USING (public.is_verified_student() AND user_id = auth.uid())
      WITH CHECK (public.is_verified_student() AND user_id = auth.uid());
  END IF;
END
$notification_policies$;

CREATE OR REPLACE FUNCTION public.mark_notification_read(
  p_notification_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;

  UPDATE public.notifications
  SET is_read = true,
      read_at = COALESCE(read_at, now())
  WHERE id = p_notification_id
    AND user_id = auth.uid()
    AND is_read = false;

  RETURN FOUND;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.mark_notification_read(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notification_read(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_all_notifications_read()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;

  UPDATE public.notifications
  SET is_read = true,
      read_at = COALESCE(read_at, now())
  WHERE user_id = auth.uid()
    AND is_read = false;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.mark_all_notifications_read()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_all_notifications_read()
  TO authenticated;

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

CREATE OR REPLACE FUNCTION public.notify_ride_event(
  p_ride_id uuid,
  p_event_type text,
  p_target_student_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_inserted integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;

  SELECT *
  INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  IF p_event_type = 'join_request_received' THEN
    IF v_ride.host_id = auth.uid() THEN
      RETURN 0;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.ride_join_requests AS req
      WHERE req.ride_id = p_ride_id
        AND req.student_id = auth.uid()
        AND req.status = 'pending'
    ) THEN
      RETURN 0;
    END IF;

    INSERT INTO public.notifications (user_id, ride_id, type, message)
    SELECT
      v_ride.host_id,
      p_ride_id,
      'join_request_received',
      'A student requested to join your ride.'
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.notifications AS existing
      WHERE existing.user_id = v_ride.host_id
        AND existing.ride_id = p_ride_id
        AND existing.type = 'join_request_received'
        AND existing.created_at > now() - interval '10 seconds'
    );
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
  END IF;

  IF v_ride.host_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the ride host can emit host ride notifications';
  END IF;

  IF p_event_type IN ('join_request_approved', 'join_request_rejected') THEN
    IF p_target_student_id IS NULL OR p_target_student_id = v_ride.host_id THEN
      RETURN 0;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.ride_join_requests AS req
      WHERE req.ride_id = p_ride_id
        AND req.student_id = p_target_student_id
        AND req.status = CASE
          WHEN p_event_type = 'join_request_approved' THEN 'approved'
          ELSE 'rejected'
        END
    ) THEN
      RETURN 0;
    END IF;

    INSERT INTO public.notifications (user_id, ride_id, type, message)
    SELECT
      p_target_student_id,
      p_ride_id,
      p_event_type,
      CASE
        WHEN p_event_type = 'join_request_approved'
          THEN 'Your request to join this ride was approved.'
        ELSE 'Your request to join this ride was declined.'
      END
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.notifications AS existing
      WHERE existing.user_id = p_target_student_id
        AND existing.ride_id = p_ride_id
        AND existing.type = p_event_type
        AND existing.created_at > now() - interval '10 seconds'
    );
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
  END IF;

  IF p_event_type = 'fare_revised' THEN
    SELECT *
    INTO v_revision
    FROM public.ride_fare_quote_revisions
    WHERE ride_id = p_ride_id;

    IF NOT FOUND OR v_revision.current_bundle_id IS NULL THEN
      RETURN 0;
    END IF;

    UPDATE public.notifications AS existing
    SET type = 'fare_revised',
        message = 'The host revised the total vehicle fare and published an updated quote.',
        is_read = false,
        read_at = NULL
    FROM public.ride_members AS member
    WHERE existing.ride_id = p_ride_id
      AND existing.user_id = member.student_id
      AND member.ride_id = p_ride_id
      AND member.membership_status = 'active'
      AND member.student_id <> v_ride.host_id
      AND existing.type = 'fare_quote_published'
      AND existing.created_at > now() - interval '10 seconds';

    INSERT INTO public.notifications (user_id, ride_id, type, message)
    SELECT
      member.student_id,
      p_ride_id,
      'fare_revised',
      'The host revised the total vehicle fare and published an updated quote.'
    FROM public.ride_members AS member
    WHERE member.ride_id = p_ride_id
      AND member.membership_status = 'active'
      AND member.student_id <> v_ride.host_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.notifications AS existing
        WHERE existing.user_id = member.student_id
          AND existing.ride_id = p_ride_id
          AND existing.type = 'fare_revised'
          AND existing.created_at > now() - interval '10 seconds'
      );
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
  END IF;

  IF p_event_type = 'ride_cancelled' THEN
    IF v_ride.status <> 'cancelled' THEN
      RETURN 0;
    END IF;

    INSERT INTO public.notifications (user_id, ride_id, type, message)
    SELECT
      member.student_id,
      p_ride_id,
      'ride_cancelled',
      'A ride you joined was cancelled by the host.'
    FROM public.ride_members AS member
    WHERE member.ride_id = p_ride_id
      AND member.membership_status = 'active'
      AND member.student_id <> v_ride.host_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.notifications AS existing
        WHERE existing.user_id = member.student_id
          AND existing.ride_id = p_ride_id
          AND existing.type = 'ride_cancelled'
          AND existing.created_at > now() - interval '10 seconds'
      );
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    RETURN v_inserted;
  END IF;

  RAISE EXCEPTION 'Unsupported notification event type';
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.notify_ride_event(uuid, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notify_ride_event(uuid, text, uuid)
  TO authenticated;

DO $realtime_notifications$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    END IF;
  END IF;
END
$realtime_notifications$;

COMMIT;
