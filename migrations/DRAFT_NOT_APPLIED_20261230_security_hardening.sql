-- =============================================================================
-- STATUS: DRAFT — NOT APPLIED
-- =============================================================================
-- Quinipolo database hardening. Nothing in this file has been executed against
-- production. The API does not run migrations on startup or deploy. Do not add
-- this file to a deploy command.
--
-- Apply by hand in the Supabase SQL editor, as postgres (or another owner that
-- bypasses row level security), only AFTER the backend authorization release
-- is deployed. The backend uses the service role, which bypasses row level
-- security, so this change does not replace the API checks.
--
-- The whole script is one transaction. Review the verification queries at the
-- bottom before you commit. ROLLBACK abandons the transaction.
--
-- Deployment order
--   1. Deploy the backend release that authenticates API routes.
--   2. Review this file.
--   3. Run it in one transaction and read the verification output.
--   4. COMMIT only if those checks look right.
--
-- Rollback after COMMIT is described at the bottom of this file. Policy and
-- grant snapshots are kept in schema private.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Snapshots for rollback. private is not exposed to the Data API.
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.security_backup_20261230_policies AS
  SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
  FROM pg_policies
  WHERE schemaname IN ('public', 'storage');

CREATE TABLE IF NOT EXISTS private.security_backup_20261230_grants AS
  SELECT table_schema, table_name, grantee, privilege_type
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public'
    AND grantee IN ('anon', 'authenticated', 'PUBLIC');

CREATE TABLE IF NOT EXISTS private.security_backup_20261230_column_grants AS
  SELECT table_schema, table_name, column_name, grantee, privilege_type
  FROM information_schema.column_privileges
  WHERE table_schema = 'public'
    AND grantee IN ('anon', 'authenticated', 'PUBLIC');

-- ---------------------------------------------------------------------------
-- 1. Role helper. SECURITY DEFINER so a policy can read profiles without
--    re-entering profiles' row level security. Empty search_path. The body
--    returns only the caller's own role.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = (SELECT auth.uid())
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION private.current_user_role() FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. profiles: remove the recursive select policy. A user can read their own
--    row and update only non-privileged columns (grants below). The WITH CHECK
--    also refuses a role change if UPDATE on that column is ever granted again.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow select for users with role user and moderator" ON public.profiles;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;

CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = id);

CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK (
    (SELECT auth.uid()) = id
    AND role IS NOT DISTINCT FROM (SELECT private.current_user_role())
  );

-- ---------------------------------------------------------------------------
-- 3. answers, quinipolos, teams: drop policies that read profiles (they
--    inherited the recursion). Clients read their own answers only. Writes go
--    through the API, which enforces the deadline and does not accept scoring
--    columns from the client.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow select for users with role user" ON public.answers;
DROP POLICY IF EXISTS "Allow select for users with role user and moderator" ON public.answers;
DROP POLICY IF EXISTS "Users can view their own answers" ON public.answers;
DROP POLICY IF EXISTS "Users can insert their own answers" ON public.answers;
DROP POLICY IF EXISTS "Users can update their own answers" ON public.answers;
DROP POLICY IF EXISTS answers_select_own ON public.answers;

CREATE POLICY answers_select_own ON public.answers
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Allow select for users with role user" ON public.quinipolos;
DROP POLICY IF EXISTS "Allow select for users with role user and moderator" ON public.quinipolos;
DROP POLICY IF EXISTS "Allow select for users with role user" ON public.teams;
DROP POLICY IF EXISTS "Allow select for users with role user and moderator" ON public.teams;

-- ---------------------------------------------------------------------------
-- 4. leaderboard: public read stays. A user must not update their own points.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "leaderboard_update_self" ON public.leaderboard;
DROP POLICY IF EXISTS "leaderboard_select_all" ON public.leaderboard;
CREATE POLICY leaderboard_select_all ON public.leaderboard
  FOR SELECT TO anon, authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- 5. leagues: the creator must be the caller. NULL is_private is not public.
--    Member reads do not join profiles.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "leagues_insert_auth" ON public.leagues;
CREATE POLICY leagues_insert_auth ON public.leagues
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = created_by);

