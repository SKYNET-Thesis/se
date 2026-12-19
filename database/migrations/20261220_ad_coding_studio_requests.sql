-- Migration AD (scope AD): additive and backward compatible. Independent Coding Studio submissions for Instructor review and Instructor-approved robot execution.
-- A Student may send a program written in Coding Studio (Blockly or Python) to an Instructor WITHOUT any Course, Lesson or Assignment: no fake assignment is created and no
-- column of an existing table is dropped or rewritten. Applied to Production only through the approval-gated `Production Database Release` workflow (the runner wraps the
-- file in a transaction; no transaction control here).
--
-- coding_studio_requests: one IMMUTABLE submitted revision (source, workspace, plan, hashes, simulation reference). A correction is a NEW row of the same revision_group.
--   Only the review columns (review_status .. feedback_published_at, updated_at) may change after insert; a trigger refuses any change to the snapshot columns.
-- coding_studio_request_events: append-only review history (the runtime role gets no UPDATE/DELETE).
-- python_robot_executions: gains source_type ('ASSIGNMENT' default, existing rows unchanged) and coding_studio_request_id; submission_id becomes nullable, guarded by a CHECK
--   so every row has exactly the source its source_type names.
-- Rollback (only before any Coding Studio row exists): ALTER TABLE python_robot_executions DROP CONSTRAINT python_robot_executions_source_check, DROP COLUMN coding_studio_request_id,
--   DROP COLUMN source_type, ALTER COLUMN submission_id SET NOT NULL; DROP TABLE coding_studio_request_events; DROP TABLE coding_studio_requests; DROP FUNCTION guard_coding_studio_request_snapshot().
DO $$
BEGIN
  IF to_regclass('public.python_robot_executions') IS NULL OR to_regclass('public.python_lab_jobs') IS NULL OR to_regclass('public.learning_classrooms') IS NULL THEN
    RAISE EXCEPTION 'python_robot_executions (AA), python_lab_jobs (V) and learning_classrooms are required';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.coding_studio_requests (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         uuid NOT NULL REFERENCES public.organizations(id),
  classroom_id            uuid NOT NULL REFERENCES public.learning_classrooms(id),
  student_user_id         uuid NOT NULL REFERENCES public.users(id),
  instructor_user_id      uuid REFERENCES public.users(id),                    -- NULL = any Instructor of the classroom
  revision_group_id       uuid NOT NULL DEFAULT gen_random_uuid(),
  revision_number         integer NOT NULL DEFAULT 1 CHECK (revision_number >= 1),
  previous_request_id     uuid REFERENCES public.coding_studio_requests(id),
  title                   text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  description             text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  language                text NOT NULL CHECK (language IN ('python','blockly')),
  source_code             text NOT NULL CHECK (octet_length(source_code) BETWEEN 1 AND 32768),
  source_sha256           text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  blockly_workspace       jsonb,
  generated_python        text,
  plan                    jsonb NOT NULL,
  plan_sha256             text NOT NULL CHECK (plan_sha256 ~ '^[0-9a-f]{64}$'),
  python_lab_job_id       uuid NOT NULL REFERENCES public.python_lab_jobs(id),
  simulation_summary      jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key         text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 80),
  review_status           text NOT NULL DEFAULT 'SUBMITTED' CHECK (review_status IN ('SUBMITTED','UNDER_REVIEW','CHANGES_REQUESTED','REVIEWED','REJECTED')),
  score                   numeric(5,2) CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  feedback                text CHECK (feedback IS NULL OR length(feedback) <= 4000),
  reviewed_by_user_id     uuid REFERENCES public.users(id),
  reviewed_at             timestamptz,
  feedback_published_at   timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coding_studio_requests_idempotency UNIQUE (student_user_id, idempotency_key),
  CONSTRAINT coding_studio_requests_one_per_job UNIQUE (python_lab_job_id),
  CONSTRAINT coding_studio_requests_revision UNIQUE (revision_group_id, revision_number),
  CONSTRAINT coding_studio_requests_blockly CHECK (language = 'python' OR blockly_workspace IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_coding_studio_requests_student ON public.coding_studio_requests (student_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_coding_studio_requests_classroom ON public.coding_studio_requests (classroom_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.coding_studio_request_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid NOT NULL REFERENCES public.coding_studio_requests(id),
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id uuid REFERENCES public.users(id),
  actor_role  text NOT NULL CHECK (actor_role IN ('student','instructor','system')),
  action      text NOT NULL CHECK (action IN ('SUBMITTED','OPENED','ASSESSMENT_SAVED','FEEDBACK_PUBLISHED','CHANGES_REQUESTED','REJECTED','ROBOT_APPROVED','ROBOT_REJECTED')),
  from_status text,
  to_status   text,
  detail      jsonb
);
CREATE INDEX IF NOT EXISTS ix_coding_studio_request_events_request ON public.coding_studio_request_events (request_id, at);

CREATE OR REPLACE FUNCTION public.guard_coding_studio_request_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.classroom_id IS DISTINCT FROM OLD.classroom_id OR NEW.student_user_id IS DISTINCT FROM OLD.student_user_id
     OR NEW.revision_group_id IS DISTINCT FROM OLD.revision_group_id OR NEW.revision_number IS DISTINCT FROM OLD.revision_number OR NEW.previous_request_id IS DISTINCT FROM OLD.previous_request_id
     OR NEW.title IS DISTINCT FROM OLD.title OR NEW.description IS DISTINCT FROM OLD.description OR NEW.language IS DISTINCT FROM OLD.language
     OR NEW.source_code IS DISTINCT FROM OLD.source_code OR NEW.source_sha256 IS DISTINCT FROM OLD.source_sha256 OR NEW.blockly_workspace IS DISTINCT FROM OLD.blockly_workspace
     OR NEW.generated_python IS DISTINCT FROM OLD.generated_python OR NEW.plan IS DISTINCT FROM OLD.plan OR NEW.plan_sha256 IS DISTINCT FROM OLD.plan_sha256
     OR NEW.python_lab_job_id IS DISTINCT FROM OLD.python_lab_job_id OR NEW.simulation_summary IS DISTINCT FROM OLD.simulation_summary
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'A submitted Coding Studio revision is immutable: submit a new revision instead' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_coding_studio_request_snapshot ON public.coding_studio_requests;
CREATE TRIGGER guard_coding_studio_request_snapshot BEFORE UPDATE ON public.coding_studio_requests FOR EACH ROW EXECUTE FUNCTION public.guard_coding_studio_request_snapshot();

-- The execution pipeline is shared: one more kind of source, no second engine.
ALTER TABLE public.python_robot_executions ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'ASSIGNMENT';
ALTER TABLE public.python_robot_executions ADD COLUMN IF NOT EXISTS coding_studio_request_id uuid REFERENCES public.coding_studio_requests(id);
ALTER TABLE public.python_robot_executions ALTER COLUMN submission_id DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.python_robot_executions'::regclass AND conname='python_robot_executions_source_check') THEN
    ALTER TABLE public.python_robot_executions ADD CONSTRAINT python_robot_executions_source_check CHECK (
      (source_type = 'ASSIGNMENT' AND submission_id IS NOT NULL AND coding_studio_request_id IS NULL)
      OR (source_type = 'CODING_STUDIO' AND coding_studio_request_id IS NOT NULL AND submission_id IS NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_python_robot_executions_coding_studio ON public.python_robot_executions (coding_studio_request_id) WHERE coding_studio_request_id IS NOT NULL;
-- One open approval per Coding Studio revision, enforced by the database: a double click or an API retry can never queue the same program twice.
CREATE UNIQUE INDEX IF NOT EXISTS ux_python_robot_executions_one_open_per_coding_request ON public.python_robot_executions (coding_studio_request_id) WHERE coding_studio_request_id IS NOT NULL AND state IN ('APPROVED','CLAIMED','RUNNING');

ALTER TABLE public.coding_studio_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_studio_request_events ENABLE ROW LEVEL SECURITY;
-- Same exposure model as migrations L/R/S/X/AA: nothing for PUBLIC / anon / authenticated, one backend policy for the runtime role. Requests: SELECT/INSERT/UPDATE (review columns);
-- events: SELECT/INSERT only. No DELETE anywhere.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coding_studio_requests','coding_studio_request_events'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime') THEN
      IF t = 'coding_studio_requests' THEN EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO vista_app_runtime', t);
      ELSE EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime', t); END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='vista_app_runtime_backend_access') THEN
        EXECUTE format('CREATE POLICY vista_app_runtime_backend_access ON public.%I FOR ALL TO vista_app_runtime USING (true) WITH CHECK (true)', t);
      END IF;
    END IF;
  END LOOP;
END $$;
