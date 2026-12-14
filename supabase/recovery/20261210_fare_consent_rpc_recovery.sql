-- Transactional deployment/recovery for the route-based fare consent feature.
-- Creates missing quote relations without dropping or recreating existing
-- tables. Run the entire script as one batch; do not run selected sections.
-- The explicit transaction rolls back every change if a preflight or
-- deployment statement fails.
-- If execution stops before COMMIT, issue ROLLBACK before reusing that session.
-- Existing ride_fare_consents rows are preserved; the new quote_bundle_id
-- column remains nullable for legacy rows.
-- The Vault secret routemates_fare_quote_hmac_secret must be the same
-- base64-encoded 32-byte key configured as ROUTEMATES_FARE_QUOTE_HMAC_SECRET
-- on the server. This script validates it without returning the secret.

BEGIN;

DO $base_preflight$
DECLARE
  v_required record;
  v_table_oid oid;
  v_id_attnum smallint;
BEGIN
  FOR v_required IN
    SELECT *
    FROM (VALUES
      ('public', 'rides', 'id', 'uuid'),
      ('public', 'ride_fare_consents', 'ride_id', 'uuid'),
      ('public', 'ride_fare_consents', 'student_id', 'uuid'),
      ('public', 'ride_fare_consents', 'agreed_shared_fare', 'numeric'),
      ('public', 'ride_fare_consents', 'agreed_at', 'timestamptz')
    ) AS required(schema_name, table_name, column_name, expected_type)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS column_info
      WHERE column_info.table_schema = v_required.schema_name
        AND column_info.table_name = v_required.table_name
        AND column_info.column_name = v_required.column_name
        AND column_info.udt_name = v_required.expected_type
    ) THEN
      RAISE EXCEPTION
        'Deployment stopped: expected column %.%.% with type %',
        v_required.schema_name,
        v_required.table_name,
        v_required.column_name,
        v_required.expected_type;
    END IF;
  END LOOP;

  v_table_oid := to_regclass('public.rides');
  SELECT attribute.attnum::smallint
  INTO v_id_attnum
  FROM pg_attribute AS attribute
  WHERE attribute.attrelid = v_table_oid
    AND attribute.attname = 'id'
    AND NOT attribute.attisdropped;

  IF v_table_oid IS NULL
     OR v_id_attnum IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM pg_constraint AS constraint_info
       WHERE constraint_info.conrelid = v_table_oid
         AND constraint_info.contype = 'p'
         AND constraint_info.conkey = ARRAY[v_id_attnum]::smallint[]
     ) THEN
    RAISE EXCEPTION
      'Deployment stopped: public.rides.id must be its primary key';
  END IF;

  IF to_regclass('public.ride_join_requests') IS NULL THEN
    RAISE EXCEPTION
      'Deployment stopped: required table public.ride_join_requests is missing';
  END IF;
END;
$base_preflight$;

CREATE TABLE IF NOT EXISTS public.ride_fare_quote_bundles (
  bundle_id uuid PRIMARY KEY,
  ride_id uuid NOT NULL REFERENCES public.rides (id) ON DELETE CASCADE,
  fare_revision bigint NOT NULL CHECK (fare_revision > 0),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  payload bytea NOT NULL,
  signature bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id, bundle_id),
  CHECK (expires_at > issued_at)
);