DROP POLICY IF EXISTS "leagues_select_public_or_owner" ON public.leagues;
CREATE POLICY leagues_select_public_or_owner ON public.leagues
  FOR SELECT TO anon, authenticated
  USING (
    is_private = false
    OR created_by = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS "leagues_select_member" ON public.leagues;
CREATE POLICY leagues_select_member ON public.leagues
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.user_leagues ul
      WHERE ul.league_id = leagues.id
        AND ul.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "leagues_update_owner" ON public.leagues;
CREATE POLICY leagues_update_owner ON public.leagues
  FOR UPDATE TO authenticated
  USING (created_by = (SELECT auth.uid()))
  WITH CHECK (created_by = (SELECT auth.uid()));

-- ---------------------------------------------------------------------------
-- 6. user_leagues: the old insert policy let a caller join any league as a
--    moderator. Joins go through the API. No client INSERT policy remains,
--    so restoring a table grant would still not allow the insert.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "user_leagues_insert_self" ON public.user_leagues;

-- ---------------------------------------------------------------------------
-- 7. Least privilege for anon and authenticated.
--    TRUNCATE is not limited by row level security, so it is revoked here.
--    Column grants are revoked as well; a table-level REVOKE does not remove
--    them. Then grant back only the reads the policies above allow, plus
--    username and full_name on the caller's own profile.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  grant_row record;
BEGIN
  FOR grant_row IN
    SELECT table_name, column_name, grantee
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated')
  LOOP
    EXECUTE format(
      'REVOKE ALL (%I) ON TABLE public.%I FROM %I',
      grant_row.column_name,
      grant_row.table_name,
      grant_row.grantee
    );
  END LOOP;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn.signature);
  END LOOP;
END $$;

GRANT SELECT ON public.leaderboard TO anon, authenticated;
GRANT SELECT ON public.leagues TO anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (username, full_name) ON public.profiles TO authenticated;
GRANT SELECT ON public.answers TO authenticated;
GRANT SELECT ON public.user_leagues TO authenticated;
GRANT SELECT ON public.league_subscriptions TO authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;

DO $$
BEGIN
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, PUBLIC';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC';
EXCEPTION
  WHEN insufficient_privilege OR undefined_object THEN
    RAISE NOTICE 'Could not change supabase_admin default privileges. Re-run that statement as supabase_admin if pg_default_acl still grants to anon or authenticated.';
END $$;

-- ---------------------------------------------------------------------------
-- 8. Pin search_path on the existing trigger functions when they are present.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'update_updated_at_column',
        'update_league_participant_count'
      )
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = ''''', fn.signature);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 9. Storage bucket "Teams images" stays private. This script does not add a
--    storage policy and does not change storage grants.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 10. Review before COMMIT (uncomment and read, still inside this transaction)
-- ---------------------------------------------------------------------------
-- SELECT tablename, policyname, cmd, roles
--   FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2;
-- SELECT table_name, grantee, string_agg(privilege_type, ',' ORDER BY privilege_type)
--   FROM information_schema.role_table_grants
--   WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
--   GROUP BY 1, 2 ORDER BY 1, 2;
-- SELECT proname, proconfig
--   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE n.nspname = 'public'
--     AND proname IN ('update_updated_at_column', 'update_league_participant_count');

COMMIT;

-- =============================================================================
-- ROLLBACK AFTER COMMIT
-- =============================================================================
-- Policies: drop the policies created above, then recreate the saved ones from
--   private.security_backup_20261230_policies.
--   Restoring "Allow select for users with role user and moderator" on profiles
--   brings back the recursive policy. Prefer a fixed policy over that backup
--   row if you only need to undo a grant.
--
-- Grants: re-apply private.security_backup_20261230_grants and
--   private.security_backup_20261230_column_grants.
--   Before this draft, anon and authenticated had DELETE, INSERT, REFERENCES,
--   SELECT, TRIGGER, TRUNCATE, and UPDATE on every public table.
--
-- Default privileges, as postgres:
--   ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
--     GRANT ALL ON TABLES TO anon, authenticated;
--   and the same for FUNCTIONS and SEQUENCES. Repeat for supabase_admin if
--   that role's defaults were changed.
--
-- Trigger functions:
--   ALTER FUNCTION public.update_updated_at_column() RESET search_path;
--   ALTER FUNCTION public.update_league_participant_count() RESET search_path;
--
-- Helper:
--   DROP FUNCTION IF EXISTS private.current_user_role();
--
-- Keep the private.security_backup_20261230_* tables until the change has been
-- stable, then drop them. Do not expose schema private through the Data API.
