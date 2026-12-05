-- STAGED, NOT RELEASED: not in the migration manifest, never applied to Production. Needs a reviewed release scope first.
-- WF-03: an Instructor-approved execution of a submitted Python plan on an Edge device. `physical` records what the Instructor approved (default: fake follower);
-- the engine that reports must match it.
CREATE TABLE IF NOT EXISTS public.python_robot_executions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES public.organizations(id),
  classroom_id        uuid NOT NULL REFERENCES public.learning_classrooms(id),
  submission_id       uuid NOT NULL REFERENCES public.learning_submissions(id),
  student_user_id     uuid NOT NULL REFERENCES public.users(id),
  robot_id            uuid NOT NULL REFERENCES public.robots(id),
  lab_session_id      uuid NOT NULL REFERENCES public.classroom_lab_sessions(id),
  approved_by_user_id uuid NOT NULL REFERENCES public.users(id),
  plan                jsonb NOT NULL,
  plan_sha256         text NOT NULL CHECK (plan_sha256 ~ '^[0-9a-f]{64}$'),
  state               text NOT NULL DEFAULT 'APPROVED' CHECK (state IN ('APPROVED','CLAIMED','RUNNING','COMPLETED','FAILED','STOPPED','TIMED_OUT','CANCELLED')),
  start_before        timestamptz NOT NULL,
  device_id           uuid REFERENCES public.robot_devices(id),
  stop_requested_at   timestamptz,
  physical            boolean NOT NULL DEFAULT false,
  engine              text CHECK (engine IS NULL OR engine = CASE WHEN physical THEN 'so101-follower' ELSE 'fake-follower' END),
  result_code         text,
  steps_done          integer CHECK (steps_done IS NULL OR steps_done >= 0),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  finished_at         timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_python_robot_executions_one_open_per_robot ON public.python_robot_executions(robot_id) WHERE state IN ('APPROVED','CLAIMED','RUNNING');
CREATE INDEX IF NOT EXISTS ix_python_robot_executions_submission ON public.python_robot_executions(submission_id);
CREATE INDEX IF NOT EXISTS ix_python_robot_executions_student ON public.python_robot_executions(student_user_id, created_at DESC);

ALTER TABLE public.python_robot_executions ENABLE ROW LEVEL SECURITY;

-- Same exposure model as migrations L/R/S/X: hosted Supabase's default privileges would otherwise give PUBLIC / anon / authenticated ALL on a new table
-- (TRUNCATE, REFERENCES and TRIGGER are not governed by RLS). Release R-W failed its postflight on exactly this omission.
REVOKE ALL ON TABLE public.python_robot_executions FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON TABLE public.python_robot_executions FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON TABLE public.python_robot_executions FROM authenticated'; END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vista_app_runtime') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.python_robot_executions TO vista_app_runtime';
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='python_robot_executions' AND policyname='vista_app_runtime_backend_access') THEN
      EXECUTE 'CREATE POLICY vista_app_runtime_backend_access ON public.python_robot_executions FOR ALL TO vista_app_runtime USING (true) WITH CHECK (true)';
    END IF;
  END IF;
END $$;
