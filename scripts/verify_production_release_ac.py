#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope AC (robot execution queue: several approvals may wait, one claimed/running per robot).

Modes (every query runs in an explicit `BEGIN READ ONLY` transaction via the shared helper; nothing is ever written):

  --preview          counts only: how many executions are open and whether any robot already holds more than one claimed/running row (the new unique index would fail)
  --snapshot FILE    record counts and the ledger BEFORE the release
  --verify   FILE    after the release: ledger entry, unchanged catalog counts, the new partial unique index, the queue index, the old index gone, no row changed

The connection comes from DATABASE_URL (never printed). Applying AC changes two indexes and no row. It never starts or approves an execution.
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
VERSION = "20261213_ac_robot_execution_queue"
TABLE = "python_robot_executions"


def preview(url: str) -> dict:
    """Counts only, no identifiers or content."""
    return base.query(url, f"""SELECT json_build_object(
      'table_present',(to_regclass('public.{TABLE}') IS NOT NULL),
      'rows',(SELECT count(*) FROM public.{TABLE}),
      'open_rows',(SELECT count(*) FROM public.{TABLE} WHERE state IN ('APPROVED','CLAIMED','RUNNING')),
      'robots_with_more_than_one_claimed_or_running',(SELECT count(*) FROM (SELECT robot_id FROM public.{TABLE} WHERE state IN ('CLAIMED','RUNNING') GROUP BY robot_id HAVING count(*)>1) x),
      'new_index_already_present',(to_regclass('public.ux_python_robot_executions_one_active_per_robot') IS NOT NULL))::text""")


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
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"]["AC"]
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
    check("catalog counts equal the pinned post-release schema (no table, policy, trigger or function added)", cat == expected_catalog(root, "AC", by_version), f"found {json.dumps(cat, sort_keys=True)}")

    idx = {r["n"]: r["d"] for r in base.query(url, f"""SELECT COALESCE(json_agg(json_build_object('n',indexname,'d',indexdef)),'[]'::json)::text FROM pg_indexes WHERE schemaname='public' AND tablename='{TABLE}'""")}
    active = idx.get("ux_python_robot_executions_one_active_per_robot", "")
    check("partial UNIQUE index: one CLAIMED/RUNNING execution per robot (APPROVED rows may queue)",
          "UNIQUE" in active and "(robot_id)" in active and "'CLAIMED'" in active and "'RUNNING'" in active and "'APPROVED'" not in active, active or "missing")
    queue = idx.get("ix_python_robot_executions_queue", "")
    check("queue index on approved rows (robot_id, created_at, id)", "(robot_id, created_at, id)" in queue and "'APPROVED'" in queue, queue or "missing")
    check("the old one-open-per-robot index is gone", "ux_python_robot_executions_one_open_per_robot" not in idx, json.dumps(sorted(idx)))
    check("lookup indexes of migration AA are untouched", "ix_python_robot_executions_submission" in idx and "ix_python_robot_executions_student" in idx)

    now_states = base.query(url, f"SELECT COALESCE(json_object_agg(state, n),'{{}}'::json)::text FROM (SELECT state, count(*) n FROM public.{TABLE} GROUP BY state) x")
    check("no execution changed state or count (index-only release)", now_states == pre["states"], f"{pre['states']} -> {now_states}")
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
