-- READ-ONLY impact check for the membership validity-window change (M9/M9b). Run on Production by the owner BEFORE deploying the API.
-- Counts only: no names, no e-mails, no identifiers. The transaction is read-only; nothing is changed.
-- The API will treat a membership as valid only when  status='active' AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())  AND the organization is active.
BEGIN READ ONLY;

-- 1. Overall: how many memberships fall in each group (one row per group)
SELECT 'A. active and valid (unchanged)' AS grp, count(*) AS memberships
FROM public.memberships m JOIN public.organizations o ON o.id = m.organization_id
WHERE m.status = 'active' AND o.status = 'active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
UNION ALL
SELECT 'B. active but EXPIRED (ends_at passed) -> will lose access', count(*)
FROM public.memberships m WHERE m.status = 'active' AND m.ends_at IS NOT NULL AND m.ends_at <= now()
UNION ALL
SELECT 'C. active but NOT STARTED (starts_at in the future) -> will lose access', count(*)
FROM public.memberships m WHERE m.status = 'active' AND m.starts_at > now()
UNION ALL
SELECT 'D. not active (' || m.status || ') -> already denied, unchanged', count(*)
FROM public.memberships m WHERE m.status <> 'active' GROUP BY m.status
UNION ALL
SELECT 'E. active in an organization that is not active -> already reported suspended, unchanged', count(*)
FROM public.memberships m JOIN public.organizations o ON o.id = m.organization_id WHERE m.status = 'active' AND o.status <> 'active'
ORDER BY 1;

-- 2. Who is affected, by role and by organization COUNT (groups B and C)
SELECT r.code AS role, count(*) AS memberships_affected, count(DISTINCT m.organization_id) AS organizations,
       count(*) FILTER (WHERE m.ends_at IS NOT NULL AND m.ends_at <= now()) AS expired,
       count(*) FILTER (WHERE m.starts_at > now()) AS not_started,
       min(m.ends_at) FILTER (WHERE m.ends_at <= now()) AS oldest_expiry, max(m.ends_at) FILTER (WHERE m.ends_at <= now()) AS newest_expiry
FROM public.memberships m JOIN public.roles r ON r.id = m.role_id
WHERE m.status = 'active' AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now())
GROUP BY r.code ORDER BY 2 DESC;

-- 3. HIGH-IMPACT: staff and operators (instructor / school_admin) in group B or C -> they will be locked out of teaching / robot operation
SELECT r.code AS staff_role, count(*) AS affected_staff_memberships,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id = rp.permission_id WHERE rp.role_id = m.role_id AND p.code = 'robot.control')) AS with_robot_control
FROM public.memberships m JOIN public.roles r ON r.id = m.role_id
WHERE m.status = 'active' AND r.code IN ('instructor', 'school_admin') AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now())
GROUP BY r.code;

-- 4. Learners with open work that the change will interrupt (students in group B or C who are still enrolled in an active classroom)
SELECT count(DISTINCT m.user_id) AS students_with_active_classroom_membership_affected
FROM public.memberships m JOIN public.learning_classroom_members cm ON cm.membership_id = m.id AND cm.status = 'active'
WHERE m.status = 'active' AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now());

-- 5. Organization mismatch: a classroom membership whose linked membership belongs to a DIFFERENT organization than the classroom (data integrity; the queries require equality)
SELECT count(*) AS classroom_members_with_organization_mismatch
FROM public.learning_classroom_members cm
JOIN public.memberships m ON m.id = cm.membership_id
JOIN public.learning_classrooms c ON c.id = cm.classroom_id
WHERE m.organization_id <> c.organization_id;

-- 6. Memberships that are valid right now but expire within 7 days (will start failing soon, plan renewal)
SELECT count(*) AS valid_now_but_expire_within_7_days
FROM public.memberships m WHERE m.status = 'active' AND m.starts_at <= now() AND m.ends_at IS NOT NULL AND m.ends_at > now() AND m.ends_at <= now() + interval '7 days';

ROLLBACK;
