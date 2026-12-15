-- Harden public.is_verified_student() in version-controlled migrations so
-- database-level REC student verification cannot depend on mutable profile
-- fields, unconfirmed emails, case differences, or recursive RLS queries.

CREATE OR REPLACE FUNCTION public.is_verified_student()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users AS u
    WHERE u.id = auth.uid()
      AND u.deleted_at IS NULL
      AND u.email_confirmed_at IS NOT NULL
      AND u.email IS NOT NULL
      AND lower(btrim(u.email)) ~ '^[^@\s]+@rajalakshmi\.edu\.in$'
  );
$function$;

REVOKE ALL ON FUNCTION public.is_verified_student() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_verified_student() TO anon, authenticated, service_role;
