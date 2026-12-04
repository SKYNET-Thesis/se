-- READ-ONLY audit of the existing Production DEMO accounts for the E0-E8 harness (paste into the Supabase SQL editor; nothing is written; no password or auth data is read).
-- Returns ONE JSON value (a single cell). Save it to a file and feed it to scripts/production_acceptance/map_demo_accounts.py, or paste it to me.
-- Scope: only users whose e-mail matches the pattern below (edit it; add your own system-admin e-mail to extra_emails if it is not a demo address).
BEGIN READ ONLY;
WITH p AS (SELECT '%vista.demo%'::text AS pattern, ARRAY[]::text[] AS extra_emails),
demo AS (SELECT u.id, u.email, u.status FROM public.users u, p WHERE u.email ILIKE p.pattern OR u.email = ANY(p.extra_emails)),
mem AS (
  SELECT d.email, d.status AS user_status, m.organization_id, o.name AS org_name, o.status AS org_status, r.code AS role_code, m.status AS membership_status, m.starts_at, m.ends_at,
         (m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS effective
  FROM demo d JOIN public.memberships m ON m.user_id=d.id JOIN public.organizations o ON o.id=m.organization_id JOIN public.roles r ON r.id=m.role_id),
sys AS (SELECT d.email, d.status AS user_status, r.code AS role_code FROM demo d JOIN public.user_system_roles usr ON usr.user_id=d.id JOIN public.roles r ON r.id=usr.role_id),
cls AS (
  SELECT d.email, c.id AS classroom_id, c.name AS classroom_name, c.status AS classroom_status, c.organization_id, cm.classroom_role, cm.status AS member_status,
         EXISTS (SELECT 1 FROM public.learning_enrollments e WHERE e.classroom_id=c.id AND e.learner_user_id=d.id AND e.status='active') AS active_enrollment
  FROM demo d JOIN public.learning_classroom_members cm ON cm.user_id=d.id JOIN public.learning_classrooms c ON c.id=cm.classroom_id),
py AS (
  SELECT c.id AS classroom_id, c.organization_id, a.title, ca.status, ca.available_from, ca.close_at
  FROM public.learning_classroom_assignments ca JOIN public.learning_assignments a ON a.id=ca.assignment_id AND a.constraints->>'language'='python'
       JOIN public.learning_classrooms c ON c.id=ca.classroom_id
  WHERE ca.status='published' AND (ca.available_from IS NULL OR ca.available_from <= now()) AND (ca.close_at IS NULL OR ca.close_at > now())),
dev AS (SELECT organization_id, name, device_kind, status, last_seen_at FROM public.robot_devices)
SELECT json_build_object(
  'generatedAt', now(), 'pattern', (SELECT pattern FROM p),
  'memberships',      COALESCE((SELECT json_agg(row_to_json(mem)) FROM mem), '[]'::json),
  'systemRoles',      COALESCE((SELECT json_agg(row_to_json(sys)) FROM sys), '[]'::json),
  'classrooms',       COALESCE((SELECT json_agg(row_to_json(cls)) FROM cls), '[]'::json),
  'pythonAssignments',COALESCE((SELECT json_agg(row_to_json(py)) FROM py), '[]'::json),
  'devices',          COALESCE((SELECT json_agg(row_to_json(dev)) FROM dev WHERE organization_id IN (SELECT organization_id FROM mem)), '[]'::json)
)::text AS audit;
ROLLBACK;
