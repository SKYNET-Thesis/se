-- Migration W (additive, idempotent; NOT part of scope R-V; needs its own approved release scope "W"):
--   (1) Technical support for devices: device_support_requests (+ append-only device_support_events) and device_warranty_records.
--   (2) Student "Ask instructor": learning_help_questions (+ append-only learning_help_messages).
-- Depends on: the base schema, R (robot_devices). Creates new tables only; no existing row or column is touched.
-- Warranty: a device with NO row in device_warranty_records is UNKNOWN. Status is never derived from the enrollment date; a row is written only by an authorised operator.
-- Rollback: DROP TABLE public.device_support_events, public.device_support_requests, public.device_warranty_records, public.learning_help_messages, public.learning_help_questions;
DO $$
BEGIN
  IF to_regclass('public.organizations') IS NULL OR to_regclass('public.users') IS NULL OR to_regclass('public.robot_devices') IS NULL OR to_regclass('public.learning_classrooms') IS NULL THEN
    RAISE EXCEPTION 'organizations, users, learning_classrooms and robot_devices (migration R) are required';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.device_support_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES public.organizations(id),
  device_id           uuid NOT NULL REFERENCES public.robot_devices(id),
  reporter_user_id    uuid NOT NULL REFERENCES public.users(id),
  category            text NOT NULL CHECK (category IN ('HARDWARE','CONNECTIVITY','SOFTWARE','CALIBRATION','OTHER')),
  title               text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  description         text NOT NULL CHECK (length(description) BETWEEN 1 AND 4000),
  status              text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','WAITING_FOR_USER','RESOLVED','CLOSED')),
  assigned_to_user_id uuid REFERENCES public.users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  closed_at           timestamptz,
  CONSTRAINT device_support_requests_closed CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_device_support_requests_org ON public.device_support_requests (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_device_support_requests_device ON public.device_support_requests (device_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.device_support_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid NOT NULL REFERENCES public.device_support_requests(id),
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_user_id uuid NOT NULL REFERENCES public.users(id),
  actor_role  text NOT NULL CHECK (actor_role IN ('school_admin','support_operator')),
  kind        text NOT NULL CHECK (kind IN ('CREATED','COMMENT','STATUS','ASSIGNED')),
  from_status text,
  to_status   text,
  message     text CHECK (message IS NULL OR length(message) <= 4000)
);
CREATE INDEX IF NOT EXISTS ix_device_support_events_request ON public.device_support_events (request_id, at);

CREATE TABLE IF NOT EXISTS public.device_warranty_records (
  device_id       uuid PRIMARY KEY REFERENCES public.robot_devices(id),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  status          text NOT NULL CHECK (status IN ('UNKNOWN','ACTIVE','EXPIRED','NOT_COVERED')),
  provider        text CHECK (provider IS NULL OR length(provider) <= 160),
  reference       text CHECK (reference IS NULL OR length(reference) <= 160),
  valid_from      date,
  valid_until     date,
  verified_by_user_id uuid REFERENCES public.users(id),
  verified_at     timestamptz,
  note            text CHECK (note IS NULL OR length(note) <= 1000),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT device_warranty_verified CHECK (status = 'UNKNOWN' OR (verified_by_user_id IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.learning_help_questions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  classroom_id    uuid NOT NULL REFERENCES public.learning_classrooms(id),
  student_user_id uuid NOT NULL REFERENCES public.users(id),
  lesson_ref      text CHECK (lesson_ref IS NULL OR length(lesson_ref) <= 120),
  title           text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  status          text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ANSWERED','RESOLVED')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  CONSTRAINT learning_help_questions_resolved CHECK ((status = 'RESOLVED') = (resolved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_learning_help_questions_student ON public.learning_help_questions (student_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_learning_help_questions_classroom ON public.learning_help_questions (classroom_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.learning_help_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id    uuid NOT NULL REFERENCES public.learning_help_questions(id),
  author_user_id uuid NOT NULL REFERENCES public.users(id),
  author_role    text NOT NULL CHECK (author_role IN ('student','instructor')),
  body           text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ix_learning_help_messages_q ON public.learning_help_messages (question_id, created_at);

ALTER TABLE public.device_support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_support_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_warranty_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_help_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_help_messages ENABLE ROW LEVEL SECURITY;
-- One loop per privilege set, each with a literal GRANT, so the release verifiers can parse the exact grants from this file.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['device_support_requests','device_warranty_records','learning_help_questions'] LOOP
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
  FOREACH t IN ARRAY ARRAY['device_support_events','learning_help_messages'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime', t);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='vista_app_runtime_backend_access') THEN
        EXECUTE format('CREATE POLICY vista_app_runtime_backend_access ON public.%I FOR ALL TO vista_app_runtime USING (true) WITH CHECK (true)', t);
      END IF;
    END IF;
  END LOOP;
END $$;
