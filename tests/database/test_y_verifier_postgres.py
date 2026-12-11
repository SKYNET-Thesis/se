"""Scope Y (course versioning + description edits): static pins and the verifier against a bootstrapped database.
Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL (pristine bootstrapped loopback vista_test_* database, whole manifest applied)."""
import hashlib
import json
import os
import unittest
from pathlib import Path

from scripts import verify_production_release_y as yv

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")


class StaticTests(unittest.TestCase):
    def test_scope_y_is_pinned_pending_and_follows_x(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        pins = {e["version"]: e["sha256"] for e in manifest["migrations"]}
        y, x = scopes["Y"], scopes["X"]
        self.assertEqual(y["versions"], yv.VERSIONS)
        self.assertEqual([e["version"] for e in manifest["migrations"]][-4:-2], yv.VERSIONS)   # AA and AB follow
        self.assertEqual(y["requiresApplied"], sorted(x["requiresApplied"] + x["versions"]))
        self.assertEqual({v: pins[v] for v in y["versions"]}, y["sha256"])
        for version, sha in y["sha256"].items():
            self.assertEqual(hashlib.sha256((ROOT / f"database/migrations/{version}.sql").read_bytes()).hexdigest(), sha)
        self.assertTrue(y["productionStatus"].startswith("PROPOSED, NOT APPROVED"))
        self.assertEqual(y["expectedCatalogBefore"], x["expectedCatalogAfter"])
        self.assertEqual({k: y["expectedCatalogAfter"][k] - y["expectedCatalogBefore"][k] for k in y["expectedCatalogAfter"]}, {"tables": 0, "rls_enabled": 0, "policies": 0, "triggers": 15, "functions": 4})
        self.assertEqual(y["verifier"], "y")
        self.assertIn('"Y"', (ROOT / ".github/workflows/production-database-release.yml").read_text())
        self.assertIn("verify_production_release_y", (ROOT / "scripts/production_db_release.py").read_text())

    def test_the_migrations_never_create_or_drop_a_table_and_never_grant_to_the_postgrest_roles(self):
        body = "\n".join(l for v in yv.VERSIONS for l in (ROOT / f"database/migrations/{v}.sql").read_text().splitlines() if not l.lstrip().startswith("--"))
        for forbidden in ("CREATE TABLE", "DROP TABLE", "TRUNCATE", "TO PUBLIC", "TO anon", "TO authenticated", "SECURITY DEFINER", "\nBEGIN;", "\nCOMMIT;"):
            self.assertNotIn(forbidden, "\n" + body, forbidden)


@unittest.skipUnless(URL, "requires a pristine bootstrapped loopback vista_test_* database (whole manifest applied)")
class YVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def pre(self) -> dict:
        snap = yv.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v not in yv.VERSIONS]
        return snap

    def test_every_check_passes_on_the_released_schema(self):
        failed = [n for n, ok, _ in yv.verify(URL, self.pre(), root=ROOT) if not ok]
        self.assertEqual(failed, [])

    def test_the_preview_is_counts_only(self):
        p = yv.preview(URL)
        self.assertEqual(set(p), {"courses", "courses_the_backfill_will_lock", "assignments_the_backfill_will_flag_classroom_authored", "duplicate_question_codes_per_course",
                                  "new_columns_already_present", "functions_already_present", "runtime_role_present"})
        self.assertNotIn("@", json.dumps(p))


if __name__ == "__main__":
    unittest.main()
