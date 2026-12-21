"""Combined release scope R-W (R device provisioning + V Student Python Lab jobs + W device technical support / Ask instructor): static pins, the planner rule (the manifest must
equal the scope's prerequisites plus its versions, so R, V and W are ONE scope), the postflight verifier against a real bootstrapped database, the DB rules and the
additive/idempotent upgrade. Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL on a PRISTINE bootstrapped database (new tables must start empty); the strict runner treats a skip as a failure.
Every deliberate violation is reverted in `finally`; the upgrade test runs inside one transaction that is rolled back."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import verify_production_release_rv as rv
from scripts import verify_production_release_rw as rw
from scripts import verify_production_release_w as w

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")
R_SQL = ROOT / "database/migrations/20261203_r_device_provisioning.sql"
V_SQL = ROOT / "database/migrations/20261203_v_python_lab_jobs.sql"
W_SQL = ROOT / "database/migrations/20261204_w_support_and_learning_questions.sql"
ROLLBACK = """
DROP TABLE IF EXISTS public.device_support_events, public.device_support_requests, public.device_warranty_records, public.learning_help_messages, public.learning_help_questions;
DROP TABLE IF EXISTS public.python_lab_job_events;
DROP TABLE IF EXISTS public.python_lab_jobs;
DROP TABLE IF EXISTS public.device_enrollment_challenges;
DROP TABLE IF EXISTS public.robot_devices;
DELETE FROM public.role_permissions WHERE permission_id IN (SELECT id FROM public.permissions WHERE code='education.devices.manage');
DELETE FROM public.permissions WHERE code='education.devices.manage';
"""


class StaticTests(unittest.TestCase):
    def test_scope_r_w_is_reviewed_not_approved_pinned_ordered_and_registered(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        pins = {e["version"]: e["sha256"] for e in manifest["migrations"]}
        s = scopes["R-W"]
        self.assertEqual(s["versions"], ["20261203_r_device_provisioning", "20261203_v_python_lab_jobs", "20261204_w_support_and_learning_questions"])  # applied in this order
        self.assertEqual(s["requiresApplied"], scopes["T-U"]["requiresApplied"] + scopes["T-U"]["versions"])
        self.assertTrue(s["productionStatus"].startswith("RELEASED 2026-12-03"))      # applied (run 47142073932); postflight failed on 7 privilege checks; superseded by scope X
        self.assertIn("DO NOT RE-RUN", s["productionStatus"])
        self.assertEqual({v: pins[v] for v in s["versions"]}, s["sha256"])
        self.assertEqual(s["expectedCatalogBefore"], scopes["T-U"]["expectedCatalogAfter"])                       # starts where T-U ends
        self.assertEqual({k: s["expectedCatalogAfter"][k] - s["expectedCatalogBefore"][k] for k in s["expectedCatalogAfter"]}, {"tables": 9, "rls_enabled": 9, "policies": 9, "triggers": 0, "functions": 0})
        self.assertEqual(s["excludedVersions"], ["20261116_m_revoke_public_temp_privilege"])
        self.assertEqual(s["verifier"], "rw")
        self.assertNotIn("R-V", scopes); self.assertNotIn("W", scopes)                                            # the former split scopes are gone: they were not plannable from one manifest
        workflow = (ROOT / ".github/workflows/production-database-release.yml").read_text()
        self.assertIn('"R-W"', workflow); self.assertNotIn('"R-V"', workflow)
        self.assertIn("verify_production_release_rw", (ROOT / "scripts/production_db_release.py").read_text())
        self.assertEqual([e["version"] for e in manifest["migrations"]][-11:-8], s["versions"])   # X, Y, Z, AA, AB, AC, AD and AE follow W
        for name in ("20261120_r_device_provisioning.sql", "20261203_v_python_lab_jobs.sql", "20261203_r_device_provisioning.sql", "20261204_w_support_and_learning_questions.sql"):
            self.assertFalse((ROOT / "database/staged-migrations" / name).exists())                              # promoted, not duplicated

    def test_the_planner_rule_holds_for_every_scope_the_workflow_offers(self):
        """build_plan requires: manifest == requiresApplied + versions of the chosen scope. Every selectable scope that is still pending against the CURRENT manifest must satisfy it
        (this is the defect that made R-V and W unplannable together). Scopes earlier than the manifest tail are released history and are checked by the release-flow tests."""
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = [e["version"] for e in json.loads((ROOT / "database/migrations/manifest.json").read_text())["migrations"]]
        s = scopes["AE"]                                      # the pending scope at the manifest tail: this is what the planner will be asked about
        self.assertEqual(s["requiresApplied"] + s["versions"], manifest)
        self.assertEqual(s["requiresApplied"], scopes["AD"]["requiresApplied"] + scopes["AD"]["versions"])

    def test_the_sql_is_additive_idempotent_transaction_free_and_never_destructive(self):
        for path in (R_SQL, V_SQL, W_SQL):
            body = "\n".join(line for line in path.read_text().splitlines() if not line.lstrip().startswith("--"))
            for forbidden in ("DROP TABLE", "DELETE FROM", "TRUNCATE", "ALTER TABLE public.users", "ALTER TABLE public.memberships", "GRANT DELETE", "TO PUBLIC", "TO anon", "TO authenticated"):
                self.assertNotIn(forbidden, body, f"{path.name}: {forbidden}")
            self.assertNotIn("\nBEGIN;", "\n" + body); self.assertNotIn("\nCOMMIT;", "\n" + body)               # the runner owns the transaction
            self.assertIn("IF NOT EXISTS", body)
        self.assertNotIn("INSERT INTO public.permissions", "\n".join(l for l in W_SQL.read_text().splitlines() if not l.lstrip().startswith("--")))  # W adds no permission
        self.assertIn("CHECK (mode = 'simulation')", V_SQL.read_text())                                         # physical jobs cannot be stored

    def test_event_and_message_tables_are_append_only_for_the_runtime_role(self):
        self.assertEqual(rv.GRANTS["python_lab_job_events"], {"SELECT", "INSERT"})
        self.assertEqual(w.GRANTS["device_support_events"], {"SELECT", "INSERT"})
        self.assertEqual(w.GRANTS["learning_help_messages"], {"SELECT", "INSERT"})
        self.assertIn("GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime", V_SQL.read_text())
        self.assertIn("GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime", W_SQL.read_text())


@unittest.skipUnless(URL, "requires a pristine bootstrapped loopback vista_test_* database (whole manifest applied)")
class RwVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def psql(self, sql: str, check: bool = True, file: Path | None = None):
        args = ["psql", URL.split("?")[0], "-X", "-q", "-v", "ON_ERROR_STOP=1"] + (["-f", str(file)] if file else ["-c", sql])
        done = subprocess.run(args, capture_output=True, text=True, env={**{k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}, "PGSSLMODE": "disable"})
        if check:
            self.assertEqual(done.returncode, 0, done.stderr[:300])
        return done

    def pre(self) -> dict:
        snap = rw.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v not in rw.VERSIONS]
        return snap

    def failed(self, pre: dict) -> list[str]:
        return [name for name, ok, _ in rw.verify(URL, pre, root=ROOT) if not ok]

    def test_every_check_passes_on_the_released_schema(self):
        self.assertEqual(self.failed(self.pre()), [])

    def test_the_preview_reports_membership_impact_as_counts_only(self):
        p = rw.preview(URL)
        impact = p["membership_impact_of_the_api_change"]
        self.assertEqual(set(impact), {"active_memberships", "active_but_expired", "active_but_not_started", "affected_by_role", "affected_organizations", "non_active_memberships_by_status"})
        self.assertIn("all_nine_tables_already_present", p); self.assertIn("classrooms", p)
        self.assertNotIn("@", json.dumps(p))                                                                       # no e-mail / identifier leaks into the plan

    def test_extra_grant_disabled_rls_and_dropped_constraints_are_detected_and_reverted(self):
        pre = self.pre()
        for table, grant, fragment in (("python_lab_jobs", "DELETE", "python_lab_jobs: runtime role has exactly"), ("python_lab_job_events", "UPDATE", "python_lab_job_events: runtime role has exactly"),
                                       ("device_support_requests", "DELETE", "device_support_requests: runtime role has exactly"), ("learning_help_messages", "UPDATE", "learning_help_messages: runtime role has exactly")):
            self.psql(f"GRANT {grant} ON public.{table} TO vista_app_runtime")
            try:
                self.assertTrue(any(fragment in n for n in self.failed(pre)), fragment)
            finally:
                self.psql(f"REVOKE {grant} ON public.{table} FROM vista_app_runtime")
        for table in ("python_lab_jobs", "learning_help_questions"):
            self.psql(f"ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY")
            try:
                self.assertTrue(any(f"{table}: RLS enabled" in n for n in self.failed(pre)), table)
            finally:
                self.psql(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        self.psql("ALTER TABLE public.device_warranty_records DROP CONSTRAINT device_warranty_verified")
        try:
            self.assertTrue(any("non-UNKNOWN warranty requires a verifier" in n for n in self.failed(pre)))
        finally:
            self.psql("ALTER TABLE public.device_warranty_records ADD CONSTRAINT device_warranty_verified CHECK (status = 'UNKNOWN' OR (verified_by_user_id IS NOT NULL AND verified_at IS NOT NULL))")
        if self.psql("GRANT SELECT ON public.robot_devices TO anon", check=False).returncode == 0:  # exposure to PostgREST roles must be detected (when the role exists)
            try:
                self.assertTrue(any("robot_devices: nothing for PUBLIC/anon/authenticated" in n for n in self.failed(pre)))
            finally:
                self.psql("REVOKE SELECT ON public.robot_devices FROM anon")
        self.assertEqual(self.failed(self.pre()), [])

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

    def test_database_rules_refuse_unverified_warranty_bad_lifecycle_and_inconsistent_closure(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "probe.sql"
            script.write_text("""BEGIN;
