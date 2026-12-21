#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope AE (an approved program may be run again inside its Lab Session).

Modes (every query runs in an explicit `BEGIN READ ONLY` transaction via the shared helper; nothing is ever written):

  --preview          counts only: executions present, how many rerun columns already exist
  --snapshot FILE    record counts and the ledger BEFORE the release
  --verify   FILE    after the release: ledger entry, pinned catalog counts, the three columns, the two indexes, no approval widened, no existing row changed

The connection comes from DATABASE_URL (never printed). Applying AE adds three nullable columns and two indexes. It never grants a rerun.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

try:
    from scripts import verify_production_release_d_i as base
    from scripts.verify_production_release_n import CATALOG_SQL, expected_catalog
except ModuleNotFoundError:  # executed as a script from the repository root
    import verify_production_release_d_i as base  # type: ignore
    from verify_production_release_n import CATALOG_SQL, expected_catalog  # type: ignore

ROOT = Path(__file__).resolve().parents[1]
VERSION = "20261222_ae_robot_execution_rerun"
TABLE = "python_robot_executions"


def preview(url: str) -> dict:
    """Counts only, no identifiers or content."""
    return base.query(url, f"""SELECT json_build_object(
      'executions_table_present',(to_regclass('public.{TABLE}') IS NOT NULL),
      'executions',(SELECT count(*) FROM public.{TABLE}),
      'rerun_columns_already_present',(SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='{TABLE}' AND column_name IN ('rerun_granted_at','rerun_granted_by_user_id','rerun_of')))::text""")


def snapshot(url: str) -> dict:
    if int(base.query(url, base.RLS_BLOCKED_SQL) or 0):
        raise SystemExit("read-only role is subject to row level security on public tables (needs BYPASSRLS or ownership); counts would be wrong, refusing to snapshot")
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in base.COUNT_TABLES)
    counts = base.query(url, f"SELECT json_build_object({parts})::text")
    ledger = base.query(url, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
    states = base.query(url, f"SELECT COALESCE(json_object_agg(state, n),'{{}}'::json)::text FROM (SELECT state, count(*) n FROM public.{TABLE} GROUP BY state) x")
    return {"counts": counts, "ledger": ledger, "states": states, "preview": preview(url)}


def verify(url: str, pre: dict, root: Path | None = None) -> list[tuple[str, bool, str]]:
    root = Path(root) if root else ROOT
    manifest = json.loads((root / "database/migrations/manifest.json").read_text())
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"]["AE"]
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
        check(f"ledger keeps {version}", bool(r) and r["sum"] == pinned.get(version))
    check("ledger kept every earlier version and gained only this one", set(pre["ledger"]) | {VERSION} == set(by_version), f"{len(pre['ledger'])} -> {len(by_version)}")

    cat = base.query(url, CATALOG_SQL)
    expected = expected_catalog(root, "AE", by_version)
    for ext in scope.get("acceptedStagedExtensions", []):   # Owner-applied staged tables (e.g. the Notification Center) move the catalog by their pinned delta, only when ALL their tables exist with RLS
        names = ",".join("'" + t + "'" for t in ext["tables"])
        found = base.query(url, f"SELECT json_build_object('exist',count(*),'rls',count(*) FILTER (WHERE c.relrowsecurity))::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ({names})")
        check(f"staged extension {ext['name']}: absent, or fully present with RLS", found["exist"] == 0 or (found["exist"] == len(ext["tables"]) and found["rls"] == len(ext["tables"])), json.dumps(found))
        if found["exist"] == len(ext["tables"]):
            for key in expected:
                expected[key] += ext["delta"][key]
    check("catalog counts equal the pinned post-release schema (AE adds no table, policy, trigger or function; plus any accepted staged extension)", cat == expected, f"found {json.dumps(cat, sort_keys=True)}")

    cols = {r["c"]: r for r in base.query(url, f"SELECT COALESCE(json_agg(json_build_object('c',column_name,'n',is_nullable,'d',column_default)),'[]'::json)::text FROM information_schema.columns WHERE table_schema='public' AND table_name='{TABLE}' AND column_name IN ('rerun_granted_at','rerun_granted_by_user_id','rerun_of')")}
    for column in ("rerun_granted_at", "rerun_granted_by_user_id", "rerun_of"):
        check(f"{TABLE}.{column} nullable without default", column in cols and cols[column]["n"] == "YES" and cols[column]["d"] is None, json.dumps(cols.get(column)))
    uidx = base.query(url, f"SELECT COALESCE(json_agg(indexdef),'[]'::json)::text FROM pg_indexes WHERE schemaname='public' AND tablename='{TABLE}' AND indexname='ux_python_robot_executions_one_open_rerun'")
    check("partial UNIQUE index: one open rerun per approval", len(uidx) == 1 and "UNIQUE" in uidx[0] and "(rerun_of)" in uidx[0] and "'APPROVED'" in uidx[0], json.dumps(uidx))
    ridx = base.query(url, f"SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='{TABLE}' AND indexname='ix_python_robot_executions_rerun_of'")
    check("rerun_of lookup index present", int(ridx) == 1, str(ridx))
    widened = base.query(url, f"SELECT count(*) FROM public.{TABLE} WHERE rerun_granted_at IS NOT NULL OR rerun_granted_by_user_id IS NOT NULL OR rerun_of IS NOT NULL")
    check("no existing approval was widened", int(widened) == 0, str(widened))

    now_states = base.query(url, f"SELECT COALESCE(json_object_agg(state, n),'{{}}'::json)::text FROM (SELECT state, count(*) n FROM public.{TABLE} GROUP BY state) x")
    check("no execution changed state or count", now_states == pre["states"], f"{pre['states']} -> {now_states}")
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
