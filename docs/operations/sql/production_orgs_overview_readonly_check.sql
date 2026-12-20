-- READ-ONLY: which organizations exist and whether one of them can serve as the "other school" for tenant isolation (paste into the Supabase SQL editor; nothing is written).
-- Shows organization names/ids/status and COUNTS of active members; e-mails are shown ONLY when they look like demo/test addresses (demo, test, accept) - never real users' e-mails.
BEGIN READ ONLY;
SELECT o.id, o.name, o.status,
  count(DISTINCT m.user_id) FILTER (WHERE r.code='school_admin' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS active_school_admins,
  count(DISTINCT m.user_id) FILTER (WHERE r.code='instructor'   AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS active_instructors,
  count(DISTINCT m.user_id) FILTER (WHERE r.code='student'      AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS active_students,
  (SELECT string_agg(DISTINCT u.email, ', ') FROM public.memberships m2 JOIN public.users u ON u.id=m2.user_id
    WHERE m2.organization_id=o.id AND (u.email ILIKE '%demo%' OR u.email ILIKE '%test%' OR u.email ILIKE '%accept%')) AS demo_like_emails
FROM public.organizations o
LEFT JOIN public.memberships m ON m.organization_id=o.id
LEFT JOIN public.roles r ON r.id=m.role_id
GROUP BY o.id ORDER BY o.name;
ROLLBACK;
