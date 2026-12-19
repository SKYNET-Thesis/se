#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope AD (Coding Studio requests: independent submissions for Instructor review and approved robot execution).

Modes (every query runs in an explicit `BEGIN READ ONLY` transaction via the shared helper; nothing is ever written):

  --preview          counts only: executions present, whether the new tables already exist
  --snapshot FILE    record counts and the ledger BEFORE the release
  --verify   FILE    after the release: ledger entry, pinned catalog counts, the two new tables (RLS, privileges, trigger), the new execution columns and CHECK, no existing row changed

The connection comes from DATABASE_URL (never printed). Applying AD adds two tables and two nullable/defaulted columns; every existing execution keeps source_type ASSIGNMENT. It never starts or approves an execution.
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
VERSION = "20261220_ad_coding_studio_requests"
TABLE = "python_robot_executions"


def preview(url: str) -> dict:
    """Counts only, no identifiers or content."""
    return base.query(url, f"""SELECT json_build_object(
      'executions_table_present',(to_regclass('public.{TABLE}') IS NOT NULL),
      'executions',(SELECT count(*) FROM public.{TABLE}),
      'requests_table_already_present',(to_regclass('public.coding_studio_requests') IS NOT NULL))::text""")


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
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"]["AD"]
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
    expected = expected_catalog(root, "AD", by_version)
    for ext in scope.get("acceptedStagedExtensions", []):   # Owner-applied staged tables (e.g. the Notification Center) move the catalog by their pinned delta, only when ALL their tables exist with RLS
        names = ",".join("'" + t + "'" for t in ext["tables"])
        found = base.query(url, f"SELECT json_build_object('exist',count(*),'rls',count(*) FILTER (WHERE c.relrowsecurity))::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ({names})")
        check(f"staged extension {ext['name']}: absent, or fully present with RLS", found["exist"] == 0 or (found["exist"] == len(ext["tables"]) and found["rls"] == len(ext["tables"])), json.dumps(found))
        if found["exist"] == len(ext["tables"]):
            for key in expected:
                expected[key] += ext["delta"][key]
    check("catalog counts equal the pinned post-release schema (two tables, two policies, one trigger, one function added; plus any accepted staged extension)", cat == expected, f"found {json.dumps(cat, sort_keys=True)}")

    for table, grants in (("coding_studio_requests", {"SELECT", "INSERT", "UPDATE"}), ("coding_studio_request_events", {"SELECT", "INSERT"})):
        rls = base.query(url, f"SELECT COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.{table}')),false)::text")
        check(f"{table}: row level security enabled", str(rls).lower() in ("true", "t"), str(rls))
        exposed = base.query(url, f"SELECT COALESCE(json_agg(grantee||':'||privilege_type),'[]'::json)::text FROM information_schema.table_privileges WHERE table_schema='public' AND table_name='{table}' AND grantee IN ('PUBLIC','anon','authenticated')")
        check(f"{table}: nothing for PUBLIC/anon/authenticated", exposed == [], json.dumps(exposed))
        runtime = base.query(url, f"SELECT COALESCE(json_agg(privilege_type ORDER BY privilege_type),'[]'::json)::text FROM information_schema.table_privileges WHERE table_schema='public' AND table_name='{table}' AND grantee='vista_app_runtime'")
        check(f"{table}: the runtime role has exactly {sorted(grants)} (no DELETE)", set(runtime) == grants, json.dumps(runtime))
    trig = base.query(url, "SELECT count(*) FROM pg_trigger WHERE tgrelid=to_regclass('public.coding_studio_requests') AND tgname='guard_coding_studio_request_snapshot' AND NOT tgisinternal")
    check("snapshot immutability trigger present", int(trig) == 1, str(trig))

    cols = {r["c"]: r for r in base.query(url, f"SELECT COALESCE(json_agg(json_build_object('c',column_name,'n',is_nullable,'d',column_default)),'[]'::json)::text FROM information_schema.columns WHERE table_schema='public' AND table_name='{TABLE}' AND column_name IN ('source_type','coding_studio_request_id','submission_id')")}
    check("python_robot_executions.source_type NOT NULL default ASSIGNMENT", "source_type" in cols and cols["source_type"]["n"] == "NO" and "ASSIGNMENT" in str(cols["source_type"]["d"]), json.dumps(cols.get("source_type")))
    check("python_robot_executions.coding_studio_request_id nullable", "coding_studio_request_id" in cols and cols["coding_studio_request_id"]["n"] == "YES")
    check("python_robot_executions.submission_id now nullable", "submission_id" in cols and cols["submission_id"]["n"] == "YES")
    chk = base.query(url, f"SELECT COALESCE(json_agg(pg_get_constraintdef(oid)),'[]'::json)::text FROM pg_constraint WHERE conrelid=to_regclass('public.{TABLE}') AND conname='python_robot_executions_source_check'")
    check("source CHECK ties each source_type to exactly its own reference", len(chk) == 1 and "CODING_STUDIO" in chk[0] and "ASSIGNMENT" in chk[0], json.dumps(chk))
    legacy = base.query(url, f"SELECT count(*) FROM public.{TABLE} WHERE source_type <> 'ASSIGNMENT' OR coding_studio_request_id IS NOT NULL")
    check("every pre-existing execution is still an ASSIGNMENT execution", int(legacy) == 0, str(legacy))
    uidx = base.query(url, f"SELECT COALESCE(json_agg(indexdef),'[]'::json)::text FROM pg_indexes WHERE schemaname='public' AND tablename='{TABLE}' AND indexname='ux_python_robot_executions_one_open_per_coding_request'")
    check("partial UNIQUE index: one open approval per Coding Studio revision", len(uidx) == 1 and "UNIQUE" in uidx[0] and "(coding_studio_request_id)" in uidx[0] and "'APPROVED'" in uidx[0], json.dumps(uidx))
    new_rows = base.query(url, "SELECT (SELECT count(*) FROM public.coding_studio_requests)::int + (SELECT count(*) FROM public.coding_studio_request_events)::int")
    check("the new tables are empty after the release", int(new_rows) == 0, str(new_rows))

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
