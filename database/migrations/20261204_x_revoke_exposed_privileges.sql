-- Migration X (restrictive only; scope X): remove the table privileges that hosted Supabase's default grants gave to PUBLIC / anon / authenticated on the seven tables
-- created by migrations V and W. Root cause: R and S end with `REVOKE ALL ON TABLE ... FROM PUBLIC / anon / authenticated` (the exposure model of migration L: RLS on, one backend
-- policy for the runtime role, nothing for PostgREST roles); V and W did not, so on Supabase (default privileges on new public tables) those seven tables kept
-- anon/authenticated ALL privileges (SELECT/INSERT/UPDATE/DELETE are stopped by RLS because no policy names those roles, but TRUNCATE/REFERENCES/TRIGGER are not governed by RLS).
-- Production release R-W (run 47142073932) applied R, V, W and then failed its postflight on exactly these seven tables ("nothing for PUBLIC/anon/authenticated").
-- This migration ONLY revokes (never grants, never drops, never writes a row), is idempotent, and touches nothing but these tables. R, V, W are NOT edited (their checksums are in the
-- Production ledger) and are NOT re-applied. The runtime role's grants (SELECT/INSERT[/UPDATE]) and its backend policy are untouched.
-- Depends on: R, V, W applied. Rollback: none needed (re-granting would re-open the exposure; the runtime role keeps its own grants).
DO $$
DECLARE t text;
BEGIN
  IF to_regclass('public.python_lab_jobs') IS NULL OR to_regclass('public.device_support_requests') IS NULL OR to_regclass('public.learning_help_questions') IS NULL THEN
    RAISE EXCEPTION 'migrations R, V and W are required before X';
  END IF;
  FOREACH t IN ARRAY ARRAY['python_lab_jobs','python_lab_job_events','device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages'] LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN RAISE EXCEPTION 'table public.% is missing', t; END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
