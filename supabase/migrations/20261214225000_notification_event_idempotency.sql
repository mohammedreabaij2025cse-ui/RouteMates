-- Corrective Notification Event Idempotency:
-- Replaces 10-second time-window deduplication with stable business-event keys
-- (fare revision number, join request ID, and ride cancellation key) enforced
-- by a partial unique index on public.notifications.

BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_key text;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_user_event_key_uidx
  ON public.notifications (user_id, event_key)
  WHERE event_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.publish_ride_fare_quote_bundle(
  p_payload_base64 text,
  p_signature_hex text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_secret_text text;
  v_secret bytea;
  v_payload_bytes bytea;
  v_expected_signature bytea;
  v_provided_signature bytea;
  v_difference integer := 0;
  v_index integer;
  v_payload jsonb;
  v_bundle_id uuid;
  v_ride_id uuid;
  v_revision bigint;
  v_issued_at timestamptz;
  v_expires_at timestamptz;
  v_ride public.rides%ROWTYPE;
  v_current_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_existing_bundle uuid;
  v_active_count integer;
  v_payload_count integer;
  v_participant jsonb;
  v_student_id uuid;
  v_role text;
  v_membership_role text;
  v_shared_fare_paise bigint;
  v_estimate_paise bigint;
  v_expected_estimate numeric;
  v_request_count integer;
  v_total_fare_paise numeric;
  v_event_key text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  IF p_payload_base64 IS NULL
     OR length(p_payload_base64) > 100000
     OR p_payload_base64 !~ '^[A-Za-z0-9+/]+={0,2}$'
     OR length(p_payload_base64) % 4 <> 0
     OR p_signature_hex IS NULL
     OR p_signature_hex !~ '^[0-9a-fA-F]{64}$' THEN
    RAISE EXCEPTION 'Invalid fare quote signature';
  END IF;

  SELECT decrypted_secret INTO v_secret_text
  FROM vault.decrypted_secrets
  WHERE name = 'routemates_fare_quote_hmac_secret'
  LIMIT 1;
  IF v_secret_text IS NULL THEN
    RAISE EXCEPTION 'Fare quote signing secret is not configured in Vault';
  END IF;

  v_secret := decode(v_secret_text, 'base64');
  IF octet_length(v_secret) <> 32 THEN
    RAISE EXCEPTION 'Fare quote signing secret must decode to 32 bytes';
  END IF;
  v_payload_bytes := decode(p_payload_base64, 'base64');
  IF v_payload_bytes IS NULL OR octet_length(v_payload_bytes) = 0 THEN
    RAISE EXCEPTION 'Invalid fare quote payload';
  END IF;
  v_expected_signature := extensions.hmac(v_payload_bytes, v_secret, 'sha256');
  v_provided_signature := decode(p_signature_hex, 'hex');
  IF octet_length(v_provided_signature) <> octet_length(v_expected_signature) THEN
    RAISE EXCEPTION 'Invalid fare quote signature';
  END IF;
  FOR v_index IN 0..octet_length(v_expected_signature) - 1 LOOP
    v_difference := v_difference |
      (get_byte(v_expected_signature, v_index) # get_byte(v_provided_signature, v_index));
  END LOOP;
  IF v_difference <> 0 THEN
    RAISE EXCEPTION 'Invalid fare quote signature';
  END IF;

  v_payload := convert_from(v_payload_bytes, 'UTF8')::jsonb;
  IF jsonb_typeof(v_payload) IS DISTINCT FROM 'object'
     OR v_payload->>'format_version' IS DISTINCT FROM '1'
     OR v_payload->>'algorithm_version' IS DISTINCT FROM 'route-segment-v1'
     OR jsonb_typeof(v_payload->'participants') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid fare quote payload';
  END IF;
  v_bundle_id := (v_payload->>'bundle_id')::uuid;
  v_ride_id := (v_payload->>'ride_id')::uuid;
  v_revision := (v_payload->>'fare_revision')::bigint;
  v_issued_at := (v_payload->>'issued_at')::timestamptz;
  v_expires_at := (v_payload->>'expires_at')::timestamptz;

  IF v_expires_at <= now()
     OR v_expires_at > v_issued_at + interval '15 minutes'
     OR v_issued_at < now() - interval '2 minutes'
     OR v_issued_at > now() + interval '1 minute'
     OR v_expires_at > now() + interval '16 minutes' THEN
    RAISE EXCEPTION 'Fare quote is expired or has an invalid validity window';
  END IF;

  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = v_ride_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;
  IF v_ride.host_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the ride host can publish fare quotes';
  END IF;
  IF v_ride.status NOT IN ('open', 'ready_to_depart')
     OR v_ride.departure_time <= now() THEN
    RAISE EXCEPTION 'Ride is no longer eligible for fare quotes';
  END IF;

  SELECT * INTO v_current_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = v_ride_id
  FOR UPDATE;
  IF NOT FOUND OR v_current_revision.revision <> v_revision THEN
    RAISE EXCEPTION 'Fare inputs changed; refresh the quote';
  END IF;

  IF v_payload->>'total_vehicle_fare_paise' IS NULL
     OR v_payload->>'total_vehicle_fare_paise' !~ '^(0|[1-9][0-9]*)$'
     OR v_ride.estimated_total_fare * 100 <>
        trunc(v_ride.estimated_total_fare * 100)
     OR (v_payload->>'total_vehicle_fare_paise')::numeric <>
        v_ride.estimated_total_fare * 100 THEN
    RAISE EXCEPTION 'Fare quote does not match the stored vehicle fare';
  END IF;

  SELECT bundle_id INTO v_existing_bundle
  FROM public.ride_fare_quote_bundles
  WHERE bundle_id = v_current_revision.current_bundle_id
    AND ride_id = v_ride_id
    AND fare_revision = v_revision
    AND expires_at > now();
  IF FOUND THEN
    RETURN v_existing_bundle;
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.ride_members
  WHERE ride_id = v_ride_id
    AND membership_status = 'active';
  v_payload_count := jsonb_array_length(v_payload->'participants');
  IF v_payload_count <> v_active_count OR v_active_count = 0 THEN
    RAISE EXCEPTION 'Fare quote must cover every active ride member';
  END IF;

  INSERT INTO public.ride_fare_quote_bundles (
    bundle_id, ride_id, fare_revision, issued_at, expires_at, payload, signature
  )
  VALUES (
    v_bundle_id, v_ride_id, v_revision, v_issued_at, v_expires_at,
    v_payload_bytes, v_provided_signature
  );

  FOR v_participant IN
    SELECT value FROM jsonb_array_elements(v_payload->'participants') AS item(value)
  LOOP
    IF jsonb_typeof(v_participant) IS DISTINCT FROM 'object'
       OR v_participant->>'student_id' IS NULL
       OR v_participant->>'role' IS NULL
       OR v_participant->>'role' NOT IN ('host', 'passenger')
       OR v_participant->>'shared_fare_paise' IS NULL
       OR v_participant->>'shared_fare_paise' !~ '^(0|[1-9][0-9]*)$'
       OR v_participant->>'individual_estimate_paise' IS NULL
       OR v_participant->>'individual_estimate_paise' !~ '^(0|[1-9][0-9]*)$' THEN
      RAISE EXCEPTION 'Invalid fare quote participant';
    END IF;

    v_student_id := (v_participant->>'student_id')::uuid;
    v_role := v_participant->>'role';
    v_shared_fare_paise := (v_participant->>'shared_fare_paise')::bigint;
    v_estimate_paise := (v_participant->>'individual_estimate_paise')::bigint;

    SELECT role INTO v_membership_role
    FROM public.ride_members
    WHERE ride_id = v_ride_id
      AND student_id = v_student_id
      AND membership_status = 'active';
    IF NOT FOUND
       OR (v_role = 'host') IS DISTINCT FROM (v_membership_role = 'host')
       OR (v_student_id = v_ride.host_id) IS DISTINCT FROM (v_role = 'host') THEN
      RAISE EXCEPTION 'Fare quote participant is not an active member';
    END IF;

    IF v_role = 'host' THEN
      v_expected_estimate := v_ride.estimated_individual_fare;
    ELSE
      SELECT count(*)::integer, min(estimated_individual_fare)
      INTO v_request_count, v_expected_estimate
      FROM public.ride_join_requests
      WHERE ride_id = v_ride_id
        AND student_id = v_student_id
        AND status = 'approved';
      IF v_request_count <> 1 THEN
        RAISE EXCEPTION 'Active passenger must have one approved join request';
      END IF;
    END IF;

    IF v_expected_estimate IS NULL
       OR v_expected_estimate < 0
       OR v_expected_estimate * 100 <> trunc(v_expected_estimate * 100)
       OR v_estimate_paise <> (v_expected_estimate * 100)::bigint THEN
      RAISE EXCEPTION 'Fare quote individual estimate does not match stored data';
    END IF;

    INSERT INTO public.ride_fare_quote_participants (
      bundle_id, ride_id, student_id, role,
      shared_fare_paise, individual_estimate_paise
    )
    VALUES (
      v_bundle_id, v_ride_id, v_student_id, v_role,
      v_shared_fare_paise, v_estimate_paise
    );
  END LOOP;

  SELECT COALESCE(sum(shared_fare_paise), 0)
  INTO v_total_fare_paise
  FROM public.ride_fare_quote_participants
  WHERE bundle_id = v_bundle_id;
  IF v_total_fare_paise <>
     (v_payload->>'total_vehicle_fare_paise')::numeric THEN
    RAISE EXCEPTION 'Participant fares do not equal the stored vehicle fare';
  END IF;

  UPDATE public.ride_fare_quote_revisions
  SET current_bundle_id = v_bundle_id,
      updated_at = now()
  WHERE ride_id = v_ride_id
    AND revision = v_revision;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fare inputs changed while publishing the quote';
  END IF;

  v_event_key := format('ride:%s:fare_rev:%s', v_ride_id, v_revision);

  INSERT INTO public.notifications (
    user_id,
    ride_id,
    type,
    message,
    event_key
  )
  SELECT
    member.student_id,
    v_ride_id,
    'fare_quote_published',
    'A new route-based fare quote is ready for your review.',
    v_event_key
  FROM public.ride_members AS member
  WHERE member.ride_id = v_ride_id
    AND member.membership_status = 'active'
    AND member.student_id <> v_ride.host_id
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

  RETURN v_bundle_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.publish_ride_fare_quote_bundle(text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_ride_fare_quote_bundle(text, text)
  TO authenticated;

DROP FUNCTION IF EXISTS public.notify_ride_event(uuid, text, uuid);

CREATE OR REPLACE FUNCTION public.notify_ride_event(
  p_ride_id uuid,
  p_event_type text,
  p_target_student_id uuid DEFAULT NULL,
  p_fare_revision bigint DEFAULT NULL,
  p_request_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_request public.ride_join_requests%ROWTYPE;
  v_target_revision bigint;
  v_event_key text;
  v_affected integer := 0;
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

    IF p_request_id IS NOT NULL THEN
      SELECT *
      INTO v_request
      FROM public.ride_join_requests
      WHERE id = p_request_id
        AND ride_id = p_ride_id
        AND student_id = auth.uid()
        AND status = 'pending';
    ELSE
      SELECT *
      INTO v_request
      FROM public.ride_join_requests
      WHERE ride_id = p_ride_id
        AND student_id = auth.uid()
        AND status = 'pending'
      ORDER BY requested_at DESC
      LIMIT 1;
    END IF;

    IF NOT FOUND THEN
      RETURN 0;
    END IF;

    v_event_key := format('join_request:%s:received', v_request.id);

    INSERT INTO public.notifications (user_id, ride_id, type, message, event_key)
    VALUES (
      v_ride.host_id,
      p_ride_id,
      'join_request_received',
      'A student requested to join your ride.',
      v_event_key
    )
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

    GET DIAGNOSTICS v_affected = ROW_COUNT;
    RETURN v_affected;
  END IF;

  IF v_ride.host_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the ride host can emit host ride notifications';
  END IF;

  IF p_event_type IN ('join_request_approved', 'join_request_rejected') THEN
    IF p_target_student_id IS NULL OR p_target_student_id = v_ride.host_id THEN
      RETURN 0;
    END IF;

    IF p_request_id IS NOT NULL THEN
      SELECT *
      INTO v_request
      FROM public.ride_join_requests
      WHERE id = p_request_id
        AND ride_id = p_ride_id
        AND student_id = p_target_student_id
        AND status = CASE
          WHEN p_event_type = 'join_request_approved' THEN 'approved'
          ELSE 'rejected'
        END;
    ELSE
      SELECT *
      INTO v_request
      FROM public.ride_join_requests
      WHERE ride_id = p_ride_id
        AND student_id = p_target_student_id
        AND status = CASE
          WHEN p_event_type = 'join_request_approved' THEN 'approved'
          ELSE 'rejected'
        END
      ORDER BY updated_at DESC
      LIMIT 1;
    END IF;

    IF NOT FOUND THEN
      RETURN 0;
    END IF;

    v_event_key := format('join_request:%s:%s', v_request.id, p_event_type);

    INSERT INTO public.notifications (user_id, ride_id, type, message, event_key)
    VALUES (
      p_target_student_id,
      p_ride_id,
      p_event_type,
      CASE
        WHEN p_event_type = 'join_request_approved'
          THEN 'Your request to join this ride was approved.'
        ELSE 'Your request to join this ride was declined.'
      END,
      v_event_key
    )
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

    GET DIAGNOSTICS v_affected = ROW_COUNT;
    RETURN v_affected;
  END IF;

  IF p_event_type = 'fare_revised' THEN
    SELECT *
    INTO v_revision
    FROM public.ride_fare_quote_revisions
    WHERE ride_id = p_ride_id;

    IF NOT FOUND OR v_revision.current_bundle_id IS NULL THEN
      RETURN 0;
    END IF;

    v_target_revision := COALESCE(p_fare_revision, v_revision.revision);
    IF v_target_revision IS DISTINCT FROM v_revision.revision THEN
      RETURN 0;
    END IF;

    v_event_key := format('ride:%s:fare_rev:%s', p_ride_id, v_target_revision);

    INSERT INTO public.notifications (user_id, ride_id, type, message, event_key)
    SELECT
      member.student_id,
      p_ride_id,
      'fare_revised',
      'The host revised the total vehicle fare and published an updated quote.',
      v_event_key
    FROM public.ride_members AS member
    WHERE member.ride_id = p_ride_id
      AND member.membership_status = 'active'
      AND member.student_id <> v_ride.host_id
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL
    DO UPDATE SET
      type = 'fare_revised',
      message = 'The host revised the total vehicle fare and published an updated quote.',
      is_read = false,
      read_at = NULL
    WHERE notifications.type = 'fare_quote_published';

    GET DIAGNOSTICS v_affected = ROW_COUNT;
    RETURN v_affected;
  END IF;

  IF p_event_type = 'ride_cancelled' THEN
    IF v_ride.status <> 'cancelled' THEN
      RETURN 0;
    END IF;

    v_event_key := format('ride:%s:cancelled', p_ride_id);

    INSERT INTO public.notifications (user_id, ride_id, type, message, event_key)
    SELECT
      member.student_id,
      p_ride_id,
      'ride_cancelled',
      'A ride you joined was cancelled by the host.',
      v_event_key
    FROM public.ride_members AS member
    WHERE member.ride_id = p_ride_id
      AND member.membership_status = 'active'
      AND member.student_id <> v_ride.host_id
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

    GET DIAGNOSTICS v_affected = ROW_COUNT;
    RETURN v_affected;
  END IF;

  RAISE EXCEPTION 'Unsupported notification event type';
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.notify_ride_event(uuid, text, uuid, bigint, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notify_ride_event(uuid, text, uuid, bigint, uuid)
  TO authenticated;

COMMIT;
