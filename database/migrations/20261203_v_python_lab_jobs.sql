-- Migration V (additive, idempotent; released only through scope R-V): Student Python Lab execution jobs.
-- Depends on R. Released only through the approval-gated Production Database Release (scope R-V).
-- Depends on: the base schema, R (robot_devices). Preserves every existing row; creates two new tables only.
--
-- python_lab_jobs: one immutable student program (source_code + SHA-256) to be executed by an Edge device in a sandbox.
--   * mode is CHECK-constrained to 'simulation': a physical job cannot even be stored until a later migration relaxes this (fail closed).
--   * state machine: CREATED -> VALIDATING -> SIMULATING -> COMPLETED | FAILED | CANCELLED | TIMED_OUT
--     (READY_FOR_APPROVAL, APPROVED, RUNNING are reserved for the future physical path and are unreachable while mode is 'simulation').
--   * claim is atomic (FOR UPDATE SKIP LOCKED in the service), guarded by a lease; idempotency is UNIQUE (learner_user_id, idempotency_key).
-- python_lab_job_events: append-only audit trail (the runtime role gets no UPDATE/DELETE on it).
-- Rollback: DROP TABLE public.python_lab_job_events; DROP TABLE public.python_lab_jobs;
DO $$
BEGIN
  IF to_regclass('public.organizations') IS NULL OR to_regclass('public.users') IS NULL OR to_regclass('public.robot_devices') IS NULL THEN
    RAISE EXCEPTION 'organizations, users and robot_devices (migration R) are required';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.python_lab_jobs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES public.organizations(id),
  learner_user_id       uuid NOT NULL REFERENCES public.users(id),
  classroom_id          uuid REFERENCES public.learning_classrooms(id),
  lesson_ref            text CHECK (lesson_ref IS NULL OR length(lesson_ref) <= 120),
  mode                  text NOT NULL DEFAULT 'simulation' CHECK (mode = 'simulation'),
  state                 text NOT NULL DEFAULT 'CREATED' CHECK (state IN ('CREATED','VALIDATING','SIMULATING','READY_FOR_APPROVAL','APPROVED','RUNNING','COMPLETED','FAILED','CANCELLED','TIMED_OUT')),
  source_code           text NOT NULL CHECK (octet_length(source_code) BETWEEN 1 AND 32768),
  source_sha256         text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key       text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 80),
  plan                  jsonb,
  stdout                text CHECK (stdout IS NULL OR octet_length(stdout) <= 16384),
  diagnostic            jsonb,
  result                jsonb,
  claimed_by_device_id  uuid REFERENCES public.robot_devices(id),
  lease_expires_at      timestamptz,
  attempts              integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts          integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  cancel_requested_at   timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  started_at            timestamptz,
  finished_at           timestamptz,
  expires_at            timestamptz NOT NULL DEFAULT (now() + interval '1 hour'),
  CONSTRAINT python_lab_jobs_idempotency UNIQUE (learner_user_id, idempotency_key),
  CONSTRAINT python_lab_jobs_terminal_finished CHECK ((state IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT')) = (finished_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_python_lab_jobs_claimable ON public.python_lab_jobs (organization_id, created_at) WHERE state = 'CREATED';
CREATE INDEX IF NOT EXISTS ix_python_lab_jobs_learner ON public.python_lab_jobs (learner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_python_lab_jobs_leased ON public.python_lab_jobs (lease_expires_at) WHERE state IN ('VALIDATING','SIMULATING');

CREATE TABLE IF NOT EXISTS public.python_lab_job_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- no sequence: the runtime role's sequence allowlist (migration L) stays untouched
  job_id      uuid NOT NULL REFERENCES public.python_lab_jobs(id),
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  from_state  text,
  to_state    text NOT NULL,
  actor_type  text NOT NULL CHECK (actor_type IN ('student','device','system','instructor')),
  actor_id    uuid,
  detail      jsonb
);
CREATE INDEX IF NOT EXISTS ix_python_lab_job_events_job ON public.python_lab_job_events (job_id, at);

ALTER TABLE public.python_lab_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.python_lab_job_events ENABLE ROW LEVEL SECURITY;
-- One loop per privilege set, each with a literal `GRANT ... ON TABLE public.%I TO vista_app_runtime`, so the release verifiers can parse the exact grants from this file.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['python_lab_jobs'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO vista_app_runtime', t);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='vista_app_runtime_backend_access') THEN
        EXECUTE format('CREATE POLICY vista_app_runtime_backend_access ON public.%I FOR ALL TO vista_app_runtime USING (true) WITH CHECK (true)', t);
      END IF;
    END IF;
  END LOOP;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['python_lab_job_events'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime', t);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='vista_app_runtime_backend_access') THEN
        EXECUTE format('CREATE POLICY vista_app_runtime_backend_access ON public.%I FOR ALL TO vista_app_runtime USING (true) WITH CHECK (true)', t);
      END IF;
    END IF;
  END LOOP;
END $$;
