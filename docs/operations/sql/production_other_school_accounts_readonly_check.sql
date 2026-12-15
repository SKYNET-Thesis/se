-- READ-ONLY, minimal: who can act as "other school admin / student" in organization 597cd591-ba63-4a27-af5d-12fede921fad (paste into the Supabase SQL editor; nothing is written).
-- Reads public.users / memberships / roles only: NO password, NO auth schema. `must_change_password` is a flag (a temporary password is still set), not a credential.
BEGIN READ ONLY;
WITH eff AS (
  SELECT u.email, r.code AS role, u.status AS user_status, m.status AS membership_status, m.starts_at, m.ends_at,
         (m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS effective,
         (u.auth_user_id IS NOT NULL) AS has_login, COALESCE(u.password_change_required, false) AS must_change_password
  FROM public.memberships m JOIN public.users u ON u.id=m.user_id JOIN public.roles r ON r.id=m.role_id
  WHERE m.organization_id = '597cd591-ba63-4a27-af5d-12fede921fad'::uuid AND r.code IN ('school_admin','student'))
(SELECT * FROM eff WHERE role='school_admin' ORDER BY email)
UNION ALL
(SELECT * FROM eff WHERE role='student' AND effective AND user_status='active' ORDER BY email LIMIT 5);
ROLLBACK;
