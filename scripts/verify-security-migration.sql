-- Local-only check for the draft security migration.
-- Creates stand-in Supabase roles and a few tables, applies the draft, then
-- asserts the resulting grants and policies. Not used by the API or by deploy.

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO PUBLIC;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY,
  role text,
  username text,
  full_name text,
  email text,
  has_scraper_access boolean
);
CREATE TABLE IF NOT EXISTS public.answers (
  id uuid PRIMARY KEY,
  user_id uuid,
  quinipolo_id uuid,
  answers jsonb,
  points_earned integer,
  corrected boolean
);
CREATE TABLE IF NOT EXISTS public.quinipolos (
  id uuid PRIMARY KEY,
  league_id uuid
);
CREATE TABLE IF NOT EXISTS public.teams (
  id uuid PRIMARY KEY,
  name text
);
CREATE TABLE IF NOT EXISTS public.leaderboard (
  user_id uuid,
  league_id uuid,
  points integer
);
CREATE TABLE IF NOT EXISTS public.leagues (
  id uuid PRIMARY KEY,
  created_by uuid,
  is_private boolean,
  league_name text
);
CREATE TABLE IF NOT EXISTS public.user_leagues (
  user_id uuid,
  league_id uuid,
  role text
);
CREATE TABLE IF NOT EXISTS public.league_subscriptions (
  user_id uuid,
  league_id uuid
);

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.update_league_participant_count()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN NEW;
END $$;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT UPDATE (role, email, has_scraper_access) ON public.profiles TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quinipolos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leagues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_leagues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow select for users with role user and moderator" ON public.profiles;
CREATE POLICY "Allow select for users with role user and moderator" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.role IN ('user', 'moderator')
    )
  );

DROP POLICY IF EXISTS user_leagues_select_self ON public.user_leagues;
CREATE POLICY user_leagues_select_self ON public.user_leagues
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

\ir ../migrations/DRAFT_NOT_APPLIED_20261230_security_hardening.sql

INSERT INTO public.profiles (id, role, username, full_name, email)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'user', 'ana', 'Ana', 'ana@example.com'),
  ('22222222-2222-4222-8222-222222222222', 'user', 'bob', 'Bob', 'bob@example.com');

INSERT INTO public.leagues (id, created_by, is_private, league_name)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', false, 'Public'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', true, 'Private');

INSERT INTO public.user_leagues (user_id, league_id, role)
VALUES ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'participant');

INSERT INTO public.leaderboard (user_id, league_id, points)
VALUES ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 10);

INSERT INTO public.answers (id, user_id, quinipolo_id, answers, points_earned)
VALUES
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '11111111-1111-4111-8111-111111111111', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '[]', 3),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '22222222-2222-4222-8222-222222222222', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '[]', 9);

DO $$
DECLARE
  visible_profiles integer;
  visible_answers integer;
  visible_public integer;
  visible_private integer;
  board integer;
  own_role text;
  recursive_policies integer;
BEGIN
  SELECT count(*) INTO recursive_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND policyname = 'Allow select for users with role user and moderator';
  IF recursive_policies <> 0 THEN
    RAISE EXCEPTION 'recursive profiles policy is still present';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND grantee = 'authenticated'
      AND column_name = 'role'
      AND privilege_type = 'UPDATE'
  ) THEN
    RAISE EXCEPTION 'authenticated can still be granted UPDATE on profiles.role';
  END IF;

  EXECUTE 'SET ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

  SELECT count(*) INTO visible_profiles FROM public.profiles;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'authenticated profile read returned % rows', visible_profiles;
  END IF;

  SELECT private.current_user_role() INTO own_role;
  IF own_role <> 'user' THEN
    RAISE EXCEPTION 'current_user_role returned %', own_role;
  END IF;

  UPDATE public.profiles SET username = 'ana2'
  WHERE id = '11111111-1111-4111-8111-111111111111';

  SELECT count(*) INTO visible_answers FROM public.answers;
  IF visible_answers <> 1 THEN
    RAISE EXCEPTION 'authenticated answer read returned % rows', visible_answers;
  END IF;

  SELECT count(*) INTO visible_public FROM public.leagues WHERE is_private = false;
  SELECT count(*) INTO visible_private FROM public.leagues WHERE is_private = true;
  IF visible_public <> 1 OR visible_private <> 0 THEN
    RAISE EXCEPTION 'league visibility public=% private=%', visible_public, visible_private;
  END IF;

  BEGIN
    UPDATE public.profiles SET role = 'admin'
    WHERE id = '11111111-1111-4111-8111-111111111111';
    RAISE EXCEPTION 'authenticated changed their own role';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    UPDATE public.leaderboard SET points = 999
    WHERE user_id = '11111111-1111-4111-8111-111111111111';
    RAISE EXCEPTION 'authenticated changed leaderboard points';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    INSERT INTO public.user_leagues (user_id, league_id, role)
    VALUES ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'moderator');
    RAISE EXCEPTION 'authenticated joined a league as moderator';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  RESET ROLE;

  EXECUTE 'SET ROLE anon';
  SELECT count(*) INTO board FROM public.leaderboard;
  IF board <> 1 THEN
    RAISE EXCEPTION 'anon leaderboard read returned % rows', board;
  END IF;

  BEGIN
    PERFORM 1 FROM public.profiles;
    RAISE EXCEPTION 'anon read profiles';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  SELECT count(*) INTO visible_private FROM public.leagues WHERE is_private IS NOT FALSE;
  IF visible_private <> 0 THEN
    RAISE EXCEPTION 'anon saw a non-public league';
  END IF;
  RESET ROLE;

  IF (SELECT username FROM public.profiles WHERE id = '11111111-1111-4111-8111-111111111111') <> 'ana2' THEN
    RAISE EXCEPTION 'own username update did not apply';
  END IF;
  IF (SELECT role FROM public.profiles WHERE id = '11111111-1111-4111-8111-111111111111') <> 'user' THEN
    RAISE EXCEPTION 'role changed';
  END IF;
  IF (SELECT points FROM public.leaderboard WHERE user_id = '11111111-1111-4111-8111-111111111111') <> 10 THEN
    RAISE EXCEPTION 'points changed';
  END IF;
END $$;

CREATE TABLE public.future_widget (id integer);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'future_widget'
      AND grantee IN ('anon', 'authenticated')
  ) THEN
    RAISE EXCEPTION 'a new public table was granted to anon or authenticated';
  END IF;
END $$;
