-- READ-ONLY diagnostic for the R-W release (paste into the Supabase SQL editor; nothing is written). Send me the three result sets (no secrets are involved).
BEGIN READ ONLY;
-- 1. Table privileges on the nine R/V/W tables, read from pg_class.relacl (the SAME answer for every role; information_schema.table_privileges only shows grants visible to the
--    querying role, which hid anon/authenticated from the read-only preflight role and caused the first X plan hash to differ from the apply-time hash).
--    Expected AFTER scope X: no row for PUBLIC/anon/authenticated; vista_app_runtime exactly as designed.
SELECT c.relname AS table_name, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee, string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privileges
FROM pg_class c, LATERAL aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
  AND c.relname IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events','device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages')
  AND (a.grantee = 0 OR r.rolname IN ('anon','authenticated','service_role','vista_app_runtime'))
GROUP BY 1,2 ORDER BY 1,2;
-- 2. RLS and policies (expected: RLS on, exactly one policy `vista_app_runtime_backend_access` for vista_app_runtime, none for anon/authenticated).
SELECT c.relname, c.relrowsecurity AS rls_on,
       (SELECT json_agg(json_build_object('policy', p.policyname, 'roles', p.roles::text)) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) AS policies
FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
  AND c.relname IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events','device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages')
ORDER BY 1;
-- 3. Ledger (expected: R, V, W recorded as executed by the run; X after the correction) and row counts of the nine tables (expected: all 0 until the API is deployed).
SELECT version, provenance, operator_id, applied_at FROM public.vista_schema_migrations WHERE version >= '20261203' ORDER BY version;
SELECT 'robot_devices' t, count(*) FROM public.robot_devices UNION ALL SELECT 'device_enrollment_challenges', count(*) FROM public.device_enrollment_challenges
UNION ALL SELECT 'python_lab_jobs', count(*) FROM public.python_lab_jobs UNION ALL SELECT 'python_lab_job_events', count(*) FROM public.python_lab_job_events
UNION ALL SELECT 'device_support_requests', count(*) FROM public.device_support_requests UNION ALL SELECT 'device_support_events', count(*) FROM public.device_support_events
UNION ALL SELECT 'device_warranty_records', count(*) FROM public.device_warranty_records UNION ALL SELECT 'learning_help_questions', count(*) FROM public.learning_help_questions
UNION ALL SELECT 'learning_help_messages', count(*) FROM public.learning_help_messages;
ROLLBACK;
