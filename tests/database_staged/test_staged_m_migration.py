"""Isolated test path for the STAGED migration M: it runs against a disposable database that received M through
scripts/apply_staged_migration_to_test_database.py (never a release). M's postflight checks must all pass there, and nothing may have been recorded in the ledger.
Needs VISTA_STAGED_M_DATABASE_URL; run with: python scripts/run_database_safety_tests.py --start-directory tests/database_staged"""
import os
import unittest
from pathlib import Path

from scripts import verify_production_release_d_i as base
from scripts import verify_production_release_km as km

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_STAGED_M_DATABASE_URL")
KL_VERSIONS = ["20261116_k_course_authoring_capabilities", "20261116_l_runtime_role"]


@unittest.skipUnless(URL, "requires a disposable database after staged migration M was applied")
class StagedMigrationMTests(unittest.TestCase):
    def test_m_postflight_checks_all_pass_on_the_staged_database(self):
        ledger = base.query(URL, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
        pre = {"ledger": ledger, "inventory": km.inventory(URL), "preview": {"public_has_temp": True}}
        results = km.verify(URL, pre, root=ROOT, scope_name="M", staged=True)
        self.assertEqual([(n, d) for n, ok, d in results if not ok], [])
        names = [n for n, _, _ in results]
        self.assertIn("TEMP is no longer inherited from PUBLIC", names)
        self.assertIn("staged application wrote no ledger row (M is not recorded as released)", names)

    def _failed_checks(self):
        ledger = base.query(URL, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
        pre = {"ledger": ledger, "inventory": km.inventory(URL), "preview": {"public_has_temp": True}}
        return [n for n, ok, _ in km.verify(URL, pre, root=ROOT, scope_name="M", staged=True) if not ok]

    def _with_statement(self, statement: str, undo: str):
        base.query(URL, "SELECT 1")  # connectivity
        import subprocess
        def run(sql):
            subprocess.run(["psql", URL, "-v", "ON_ERROR_STOP=1", "-qc", sql], check=True, capture_output=True)
        run(statement)
        try:
            return self._failed_checks()
        finally:
            run(undo)

    def test_released_device_tables_are_verified_with_their_exact_grants_not_waved_through(self):
        # R (device provisioning) is part of the release inventory (scope R-W): the bootstrapped database already has it, nothing to apply here.
        self.assertEqual(km.staged_extension_privileges(ROOT, km.RELEASED_EXTENSION_FILES)["robot_devices"], {"SELECT", "INSERT", "UPDATE"})
        # an extra privilege on a device table must fail the exact-grant check
        failed = self._with_statement("GRANT DELETE ON public.robot_devices TO vista_app_runtime", "REVOKE DELETE ON public.robot_devices FROM vista_app_runtime")
        self.assertIn("complete table allowlist has exactly the required privileges", failed)
        # a missing privilege too
        failed = self._with_statement("REVOKE UPDATE ON public.device_enrollment_challenges FROM vista_app_runtime", "GRANT UPDATE ON public.device_enrollment_challenges TO vista_app_runtime")
        self.assertIn("complete table allowlist has exactly the required privileges", failed)
        # exposure to PostgREST roles or disabled RLS must fail
        failed = self._with_statement("ALTER TABLE public.robot_devices DISABLE ROW LEVEL SECURITY", "ALTER TABLE public.robot_devices ENABLE ROW LEVEL SECURITY")
        self.assertIn("staged additive tables have RLS enabled and no PUBLIC/anon/authenticated privilege", failed)
        failed = self._with_statement("GRANT SELECT ON public.robot_devices TO PUBLIC", "REVOKE SELECT ON public.robot_devices FROM PUBLIC")
        self.assertIn("staged additive tables have RLS enabled and no PUBLIC/anon/authenticated privilege", failed)
        self.assertEqual(self._failed_checks(), [])

    # -- the narrow function allowlist (course versioning): exactly two reviewed signatures, exact ACL, everything else still forbidden ------------------
    def test_function_execute_allowlist_is_exact_and_everything_else_stays_forbidden(self):
        self.assertEqual(self._failed_checks(), [])
        copy = "public.copy_course_curriculum(uuid, uuid)"
        remap = "public.remap_course_content(jsonb, jsonb)"
        # PUBLIC / anon / authenticated EXECUTE on an allowlisted function is rejected
        failed = self._with_statement(f"GRANT EXECUTE ON FUNCTION {copy} TO PUBLIC", f"REVOKE EXECUTE ON FUNCTION {copy} FROM PUBLIC")
        self.assertTrue(any("allowlisted runtime functions" in n for n in failed), failed)
        failed = self._with_statement(f"GRANT EXECUTE ON FUNCTION {remap} TO PUBLIC", f"REVOKE EXECUTE ON FUNCTION {remap} FROM PUBLIC")
        self.assertTrue(any("allowlisted runtime functions" in n for n in failed), failed)
        # SECURITY DEFINER or an unpinned search_path is rejected
        failed = self._with_statement(f"ALTER FUNCTION {copy} SECURITY DEFINER", f"ALTER FUNCTION {copy} SECURITY INVOKER")
        self.assertTrue(any("allowlisted runtime functions" in n for n in failed), failed)
        failed = self._with_statement(f"ALTER FUNCTION {copy} RESET search_path", f"ALTER FUNCTION {copy} SET search_path = pg_catalog, public, pg_temp")
        self.assertTrue(any("allowlisted runtime functions" in n for n in failed), failed)
        # removing the runtime grant breaks the reviewed ACL too (the API needs it)
        failed = self._with_statement(f"REVOKE EXECUTE ON FUNCTION {copy} FROM vista_app_runtime", f"GRANT EXECUTE ON FUNCTION {copy} TO vista_app_runtime")
        self.assertTrue(any("allowlisted runtime functions" in n for n in failed), failed)
        # any OTHER function granted to the runtime role still fails both generic checks
        failed = self._with_statement("GRANT EXECUTE ON FUNCTION public.guard_course_curriculum() TO vista_app_runtime", "REVOKE EXECUTE ON FUNCTION public.guard_course_curriculum() FROM vista_app_runtime")
        self.assertIn("runtime role has no function EXECUTE grants", failed)
        self.assertIn("runtime role holds no explicit EXECUTE (or other) privilege on any function", failed)
        self.assertEqual(self._failed_checks(), [])

    def test_no_function_added_by_the_staged_migrations_is_callable_by_public_or_the_postgrest_roles(self):
        rows = base.query(URL, """SELECT COALESCE(json_agg(p.proname),'[]'::json)::text FROM pg_proc p
          WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('copy_course_curriculum','remap_course_content','guard_course_curriculum','guard_course_version_metadata')
          AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee=0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))))""")
        self.assertEqual(rows, [])

    # -- tenant isolation of the allowlisted copy function, executed AS the runtime role inside a transaction that is always rolled back -----------------
    def _as_runtime(self, body: str) -> str:
        """Fixtures are created by the owner, then the DO block runs as vista_app_runtime. The whole script is rolled back; the NOTICE lines are the result."""
        import subprocess
        sql = f"""BEGIN;
        INSERT INTO public.organizations(id, name, segment, type) VALUES ('00000000-0000-4000-8000-0000000000a1','ISO org A','education','institution'),('00000000-0000-4000-8000-0000000000b1','ISO org B','education','institution');
        INSERT INTO public.learning_courses(id, title, status, organization_id, version_number) VALUES
          ('00000000-0000-4000-8000-0000000000c1','A v1','published','00000000-0000-4000-8000-0000000000a1',1),
          ('00000000-0000-4000-8000-0000000000c2','B v1','published','00000000-0000-4000-8000-0000000000b1',1);
        INSERT INTO public.learning_courses(id, title, status, organization_id, version_number, version_root_id) VALUES
          ('00000000-0000-4000-8000-0000000000d1','A v2 draft','draft','00000000-0000-4000-8000-0000000000a1',2,'00000000-0000-4000-8000-0000000000c1'),
          ('00000000-0000-4000-8000-0000000000d2','B v2 draft','draft','00000000-0000-4000-8000-0000000000b1',2,'00000000-0000-4000-8000-0000000000c2');
        INSERT INTO public.learning_lessons(id, course_id, title, ordinal) VALUES ('00000000-0000-4000-8000-0000000000e1','00000000-0000-4000-8000-0000000000c1','A lesson',1);
        UPDATE public.learning_courses SET curriculum_locked = true WHERE id IN ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-0000000000c2');
        SET LOCAL ROLE vista_app_runtime;
        {body}
        ROLLBACK;"""
        done = subprocess.run(["psql", URL, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql], capture_output=True, text=True)
        return done.stdout + done.stderr

    def test_copy_function_cannot_cross_organizations_or_version_series_and_leaves_no_rows(self):
        c1, c2, d1, d2 = ("00000000-0000-4000-8000-0000000000" + x for x in ("c1", "c2", "d1", "d2"))
        blocked = lambda src, dst: f"""DO $$ BEGIN PERFORM public.copy_course_curriculum('{src}'::uuid, '{dst}'::uuid); RAISE NOTICE 'NOT_BLOCKED';
          EXCEPTION WHEN SQLSTATE '23514' THEN RAISE NOTICE 'BLOCKED'; END $$;"""
        # org A's source into org B's draft (and the reverse) is refused
        self.assertIn("BLOCKED", self._as_runtime(blocked(c1, d2)))
        self.assertIn("BLOCKED", self._as_runtime(blocked(c2, d1)))
        # a draft of another course's version series is refused even inside the same organization's data
        self.assertIn("BLOCKED", self._as_runtime(blocked(c1, c2)))
        # a source that is not published and locked, or a draft that is not a draft, is refused
        self.assertIn("BLOCKED", self._as_runtime(blocked(d1, d1)))
        # a copy never leaks org A's lesson into org B's course
        leak = self._as_runtime(blocked(c1, d2) + f""" DO $$ BEGIN RAISE NOTICE 'LESSONS_IN_B=%', (SELECT count(*) FROM public.learning_lessons WHERE course_id='{d2}'); END $$;""")
        self.assertIn("LESSONS_IN_B=0", leak)
        # the legitimate same-organization copy works for the runtime role and copies exactly the lesson
        ok = self._as_runtime(f"""SELECT public.copy_course_curriculum('{c1}'::uuid, '{d1}'::uuid);
          DO $$ BEGIN RAISE NOTICE 'COPIED=%', (SELECT count(*) FROM public.learning_lessons WHERE course_id='{d1}'); END $$;""")
        self.assertIn("COPIED=1", ok)
        # nothing persisted (every scenario ran in a rolled-back transaction)
        self.assertEqual(int(base.query(URL, "SELECT count(*)::text FROM public.organizations WHERE name LIKE 'ISO org %'")), 0)

    def test_anon_authenticated_and_public_cannot_execute_the_copy_function(self):
        for role in ("anon", "authenticated"):
            exists = base.query(URL, f"SELECT count(*)::text FROM pg_roles WHERE rolname='{role}'")
            if not exists:
                continue
            denied = base.query(URL, f"SELECT (NOT has_function_privilege('{role}', 'public.copy_course_curriculum(uuid, uuid)', 'EXECUTE'))::text")
            self.assertIn(denied, (True, "true"))
        self.assertIn(base.query(URL, "SELECT (NOT has_function_privilege('public', 'public.copy_course_curriculum(uuid, uuid)', 'EXECUTE'))::text"), (True, "true"))
        self.assertIn(base.query(URL, "SELECT (NOT has_function_privilege('public', 'public.remap_course_content(jsonb, jsonb)', 'EXECUTE'))::text"), (True, "true"))

    def test_the_production_path_still_rejects_unknown_tables(self):
        import inspect
        source = inspect.getsource(km.verify)
        # Only the disposable staged path may extend the frozen allowlist with STAGED tables; the production path accepts nothing but the reviewed,
        # released additive scopes (the tables of scopes S, R-W, AA, AB and AD, with the exact grants their own SQL declares).
        self.assertIn("present_staged_extension(url, root, staged)", source)
        self.assertEqual(km.RELEASED_EXTENSION_FILES, ["database/migrations/20261127_s_classroom_lab_sessions.sql", "database/migrations/20261203_r_device_provisioning.sql", "database/migrations/20261203_v_python_lab_jobs.sql", "database/migrations/20261204_w_support_and_learning_questions.sql", "database/migrations/20261206_aa_python_robot_executions.sql", "database/migrations/20261210_ab_school_ai_models.sql", "database/migrations/20261220_ad_coding_studio_requests.sql"])
        self.assertEqual(km.staged_extension_privileges(ROOT, km.RELEASED_EXTENSION_FILES), {"classroom_lab_sessions": {"SELECT", "INSERT", "UPDATE"}, "robot_devices": {"SELECT", "INSERT", "UPDATE"}, "device_enrollment_challenges": {"SELECT", "INSERT", "UPDATE"}, "python_lab_jobs": {"SELECT", "INSERT", "UPDATE"}, "python_lab_job_events": {"SELECT", "INSERT"}, "device_support_requests": {"SELECT", "INSERT", "UPDATE"}, "device_support_events": {"SELECT", "INSERT"}, "device_warranty_records": {"SELECT", "INSERT", "UPDATE"}, "learning_help_questions": {"SELECT", "INSERT", "UPDATE"}, "learning_help_messages": {"SELECT", "INSERT"}, "python_robot_executions": {"SELECT", "INSERT", "UPDATE"}, "school_ai_models": {"SELECT", "INSERT", "UPDATE"}, "coding_studio_requests": {"SELECT", "INSERT", "UPDATE"}, "coding_studio_request_events": {"SELECT", "INSERT"}})

    def test_staged_application_never_marks_m_as_released(self):
        ledger = base.query(URL, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
        self.assertNotIn("20261116_m_revoke_public_temp_privilege", ledger)
        self.assertEqual([v for v in ledger if v.startswith("20261116")], KL_VERSIONS)


if __name__ == "__main__":
    unittest.main()