CREATE TABLE IF NOT EXISTS public.ride_fare_quote_revisions (
  ride_id uuid PRIMARY KEY REFERENCES public.rides (id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  current_bundle_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (ride_id, current_bundle_id)
    REFERENCES public.ride_fare_quote_bundles (ride_id, bundle_id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS public.ride_fare_quote_participants (
  bundle_id uuid NOT NULL REFERENCES public.ride_fare_quote_bundles (bundle_id) ON DELETE CASCADE,
  ride_id uuid NOT NULL,
  student_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('host', 'passenger')),
  shared_fare_paise bigint NOT NULL CHECK (shared_fare_paise >= 0),
  individual_estimate_paise bigint NOT NULL CHECK (individual_estimate_paise >= 0),
  PRIMARY KEY (bundle_id, student_id),
  FOREIGN KEY (ride_id, bundle_id)
    REFERENCES public.ride_fare_quote_bundles (ride_id, bundle_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ride_fare_quote_bundles_ride_created_idx
  ON public.ride_fare_quote_bundles (ride_id, created_at DESC);

ALTER TABLE public.ride_join_requests
  ADD COLUMN IF NOT EXISTS dropoff_place_id text;

DO $preflight$
DECLARE
  v_required record;
  v_constraint record;
  v_table_oid oid;
  v_reference_oid oid;
  v_local_key smallint[];
  v_reference_key smallint[];
  v_constraint_found boolean;
  v_secret_text text;
  v_secret bytea;
BEGIN
  FOR v_required IN
    SELECT *
    FROM (VALUES
      ('public', 'ride_fare_quote_bundles', 'bundle_id'),
      ('public', 'ride_fare_quote_bundles', 'ride_id'),
      ('public', 'ride_fare_quote_bundles', 'fare_revision'),
      ('public', 'ride_fare_quote_bundles', 'issued_at'),
      ('public', 'ride_fare_quote_bundles', 'expires_at'),
      ('public', 'ride_fare_quote_bundles', 'payload'),
      ('public', 'ride_fare_quote_bundles', 'signature'),
      ('public', 'ride_fare_quote_bundles', 'created_at'),
      ('public', 'ride_fare_quote_revisions', 'ride_id'),
      ('public', 'ride_fare_quote_revisions', 'revision'),
      ('public', 'ride_fare_quote_revisions', 'current_bundle_id'),
      ('public', 'ride_fare_quote_revisions', 'updated_at'),
      ('public', 'ride_fare_quote_participants', 'bundle_id'),
      ('public', 'ride_fare_quote_participants', 'ride_id'),
      ('public', 'ride_fare_quote_participants', 'student_id'),
      ('public', 'ride_fare_quote_participants', 'role'),
      ('public', 'ride_fare_quote_participants', 'shared_fare_paise'),
      ('public', 'ride_fare_quote_participants', 'individual_estimate_paise'),
      ('public', 'ride_fare_consents', 'ride_id'),
      ('public', 'ride_fare_consents', 'student_id'),
      ('public', 'ride_fare_consents', 'agreed_shared_fare'),
      ('public', 'ride_fare_consents', 'agreed_at'),
      ('public', 'rides', 'id'),
      ('public', 'rides', 'host_id'),
      ('public', 'rides', 'pickup_location'),
      ('public', 'rides', 'pickup_latitude'),
      ('public', 'rides', 'pickup_longitude'),
      ('public', 'rides', 'destination'),
      ('public', 'rides', 'destination_place_id'),
      ('public', 'rides', 'departure_time'),
      ('public', 'rides', 'status'),
      ('public', 'rides', 'estimated_total_fare'),
      ('public', 'rides', 'estimated_individual_fare'),
      ('public', 'ride_members', 'ride_id'),
      ('public', 'ride_members', 'student_id'),
      ('public', 'ride_members', 'role'),
      ('public', 'ride_members', 'membership_status'),
      ('public', 'ride_join_requests', 'ride_id'),
      ('public', 'ride_join_requests', 'student_id'),
      ('public', 'ride_join_requests', 'status'),
      ('public', 'ride_join_requests', 'dropoff_location'),
      ('public', 'ride_join_requests', 'dropoff_place_id'),
      ('public', 'ride_join_requests', 'estimated_individual_fare'),
      ('public', 'notifications', 'user_id'),
      ('public', 'notifications', 'ride_id'),
      ('public', 'notifications', 'type'),
      ('public', 'notifications', 'message')
    ) AS required(schema_name, table_name, column_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS column_info
      WHERE column_info.table_schema = v_required.schema_name
        AND column_info.table_name = v_required.table_name
        AND column_info.column_name = v_required.column_name
    ) THEN
      RAISE EXCEPTION 'Recovery stopped: missing column %.%.%',
        v_required.schema_name, v_required.table_name, v_required.column_name;
    END IF;
  END LOOP;

  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION
      'Deployment stopped: Supabase Vault view vault.decrypted_secrets is missing';
  END IF;

  IF to_regprocedure('extensions.hmac(bytea,bytea,text)') IS NULL
     OR to_regprocedure('extensions.digest(bytea,text)') IS NULL THEN
    RAISE EXCEPTION
      'Deployment stopped: pgcrypto HMAC and digest functions are required in schema extensions';
  END IF;

  IF to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_verified_student()') IS NULL
     OR to_regprocedure('public.is_active_ride_member(uuid)') IS NULL
     OR to_regprocedure('public.start_ride(uuid)') IS NULL THEN
    RAISE EXCEPTION
      'Deployment stopped: required Supabase auth or RouteMates authorization functions are missing';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'ride_fare_quote_bundles',
        'ride_fare_quote_revisions',
        'ride_fare_quote_participants'
      )
  ) THEN
    RAISE EXCEPTION
      'Deployment stopped: quote tables must not have direct-access RLS policies';
  END IF;

  SELECT decrypted_secret
  INTO v_secret_text
  FROM vault.decrypted_secrets
  WHERE name = 'routemates_fare_quote_hmac_secret'
  LIMIT 1;

  IF v_secret_text IS NULL THEN
    RAISE EXCEPTION
      'Deployment stopped: configure routemates_fare_quote_hmac_secret in Supabase Vault';
  END IF;

  BEGIN
    v_secret := decode(v_secret_text, 'base64');
  EXCEPTION
    WHEN invalid_parameter_value THEN
      RAISE EXCEPTION
        'Deployment stopped: the Vault fare-quote HMAC secret must be base64 encoded';
  END;

  IF octet_length(v_secret) <> 32
     OR encode(v_secret, 'base64') <> v_secret_text THEN
    RAISE EXCEPTION
      'Deployment stopped: the Vault fare-quote HMAC secret must be canonical base64 for 32 bytes';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'Recovery stopped: Supabase anon/authenticated roles are missing';
  END IF;

  FOR v_constraint IN
    SELECT *
    FROM (VALUES
      ('public.rides', 'p', ARRAY['id']::text[],
       NULL::text, ARRAY[]::text[], NULL::text, false, false),
      ('public.ride_fare_quote_bundles', 'p', ARRAY['bundle_id']::text[],
       NULL::text, ARRAY[]::text[], NULL::text, false, false),
      ('public.ride_fare_quote_bundles', 'u', ARRAY['ride_id', 'bundle_id']::text[],
       NULL::text, ARRAY[]::text[], NULL::text, false, false),
      ('public.ride_fare_quote_bundles', 'f', ARRAY['ride_id']::text[],
       'public.rides', ARRAY['id']::text[], 'c', false, false),
      ('public.ride_fare_quote_revisions', 'p', ARRAY['ride_id']::text[],
       NULL::text, ARRAY[]::text[], NULL::text, false, false),
      ('public.ride_fare_quote_revisions', 'f', ARRAY['ride_id']::text[],
       'public.rides', ARRAY['id']::text[], 'c', false, false),
      ('public.ride_fare_quote_revisions', 'f',
       ARRAY['ride_id', 'current_bundle_id']::text[],
       'public.ride_fare_quote_bundles', ARRAY['ride_id', 'bundle_id']::text[],
       'a', true, true),
      ('public.ride_fare_quote_participants', 'p',
       ARRAY['bundle_id', 'student_id']::text[],
       NULL::text, ARRAY[]::text[], NULL::text, false, false),
      ('public.ride_fare_quote_participants', 'f', ARRAY['bundle_id']::text[],
       'public.ride_fare_quote_bundles', ARRAY['bundle_id']::text[],
       'c', false, false),
      ('public.ride_fare_quote_participants', 'f',
       ARRAY['ride_id', 'bundle_id']::text[],
       'public.ride_fare_quote_bundles', ARRAY['ride_id', 'bundle_id']::text[],
       'c', false, false),
      ('public.ride_fare_consents', 'p',
       ARRAY['ride_id', 'student_id']::text[],
       NULL::text, ARRAY[]::text[], NULL::text, false, false)
    ) AS expected(
      table_name, constraint_type, local_columns, reference_table,
      reference_columns, delete_action, is_deferrable, initially_deferred
    )
  LOOP
    v_table_oid := to_regclass(v_constraint.table_name);
    SELECT array_agg(attribute.attnum::smallint ORDER BY key_column.ordinality)
    INTO v_local_key
    FROM unnest(v_constraint.local_columns)
      WITH ORDINALITY AS key_column(column_name, ordinality)
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = v_table_oid
     AND attribute.attname = key_column.column_name
     AND NOT attribute.attisdropped;

    IF v_table_oid IS NULL
       OR cardinality(v_local_key) <> cardinality(v_constraint.local_columns) THEN
      RAISE EXCEPTION 'Recovery stopped: missing key columns on %',
        v_constraint.table_name;
    END IF;

    IF v_constraint.reference_table IS NOT NULL THEN
      v_reference_oid := to_regclass(v_constraint.reference_table);
      SELECT array_agg(attribute.attnum::smallint ORDER BY key_column.ordinality)
      INTO v_reference_key
      FROM unnest(v_constraint.reference_columns)
        WITH ORDINALITY AS key_column(column_name, ordinality)
      JOIN pg_attribute AS attribute
        ON attribute.attrelid = v_reference_oid
       AND attribute.attname = key_column.column_name
       AND NOT attribute.attisdropped;

      IF v_reference_oid IS NULL
         OR cardinality(v_reference_key) <>
            cardinality(v_constraint.reference_columns) THEN
        RAISE EXCEPTION 'Recovery stopped: missing referenced key columns on %',
          v_constraint.reference_table;
      END IF;
    ELSE
      v_reference_oid := NULL;
      v_reference_key := NULL;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM pg_constraint AS constraint_info
      WHERE constraint_info.conrelid = v_table_oid
        AND constraint_info.contype::text = v_constraint.constraint_type
        AND constraint_info.conkey = v_local_key
        AND (
          v_reference_oid IS NULL
          OR (
            constraint_info.confrelid = v_reference_oid
            AND constraint_info.confkey = v_reference_key
            AND constraint_info.confupdtype::text = 'a'
            AND constraint_info.confmatchtype::text = 's'
            AND constraint_info.confdeltype::text =
              v_constraint.delete_action
          )
        )
        AND constraint_info.condeferrable = v_constraint.is_deferrable
        AND constraint_info.condeferred = v_constraint.initially_deferred
    )
    INTO v_constraint_found;

    IF NOT v_constraint_found THEN
      RAISE EXCEPTION
        'Recovery stopped: missing or incompatible % constraint on % (%)',
        v_constraint.constraint_type,
        v_constraint.table_name,
        array_to_string(v_constraint.local_columns, ', ');
    END IF;
  END LOOP;
END;
$preflight$;

DO $fare_revision_preflight$
DECLARE
  v_function record;
  v_function_oid oid;
  v_proc record;
  v_trigger record;
  v_expected_function_oid oid;
  v_ensure_function_oid oid;
  v_bump_function_oid oid;
  v_trigger_count integer;
BEGIN
  FOR v_function IN
    SELECT *
    FROM (VALUES
      ('public.ensure_ride_fare_revision()',
       ARRAY[
         '62713560c471a933fe06812ae4ce28b945cf99d296794a37596135bfb3c2f713'
       ]::text[]),
      ('public.bump_ride_fare_revision()',
       ARRAY[
         'd39c3cdee771f73800b3158862d18aa39d18b3e23fffb4c7099d025cbf1d38c6',
         'cf5d7da1cbd2b184da5b91da158ca082b501485349e804567eb28ab00d8c39f2'
       ]::text[])
    ) AS expected(signature, source_hashes)
  LOOP
    v_function_oid := to_regprocedure(v_function.signature);
    IF v_function_oid IS NOT NULL THEN
      SELECT proc.prosrc, proc.prolang, proc.prosecdef, proc.proconfig,
             proc.prorettype, proc.provolatile, proc.proparallel,
             proc.proisstrict, proc.proleakproof, proc.proretset,
             proc.pronargdefaults
      INTO v_proc
      FROM pg_proc AS proc
      WHERE proc.oid = v_function_oid;

      IF encode(
           extensions.digest(
             convert_to(replace(v_proc.prosrc, E'\r\n', E'\n'), 'UTF8'),
             'sha256'
           ),
           'hex'
         ) <> ALL (v_function.source_hashes)
         OR v_proc.prolang IS DISTINCT FROM (
           SELECT language.oid FROM pg_language AS language
           WHERE language.lanname = 'plpgsql'
         )
         OR v_proc.prosecdef IS DISTINCT FROM true
         OR v_proc.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
         OR v_proc.prorettype IS DISTINCT FROM 'pg_catalog.trigger'::regtype
         OR v_proc.provolatile IS DISTINCT FROM 'v'
         OR v_proc.proparallel IS DISTINCT FROM 'u'
         OR v_proc.proisstrict IS DISTINCT FROM false
         OR v_proc.proleakproof IS DISTINCT FROM false
         OR v_proc.proretset IS DISTINCT FROM false
         OR v_proc.pronargdefaults IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION
          'Recovery stopped: % exists with an unknown or customized definition',
          v_function.signature;
      END IF;
    END IF;
  END LOOP;

  FOR v_trigger IN
    SELECT *
    FROM (VALUES
      ('public.rides'::regclass, 'routemates_fare_revision_rides_created',
       5, 'public.ensure_ride_fare_revision()'),
      ('public.rides'::regclass, 'routemates_fare_revision_rides_updated',
       19, 'public.bump_ride_fare_revision()'),
      ('public.ride_members'::regclass, 'routemates_fare_revision_members',
       31, 'public.bump_ride_fare_revision()'),
      ('public.ride_join_requests'::regclass, 'routemates_fare_revision_requests',
       31, 'public.bump_ride_fare_revision()')
    ) AS expected(table_oid, trigger_name, expected_type, function_signature)
  LOOP
    SELECT count(*)::integer
    INTO v_trigger_count
    FROM pg_trigger AS trigger_info
    WHERE trigger_info.tgname = v_trigger.trigger_name
      AND NOT trigger_info.tgisinternal;

    IF v_trigger_count > 1 THEN
      RAISE EXCEPTION 'Recovery stopped: trigger name % is attached more than once',
        v_trigger.trigger_name;
    END IF;

    IF v_trigger_count = 1 THEN
      v_expected_function_oid := to_regprocedure(v_trigger.function_signature);
      IF v_expected_function_oid IS NULL OR NOT EXISTS (
        SELECT 1
        FROM pg_trigger AS trigger_info
        WHERE trigger_info.tgname = v_trigger.trigger_name
          AND trigger_info.tgrelid = v_trigger.table_oid
          AND NOT trigger_info.tgisinternal
          AND trigger_info.tgtype = v_trigger.expected_type
          AND trigger_info.tgfoid = v_expected_function_oid
          AND trigger_info.tgenabled = 'O'
          AND trigger_info.tgnargs = 0
          AND trigger_info.tgqual IS NULL
          AND trigger_info.tgconstraint = 0
      ) THEN
        RAISE EXCEPTION
          'Recovery stopped: trigger % has an unexpected table, timing, event, function, or condition',
          v_trigger.trigger_name;
      END IF;
    END IF;
  END LOOP;

  v_ensure_function_oid :=
    to_regprocedure('public.ensure_ride_fare_revision()');
  v_bump_function_oid :=
    to_regprocedure('public.bump_ride_fare_revision()');

  IF EXISTS (
    SELECT 1
    FROM pg_trigger AS trigger_info
    WHERE NOT trigger_info.tgisinternal
      AND trigger_info.tgfoid IN (
        v_ensure_function_oid,
        v_bump_function_oid
      )
      AND NOT (
        (
          trigger_info.tgrelid = 'public.rides'::regclass
          AND trigger_info.tgname = 'routemates_fare_revision_rides_created'
          AND trigger_info.tgfoid = v_ensure_function_oid
        )
        OR (
          trigger_info.tgrelid = 'public.rides'::regclass
          AND trigger_info.tgname = 'routemates_fare_revision_rides_updated'
          AND trigger_info.tgfoid = v_bump_function_oid
        )
        OR (
          trigger_info.tgrelid = 'public.ride_members'::regclass
          AND trigger_info.tgname = 'routemates_fare_revision_members'
          AND trigger_info.tgfoid = v_bump_function_oid
        )
        OR (
          trigger_info.tgrelid = 'public.ride_join_requests'::regclass
          AND trigger_info.tgname = 'routemates_fare_revision_requests'
          AND trigger_info.tgfoid = v_bump_function_oid
        )
      )
  ) THEN
    RAISE EXCEPTION
      'Recovery stopped: an additional trigger uses a fare revision function';
  END IF;
END;
$fare_revision_preflight$;

ALTER TABLE public.ride_fare_consents
  ADD COLUMN IF NOT EXISTS quote_bundle_id uuid
  REFERENCES public.ride_fare_quote_bundles (bundle_id);

DO $consent_bundle_fk$
DECLARE
  v_quote_bundle_attnum smallint;
  v_matching_fk_count integer;
  v_any_fk_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'ride_fare_consents'
      AND column_name = 'quote_bundle_id'
      AND data_type = 'uuid'
  ) THEN
    RAISE EXCEPTION 'Recovery stopped: ride_fare_consents.quote_bundle_id must be uuid';
  END IF;

  SELECT attnum INTO v_quote_bundle_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.ride_fare_consents'::regclass
    AND attname = 'quote_bundle_id'
    AND NOT attisdropped;

  SELECT count(*)::integer INTO v_any_fk_count
  FROM pg_constraint AS constraint_info
  WHERE constraint_info.conrelid = 'public.ride_fare_consents'::regclass
    AND constraint_info.contype = 'f'
    AND v_quote_bundle_attnum = ANY (constraint_info.conkey);

  SELECT count(*)::integer INTO v_matching_fk_count
  FROM pg_constraint AS constraint_info
  WHERE constraint_info.conrelid = 'public.ride_fare_consents'::regclass
    AND constraint_info.contype = 'f'
    AND constraint_info.confrelid =
      'public.ride_fare_quote_bundles'::regclass
    AND constraint_info.conkey = ARRAY[v_quote_bundle_attnum]::smallint[]
    AND constraint_info.confkey = ARRAY[
      (
        SELECT attribute.attnum
        FROM pg_attribute AS attribute
        WHERE attribute.attrelid =
          'public.ride_fare_quote_bundles'::regclass
          AND attribute.attname = 'bundle_id'
          AND NOT attribute.attisdropped
      )
    ]::smallint[]
    AND constraint_info.confupdtype = 'a'
    AND constraint_info.confmatchtype = 's'
    AND constraint_info.confdeltype = 'a'
    AND NOT constraint_info.condeferrable
    AND NOT constraint_info.condeferred;

  IF v_any_fk_count = 0 THEN
    ALTER TABLE public.ride_fare_consents
      ADD CONSTRAINT ride_fare_consents_quote_bundle_id_fkey
      FOREIGN KEY (quote_bundle_id)
      REFERENCES public.ride_fare_quote_bundles (bundle_id);
  ELSIF v_any_fk_count <> 1 OR v_matching_fk_count <> 1 THEN
    RAISE EXCEPTION
      'Recovery stopped: quote_bundle_id has an unexpected foreign key definition';
  END IF;

  IF v_quote_bundle_attnum IS NULL OR NOT EXISTS (
    SELECT 1
    FROM pg_constraint AS constraint_info
    WHERE constraint_info.conrelid = 'public.ride_fare_consents'::regclass
      AND constraint_info.contype = 'f'
      AND constraint_info.conkey = ARRAY[v_quote_bundle_attnum]::smallint[]
      AND constraint_info.confrelid =
        'public.ride_fare_quote_bundles'::regclass
  ) THEN
    RAISE EXCEPTION
      'Recovery stopped: expected quote_bundle_id foreign key was not created';
  END IF;
