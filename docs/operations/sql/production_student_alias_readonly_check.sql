-- READ-ONLY: the sign-in alias of the acceptance students of the other school (paste into the Supabase SQL editor; nothing is written; no password, no auth schema).
-- Students have no e-mail by design: Supabase identifies them by the internal alias student-<userId>@students.auth.vista.invalid. The alias is an identifier, not a credential.
BEGIN READ ONLY;
SELECT u.full_name, 'student-' || u.id || '@students.auth.vista.invalid' AS login_alias, u.status AS user_status, m.status AS membership_status,
       (m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS effective, COALESCE(u.password_change_required,false) AS must_change_password
FROM public.users u JOIN public.memberships m ON m.user_id=u.id JOIN public.roles r ON r.id=m.role_id
WHERE m.organization_id='597cd591-ba63-4a27-af5d-12fede921fad'::uuid AND r.code='student' AND u.full_name ILIKE 'ACCEPT Other%'
ORDER BY u.created_at DESC LIMIT 5;
ROLLBACK;
