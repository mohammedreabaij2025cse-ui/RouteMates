-- Harden consume_rate_limit so callers can only specify p_bucket.
-- All rate limits are enforced internally in PostgreSQL, and initial-row
-- insertion uses INSERT ... ON CONFLICT DO NOTHING RETURNING to count the
-- first request exactly once under concurrent calls.

DROP FUNCTION IF EXISTS public.consume_rate_limit(text, integer, integer);

CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_bucket text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_max_requests integer;
  v_window_seconds integer;
  v_inserted integer;
  v_row public.api_rate_limits%ROWTYPE;
  v_window_end timestamptz;
  v_retry_after integer;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified college student account required';
  END IF;

  CASE p_bucket
    WHEN 'places_autocomplete' THEN
      v_max_requests := 30;
      v_window_seconds := 60;
    WHEN 'place_details' THEN
      v_max_requests := 20;
      v_window_seconds := 60;
    WHEN 'routes_compute' THEN
      v_max_requests := 15;
      v_window_seconds := 60;
    ELSE
      RAISE EXCEPTION 'Unsupported rate-limit bucket';
  END CASE;

  INSERT INTO public.api_rate_limits (
    user_id,
    bucket,
    window_started_at,
    request_count
  )
  VALUES (v_user_id, p_bucket, v_now, 1)
  ON CONFLICT (user_id, bucket) DO NOTHING
  RETURNING 1 INTO v_inserted;

  IF v_inserted = 1 THEN
    RETURN jsonb_build_object(
      'allowed', true,
      'remaining', GREATEST(v_max_requests - 1, 0),
      'retry_after_seconds', 0
    );
  END IF;

  SELECT *
  INTO v_row
  FROM public.api_rate_limits
  WHERE user_id = v_user_id
    AND bucket = p_bucket
  FOR UPDATE;

  v_window_end := v_row.window_started_at + make_interval(secs => v_window_seconds);

  IF v_window_end <= v_now THEN
    UPDATE public.api_rate_limits
    SET window_started_at = v_now,
        request_count = 1
    WHERE user_id = v_user_id
      AND bucket = p_bucket;

    RETURN jsonb_build_object(
      'allowed', true,
      'remaining', GREATEST(v_max_requests - 1, 0),
      'retry_after_seconds', 0
    );
  END IF;

  IF v_row.request_count >= v_max_requests THEN
    v_retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_window_end - v_now)))::integer);
    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  END IF;

  UPDATE public.api_rate_limits
  SET request_count = v_row.request_count + 1
  WHERE user_id = v_user_id
    AND bucket = p_bucket;

  RETURN jsonb_build_object(
    'allowed', true,
    'remaining', GREATEST(v_max_requests - (v_row.request_count + 1), 0),
    'retry_after_seconds', 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(text) TO authenticated, service_role;