END;
$consent_bundle_fk$;

CREATE INDEX IF NOT EXISTS ride_fare_consents_quote_bundle_idx
  ON public.ride_fare_consents (quote_bundle_id);

ALTER TABLE public.ride_fare_quote_bundles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_fare_quote_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_fare_quote_participants ENABLE ROW LEVEL SECURITY;

-- Quote tables are accessed only through the authorized SECURITY DEFINER RPCs.
REVOKE ALL ON public.ride_fare_quote_bundles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ride_fare_quote_revisions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ride_fare_quote_participants FROM PUBLIC, anon, authenticated;

INSERT INTO public.ride_fare_quote_revisions (ride_id, revision)
SELECT id, 1
FROM public.rides
ON CONFLICT (ride_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.ensure_ride_fare_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.ride_fare_quote_revisions (ride_id, revision)
  VALUES (NEW.id, 1)
  ON CONFLICT (ride_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bump_ride_fare_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride_ids uuid[];
  v_ride_id uuid;
  v_relevant boolean := true;
BEGIN
  IF TG_TABLE_NAME = 'rides' THEN
    IF TG_OP = 'UPDATE' THEN
      v_relevant :=
        ROW(
          OLD.host_id,
          OLD.pickup_location,
          OLD.pickup_latitude,
          OLD.pickup_longitude,
          OLD.destination,
          OLD.destination_place_id,
          OLD.departure_time,
          OLD.status,
          OLD.estimated_total_fare,
          OLD.estimated_individual_fare
        ) IS DISTINCT FROM ROW(
          NEW.host_id,
          NEW.pickup_location,
          NEW.pickup_latitude,
          NEW.pickup_longitude,
          NEW.destination,
          NEW.destination_place_id,
          NEW.departure_time,
          NEW.status,
          NEW.estimated_total_fare,
          NEW.estimated_individual_fare
        );
      IF NOT v_relevant THEN
        RETURN NEW;
      END IF;
    END IF;
    v_ride_ids := ARRAY[NEW.id];
  ELSIF TG_TABLE_NAME = 'ride_members' THEN
    IF TG_OP = 'UPDATE' THEN
      v_relevant :=
        ROW(OLD.ride_id, OLD.student_id, OLD.role, OLD.membership_status)
        IS DISTINCT FROM
        ROW(NEW.ride_id, NEW.student_id, NEW.role, NEW.membership_status);
      IF NOT v_relevant THEN
        RETURN NEW;
      END IF;
      v_ride_ids := ARRAY[OLD.ride_id, NEW.ride_id];
    ELSIF TG_OP = 'INSERT' THEN
      v_ride_ids := ARRAY[NEW.ride_id];
    ELSE
      v_ride_ids := ARRAY[OLD.ride_id];
    END IF;
  ELSIF TG_TABLE_NAME = 'ride_join_requests' THEN
    IF TG_OP = 'UPDATE' THEN
      v_relevant :=
        ROW(
          OLD.ride_id, OLD.student_id, OLD.status, OLD.dropoff_location,
          OLD.dropoff_place_id, OLD.estimated_individual_fare
        ) IS DISTINCT FROM ROW(
          NEW.ride_id, NEW.student_id, NEW.status, NEW.dropoff_location,
          NEW.dropoff_place_id, NEW.estimated_individual_fare
        )
        AND (OLD.status = 'approved' OR NEW.status = 'approved');
      IF NOT v_relevant THEN
        RETURN NEW;
      END IF;
      v_ride_ids := ARRAY[OLD.ride_id, NEW.ride_id];
    ELSIF TG_OP = 'INSERT' THEN
      IF NEW.status <> 'approved' THEN
        RETURN NEW;
      END IF;
      v_ride_ids := ARRAY[NEW.ride_id];
    ELSE
      IF OLD.status <> 'approved' THEN
        RETURN OLD;
      END IF;
      v_ride_ids := ARRAY[OLD.ride_id];
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported fare revision trigger table';
  END IF;

  FOR v_ride_id IN
    SELECT DISTINCT affected.ride_id
    FROM unnest(v_ride_ids) AS affected(ride_id)
    WHERE affected.ride_id IS NOT NULL
  LOOP
    PERFORM 1
    FROM public.rides
    WHERE id = v_ride_id
    FOR UPDATE;

    IF FOUND THEN
      INSERT INTO public.ride_fare_quote_revisions (
        ride_id, revision, current_bundle_id, updated_at
      )
      VALUES (v_ride_id, 1, NULL, now())
      ON CONFLICT (ride_id)
      DO UPDATE SET
        revision = public.ride_fare_quote_revisions.revision + 1,
        current_bundle_id = NULL,
        updated_at = now();
    END IF;
  END LOOP;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

DO $triggers$
DECLARE
  v_trigger record;
  v_trigger_count integer;
  v_function_oid oid;
BEGIN
  FOR v_trigger IN
    SELECT *
    FROM (VALUES
      ('public.rides'::regclass, 'routemates_fare_revision_rides_created',
       'AFTER INSERT', 5, 'public.ensure_ride_fare_revision()'),
      ('public.rides'::regclass, 'routemates_fare_revision_rides_updated',
       'BEFORE UPDATE', 19, 'public.bump_ride_fare_revision()'),
      ('public.ride_members'::regclass, 'routemates_fare_revision_members',
       'BEFORE INSERT OR UPDATE OR DELETE', 31,
       'public.bump_ride_fare_revision()'),
      ('public.ride_join_requests'::regclass, 'routemates_fare_revision_requests',
       'BEFORE INSERT OR UPDATE OR DELETE', 31,
       'public.bump_ride_fare_revision()')
    ) AS expected(
      table_oid, trigger_name, trigger_timing, expected_type,
      function_signature
    )
  LOOP
    SELECT count(*)::integer
    INTO v_trigger_count
    FROM pg_trigger AS trigger_info
    WHERE trigger_info.tgname = v_trigger.trigger_name
      AND NOT trigger_info.tgisinternal;

    v_function_oid := to_regprocedure(v_trigger.function_signature);
    IF v_function_oid IS NULL THEN
      RAISE EXCEPTION 'Recovery stopped: trigger function % is missing',
        v_trigger.function_signature;
    END IF;

    IF v_trigger_count > 1 THEN
      RAISE EXCEPTION 'Recovery stopped: trigger name % is attached more than once',
        v_trigger.trigger_name;
    ELSIF v_trigger_count = 1 THEN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger AS trigger_info
        WHERE trigger_info.tgrelid = v_trigger.table_oid
          AND trigger_info.tgname = v_trigger.trigger_name
          AND NOT trigger_info.tgisinternal
          AND trigger_info.tgtype = v_trigger.expected_type
          AND trigger_info.tgfoid = v_function_oid
          AND trigger_info.tgenabled = 'O'
          AND trigger_info.tgnargs = 0
          AND trigger_info.tgqual IS NULL
          AND trigger_info.tgconstraint = 0
      ) THEN
        RAISE EXCEPTION
          'Recovery stopped: trigger % has an unexpected table, timing, event, function, or condition',
          v_trigger.trigger_name;
      END IF;
    ELSE
      EXECUTE format(
        'CREATE TRIGGER %I %s ON %s FOR EACH ROW EXECUTE FUNCTION %s',
        v_trigger.trigger_name,
        v_trigger.trigger_timing,
        v_trigger.table_oid,
        v_trigger.function_signature
      );
    END IF;
  END LOOP;
END;
$triggers$;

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
  RETURN v_bundle_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_ride_fare_quote(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_bundle public.ride_fare_quote_bundles%ROWTYPE;
  v_is_host boolean;
  v_status text;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;
  v_is_host := v_ride.host_id = auth.uid();
  IF NOT v_is_host AND NOT public.is_active_ride_member(p_ride_id) THEN
    RAISE EXCEPTION 'You are not authorized to view this fare quote';
  END IF;

  SELECT * INTO v_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = p_ride_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_bundle
  FROM public.ride_fare_quote_bundles
  WHERE bundle_id = COALESCE(
    v_revision.current_bundle_id,
    (
      SELECT bundle_id FROM public.ride_fare_quote_bundles
      WHERE ride_id = p_ride_id
      ORDER BY created_at DESC LIMIT 1
    )
  )
    AND ride_id = p_ride_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_status := CASE
    WHEN v_bundle.expires_at <= now() THEN 'expired'
    WHEN v_bundle.fare_revision <> v_revision.revision
      OR v_bundle.bundle_id IS DISTINCT FROM v_revision.current_bundle_id
      THEN 'stale'
    ELSE 'current'
  END;

  SELECT jsonb_build_object(
    'bundle_id', v_bundle.bundle_id,
    'fare_revision', v_bundle.fare_revision,
    'issued_at', v_bundle.issued_at,
    'expires_at', v_bundle.expires_at,
    'status', v_status,
    'participants', COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'student_id', participant.student_id,
          'role', participant.role,
          'shared_fare_paise', participant.shared_fare_paise,
          'individual_estimate_paise', participant.individual_estimate_paise,
          'consent_required',
            participant.role = 'passenger'
            AND participant.shared_fare_paise > participant.individual_estimate_paise,
          'consented',
            participant.role = 'passenger'
            AND EXISTS (
              SELECT 1 FROM public.ride_fare_consents AS consent
              WHERE consent.ride_id = participant.ride_id
                AND consent.student_id = participant.student_id
                AND consent.quote_bundle_id = participant.bundle_id
                AND consent.agreed_shared_fare =
                    participant.shared_fare_paise::numeric / 100
            )
        ) ORDER BY participant.student_id
      ) FILTER (WHERE v_is_host OR participant.student_id = auth.uid()),
      '[]'::jsonb
    )
  )
  INTO v_result
  FROM public.ride_fare_quote_participants AS participant
  WHERE participant.bundle_id = v_bundle.bundle_id;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.consent_to_ride_fare(p_bundle_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_bundle public.ride_fare_quote_bundles%ROWTYPE;
  v_revision public.ride_fare_quote_revisions%ROWTYPE;
  v_ride public.rides%ROWTYPE;
  v_quote public.ride_fare_quote_participants%ROWTYPE;
  v_shared_fare numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verified_student() THEN
    RAISE EXCEPTION 'Verified student authentication required';
  END IF;
  SELECT ride.* INTO v_ride
  FROM public.ride_fare_quote_bundles AS bundle
  JOIN public.rides AS ride ON ride.id = bundle.ride_id
  WHERE bundle.bundle_id = p_bundle_id
  FOR UPDATE OF ride;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fare quote not found';
  END IF;
  SELECT * INTO v_bundle
  FROM public.ride_fare_quote_bundles
  WHERE bundle_id = p_bundle_id;
  SELECT * INTO v_revision
  FROM public.ride_fare_quote_revisions
  WHERE ride_id = v_ride.id
  FOR UPDATE;

  IF v_revision.current_bundle_id IS DISTINCT FROM p_bundle_id
     OR v_revision.revision <> v_bundle.fare_revision
     OR v_bundle.expires_at <= now() THEN
    RAISE EXCEPTION 'Fare quote is stale or expired; ask the host to refresh it';
  END IF;
  IF v_ride.status NOT IN ('open', 'ready_to_depart')
     OR v_ride.departure_time <= now() THEN
    RAISE EXCEPTION 'Fare consent is no longer available';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ride_members
    WHERE ride_id = v_ride.id
      AND student_id = auth.uid()
      AND membership_status = 'active'
      AND role = 'member'
  ) THEN
    RAISE EXCEPTION 'Only an active passenger can consent to this fare';
  END IF;

  SELECT * INTO v_quote
  FROM public.ride_fare_quote_participants
  WHERE bundle_id = p_bundle_id
    AND ride_id = v_ride.id
    AND student_id = auth.uid()
    AND role = 'passenger';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your fare is not included in this quote';
  END IF;
  IF v_quote.shared_fare_paise <= v_quote.individual_estimate_paise THEN
    RAISE EXCEPTION 'Additional fare consent is not required';
  END IF;

  v_shared_fare := v_quote.shared_fare_paise::numeric / 100;
  INSERT INTO public.ride_fare_consents (
    ride_id, student_id, agreed_shared_fare, agreed_at, quote_bundle_id
  )
  VALUES (v_ride.id, auth.uid(), v_shared_fare, now(), p_bundle_id)
  ON CONFLICT (ride_id, student_id)
  DO UPDATE SET
    agreed_shared_fare = EXCLUDED.agreed_shared_fare,
    agreed_at = EXCLUDED.agreed_at,
    quote_bundle_id = EXCLUDED.quote_bundle_id;
  RETURN v_shared_fare;
