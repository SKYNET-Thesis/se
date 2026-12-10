-- Migration AB (STAGED, not in manifest.json, never applied to Production by this branch): additive. One new table, no existing row or table changes.
-- A school's registration of a model from the system-trusted catalogue (services/education-api/src/modules/education-admin/ai-model-catalog.ts).
-- Only metadata lives here; checkpoints stay in the runtime's artifact store. `active` requires status READY (CHECK), so a model that was not validated cannot be active.
CREATE TABLE IF NOT EXISTS public.school_ai_models (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES public.organizations(id),
  catalog_key        text NOT NULL,
  name               text NOT NULL,
  version            text NOT NULL,
  source             text NOT NULL,
  license            text NOT NULL,
  checksum_sha256    text NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  robot_type         text NOT NULL,
  runtime            text NOT NULL,
  status             text NOT NULL DEFAULT 'REGISTERED' CHECK (status IN ('REGISTERED','VALIDATING','READY','FAILED','DISABLED')),
  active             boolean NOT NULL DEFAULT false,
  validation         jsonb NOT NULL DEFAULT '{}'::jsonb,
  registered_by      uuid NOT NULL REFERENCES public.users(id),
  updated_by         uuid REFERENCES public.users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT school_ai_models_active_needs_ready CHECK (NOT active OR status = 'READY'),
  CONSTRAINT school_ai_models_unique_per_school UNIQUE (organization_id, catalog_key, version)
);
CREATE INDEX IF NOT EXISTS ix_school_ai_models_org ON public.school_ai_models(organization_id, status);
ALTER TABLE public.school_ai_models ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['school_ai_models'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO vista_app_runtime', t);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='vista_app_runtime_backend_access') THEN
        EXECUTE format('CREATE POLICY vista_app_runtime_backend_access ON public.%I FOR ALL TO vista_app_runtime USING (true) WITH CHECK (true)', t);
      END IF;
    END IF;
  END LOOP;
END $$;

-- Dedicated permissions (replace the earlier reuse of education.classroom.resource.allocate). Idempotent; roles that do not exist yet are simply not granted.
INSERT INTO public.permissions(code, description) VALUES
  ('education.ai_model.manage', 'Register, validate, activate and disable the school''s AI models'),
  ('education.ai_model.view',   'View the school''s active AI models')
ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description;
INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.permissions p ON p.code IN ('education.ai_model.manage','education.ai_model.view')
WHERE r.code = 'school_admin' AND r.scope = 'organization'
ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM public.roles r JOIN public.permissions p ON p.code = 'education.ai_model.view'
WHERE r.code = 'instructor' AND r.scope = 'organization'
ON CONFLICT DO NOTHING;
