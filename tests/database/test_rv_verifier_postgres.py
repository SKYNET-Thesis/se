"""Scope R-V (device provisioning + Student Python Lab jobs): the postflight verifier against a real bootstrapped database (baseline + the whole manifest), the rules it
enforces, and the UPGRADE behaviour of the two migrations. Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL (the strict runner treats a skip as a failure). Every deliberate
violation is reverted in `finally`; the upgrade test runs entirely inside one transaction that is rolled back."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import verify_production_release_rv as rv

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")
R_SQL = ROOT / "database/migrations/20261203_r_device_provisioning.sql"
V_SQL = ROOT / "database/migrations/20261203_v_python_lab_jobs.sql"
ROLLBACK = """
DROP TABLE IF EXISTS public.device_support_events, public.device_support_requests, public.device_warranty_records, public.learning_help_messages, public.learning_help_questions;  -- scope W depends on robot_devices
DROP TABLE IF EXISTS public.python_lab_job_events;
DROP TABLE IF EXISTS public.python_lab_jobs;
DROP TABLE IF EXISTS public.device_enrollment_challenges;
DROP TABLE IF EXISTS public.robot_devices;
DELETE FROM public.role_permissions WHERE permission_id IN (SELECT id FROM public.permissions WHERE code='education.devices.manage');
DELETE FROM public.permissions WHERE code='education.devices.manage';
"""


class StaticTests(unittest.TestCase):
    def test_scope_r_v_is_reviewed_not_approved_pinned_and_has_a_registered_verifier(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        pins = {e["version"]: e["sha256"] for e in manifest["migrations"]}
        s = scopes["R-V"]
        self.assertEqual(s["versions"], ["20261203_r_device_provisioning", "20261203_v_python_lab_jobs"])
        self.assertEqual(s["requiresApplied"], scopes["T-U"]["requiresApplied"] + scopes["T-U"]["versions"])
        self.assertTrue(s["productionStatus"].startswith("PROPOSED, NOT APPROVED"))
        self.assertEqual({v: pins[v] for v in s["versions"]}, s["sha256"])
        self.assertEqual(s["expectedCatalogBefore"], scopes["T-U"]["expectedCatalogAfter"])                   # starts where T-U ends
        self.assertEqual({k: s["expectedCatalogAfter"][k] - s["expectedCatalogBefore"][k] for k in s["expectedCatalogAfter"]},
                         {"tables": 4, "rls_enabled": 4, "policies": 4, "triggers": 0, "functions": 0})
        self.assertEqual(s["excludedVersions"], ["20261116_m_revoke_public_temp_privilege"])
        self.assertEqual(s["verifier"], "rv")
        self.assertIn("R-V", (ROOT / ".github/workflows/production-database-release.yml").read_text())
        self.assertIn("verify_production_release_rv", (ROOT / "scripts/production_db_release.py").read_text())
        self.assertEqual([e["version"] for e in manifest["migrations"]][-3:-1], s["versions"])
        for name in ("20261120_r_device_provisioning.sql", "20261203_v_python_lab_jobs.sql", "20261203_r_device_provisioning.sql"):
            self.assertFalse((ROOT / "database/staged-migrations" / name).exists())                            # promoted, not duplicated

    def test_the_sql_is_additive_idempotent_transaction_free_and_never_destructive(self):
        for path in (R_SQL, V_SQL):
            body = "\n".join(line for line in path.read_text().splitlines() if not line.lstrip().startswith("--"))
            for forbidden in ("DROP TABLE", "DELETE FROM", "TRUNCATE", "ALTER TABLE public.users", "ALTER TABLE public.memberships", "GRANT DELETE", "TO PUBLIC", "TO anon", "TO authenticated"):
                self.assertNotIn(forbidden, body, f"{path.name}: {forbidden}")
            self.assertNotIn("\nBEGIN;", "\n" + body); self.assertNotIn("\nCOMMIT;", "\n" + body)               # the runner owns the transaction
            self.assertIn("IF NOT EXISTS", body)
        self.assertIn("CHECK (mode = 'simulation')", V_SQL.read_text())                                         # physical jobs cannot be stored

    def test_the_audit_table_is_append_only_for_the_runtime_role(self):
        self.assertEqual(rv.GRANTS["python_lab_job_events"], {"SELECT", "INSERT"})
        self.assertIn("GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime", V_SQL.read_text())


@unittest.skipUnless(URL, "requires a bootstrapped loopback vista_test_* database (whole manifest applied)")
class RvVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def psql(self, sql: str, check: bool = True, file: Path | None = None):
        args = ["psql", URL.split("?")[0], "-X", "-q", "-v", "ON_ERROR_STOP=1"] + (["-f", str(file)] if file else ["-c", sql])
        done = subprocess.run(args, capture_output=True, text=True, env={**{k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}, "PGSSLMODE": "disable"})
        if check:
            self.assertEqual(done.returncode, 0, done.stderr[:300])
        return done

    def pre(self) -> dict:
        snap = rv.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v not in rv.VERSIONS]
        snap["counts"]["permissions"] = snap["counts"].get("permissions")
        return snap

    def failed(self, pre: dict) -> list[str]:
        return [name for name, ok, _ in rv.verify(URL, pre, root=ROOT) if not ok]

    def test_every_check_passes_on_the_released_schema(self):
        self.assertEqual(self.failed(self.pre()), [])

    def test_the_preview_reports_membership_impact_as_counts_only(self):
        p = rv.preview(URL)
        impact = p["membership_impact_of_the_api_change"]
        self.assertEqual(set(impact), {"active_memberships", "active_but_expired", "active_but_not_started", "affected_by_role", "affected_organizations", "non_active_memberships_by_status"})
        self.assertNotIn("@", json.dumps(p))                                                                       # no e-mail / identifier leaks into the plan

    def test_extra_grant_disabled_rls_and_a_dropped_simulation_check_are_detected_and_reverted(self):
        pre = self.pre()
        self.psql("GRANT DELETE ON public.python_lab_jobs TO vista_app_runtime")
        try:
            self.assertTrue(any("python_lab_jobs: runtime role has exactly" in n for n in self.failed(pre)))
        finally:
            self.psql("REVOKE DELETE ON public.python_lab_jobs FROM vista_app_runtime")
        self.psql("GRANT UPDATE ON public.python_lab_job_events TO vista_app_runtime")
        try:
            self.assertTrue(any("python_lab_job_events: runtime role has exactly" in n for n in self.failed(pre)))
        finally:
            self.psql("REVOKE UPDATE ON public.python_lab_job_events FROM vista_app_runtime")
        self.psql("ALTER TABLE public.python_lab_jobs DISABLE ROW LEVEL SECURITY")
        try:
            self.assertTrue(any("python_lab_jobs: RLS enabled" in n for n in self.failed(pre)))
        finally:
            self.psql("ALTER TABLE public.python_lab_jobs ENABLE ROW LEVEL SECURITY")
        if self.psql("GRANT SELECT ON public.robot_devices TO anon", check=False).returncode == 0:  # exposure to PostgREST roles must be detected (when the role exists)
            try:
                self.assertTrue(any("robot_devices: nothing for PUBLIC/anon/authenticated" in n for n in self.failed(pre)))
            finally:
                self.psql("REVOKE SELECT ON public.robot_devices FROM anon")
        self.assertEqual(self.failed(pre), [])

    def test_a_physical_job_cannot_be_stored_and_the_state_vocabulary_is_enforced(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "probe.sql"
            script.write_text(f"""BEGIN;
