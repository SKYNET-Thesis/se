"""Unit tests of the Production acceptance harness safety guards and of the secret-free report (no network, no Production)."""
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import run_production_e2e as h  # noqa: E402

ORG = "123e4567-e89b-42d3-a456-426614174000"
GOOD = {"testOrganizationId": ORG, **{r: {"email": f"{r}@example.test", "password": "pw-" + r} for r in h.ROLES}}


def write(directory: Path, data, mode=0o600) -> str:
    p = directory / "accounts.json"; p.write_text(json.dumps(data)); os.chmod(p, mode); return str(p)


class Guards(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.dir = Path(self.tmp.name)
    def tearDown(self):
        self.tmp.cleanup()

    def test_a_valid_private_file_outside_git_is_accepted_and_normalised(self):
        data = h.load_accounts(write(self.dir, {**GOOD, "testOrganizationId": ORG.upper()}))
        self.assertEqual(data["testOrganizationId"], ORG)

    def test_group_or_world_readable_files_are_refused(self):
        for mode in (0o640, 0o644, 0o604, 0o666):
            with self.assertRaises(h.Abort):
                h.load_accounts(write(self.dir, GOOD, mode))

    def test_a_file_inside_a_git_work_tree_is_refused(self):
        subprocess.run(["git", "init", "-q", str(self.dir)], check=True)
        with self.assertRaises(h.Abort) as ctx:
            h.load_accounts(write(self.dir, GOOD))
        self.assertIn("OUTSIDE any Git work tree", str(ctx.exception))

    def test_missing_roles_bad_uuid_and_bad_json_are_refused(self):
        with self.assertRaises(h.Abort): h.load_accounts(write(self.dir, {**GOOD, "testOrganizationId": "not-a-uuid"}))
        partial = dict(GOOD); partial.pop("otherSchoolStudent")
        with self.assertRaises(h.Abort): h.load_accounts(write(self.dir, partial))
        empty_pw = {**GOOD, "student": {"email": "s@example.test", "password": ""}}
        with self.assertRaises(h.Abort): h.load_accounts(write(self.dir, empty_pw))
        p = self.dir / "accounts.json"; p.write_text("{nope"); os.chmod(p, 0o600)
        with self.assertRaises(h.Abort): h.load_accounts(str(p))
        with self.assertRaises(h.Abort): h.load_accounts(str(self.dir / "absent.json"))

    def test_the_error_messages_never_contain_a_password(self):
        try:
            h.load_accounts(write(self.dir, {**GOOD, "student": {"email": "s@example.test", "password": ""}}))
        except h.Abort as e:
            for r in h.ROLES:
                self.assertNotIn("pw-" + r, str(e))


class Report(unittest.TestCase):
    def test_the_record_and_http_helpers_never_print_or_store_secrets(self):
        class A: api = "http://127.0.0.1:1"; job_timeout = 1
        run = h.Run(A, {**GOOD, "testOrganizationId": ORG})
        run.tok["student"] = "eyJ.secret.token"
        run.rec("E9", "demo", "PASS", "detail only")
        blob = json.dumps(run.results)
        self.assertNotIn("secret", blob); self.assertNotIn("pw-", blob)
        status, body = h.http("GET", "http://127.0.0.1:1/unreachable", timeout=1)
        self.assertEqual(status, 0); self.assertNotIn("http://", json.dumps(body))

    def test_production_urls_are_fixed_constants(self):
        self.assertEqual((h.PROD_WEB, h.PROD_API), ("https://skynex.best", "https://api.skynex.best/api/v1"))


if __name__ == "__main__":
    unittest.main()
