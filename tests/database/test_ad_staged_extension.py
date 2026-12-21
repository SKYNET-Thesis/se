import json
import unittest
from pathlib import Path
from unittest import mock

from scripts import production_db_release as rel

ROOT = Path(__file__).resolve().parents[2]
AD = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]["AD"]
NOTIF = {"tables": 2, "rls_enabled": 2, "policies": 2, "triggers": 0, "functions": 0}


class FakeRunner:
    def __init__(self, exist, rls):
        self.reply = json.dumps({"exist": exist, "rls": rls})

    def _psql(self, connection, sql):
        assert sql.startswith("BEGIN READ ONLY;"), "the extension probe must be read-only"
        return self.reply


class StagedExtensionTests(unittest.TestCase):
    """Production got the Notification Center (staged, Owner-applied, no ledger row) after scope AC. Scope AD must accept the catalog with AND without it, and nothing in between."""

    def test_scope_pins_the_notification_center_delta_exactly(self):
        ext = AD["acceptedStagedExtensions"]
        self.assertEqual([e["name"] for e in ext], ["notification-center"])
        self.assertEqual(ext[0]["tables"], ["notifications", "notification_membership_state"])
        self.assertEqual(ext[0]["delta"], NOTIF)
        self.assertEqual(AD["expectedCatalogBefore"], {"tables": 103, "rls_enabled": 61, "policies": 60, "triggers": 37, "functions": 19})   # the ledger-only baseline is unchanged
        rel.scope_definition(ROOT, "AD")   # validates the field

    def test_absent_extension_adds_nothing(self):
        delta, present = rel.staged_extension_delta(FakeRunner(0, 0), None, AD)
        self.assertEqual((delta, present), ({k: 0 for k in rel.CATALOG_KEYS}, []))

    def test_fully_present_extension_adds_its_pinned_delta(self):
        delta, present = rel.staged_extension_delta(FakeRunner(2, 2), None, AD)
        self.assertEqual((delta, present), (NOTIF, ["notification-center"]))
        self.assertEqual({k: AD["expectedCatalogBefore"][k] + delta[k] for k in delta}, {"tables": 105, "rls_enabled": 63, "policies": 62, "triggers": 37, "functions": 19})   # what Production reported

    def test_partial_or_unprotected_extension_is_refused(self):
        for exist, rls in ((1, 1), (2, 1), (1, 0)):
            with self.assertRaises(rel.ReleaseError, msg=(exist, rls)):
                rel.staged_extension_delta(FakeRunner(exist, rls), None, AD)

    def test_invalid_extension_definitions_are_refused(self):
        import copy, tempfile
        for mutate in (lambda e: e.update(delta={**NOTIF, "tables": 3}), lambda e: e.update(tables=["bad name"]), lambda e: e.pop("delta")):
            scopes = json.loads((ROOT / "database/release-scopes.json").read_text())
            mutate(scopes["scopes"]["AD"]["acceptedStagedExtensions"][0])
            with tempfile.TemporaryDirectory() as tmp:
                (Path(tmp) / "database").mkdir()
                (Path(tmp) / "database/release-scopes.json").write_text(json.dumps(scopes))
                with self.assertRaises(rel.ReleaseError):
                    rel.scope_definition(Path(tmp), "AD")

    def test_other_scopes_have_no_extension(self):
        scopes = json.loads((ROOT / "database/release-scopes.json").read_text())["scopes"]
        self.assertEqual([n for n, d in scopes.items() if "acceptedStagedExtensions" in d], ["AD", "AE"])


if __name__ == "__main__":
    unittest.main()
