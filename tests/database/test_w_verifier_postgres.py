"""Scope W (device technical support + Student 'Ask instructor'): static pins, the postflight verifier against a real bootstrapped database, behaviour of the DB rules
(append-only grants, warranty needs a verifier, lifecycle CHECKs) and the additive/idempotent upgrade. Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL (the strict runner treats a skip as a failure).
Every deliberate violation is reverted in `finally`; the upgrade test runs inside one transaction that is rolled back."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import verify_production_release_w as w

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")
W_SQL = ROOT / "database/migrations/20261204_w_support_and_learning_questions.sql"
DROP = "DROP TABLE IF EXISTS public.device_support_events, public.device_support_requests, public.device_warranty_records, public.learning_help_messages, public.learning_help_questions;"


class StaticTests(unittest.TestCase):
    def test_scope_w_is_reviewed_not_approved_pinned_independent_of_r_v_and_registered(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        pins = {e["version"]: e["sha256"] for e in manifest["migrations"]}
        s = scopes["W"]
        self.assertEqual(s["versions"], [w.VERSION])
        self.assertEqual(s["requiresApplied"], scopes["R-V"]["requiresApplied"] + scopes["R-V"]["versions"])  # needs R and V, never rides inside R-V
        self.assertNotIn(w.VERSION, scopes["R-V"]["versions"])
        self.assertTrue(s["productionStatus"].startswith("PROPOSED, NOT APPROVED"))
        self.assertEqual({v: pins[v] for v in s["versions"]}, s["sha256"])
        self.assertEqual(s["expectedCatalogBefore"], scopes["R-V"]["expectedCatalogAfter"])
        self.assertEqual({k: s["expectedCatalogAfter"][k] - s["expectedCatalogBefore"][k] for k in s["expectedCatalogAfter"]}, {"tables": 5, "rls_enabled": 5, "policies": 5, "triggers": 0, "functions": 0})
        self.assertEqual(s["verifier"], "w")
        self.assertIn('"W"', (ROOT / ".github/workflows/production-database-release.yml").read_text())
        self.assertIn("verify_production_release_w", (ROOT / "scripts/production_db_release.py").read_text())
        self.assertEqual([e["version"] for e in manifest["migrations"]][-1], w.VERSION)

    def test_the_sql_is_additive_idempotent_transaction_free_and_never_destructive(self):
        body = "\n".join(line for line in W_SQL.read_text().splitlines() if not line.lstrip().startswith("--"))
        for forbidden in ("DROP TABLE", "DELETE FROM", "TRUNCATE", "ALTER TABLE public.users", "ALTER TABLE public.memberships", "GRANT DELETE", "TO PUBLIC", "TO anon", "TO authenticated", "INSERT INTO public.permissions"):
            self.assertNotIn(forbidden, body, forbidden)
        self.assertNotIn("\nBEGIN;", "\n" + body); self.assertNotIn("\nCOMMIT;", "\n" + body)
        self.assertIn("IF NOT EXISTS", body)

    def test_event_and_message_tables_are_append_only_for_the_runtime_role(self):
        self.assertEqual(w.GRANTS["device_support_events"], {"SELECT", "INSERT"})
        self.assertEqual(w.GRANTS["learning_help_messages"], {"SELECT", "INSERT"})
        self.assertIn("GRANT SELECT, INSERT ON TABLE public.%I TO vista_app_runtime", W_SQL.read_text())


@unittest.skipUnless(URL, "requires a bootstrapped loopback vista_test_* database (whole manifest applied)")
class WVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def psql(self, sql: str, check: bool = True, file: Path | None = None):
        args = ["psql", URL.split("?")[0], "-X", "-q", "-v", "ON_ERROR_STOP=1"] + (["-f", str(file)] if file else ["-c", sql])
        done = subprocess.run(args, capture_output=True, text=True, env={**{k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}, "PGSSLMODE": "disable"})
        if check:
            self.assertEqual(done.returncode, 0, done.stderr[:300])
        return done

    def pre(self) -> dict:
        snap = w.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v != w.VERSION]
        return snap

    def failed(self, pre: dict) -> list[str]:
        return [name for name, ok, _ in w.verify(URL, pre, root=ROOT) if not ok]

    def test_every_check_passes_on_the_released_schema(self):
        self.assertEqual(self.failed(self.pre()), [])

    def test_extra_grant_disabled_rls_and_dropped_constraint_are_detected_and_reverted(self):
        pre = self.pre()
        self.psql("GRANT DELETE ON public.device_support_requests TO vista_app_runtime")
        try:
            self.assertTrue(any("device_support_requests: runtime role has exactly" in n for n in self.failed(pre)))
        finally:
            self.psql("REVOKE DELETE ON public.device_support_requests FROM vista_app_runtime")
        self.psql("GRANT UPDATE ON public.learning_help_messages TO vista_app_runtime")
        try:
            self.assertTrue(any("learning_help_messages: runtime role has exactly" in n for n in self.failed(pre)))
        finally:
            self.psql("REVOKE UPDATE ON public.learning_help_messages FROM vista_app_runtime")
        self.psql("ALTER TABLE public.learning_help_questions DISABLE ROW LEVEL SECURITY")
        try:
            self.assertTrue(any("learning_help_questions: RLS enabled" in n for n in self.failed(pre)))
        finally:
            self.psql("ALTER TABLE public.learning_help_questions ENABLE ROW LEVEL SECURITY")
        self.psql("ALTER TABLE public.device_warranty_records DROP CONSTRAINT device_warranty_verified")
        try:
            self.assertTrue(any("non-UNKNOWN warranty requires a verifier" in n for n in self.failed(pre)))
        finally:
            self.psql("ALTER TABLE public.device_warranty_records ADD CONSTRAINT device_warranty_verified CHECK (status = 'UNKNOWN' OR (verified_by_user_id IS NOT NULL AND verified_at IS NOT NULL))")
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

    def test_upgrade_is_additive_idempotent_and_reversible_in_one_rolled_back_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "upgrade.sql"
            script.write_text(f"""BEGIN;
{DROP}
\\i {W_SQL}
\\i {W_SQL}
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname='public' AND tablename IN ('device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages');
  IF n <> 5 THEN RAISE EXCEPTION 'applying twice must not duplicate policies, found %', n; END IF;
END $$;
{DROP}
\\i {W_SQL}
ROLLBACK;
""")
            self.psql("", file=script)
        self.assertEqual(self.failed(self.pre()), [])


if __name__ == "__main__":
    unittest.main()
