-- Local candidate for an already installed consultation_workflow.sql and phase11.
-- No membership, entitlement, advisor, or historical row is changed here.
BEGIN;
DO $$
BEGIN
 IF to_regclass('public.entitlements') IS NULL
 OR to_regprocedure('public.command_consultation(jsonb)') IS NULL
 OR to_regprocedure('consultation_private.access(public.consultation_relationships,boolean,boolean)') IS NULL
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'consultation entitlement prerequisites missing' USING ERRCODE='55000';
 END IF;
END $$;

-- Only the client's own independent service is eligible. A webinar, manual
-- membership, administrator role, or the advisor's own plan cannot substitute.
CREATE FUNCTION consultation_private.has_consulting(client uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS (
   SELECT FROM public.entitlements e
   WHERE e.user_id=client AND e.kind='consulting' AND e.revoked_at IS NULL
     AND e.starts_at <= statement_timestamp() AND e.expires_at > statement_timestamp()
 );
$$;
REVOKE ALL ON FUNCTION consultation_private.has_consulting(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The client keeps their own history and the ability to revoke consent.
-- All other commands and all advisor reads also require a live entitlement.
CREATE OR REPLACE FUNCTION consultation_private.access(
 r public.consultation_relationships, active boolean DEFAULT false, advisor_only boolean DEFAULT false
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (
   (NOT active AND NOT advisor_only AND r.client_id=auth.uid())
   OR (
     NOT EXISTS (SELECT FROM public.consultation_revocations v WHERE v.relationship_id=r.id)
     AND consultation_private.has_consulting(r.client_id)
     AND (
       (NOT advisor_only AND r.client_id=auth.uid())
       OR (r.advisor_id=auth.uid() AND EXISTS (
         SELECT FROM public.consultation_advisors a WHERE a.user_id=r.advisor_id AND a.enabled
       ))
     )
   )
 );
$$;

-- Grant is the only command without an existing relationship. Normalize kind
-- with the same parser as execute so whitespace cannot bypass this check.
CREATE OR REPLACE FUNCTION public.command_consultation(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE='42501'; END IF;
 IF consultation_private.txt(p_request->'command'->'kind',10)='grant'
 AND NOT consultation_private.has_consulting(auth.uid()) THEN
   RAISE EXCEPTION 'consulting entitlement required' USING ERRCODE='42501';
 END IF;
 RETURN consultation_private.execute(p_request);
END $$;
COMMIT;
