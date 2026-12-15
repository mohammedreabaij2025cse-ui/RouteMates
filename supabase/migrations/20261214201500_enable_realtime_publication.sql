-- Supabase Realtime Publication:
-- Enables Postgres Changes for core ride, request, membership, detour, and
-- consent tables without exposing protected fare quote bundle/participant tables
-- or weakening existing RLS policies.

BEGIN;

DO $realtime_migration$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'rides',
    'ride_join_requests',
    'ride_members',
    'ride_detour_reviews',
    'ride_fare_consents'
  ];
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    FOREACH v_table IN ARRAY v_tables
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format(
          'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
          v_table
        );
      END IF;
    END LOOP;
  END IF;
END
$realtime_migration$;

COMMIT;
