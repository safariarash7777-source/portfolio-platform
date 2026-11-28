BEGIN;
CREATE SCHEMA IF NOT EXISTS member_auth_hooks;
REVOKE ALL ON SCHEMA member_auth_hooks FROM PUBLIC;
GRANT USAGE ON SCHEMA member_auth_hooks TO supabase_auth_admin;
CREATE OR REPLACE FUNCTION member_auth_hooks.google_signup(event jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN event #>> '{user,app_metadata,provider}' = 'google'
    THEN '{}'::jsonb
    ELSE '{"error":{"http_code":403,"message":"Public registration requires Google sign-in."}}'::jsonb
  END;
$$;
REVOKE ALL ON FUNCTION member_auth_hooks.google_signup(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION member_auth_hooks.google_signup(jsonb) TO supabase_auth_admin;
SET LOCAL ROLE supabase_auth_admin;
DO $$
BEGIN
  IF member_auth_hooks.google_signup('{"user":{"app_metadata":{"provider":"google"}}}') <> '{}'::jsonb
    OR member_auth_hooks.google_signup('{"user":{"app_metadata":{"provider":"email"},"user_metadata":{"provider":"google"}}}') #>> '{error,http_code}' IS DISTINCT FROM '403'
    OR member_auth_hooks.google_signup('{}') #>> '{error,http_code}' IS DISTINCT FROM '403'
  THEN RAISE EXCEPTION 'Invalid signup policy'; END IF;
END;
$$;
COMMIT;
