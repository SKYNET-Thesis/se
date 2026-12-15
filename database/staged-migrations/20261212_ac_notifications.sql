-- Migration AC (STAGED, not in manifest.json, never applied to Production by this branch): additive. One new table, no existing row or table changes.
-- In-app notifications. One row per recipient and event; read state lives here so it follows the person across devices and tabs.
-- Rows are written only by the API at the real domain transition (or by its idempotent sweeps) and are always scoped to ONE organisation.
-- `dedup_key` makes an event idempotent per recipient (INSERT ... ON CONFLICT DO NOTHING), so a retry, a refresh or two API instances never duplicate it.
-- `action_url` must be an internal path (no scheme, no "//"): the CHECK is the last line of defence behind the API's own allow-list.
CREATE TABLE IF NOT EXISTS public.notifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  organization_id    uuid NOT NULL REFERENCES public.organizations(id),
  event_type         text NOT NULL CHECK (event_type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  severity           text NOT NULL CHECK (severity IN ('success','error','warning','info')),
  title              text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  message            text NOT NULL CHECK (char_length(message) <= 1000),
  resource_type      text CHECK (resource_type IS NULL OR resource_type ~ '^[a-z_]{1,40}$'),
  resource_id        uuid,
  action_url         text CHECK (action_url IS NULL OR (action_url ~ '^/[A-Za-z0-9._~!$&''()*+,;=:@%/?#-]*$' AND action_url NOT LIKE '//%' AND char_length(action_url) <= 500)),
  metadata           jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  dedup_key          text NOT NULL CHECK (char_length(dedup_key) BETWEEN 1 AND 200),
  created_at         timestamptz NOT NULL DEFAULT now(),
  read_at            timestamptz,
  CONSTRAINT notifications_dedup_per_recipient UNIQUE (recipient_user_id, dedup_key)
);
CREATE INDEX IF NOT EXISTS ix_notifications_recipient_recent ON public.notifications(recipient_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_notifications_recipient_unread ON public.notifications(recipient_user_id) WHERE read_at IS NULL;
-- What the notification sweeper last saw of each staff membership (role, effective status, permission fingerprint). A membership notification is created only when this
-- snapshot really differs from the current state; `updated_at`-only or unrelated column updates never match, so they never notify. `version` makes each change a distinct event.
CREATE TABLE IF NOT EXISTS public.notification_membership_state (
  membership_id    uuid PRIMARY KEY REFERENCES public.memberships(id) ON DELETE CASCADE,
  role_code        text NOT NULL,
  status           text NOT NULL,
  permissions_hash text NOT NULL,
  version          integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_membership_state ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notifications','notification_membership_state'] LOOP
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
