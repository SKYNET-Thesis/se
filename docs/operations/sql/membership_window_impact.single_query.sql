-- READ-ONLY, ONE statement, ONE result row (for the Supabase SQL Editor, which shows only the last result).
-- Counts only: no names, no e-mails, no identifiers. Same logic as membership_window_impact.readonly.sql.
-- Valid membership (what the new API will require):  status='active' AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) AND organization active.
SELECT json_build_object(
  'checked_at', now(),
  'A_active_and_valid_unchanged', (SELECT count(*) FROM public.memberships m JOIN public.organizations o ON o.id=m.organization_id
        WHERE m.status='active' AND o.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())),
  'B_active_but_EXPIRED_will_lose_access', (SELECT count(*) FROM public.memberships m WHERE m.status='active' AND m.ends_at IS NOT NULL AND m.ends_at <= now()),
  'C_active_but_NOT_STARTED_will_lose_access', (SELECT count(*) FROM public.memberships m WHERE m.status='active' AND m.starts_at > now()),
  'D_not_active_already_denied_by_status', COALESCE((SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.memberships WHERE status<>'active' GROUP BY status) x), '{}'::json),
  'E_active_in_inactive_organization_already_suspended', (SELECT count(*) FROM public.memberships m JOIN public.organizations o ON o.id=m.organization_id WHERE m.status='active' AND o.status<>'active'),
  'affected_B_or_C_by_role', COALESCE((SELECT json_object_agg(role, json_build_object('memberships', n, 'organizations', orgs, 'expired', exp, 'not_started', ns)) FROM (
        SELECT r.code AS role, count(*) n, count(DISTINCT m.organization_id) orgs,
               count(*) FILTER (WHERE m.ends_at IS NOT NULL AND m.ends_at <= now()) exp, count(*) FILTER (WHERE m.starts_at > now()) ns
        FROM public.memberships m JOIN public.roles r ON r.id=m.role_id
        WHERE m.status='active' AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now()) GROUP BY r.code) y), '{}'::json),
  'HIGH_IMPACT_staff_B_or_C_with_robot_control', (SELECT count(*) FROM public.memberships m JOIN public.roles r ON r.id=m.role_id
        WHERE m.status='active' AND r.code IN ('instructor','school_admin') AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now())
          AND EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=m.role_id AND p.code='robot.control')),
  'HIGH_IMPACT_staff_B_or_C_any', (SELECT count(*) FROM public.memberships m JOIN public.roles r ON r.id=m.role_id
        WHERE m.status='active' AND r.code IN ('instructor','school_admin') AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now())),
  'students_with_active_classroom_affected', (SELECT count(DISTINCT m.user_id) FROM public.memberships m JOIN public.learning_classroom_members cm ON cm.membership_id=m.id AND cm.status='active'
        WHERE m.status='active' AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now())),
  'classroom_members_with_organization_mismatch', (SELECT count(*) FROM public.learning_classroom_members cm JOIN public.memberships m ON m.id=cm.membership_id
        JOIN public.learning_classrooms c ON c.id=cm.classroom_id WHERE m.organization_id <> c.organization_id),
  'valid_now_but_expire_within_7_days', (SELECT count(*) FROM public.memberships m WHERE m.status='active' AND m.starts_at <= now() AND m.ends_at IS NOT NULL AND m.ends_at > now() AND m.ends_at <= now() + interval '7 days')
) AS membership_window_impact;
