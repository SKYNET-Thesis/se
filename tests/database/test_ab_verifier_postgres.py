"""Scope AB (School Admin AI Models): static pins, the verifier against a bootstrapped database, and the migration's own behaviour (constraints, least privilege,
permission mapping, idempotence). Needs VISTA_BOOTSTRAP_VERIFY_DATABASE_URL (pristine bootstrapped loopback vista_test_* database, whole manifest applied)."""
import hashlib
import json
import os
import subprocess
import unittest
from pathlib import Path

from scripts import verify_production_release_ab as abv

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_BOOTSTRAP_VERIFY_DATABASE_URL")
SQL = ROOT / f"database/migrations/{abv.VERSION}.sql"


def q(sql: str) -> str:
    return subprocess.run(["psql", URL, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], check=True, capture_output=True, text=True).stdout.strip()


class StaticTests(unittest.TestCase):
    def test_scope_ab_is_pinned_pending_follows_aa_and_excludes_m(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        manifest = json.loads((ROOT / "database/migrations/manifest.json").read_text())
        ab, aa = scopes["AB"], scopes["AA"]
        self.assertEqual(ab["versions"], [abv.VERSION])
        self.assertEqual(manifest["migrations"][-4]["version"], abv.VERSION)
        self.assertEqual(ab["requiresApplied"], aa["requiresApplied"] + aa["versions"])
        self.assertEqual(ab["requiresApplied"] + ab["versions"], [m["version"] for m in manifest["migrations"]][:-3])   # AC, AD and AE follow AB
        self.assertEqual(ab["excludedVersions"], ["20261116_m_revoke_public_temp_privilege"])
        sha = hashlib.sha256(SQL.read_bytes()).hexdigest()
        self.assertEqual(ab["sha256"], {abv.VERSION: sha})
        self.assertEqual(manifest["migrations"][-4]["sha256"], sha)
        self.assertTrue(ab["productionStatus"].startswith("PROPOSED, NOT APPROVED"))
        self.assertEqual(ab["expectedCatalogBefore"], aa["expectedCatalogAfter"])
        self.assertEqual({k: ab["expectedCatalogAfter"][k] - ab["expectedCatalogBefore"][k] for k in ab["expectedCatalogAfter"]}, {"tables": 1, "rls_enabled": 1, "policies": 1, "triggers": 0, "functions": 0})
        self.assertEqual(ab["verifier"], "ab")
        self.assertIn('"AB"', (ROOT / ".github/workflows/production-database-release.yml").read_text())
        self.assertIn("verify_production_release_ab", (ROOT / "scripts/production_db_release.py").read_text())
        self.assertNotIn(abv.VERSION, "\n".join(p.name for p in (ROOT / "database/staged-migrations").iterdir()))

    def test_the_migration_is_additive_and_grants_nothing_to_the_postgrest_roles(self):
        body = "\n".join(l for l in SQL.read_text().splitlines() if not l.lstrip().startswith("--"))
        for forbidden in ("DROP ", "TRUNCATE", "DELETE FROM", "UPDATE public.", "ALTER TABLE public.learning", "TO PUBLIC", "TO anon", "TO authenticated", "SECURITY DEFINER", "\nBEGIN;", "\nCOMMIT;"):
            self.assertNotIn(forbidden, "\n" + body, forbidden)
        self.assertIn("IF NOT EXISTS", body)


@unittest.skipUnless(URL, "requires a pristine bootstrapped loopback vista_test_* database (whole manifest applied)")
class ABVerifierOnBootstrappedDatabaseTests(unittest.TestCase):
    def pre(self) -> dict:
        snap = abv.snapshot(URL)
        snap["ledger"] = [v for v in snap["ledger"] if v != abv.VERSION]
        return snap

    def failed(self) -> list[str]:
        return [n for n, ok, _ in abv.verify(URL, self.pre(), root=ROOT) if not ok]

    def test_every_check_passes_on_the_released_schema(self):
        self.assertEqual(self.failed(), [])

    def test_exposure_an_extra_runtime_privilege_or_a_stray_permission_holder_fails_the_postflight(self):
        def run(sql):
            subprocess.run(["psql", URL, "-v", "ON_ERROR_STOP=1", "-qc", sql], check=True, capture_output=True)
        student_grant = ("INSERT INTO public.role_permissions(role_id, permission_id) SELECT r.id, p.id FROM public.roles r, public.permissions p WHERE r.code='student' AND r.scope='organization' AND p.code='education.ai_model.view'",
                         "DELETE FROM public.role_permissions WHERE role_id IN (SELECT id FROM public.roles WHERE code='student' AND scope='organization') AND permission_id IN (SELECT id FROM public.permissions WHERE code='education.ai_model.view')",
                         "exactly the two AI model permissions")
        for grant, revoke, expected in (
            (f"GRANT SELECT ON public.{abv.TABLE} TO PUBLIC", f"REVOKE SELECT ON public.{abv.TABLE} FROM PUBLIC", "RLS enabled and nothing granted"),
            (f"GRANT DELETE ON public.{abv.TABLE} TO vista_app_runtime", f"REVOKE DELETE ON public.{abv.TABLE} FROM vista_app_runtime", "runtime role has exactly"),
            student_grant,
        ):
            run(grant)
            try:
                self.assertTrue(any(n.startswith(expected) for n in self.failed()), expected)
            finally:
                run(revoke)
        self.assertEqual(self.failed(), [])

    def test_the_preview_is_counts_only(self):
        p = abv.preview(URL)
        self.assertEqual(set(p), {"table_already_present", "referenced_tables_present", "runtime_role_present", "school_admin_role_present", "instructor_role_present", "ai_model_permissions_already_present"})
        self.assertNotIn("@", json.dumps(p))

    def test_constraints_reject_an_unvalidated_active_model_a_bad_checksum_and_a_duplicate(self):
        def attempt(status: str, active: str, checksum: str, version: str, twice: bool = False) -> subprocess.CompletedProcess:
            row = (f"INSERT INTO public.school_ai_models(organization_id,catalog_key,name,version,source,license,checksum_sha256,robot_type,runtime,status,active,registered_by) "
                   f"SELECT o.id,'ab-test','t','{version}','s','l','{checksum}','so101','r','{status}',{active},u.id FROM o,u;")
            sql = ("BEGIN; WITH o AS (INSERT INTO public.organizations(name,type,segment) VALUES ('AB test school','institution','education') RETURNING id), "
                   "u AS (INSERT INTO public.users(email,full_name,signup_method) VALUES ('ab-test@example.invalid','AB','admin_created') RETURNING id) "
                   + row.replace("FROM o,u;", "FROM o,u;") + "ROLLBACK;")
            return subprocess.run(["psql", URL, "-X", "-At", "-c", sql], capture_output=True, text=True)
        good = "a" * 64
        self.assertEqual(attempt("READY", "true", good, "v1").returncode, 0)
        self.assertIn("school_ai_models_active_needs_ready", attempt("REGISTERED", "true", good, "v2").stderr)
        self.assertIn("checksum_sha256", attempt("READY", "false", "zz", "v3").stderr)

    def test_the_unique_registration_per_school_catalog_key_and_version(self):
        sql = ("BEGIN; WITH o AS (INSERT INTO public.organizations(name,type,segment) VALUES ('AB dup school','institution','education') RETURNING id), "
               "u AS (INSERT INTO public.users(email,full_name,signup_method) VALUES ('ab-dup@example.invalid','AB','admin_created') RETURNING id), "
               "a AS (INSERT INTO public.school_ai_models(organization_id,catalog_key,name,version,source,license,checksum_sha256,robot_type,runtime,registered_by) "
               "SELECT o.id,'k','t','v','s','l','%s','so101','r',u.id FROM o,u RETURNING organization_id,registered_by) "
               "INSERT INTO public.school_ai_models(organization_id,catalog_key,name,version,source,license,checksum_sha256,robot_type,runtime,registered_by) "
               "SELECT organization_id,'k','t','v','s','l','%s','so101','r',registered_by FROM a; ROLLBACK;") % ("b" * 64, "b" * 64)
        r = subprocess.run(["psql", URL, "-X", "-At", "-c", sql], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("school_ai_models_unique_per_school", r.stderr)

    def test_reapplying_ab_changes_nothing(self):
        stat = "SELECT (SELECT count(*) FROM public.role_permissions), (SELECT count(*) FROM public.permissions), (SELECT count(*) FROM public.school_ai_models)"
        before = q(stat)
        subprocess.run(["psql", URL, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", str(SQL)], check=True, capture_output=True)
        self.assertEqual(q(stat), before)


if __name__ == "__main__":
    unittest.main()
