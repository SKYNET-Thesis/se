"""Scope AA (WF-03 robot executions): static pins and the verifier against a bootstrapped database.
Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL (pristine bootstrapped loopback vista_test_* database, whole manifest applied)."""
import hashlib
import json
import os
import subprocess
import unittest
from pathlib import Path

from scripts import verify_production_release_aa as aav

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")


class StaticTests(unittest.TestCase):
    def test_scope_aa_is_pinned_pending_and_follows_y(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        aa, y = scopes["AA"], scopes["Y"]
        self.assertEqual(aa["versions"], [aav.VERSION])
        self.assertIn(aav.VERSION, [m["version"] for m in manifest["migrations"]])
        self.assertEqual(aa["requiresApplied"], y["requiresApplied"] + y["versions"])
        sha = hashlib.sha256((ROOT / f"database/migrations/{aav.VERSION}.sql").read_bytes()).hexdigest()
        self.assertEqual(aa["sha256"], {aav.VERSION: sha})
        self.assertEqual([m["sha256"] for m in manifest["migrations"] if m["version"] == aav.VERSION], [sha])
        self.assertTrue(aa["productionStatus"].startswith("PROPOSED, NOT APPROVED"))
        self.assertEqual(aa["expectedCatalogBefore"], y["expectedCatalogAfter"])
        self.assertEqual({k: aa["expectedCatalogAfter"][k] - aa["expectedCatalogBefore"][k] for k in aa["expectedCatalogAfter"]}, {"tables": 1, "rls_enabled": 1, "policies": 1, "triggers": 0, "functions": 0})
        self.assertEqual(aa["verifier"], "aa")
        self.assertIn('"AA"', (ROOT / ".github/workflows/production-database-release.yml").read_text())
        self.assertIn("verify_production_release_aa", (ROOT / "scripts/production_db_release.py").read_text())

    def test_the_migration_is_additive_and_grants_nothing_to_the_postgrest_roles(self):
        body = "\n".join(l for l in (ROOT / f"database/migrations/{aav.VERSION}.sql").read_text().splitlines() if not l.lstrip().startswith("--"))
        for forbidden in ("DROP ", "TRUNCATE", "DELETE FROM", "UPDATE public.", "ALTER TABLE public.learning", "TO PUBLIC", "TO anon", "TO authenticated", "SECURITY DEFINER", "\nBEGIN;", "\nCOMMIT;"):
            self.assertNotIn(forbidden, "\n" + body, forbidden)


@unittest.skipUnless(URL, "requires a pristine bootstrapped loopback vista_test_* database (whole manifest applied)")
class AAVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def pre(self) -> dict:
        snap = aav.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v != aav.VERSION]
        return snap

    def failed(self) -> list[str]:
        return [n for n, ok, _ in aav.verify(URL, self.pre(), root=ROOT) if not ok]

    def test_every_check_passes_on_the_released_schema(self):
        self.assertEqual(self.failed(), [])

    def test_exposure_or_an_extra_runtime_privilege_fails_the_postflight(self):
        def run(sql):
            subprocess.run(["psql", URL, "-v", "ON_ERROR_STOP=1", "-qc", sql], check=True, capture_output=True)
        for grant, revoke, expected in (
            (f"GRANT SELECT ON public.{aav.TABLE} TO PUBLIC", f"REVOKE SELECT ON public.{aav.TABLE} FROM PUBLIC", "RLS enabled and nothing granted"),
            (f"GRANT DELETE ON public.{aav.TABLE} TO vista_app_runtime", f"REVOKE DELETE ON public.{aav.TABLE} FROM vista_app_runtime", "runtime role has exactly"),
        ):
            run(grant)
            try:
                self.assertTrue(any(n.startswith(expected) for n in self.failed()), expected)
            finally:
                run(revoke)
        self.assertEqual(self.failed(), [])

    def test_the_preview_is_counts_only(self):
        p = aav.preview(URL)
        self.assertEqual(set(p), {"table_already_present", "referenced_tables_present", "runtime_role_present", "submitted_submissions", "open_lab_sessions"})
        self.assertNotIn("@", json.dumps(p))


if __name__ == "__main__":
    unittest.main()
