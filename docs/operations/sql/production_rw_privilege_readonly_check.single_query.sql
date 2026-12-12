-- READ-ONLY, ONE statement, ONE result row (the Supabase editor shows only the last result set of a multi-statement script).
-- Returns: grants per table from pg_class.relacl, RLS flag + policies per table, and the migration ledger from 20261203. Nothing is written; no secrets.
WITH t(name) AS (VALUES ('robot_devices'),('device_enrollment_challenges'),('python_lab_jobs'),('python_lab_job_events'),('device_support_requests'),('device_support_events'),('device_warranty_records'),('learning_help_questions'),('learning_help_messages')),
grants AS (
  SELECT c.relname AS tbl, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee, string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privs
  FROM pg_class c, LATERAL aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
  WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND c.relname IN (SELECT name FROM t) AND (a.grantee = 0 OR r.rolname IN ('anon','authenticated','service_role','vista_app_runtime'))
  GROUP BY 1,2)
SELECT json_build_object(
  'tables_found', (SELECT count(*) FROM pg_class c JOIN t ON t.name=c.relname WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'),
  'grants_public_anon_authenticated', COALESCE((SELECT json_agg(json_build_object('table',tbl,'grantee',grantee,'privs',privs)) FROM grants WHERE grantee IN ('PUBLIC','anon','authenticated')), '[]'::json),
  'grants_runtime_and_service', COALESCE((SELECT json_agg(json_build_object('table',tbl,'grantee',grantee,'privs',privs) ORDER BY tbl,grantee) FROM grants WHERE grantee IN ('vista_app_runtime','service_role')), '[]'::json),
  'rls', (SELECT json_agg(json_build_object('table',c.relname,'rls_on',c.relrowsecurity,'forced',c.relforcerowsecurity,'policies',(SELECT COALESCE(json_agg(json_build_object('policy',p.policyname,'roles',p.roles::text)),'[]'::json) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname)) ORDER BY c.relname) FROM pg_class c JOIN t ON t.name=c.relname WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'),
  'ledger', (SELECT json_agg(json_build_object('version',version,'provenance',provenance,'applied_at',applied_at) ORDER BY version) FROM public.vista_schema_migrations WHERE version >= '20261203')
) AS e8;