END;
$function$;

DO $start_ride_guard$
DECLARE
  v_proc record;
  v_actual_hash text;
BEGIN
  SELECT proc.prosrc, proc.prolang, proc.prosecdef, proc.proconfig,
         proc.prorettype, proc.provolatile, proc.proparallel,
         proc.proisstrict, proc.proleakproof, proc.proretset,
         proc.pronargdefaults
  INTO v_proc
  FROM pg_proc AS proc
  WHERE proc.oid = 'public.start_ride(uuid)'::regprocedure;

  IF v_proc.prolang IS DISTINCT FROM (
       SELECT language.oid FROM pg_language AS language
       WHERE language.lanname = 'plpgsql'
     )
     OR v_proc.prosecdef IS DISTINCT FROM true
     OR v_proc.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
     OR v_proc.prorettype IS DISTINCT FROM 'uuid'::regtype
     OR v_proc.provolatile IS DISTINCT FROM 'v'
     OR v_proc.proparallel IS DISTINCT FROM 'u'
     OR v_proc.proisstrict IS DISTINCT FROM false
     OR v_proc.proleakproof IS DISTINCT FROM false
     OR v_proc.proretset IS DISTINCT FROM false
     OR v_proc.pronargdefaults IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION
      'Recovery stopped: start_ride has unexpected language or security settings';
  END IF;

  v_actual_hash := encode(
    extensions.digest(
      convert_to(replace(v_proc.prosrc, E'\r\n', E'\n'), 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  -- The hashes identify only the migration body, its whitespace-equivalent
  -- recovery copy, or the exact supplied deployed baseline.
  IF v_actual_hash IN (
    '72573c31b7e382261fb5cd349d0eb6601df1a05629ab115675612a59757d904c',
    '422adb09e73514c3db6004e97f724326a6f32ed7f23f572f088c1cb8aad86f1b'
  ) THEN
    RAISE NOTICE 'start_ride already has route-based quote validation; preserving it';
  ELSIF v_actual_hash =
        'a09677c626349734964af1b8b9bc624cf2db1024119ee45cb3c317a3b464d54b' THEN
    RAISE NOTICE 'start_ride matches the supplied deployed baseline and will be replaced';
    EXECUTE $route_start$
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
$route_start$;
  ELSE
  RAISE EXCEPTION
    'Recovery stopped: start_ride does not match the known deployed baseline or migration definition';
  END IF;
END;
$start_ride_guard$;

REVOKE EXECUTE ON FUNCTION public.ensure_ride_fare_revision() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.bump_ride_fare_revision() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_ride_fare_input_snapshot(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.publish_ride_fare_quote_bundle(text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_ride_fare_quote(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.consent_to_ride_fare(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.start_ride(uuid) FROM PUBLIC, anon;

DO $legacy_fare_rpc$
BEGIN
  IF to_regprocedure('public.agree_to_ride_fare(uuid)') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.agree_to_ride_fare(uuid) FROM PUBLIC, anon, authenticated';
  END IF;
END;
$legacy_fare_rpc$;

GRANT EXECUTE ON FUNCTION public.get_ride_fare_input_snapshot(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_ride_fare_quote_bundle(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_fare_quote(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consent_to_ride_fare(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_ride(uuid) TO authenticated;

SELECT
  proc.proname AS function_name,
  pg_get_function_identity_arguments(proc.oid) AS arguments,
  has_function_privilege('authenticated', proc.oid, 'EXECUTE')
    AS authenticated_can_execute
FROM pg_proc AS proc
JOIN pg_namespace AS schema_info
  ON schema_info.oid = proc.pronamespace
WHERE schema_info.nspname = 'public'
  AND proc.proname IN (
    'get_ride_fare_input_snapshot',
    'publish_ride_fare_quote_bundle',
    'get_ride_fare_quote',
    'consent_to_ride_fare',
    'start_ride'
  )
ORDER BY proc.proname;

SELECT
  relation.relname AS table_name,
  relation.relrowsecurity AS rowsecurity
FROM pg_class AS relation
JOIN pg_namespace AS schema_info ON schema_info.oid = relation.relnamespace
WHERE schema_info.nspname = 'public'
  AND relation.relname IN (
    'ride_fare_quote_bundles',
    'ride_fare_quote_revisions',
    'ride_fare_quote_participants'
  )
ORDER BY relation.relname;

SELECT
  trigger_info.tgname,
  pg_get_triggerdef(trigger_info.oid) AS trigger_definition
FROM pg_trigger AS trigger_info
JOIN pg_class AS relation ON relation.oid = trigger_info.tgrelid
JOIN pg_namespace AS schema_info ON schema_info.oid = relation.relnamespace
WHERE schema_info.nspname = 'public'
  AND trigger_info.tgname LIKE 'routemates_fare_revision_%'
  AND NOT trigger_info.tgisinternal
ORDER BY trigger_info.tgname;

SELECT
  extension.extname,
  extension.extnamespace::regnamespace AS extension_schema
FROM pg_extension AS extension
WHERE extension.extname IN ('pgcrypto', 'supabase_vault')
ORDER BY extension.extname;

SELECT
  privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'authenticated'
  AND table_schema = 'public'
  AND table_name = 'ride_fare_consents'
ORDER BY privilege_type;

SELECT
  has_table_privilege(
    'authenticated',
    'public.ride_fare_consents',
    'SELECT'
  ) AS authenticated_can_select,
  has_table_privilege(
    'authenticated',
    'public.ride_fare_consents',
    'INSERT'
  ) AS authenticated_can_insert,
  has_table_privilege(
    'authenticated',
    'public.ride_fare_consents',
    'UPDATE'
  ) AS authenticated_can_update;

SELECT
  schemaname,
  tablename,
  policyname,
  roles,
  cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'ride_fare_consents',
    'ride_fare_quote_bundles',
    'ride_fare_quote_revisions',
    'ride_fare_quote_participants'
  )
ORDER BY tablename, policyname;

SELECT
  encode(
    extensions.digest(
      convert_to(
        replace(proc.prosrc, E'\r\n', E'\n'),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  ) IN (
    '72573c31b7e382261fb5cd349d0eb6601df1a05629ab115675612a59757d904c',
    '422adb09e73514c3db6004e97f724326a6f32ed7f23f572f088c1cb8aad86f1b'
  ) AS start_ride_matches_known_route_definition
FROM pg_proc AS proc
WHERE proc.oid = 'public.start_ride(uuid)'::regprocedure;

SELECT
  EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets
    WHERE name = 'routemates_fare_quote_hmac_secret'
  ) AS fare_quote_secret_configured;

COMMIT;
