-- Lightweight per-user rate limiting for server-side Google Maps API calls.
-- Uses Supabase Postgres so limits are shared across Vercel serverless instances.

CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bucket text NOT NULL,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, bucket),
  CONSTRAINT api_rate_limits_bucket_check CHECK (
    bucket IN ('places_autocomplete', 'place_details', 'routes_compute')
  ),
  CONSTRAINT api_rate_limits_count_check CHECK (request_count >= 1)
);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC;
REVOKE ALL ON TABLE public.api_rate_limits FROM anon;
REVOKE ALL ON TABLE public.api_rate_limits FROM authenticated;

CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_bucket text,
  p_max_requests integer,
  p_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.api_rate_limits%ROWTYPE;
  v_window_end timestamptz;
  v_retry_after integer;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified college student account required';
  END IF;

  IF p_bucket IS NULL
     OR p_bucket NOT IN ('places_autocomplete', 'place_details', 'routes_compute') THEN
    RAISE EXCEPTION 'Unsupported rate-limit bucket';
  END IF;

  IF p_max_requests IS NULL OR p_max_requests < 1 OR p_max_requests > 1000 THEN
    RAISE EXCEPTION 'Invalid rate-limit max requests';
  END IF;

  IF p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid rate-limit window';
  END IF;

  INSERT INTO public.api_rate_limits (
    user_id,
    bucket,
    window_started_at,
    request_count
  )
  VALUES (v_user_id, p_bucket, v_now, 1)
  ON CONFLICT (user_id, bucket) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.api_rate_limits
  WHERE user_id = v_user_id
    AND bucket = p_bucket
  FOR UPDATE;

  v_window_end := v_row.window_started_at + make_interval(secs => p_window_seconds);

  IF v_window_end <= v_now THEN
    UPDATE public.api_rate_limits
    SET window_started_at = v_now,
        request_count = 1
    WHERE user_id = v_user_id
      AND bucket = p_bucket;

    RETURN jsonb_build_object(
      'allowed', true,
      'remaining', GREATEST(p_max_requests - 1, 0),
      'retry_after_seconds', 0
    );
  END IF;

  IF v_row.request_count >= p_max_requests THEN
    v_retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_window_end - v_now)))::integer);
    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'retry_after_seconds', v_retry_after
    );
  END IF;

  -- If the row was just inserted in this call, request_count is already 1 and
  -- window_started_at equals v_now, so avoid double-counting the initial request.
  IF v_row.window_started_at = v_now AND v_row.request_count = 1 THEN
    RETURN jsonb_build_object(
      'allowed', true,
      'remaining', GREATEST(p_max_requests - 1, 0),
      'retry_after_seconds', 0
    );
  END IF;

  UPDATE public.api_rate_limits
  SET request_count = v_row.request_count + 1
  WHERE user_id = v_user_id
    AND bucket = p_bucket;

  RETURN jsonb_build_object(
    'allowed', true,
    'remaining', GREATEST(p_max_requests - (v_row.request_count + 1), 0),
    'retry_after_seconds', 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(text, integer, integer) TO authenticated, service_role;
