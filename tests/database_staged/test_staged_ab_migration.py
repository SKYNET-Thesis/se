"""Isolated test path for the STAGED migration AB (school AI model registry): it runs against a disposable database that received AB through
scripts/apply_staged_migration_to_test_database.py (never a release). AB must be additive, least-privilege, idempotent, and absent from the release manifest and ledger.
Needs VISTA_STAGED_M_DATABASE_URL (the same disposable database the M tests use); run with: python scripts/run_database_safety_tests.py --start-directory tests/database_staged"""
import json
import os
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
URL = os.environ.get("VISTA_STAGED_M_DATABASE_URL")
AB = ROOT / "database/staged-migrations/20261210_ab_school_ai_models.sql"


def q(sql: str) -> str:
    return subprocess.run(["psql", URL, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], check=True, capture_output=True, text=True).stdout.strip()


@unittest.skipUnless(URL, "requires a disposable database after staged migration AB was applied")
class StagedMigrationABTests(unittest.TestCase):
    def test_ab_is_staged_not_released(self):
        manifest = (ROOT / "database/migrations/manifest.json")
        if manifest.exists():
            self.assertNotIn("20261210_ab", manifest.read_text())
        self.assertEqual(q("SELECT count(*) FROM public.vista_schema_migrations WHERE version LIKE '20261210_ab%'"), "0")

    def test_table_is_locked_down_and_least_privilege(self):
        self.assertEqual(q("SELECT relrowsecurity FROM pg_class WHERE oid='public.school_ai_models'::regclass"), "t")
        for role in ("PUBLIC", "anon", "authenticated"):
            if role != "PUBLIC" and q(f"SELECT count(*) FROM pg_roles WHERE rolname='{role}'") == "0":
                continue
            grantee = "0" if role == "PUBLIC" else f"'{role}'::regrole::oid"
            self.assertEqual(q(f"SELECT count(*) FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid='public.school_ai_models'::regclass AND a.grantee={grantee}"), "0", role)
        privileges = set(q("SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name='school_ai_models' AND grantee='vista_app_runtime'").split())
        self.assertEqual(privileges, {"SELECT", "INSERT", "UPDATE"})        # no DELETE: a registry row is disabled, never removed

    def test_constraints_reject_an_unvalidated_active_model_and_a_bad_checksum(self):
        org = q("SELECT id FROM public.organizations LIMIT 1")
        user = q("SELECT id FROM public.users LIMIT 1")
        if not org or not user:
            self.skipTest("needs one organization and one user in the disposable database")
        def insert(status: str, active: str, checksum: str) -> subprocess.CompletedProcess:
            sql = (f"BEGIN; INSERT INTO public.school_ai_models(organization_id,catalog_key,name,version,source,license,checksum_sha256,robot_type,runtime,status,active,registered_by) "
                   f"VALUES ('{org}','ab-test','t','v-{status}-{active}','s','l','{checksum}','so101','r','{status}',{active},'{user}'); ROLLBACK;")
            return subprocess.run(["psql", URL, "-X", "-At", "-c", sql], capture_output=True, text=True)
        good = "a" * 64
        self.assertEqual(insert("READY", "true", good).returncode, 0)
        self.assertIn("school_ai_models_active_needs_ready", insert("REGISTERED", "true", good).stderr)
        self.assertIn("checksum_sha256", insert("READY", "false", "zz").stderr)

    def test_permissions_exist_and_school_roles_map_correctly(self):
        self.assertEqual(q("SELECT count(*) FROM public.permissions WHERE code IN ('education.ai_model.manage','education.ai_model.view')"), "2")
        def holders(code: str) -> set:
            return set(q(f"SELECT r.code FROM public.role_permissions rp JOIN public.roles r ON r.id=rp.role_id JOIN public.permissions p ON p.id=rp.permission_id WHERE p.code='{code}' AND r.scope='organization'").split())
        self.assertEqual(holders("education.ai_model.manage"), {"school_admin"})
        self.assertEqual(holders("education.ai_model.view"), {"school_admin", "instructor"})   # students never hold either

    def test_reapplying_ab_changes_nothing(self):
        before = q("SELECT (SELECT count(*) FROM public.role_permissions), (SELECT count(*) FROM public.permissions), (SELECT count(*) FROM public.school_ai_models)")
        subprocess.run(["psql", URL, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", str(AB)], check=True, capture_output=True)
        self.assertEqual(q("SELECT (SELECT count(*) FROM public.role_permissions), (SELECT count(*) FROM public.permissions), (SELECT count(*) FROM public.school_ai_models)"), before)


if __name__ == "__main__":
    unittest.main()
