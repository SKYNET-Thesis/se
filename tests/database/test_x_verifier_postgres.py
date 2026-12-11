"""Scope X (privilege correction after the R-W postflight failure): static pins, the SQL is restrictive-only, R/V/W stay byte-identical to what Production recorded, the verifier against a real
bootstrapped database, and a REGRESSION that reproduces the Production defect (hosted Supabase's default grants to anon/authenticated on the seven V/W tables): the verifier must FAIL on exactly
those seven tables, migration X must fix it idempotently without touching any runtime grant, and the verifier must then pass. Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL (pristine bootstrapped database)."""
import json
import os
import subprocess
import unittest
from pathlib import Path

from scripts import verify_production_release_x as xv

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")
X_SQL = ROOT / "database/migrations/20261204_x_revoke_exposed_privileges.sql"
SEVEN = ["device_support_events", "device_support_requests", "device_warranty_records", "learning_help_messages", "learning_help_questions", "python_lab_job_events", "python_lab_jobs"]


class StaticTests(unittest.TestCase):
    def test_scope_x_is_pinned_pending_and_follows_the_released_r_w(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        pins = {e["version"]: e["sha256"] for e in manifest["migrations"]}
        x, rw = scopes["X"], scopes["R-W"]
        self.assertEqual(x["versions"], [xv.VERSION])
        self.assertEqual(x["requiresApplied"], rw["requiresApplied"] + rw["versions"])                  # R, V, W are prerequisites and are NEVER re-applied by X
        self.assertEqual({v: pins[v] for v in x["versions"]}, x["sha256"])
        self.assertTrue(x["productionStatus"].startswith("PROPOSED, NOT APPROVED"))
        self.assertEqual(x["expectedCatalogBefore"], x["expectedCatalogAfter"])                          # no object is created or dropped
        self.assertEqual(x["expectedCatalogBefore"], rw["expectedCatalogAfter"])
        self.assertEqual(x["verifier"], "x")
        self.assertIn('"X"', (ROOT / ".github/workflows/production-database-release.yml").read_text())
        self.assertIn("verify_production_release_x", (ROOT / "scripts/production_db_release.py").read_text())
        self.assertEqual([e["version"] for e in manifest["migrations"]][-5], xv.VERSION)   # Y, Z (scope Y), AA and AB follow X
        self.assertTrue(rw["productionStatus"].startswith("RELEASED 2026-12-03")); self.assertIn("DO NOT RE-RUN", rw["productionStatus"])

    def test_r_v_w_are_byte_identical_to_what_production_recorded(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        import hashlib
        for version, sha in scopes["R-W"]["sha256"].items():
            self.assertEqual(hashlib.sha256((ROOT / f"database/migrations/{version}.sql").read_bytes()).hexdigest(), sha, f"{version} must not be edited: its checksum is in the Production ledger")

    def test_the_sql_only_revokes_and_touches_exactly_the_seven_tables(self):
        body = "\n".join(line for line in X_SQL.read_text().splitlines() if not line.lstrip().startswith("--"))
        for forbidden in ("GRANT ", "DROP ", "DELETE ", "INSERT ", "UPDATE ", "TRUNCATE ", "CREATE ", "ALTER ", "TO PUBLIC", "TO anon", "TO authenticated"):
            self.assertNotIn(forbidden, body, forbidden)
        self.assertNotIn("\nBEGIN;", "\n" + body); self.assertNotIn("\nCOMMIT;", "\n" + body)               # the runner owns the transaction
        for table in SEVEN:
            self.assertIn(f"'{table}'", body)
        self.assertNotIn("robot_devices", body); self.assertNotIn("vista_app_runtime", body)               # R's tables and the runtime role are untouched
        self.assertEqual(sorted(xv.FIXED_TABLES), SEVEN)


@unittest.skipUnless(URL, "requires a pristine bootstrapped loopback vista_test_* database (whole manifest applied)")
class XVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def psql(self, sql: str = "", check: bool = True, file: Path | None = None) -> subprocess.CompletedProcess:
        args = ["psql", URL.split("?")[0], "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"] + (["-f", str(file)] if file else ["-c", sql])
        done = subprocess.run(args, capture_output=True, text=True, env={**{k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}, "PGSSLMODE": "disable"})
        if check:
            self.assertEqual(done.returncode, 0, done.stderr[:300])
        return done

    def pre(self) -> dict:
        snap = xv.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v != xv.VERSION]
        return snap

    def failed(self, pre: dict) -> list[str]:
        return [name for name, ok, _ in xv.verify(URL, pre, root=ROOT) if not ok]

    def test_every_check_passes_on_the_corrected_schema(self):
        self.assertEqual(self.failed(self.pre()), [])

    def test_the_production_defect_is_reproduced_detected_fixed_without_touching_runtime_grants_and_the_verifier_then_passes(self):
        # 1. emulate hosted Supabase: the PostgREST roles exist and hold the default ALL privileges on the seven tables
        for role in ("anon", "authenticated"):
            self.psql(f"DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='{role}') THEN CREATE ROLE {role} NOLOGIN; END IF; END $$")
        grants = lambda: self.psql("SELECT string_agg(table_name||':'||grantee||':'||privilege_type, ',' ORDER BY table_name, grantee, privilege_type) FROM information_schema.table_privileges "
                                   "WHERE table_schema='public' AND grantee IN ('vista_app_runtime','service_role') AND table_name IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events','device_support_requests','device_support_events','device_warranty_records','learning_help_questions','learning_help_messages')").stdout.strip()
        runtime_before = grants()
        pre = self.pre()
        try:
            for table in SEVEN:
                self.psql(f"GRANT ALL ON public.{table} TO anon, authenticated")
            failed = self.failed(pre)
            for table in SEVEN:                                                                              # exactly the seven tables, as in Production run 47142073932
                self.assertTrue(any(f"{table}: nothing for PUBLIC/anon/authenticated" in n for n in failed), table)
            self.assertFalse(any("robot_devices: nothing for" in n or "device_enrollment_challenges: nothing for" in n for n in failed))   # R's tables were fine
            # TRUNCATE is not governed by RLS: this is why the exposure matters even though RLS blocks row access
            self.assertEqual(self.psql("SELECT has_table_privilege('anon','public.python_lab_jobs','TRUNCATE')").stdout.strip(), "t")
            # 2. migration X, applied twice (idempotent)
            self.psql(file=X_SQL); self.psql(file=X_SQL)
            self.assertEqual(self.failed(pre), [])
            self.assertEqual(self.psql("SELECT has_table_privilege('anon','public.python_lab_jobs','TRUNCATE') OR has_table_privilege('authenticated','public.device_support_requests','SELECT')").stdout.strip(), "f")
            self.assertEqual(grants(), runtime_before)                                                      # the runtime role (and service_role) keep exactly what they had
        finally:
            for table in SEVEN:
                self.psql(f"REVOKE ALL ON public.{table} FROM anon, authenticated", check=False)

    def test_the_preview_counts_the_exposure_only_as_numbers(self):
        p = xv.preview(URL)
        self.assertEqual(set(p), {"seven_tables_present", "exposed_grants_on_the_seven_tables", "exposed_grants_on_robot_devices_and_challenges", "rows_in_the_nine_tables", "runtime_role_present"})
        self.assertEqual(str(p["seven_tables_present"]), "7")
        self.assertNotIn("@", json.dumps(p))

    def test_the_plan_input_is_identical_for_the_read_only_and_the_privileged_role_and_still_counts_the_exposure(self):
        """Regression for the first X release (run 47155915839): the preview is bound into the plan hash and is computed by the READ-ONLY role in preflight and by the PRIVILEGED role at apply
        time. information_schema.table_privileges is role-dependent (limited role saw 0, privileged role 98), so the hashes differed and the drift guard refused. The count must not depend on the role."""
        for role in ("anon", "authenticated"):
            self.psql(f"DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='{role}') THEN CREATE ROLE {role} NOLOGIN; END IF; END $$")
        self.psql("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ro_probe') THEN CREATE ROLE ro_probe NOLOGIN; END IF; END $$")
        self.psql("GRANT USAGE ON SCHEMA public TO ro_probe"); self.psql("GRANT SELECT ON ALL TABLES IN SCHEMA public TO ro_probe")
        as_limited_role = lambda url, sql: xv.base.query(url, "SET ROLE ro_probe; " + sql)
        try:
            self.assertEqual(str(xv.preview(URL)["exposed_grants_on_the_seven_tables"]), "0")                  # corrected schema: nothing exposed
            for table in SEVEN:
                self.psql(f"GRANT ALL ON public.{table} TO anon, authenticated")
            privileged, limited = xv.preview(URL), xv.preview(URL, query=as_limited_role)
            self.assertEqual(privileged, limited)                                                               # identical => identical plan hash for both roles
            self.assertGreater(int(privileged["exposed_grants_on_the_seven_tables"]), 0)                       # and it really sees the exposure
            self.assertEqual(str(privileged["exposed_grants_on_robot_devices_and_challenges"]), "0")
        finally:
            for table in SEVEN:
                self.psql(f"REVOKE ALL ON public.{table} FROM anon, authenticated", check=False)
        self.assertEqual(str(xv.preview(URL)["exposed_grants_on_the_seven_tables"]), "0")

    def test_the_release_never_writes(self):
        before = xv.snapshot(URL)
        self.assertEqual(self.failed(self.pre()), [])
        self.assertEqual(xv.snapshot(URL)["counts"], before["counts"])


if __name__ == "__main__":
    unittest.main()