INSERT INTO public.organizations(name,type,segment) VALUES ('rv-probe-org','institution','education');
INSERT INTO public.users(full_name,signup_method,status) VALUES ('rv-probe','admin_created','active');
DO $$
DECLARE refused int := 0;
BEGIN
  BEGIN
    INSERT INTO public.python_lab_jobs(organization_id,learner_user_id,source_code,source_sha256,idempotency_key,mode)
      SELECT o.id,u.id,'x',repeat('a',64),'probe-key-12345','physical' FROM public.organizations o, public.users u WHERE o.name='rv-probe-org' AND u.full_name='rv-probe';
  EXCEPTION WHEN check_violation THEN refused := refused + 1; END;
  BEGIN
    INSERT INTO public.python_lab_jobs(organization_id,learner_user_id,source_code,source_sha256,idempotency_key,state)
      SELECT o.id,u.id,'x',repeat('a',64),'probe-key-12346','RUNNING_FOREVER' FROM public.organizations o, public.users u WHERE o.name='rv-probe-org' AND u.full_name='rv-probe';
  EXCEPTION WHEN check_violation THEN refused := refused + 1; END;
  BEGIN
    INSERT INTO public.python_lab_jobs(organization_id,learner_user_id,source_code,source_sha256,idempotency_key)
      SELECT o.id,u.id,'x',repeat('a',64),'probe-key-12347' FROM public.organizations o, public.users u WHERE o.name='rv-probe-org' AND u.full_name='rv-probe';
    refused := refused + 10;  -- a normal simulation job IS accepted (positive control)
  END;
  IF refused <> 12 THEN RAISE EXCEPTION 'expected physical + bad state refused and a simulation job accepted, got %', refused; END IF;
END $$;
ROLLBACK;
""")
            self.psql("", file=script)
        self.assertEqual(self.failed(self.pre()), [])

    def test_the_release_never_writes(self):
        before = rv.snapshot(URL)
        self.assertEqual(self.failed(self.pre()), [])
        self.assertEqual(rv.snapshot(URL)["counts"], before["counts"])

    def test_upgrade_is_additive_idempotent_and_reversible_in_one_rolled_back_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "upgrade.sql"
            script.write_text(f"""BEGIN;
{ROLLBACK}
\\i {R_SQL}
\\i {V_SQL}
\\i {R_SQL}
\\i {V_SQL}
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public' AND c.relname IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events') AND c.relrowsecurity;
  IF n <> 4 THEN RAISE EXCEPTION 'expected four RLS tables, found %', n; END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname='public' AND tablename IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events');
  IF n <> 4 THEN RAISE EXCEPTION 'applying twice must not duplicate policies, found %', n; END IF;
END $$;
{ROLLBACK}
\\i {R_SQL}
\\i {V_SQL}
ROLLBACK;
""")
            self.psql("", file=script)
        self.assertEqual(self.failed(self.pre()), [])          # the rolled-back transaction left the shared database untouched


if __name__ == "__main__":
    unittest.main()