INSERT INTO public.organizations(name,type,segment) VALUES ('w-probe-org','institution','education');
INSERT INTO public.users(full_name,signup_method,status) VALUES ('w-probe','admin_created','active');
INSERT INTO public.robot_devices(organization_id,name,device_kind,created_by_user_id) SELECT o.id,'w-probe-dev','edge_runtime',u.id FROM public.organizations o, public.users u WHERE o.name='w-probe-org' AND u.full_name='w-probe';
DO $$
DECLARE refused int := 0; o uuid; u uuid; d uuid;
BEGIN
  SELECT id INTO o FROM public.organizations WHERE name='w-probe-org'; SELECT id INTO u FROM public.users WHERE full_name='w-probe'; SELECT id INTO d FROM public.robot_devices WHERE name='w-probe-dev';
  BEGIN INSERT INTO public.device_warranty_records(device_id,organization_id,status) VALUES (d,o,'ACTIVE'); EXCEPTION WHEN check_violation THEN refused := refused + 1; END;      -- ACTIVE without a verifier
  INSERT INTO public.device_warranty_records(device_id,organization_id,status) VALUES (d,o,'UNKNOWN'); refused := refused + 10;                                                -- UNKNOWN needs no verifier (positive control)
  BEGIN INSERT INTO public.device_support_requests(organization_id,device_id,reporter_user_id,category,title,description,status) VALUES (o,d,u,'HARDWARE','abc','x','DONE'); EXCEPTION WHEN check_violation THEN refused := refused + 1; END;
  BEGIN INSERT INTO public.device_support_requests(organization_id,device_id,reporter_user_id,category,title,description,status) VALUES (o,d,u,'HARDWARE','abc','x','CLOSED'); EXCEPTION WHEN check_violation THEN refused := refused + 1; END;  -- CLOSED without closed_at
  BEGIN INSERT INTO public.device_support_requests(organization_id,device_id,reporter_user_id,category,title,description) VALUES (o,d,u,'WARRANTY_FRAUD','abc','x'); EXCEPTION WHEN check_violation THEN refused := refused + 1; END;
  INSERT INTO public.device_support_requests(organization_id,device_id,reporter_user_id,category,title,description) VALUES (o,d,u,'HARDWARE','abc','x'); refused := refused + 100;               -- valid request accepted
  IF refused <> 114 THEN RAISE EXCEPTION 'unexpected rule outcome %', refused; END IF;
