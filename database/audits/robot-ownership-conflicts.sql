-- WF01 robot ownership reconciliation audit. READ ONLY: the transaction is read-only and rolled back; nothing is changed.
-- Run before releasing the one-owner-per-robot rule, with an owner-approved connection:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/audits/robot-ownership-conflicts.sql
BEGIN;
SET TRANSACTION READ ONLY;

\echo '== 1. Ownership state of every robot'
WITH holders AS (
  SELECT e.robot_id, count(DISTINCT e.organization_id) AS n, string_agg(DISTINCT o.name || ' [' || e.organization_id || ']', '; ') AS schools,
         array_agg(DISTINCT e.organization_id) AS ids
  FROM public.org_entitlements e JOIN public.organizations o ON o.id = e.organization_id
  WHERE e.resource_type = 'robot' AND (e.valid_to IS NULL OR e.valid_to > now())
  GROUP BY e.robot_id)
SELECT r.id, r.serial_no, r.name, r.status, r.owner_organization_id, h.schools AS entitled_schools,
       CASE WHEN r.owner_organization_id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(h.ids) x WHERE x <> r.owner_organization_id) THEN 'CONFLICT: entitled school is not the owner (BLOCKED after release)'
            WHEN r.owner_organization_id IS NOT NULL THEN 'assigned'
            WHEN coalesce(h.n, 0) = 0 THEN 'unassigned'
            WHEN h.n = 1 THEN 'unconfirmed: record the owner'
            ELSE 'CONFLICT: several schools, no owner' END AS ownership
FROM public.robots r LEFT JOIN holders h ON h.robot_id = r.id
ORDER BY ownership, r.serial_no;

\echo '== 2. Entitlement history'
SELECT r.serial_no, o.name AS school, e.id AS entitlement_id, e.valid_from, e.valid_to, e.created_by
FROM public.org_entitlements e JOIN public.robots r ON r.id = e.robot_id JOIN public.organizations o ON o.id = e.organization_id
WHERE e.resource_type = 'robot' ORDER BY r.serial_no, e.valid_from;

\echo '== 3. Classroom allocations'
SELECT r.serial_no, o.name AS school, c.name AS classroom, c.status AS classroom_status, a.created_at
FROM public.learning_classroom_robot_allocations a JOIN public.robots r ON r.id = a.robot_id
JOIN public.learning_classrooms c ON c.id = a.classroom_id JOIN public.organizations o ON o.id = c.organization_id
ORDER BY r.serial_no, o.name, c.name;

\echo '== 4. Lab Sessions per school (open_now > 0 means do not reconcile yet)'
SELECT r.serial_no, o.name AS school, count(*) AS sessions, count(*) FILTER (WHERE s.state IN ('active','terminating','quarantined')) AS open_now, max(s.started_at) AS latest
FROM public.classroom_lab_sessions s JOIN public.robots r ON r.id = s.robot_id JOIN public.organizations o ON o.id = s.organization_id
GROUP BY r.serial_no, o.name ORDER BY r.serial_no, o.name;

\echo '== 5. Paired Edge devices (which school operates the hardware)'
SELECT r.serial_no, o.name AS school, d.id AS device_id, d.name AS device, d.status, d.enrolled_at, d.last_seen_at
FROM public.robot_devices d JOIN public.organizations o ON o.id = d.organization_id LEFT JOIN public.robots r ON r.id = d.robot_id
ORDER BY r.serial_no NULLS LAST, d.last_seen_at DESC NULLS LAST;

\echo '== 6. Python physical executions per school'
SELECT r.serial_no, o.name AS school, e.physical, e.state, count(*) AS executions, max(e.created_at) AS latest
FROM public.python_robot_executions e JOIN public.robots r ON r.id = e.robot_id JOIN public.organizations o ON o.id = e.organization_id
GROUP BY r.serial_no, o.name, e.physical, e.state ORDER BY r.serial_no, o.name;

\echo '== 7. Control sessions (historical runs) per school'
SELECT r.serial_no, o.name AS school, count(*) AS control_sessions, max(cs.started_at) AS latest
FROM public.control_sessions cs JOIN public.robots r ON r.id = cs.robot_id JOIN public.organizations o ON o.id = cs.organization_id
GROUP BY r.serial_no, o.name ORDER BY r.serial_no, o.name;

\echo '== 8. Other records referencing robots'
SELECT r.serial_no,
  (SELECT count(*) FROM public.arms x WHERE x.robot_id = r.id) AS arms,
  (SELECT count(*) FROM public.licenses x WHERE x.robot_id = r.id) AS licenses,
  (SELECT count(*) FROM public.readiness_checks x WHERE x.robot_id = r.id) AS readiness_checks
FROM public.robots r ORDER BY r.serial_no;

\echo '== 9. Possible duplicate registrations'
SELECT lower(btrim(serial_no)) AS serial, count(*), array_agg(id) FROM public.robots GROUP BY 1 HAVING count(*) > 1;

ROLLBACK;
