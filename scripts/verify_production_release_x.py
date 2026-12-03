#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope X (privilege correction after R-W).

Migration X only REVOKEs PUBLIC / anon / authenticated table privileges on the seven tables created by V and W. This verifier re-checks, WITHOUT re-applying R, V or W, everything the
R-W postflight checks (ledger, pinned catalog, tables/RLS/empty, exact runtime grants, nothing for PUBLIC/anon/authenticated, one backend policy, constraints, the permission grant) and that
every pre-existing row is unchanged and no row count moved. It is therefore also the post-correction proof for the R-W release.

  --preview          counts only: how many grants PUBLIC/anon/authenticated currently hold on the seven tables (the exposure this scope removes)
  --snapshot FILE    row counts, ledger and content digests BEFORE the release
  --verify   FILE    after the release: all of the above

The connection comes from DATABASE_URL (never printed). Every query runs in an explicit BEGIN READ ONLY transaction via the shared helper.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

try:
    from scripts import verify_production_release_d_i as base
    from scripts import verify_production_release_rv as rv
    from scripts import verify_production_release_w as w
    from scripts.verify_production_release_n import CATALOG_SQL, expected_catalog
except ModuleNotFoundError:  # executed as a script from the repository root
    import verify_production_release_d_i as base  # type: ignore
    import verify_production_release_rv as rv  # type: ignore
    import verify_production_release_w as w  # type: ignore
    from verify_production_release_n import CATALOG_SQL, expected_catalog  # type: ignore

ROOT = Path(__file__).resolve().parents[1]
VERSION = "20261204_x_revoke_exposed_privileges"
SCOPE = "X"
FIXED_TABLES = sorted({"python_lab_jobs", "python_lab_job_events", *w.TABLES})          # exactly the seven tables the migration touches
ALL_NINE = sorted(set(rv.TABLES) | set(w.TABLES))
# Role-INDEPENDENT count of table privileges held by PUBLIC (grantee 0), anon or authenticated on the given tables. It reads pg_class.relacl, which every role sees identically.
# NOT information_schema.table_privileges: that view only lists grants visible to the querying role, so the read-only preflight role saw 0 where the privileged apply role saw 98;
# the preview is bound into the plan hash, the two hashes differed and the state-drift guard (correctly) refused the first X release (run 47155915839).
EXPOSED_SQL = ("SELECT count(*) FROM pg_class c, LATERAL aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid=a.grantee "
               "WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND c.relname = ANY(ARRAY[{names}]::text[]) AND (a.grantee=0 OR r.rolname IN ('anon','authenticated'))")


def _names(tables) -> str:
    return ",".join(f"'{t}'" for t in tables)


def preview(url: str, query=base.query) -> dict:
    """Counts only; every value must be identical for the read-only and the privileged role (it is bound into the plan hash). `exposed_grants_on_the_seven_tables` is the number of PUBLIC/anon/authenticated privilege rows this scope will remove."""
    return {
        "seven_tables_present": query(url, f"SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname = ANY(ARRAY[{_names(FIXED_TABLES)}]::text[]))::text"),
        "exposed_grants_on_the_seven_tables": query(url, "SELECT (" + EXPOSED_SQL.format(names=_names(FIXED_TABLES)) + ")::text"),
        "exposed_grants_on_robot_devices_and_challenges": query(url, "SELECT (" + EXPOSED_SQL.format(names=_names(rv.TABLES[:2])) + ")::text"),
        "rows_in_the_nine_tables": query(url, "SELECT (" + " + ".join(f"(SELECT count(*) FROM public.{t})" for t in ALL_NINE) + ")::text"),
        "runtime_role_present": query(url, "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime')::text"),
    }


def snapshot(url: str) -> dict:
    snap = rv.snapshot(url)                   # counts, ledger, content digests of pre-existing tables
    snap["preview"] = preview(url)
    return snap


def verify(url: str, pre: dict, root: Path | None = None) -> list[tuple[str, bool, str]]:
    root = Path(root) if root else ROOT
    manifest = json.loads((root / "database/migrations/manifest.json").read_text())
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"][SCOPE]
    pinned = {e["version"]: e["sha256"] for e in manifest["migrations"]}
    results: list[tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str = "") -> None:
        results.append((name, bool(ok), detail))

    ledger = base.query(url, "SELECT COALESCE(json_agg(json_build_object('v',version,'sum',checksum,'prov',provenance,'src',source_commit) ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
    by_version = {r["v"]: r for r in ledger}
    row = by_version.get(VERSION)
    check(f"ledger {VERSION}", bool(row) and row["sum"] == pinned.get(VERSION) == scope["sha256"][VERSION] and row["prov"] == "executed" and row["src"] == manifest["sourceCommit"],
          "present with the manifest and scope checksum, provenance executed and the pinned sourceCommit" if row else "missing")
    for version in scope["requiresApplied"]:
        r = by_version.get(version)
        check(f"ledger keeps {version}", bool(r) and r["sum"] == pinned.get(version) and r["prov"] == "executed")
    check("ledger kept every earlier version and gained only X", set(pre["ledger"]) | {VERSION} == set(by_version), f"{len(pre['ledger'])} -> {len(by_version)}")

    cat = base.query(url, CATALOG_SQL)
    check("catalog counts unchanged by X (no table, RLS, policy, trigger or function added; later released scopes that are already applied are accounted for)",
          scope["expectedCatalogAfter"] == scope["expectedCatalogBefore"] and cat == expected_catalog(root, SCOPE, by_version), f"found {json.dumps(cat, sort_keys=True)}")

    exposed = base.query(url, "SELECT (" + EXPOSED_SQL.format(names=_names(ALL_NINE)) + ")::text")
    check("none of the nine R/V/W tables has any privilege for PUBLIC/anon/authenticated", int(exposed) == 0, f"{exposed} privilege rows")
    rv.structure(url, check)                  # R and V: tables, RLS, empty, exact runtime grants, nothing for PostgREST roles, one backend policy, constraints, the permission
    w.structure(url, check)                   # W: the five support / help tables

    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in rv.DIGEST_SQL.items()) + ")::text")
    for key in rv.DIGEST_SQL:
        check(f"content of every pre-existing row unchanged: {key}", digests[key] == pre["digests"][key])
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in base.COUNT_TABLES)
    now = base.query(url, f"SELECT json_build_object({parts})::text")
    for table in base.COUNT_TABLES:
        check(f"row count unchanged: {table}", now[table] == pre["counts"][table], f"{pre['counts'][table]} -> {now[table]}")
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--preview", action="store_true")
    group.add_argument("--snapshot", type=Path)
    group.add_argument("--verify", type=Path)
    args = parser.parse_args()
    url = os.environ.get("DATABASE_URL", "")
    if not url:
        raise SystemExit("DATABASE_URL is required")
    base._identity(url, "apply" if args.verify else "read")
    if args.preview:
        print(json.dumps(preview(url), indent=2, sort_keys=True))
        return 0
    if args.snapshot:
        args.snapshot.write_text(json.dumps(snapshot(url), indent=2))
        print("snapshot written")
        return 0
    results = verify(url, json.loads(args.verify.read_text()))
    failed = [r for r in results if not r[1]]
    for name, ok, detail in results:
        print(("PASS  " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail else ""))
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