END $$;
ROLLBACK;
""")
            self.psql("", file=script)

    def test_the_release_never_writes(self):
        before = rw.snapshot(URL)
        self.assertEqual(self.failed(self.pre()), [])
        self.assertEqual(rw.snapshot(URL)["counts"], before["counts"])

    def test_upgrade_is_additive_idempotent_and_reversible_in_one_rolled_back_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "upgrade.sql"
            # Scope AA's table references robot_devices: a real rollback of R would have to remove it first (inside this rolled-back transaction only).
            # Scope AD's tables reference python_lab_jobs, so they go first as well (same rolled-back transaction).
            script.write_text(f"""BEGIN;
DROP TABLE IF EXISTS public.python_robot_executions;
DROP TABLE IF EXISTS public.coding_studio_request_events, public.coding_studio_requests;
{ROLLBACK}
\\i {R_SQL}
\\i {V_SQL}
\\i {W_SQL}
\\i {R_SQL}
\\i {V_SQL}
\\i {W_SQL}
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public' AND c.relrowsecurity AND c.relname IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events','device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages');
  IF n <> 9 THEN RAISE EXCEPTION 'expected nine RLS tables, found %', n; END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname='public' AND tablename IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events','device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages');
  IF n <> 9 THEN RAISE EXCEPTION 'applying twice must not duplicate policies, found %', n; END IF;
END $$;
{ROLLBACK}
\\i {R_SQL}
\\i {V_SQL}
\\i {W_SQL}
ROLLBACK;
""")
            self.psql("", file=script)
        self.assertEqual(self.failed(self.pre()), [])          # the rolled-back transaction left the shared database untouched


if __name__ == "__main__":
    unittest.main()
