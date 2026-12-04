#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for the COMBINED release scope R-W.

R-W applies three migrations in one reviewed release, in this order: R (device provisioning), V (Student Python Lab jobs), W (device technical support +
Student "Ask instructor"). The release planner requires the pending ledger set to equal the scope exactly, so R, V and W are ONE scope; this verifier reuses
the structural checks of the former scopes R-V and W (`verify_production_release_rv.structure`, `verify_production_release_w.structure`) and adds the combined
ledger delta, the combined pinned catalog and the content checks of every pre-existing row.

  --preview          aggregate counts of what the release will meet (counts only, no identifiers), including the membership impact of the validity-window API change
  --snapshot FILE    record row counts, the ledger and content digests of pre-existing tables BEFORE the release
  --verify   FILE    after the release: ledger, pinned catalog delta, exact table/column/constraint/privilege/RLS/policy definitions, the permission grant,
                     the new tables are empty, and every pre-existing row is byte-identical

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
VERSIONS = [*rv.VERSIONS, w.VERSION]          # R, V, W — the order in which they are applied
SCOPE = "R-W"


def preview(url: str) -> dict:
    """What the release will meet: counts only, no identifiers, no content. Runs BEFORE R exists, so it may only read tables that exist today (never robot_devices)."""
    out = rv.preview(url)                     # robots, organizations, school_admin role, runtime role, R/V tables already present, membership impact
    names = ",".join(f"'{t}'" for t in sorted(set(rv.TABLES) | set(w.TABLES)))
    out["all_nine_tables_already_present"] = base.query(url, f"SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname = ANY(ARRAY[{names}]::text[]))::text")
    out["classrooms"] = base.query(url, "SELECT (SELECT count(*) FROM public.learning_classrooms)::text")
    return out


def snapshot(url: str) -> dict:
    snap = rv.snapshot(url)                   # counts, ledger, content digests; its preview is replaced by the combined one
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
    for version in VERSIONS:
        row = by_version.get(version)
        check(f"ledger {version}", bool(row) and row["sum"] == pinned.get(version) == scope["sha256"][version] and row["prov"] == "executed" and row["src"] == manifest["sourceCommit"],
              "present with the manifest and scope checksum, provenance executed and the pinned sourceCommit" if row else "missing")
    for version in scope["requiresApplied"]:
        r = by_version.get(version)
        check(f"ledger keeps {version}", bool(r) and r["sum"] == pinned.get(version) and r["prov"] == "executed")
    check("ledger kept every earlier version and gained only R, V and W", set(pre["ledger"]) | set(VERSIONS) == set(by_version), f"{len(pre['ledger'])} -> {len(by_version)}")
    check("the scope applies exactly R, V, W in that order", scope["versions"] == VERSIONS and (lambda v: VERSIONS[0] in v and v[v.index(VERSIONS[0]):v.index(VERSIONS[0]) + len(VERSIONS)] == VERSIONS)([e["version"] for e in manifest["migrations"]]))  # X (privilege correction) follows W

    cat = base.query(url, CATALOG_SQL)
    check("catalog counts equal the pinned expectation (+9 tables, +9 RLS, +9 policies; no trigger or function; later released scopes that are already applied are accounted for)",
          cat == expected_catalog(root, SCOPE, by_version), f"found {json.dumps(cat, sort_keys=True)}")

    rv.structure(url, check)                  # R: robot_devices, device_enrollment_challenges; V: python_lab_jobs, python_lab_job_events; permission education.devices.manage
    w.structure(url, check)                   # W: the five support / help tables

    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in rv.DIGEST_SQL.items()) + ")::text")
    for key in rv.DIGEST_SQL:
        check(f"content of every pre-existing row unchanged: {key}", digests[key] == pre["digests"][key])
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in base.COUNT_TABLES)
    now = base.query(url, f"SELECT json_build_object({parts})::text")
    for table in base.COUNT_TABLES:
        extra = 1 if table == "permissions" and pre["counts"].get("permissions") is not None and now[table] == pre["counts"][table] + 1 else 0
        check(f"row count unchanged: {table}" + (" (+1: education.devices.manage)" if extra else ""), now[table] == pre["counts"][table] or extra == 1, f"{pre['counts'][table]} -> {now[table]}")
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
