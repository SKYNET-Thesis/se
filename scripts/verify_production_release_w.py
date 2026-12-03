#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope W (device technical support + Student 'Ask instructor').

Migration W adds five tables and nothing else: device_support_requests, device_support_events (append-only), device_warranty_records,
learning_help_questions, learning_help_messages (append-only). Each has RLS enabled and exactly one backend policy for vista_app_runtime.
No existing table, column, policy, trigger, function or permission changes and no row is rewritten. A device without a device_warranty_records row is UNKNOWN.

  --preview          aggregate counts of what the release will meet (counts only)
  --snapshot FILE    record row counts, the ledger and content digests of pre-existing tables BEFORE the release
  --verify   FILE    after the release: ledger, pinned catalog delta, exact table/privilege/RLS/policy/constraint definitions, new tables empty, every pre-existing row unchanged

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
    from scripts.verify_production_release_n import CATALOG_SQL, expected_catalog
    from scripts.verify_production_release_rv import DIGEST_SQL
except ModuleNotFoundError:  # executed as a script from the repository root
    import verify_production_release_d_i as base  # type: ignore
    from verify_production_release_n import CATALOG_SQL, expected_catalog  # type: ignore
    from verify_production_release_rv import DIGEST_SQL  # type: ignore

ROOT = Path(__file__).resolve().parents[1]
VERSION = "20261204_w_support_and_learning_questions"
GRANTS = {"device_support_requests": {"SELECT", "INSERT", "UPDATE"}, "device_support_events": {"SELECT", "INSERT"}, "device_warranty_records": {"SELECT", "INSERT", "UPDATE"},
          "learning_help_questions": {"SELECT", "INSERT", "UPDATE"}, "learning_help_messages": {"SELECT", "INSERT"}}
TABLES = sorted(GRANTS)
IN_TABLES = ",".join(f"'{t}'" for t in TABLES)
# (table, fragment that must appear in some CHECK/UNIQUE constraint definition, description)
CONSTRAINTS = [
    ("device_support_requests", ("status", "WAITING_FOR_USER"), "status lifecycle OPEN/IN_PROGRESS/WAITING_FOR_USER/RESOLVED/CLOSED"),
    ("device_support_requests", ("category", "CALIBRATION"), "category vocabulary"),
    ("device_warranty_records", ("status", "NOT_COVERED"), "warranty status vocabulary (UNKNOWN is the default meaning of 'no row')"),
    ("device_warranty_records", ("verified_by_user_id", "UNKNOWN"), "a non-UNKNOWN warranty requires a verifier and a timestamp"),
    ("learning_help_questions", ("status", "ANSWERED"), "question status vocabulary"),
    ("learning_help_messages", ("author_role", "instructor"), "author role vocabulary"),
]


def preview(url: str) -> dict:
    return base.query(url, f"""SELECT json_build_object(
      'tables_already_present',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname = ANY(ARRAY[{IN_TABLES}]::text[])),
      'r_v_applied',(SELECT count(*) FROM public.vista_schema_migrations WHERE version IN ('20261203_r_device_provisioning','20261203_v_python_lab_jobs')),
      'runtime_role_present',EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime'),
      'devices',(SELECT count(*) FROM public.robot_devices),'classrooms',(SELECT count(*) FROM public.learning_classrooms))::text""")


def snapshot(url: str) -> dict:
    if int(base.query(url, base.RLS_BLOCKED_SQL) or 0):
        raise SystemExit("read-only role is subject to row level security on public tables (needs BYPASSRLS or ownership); counts would be wrong, refusing to snapshot")
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in base.COUNT_TABLES)
    return {"counts": base.query(url, f"SELECT json_build_object({parts})::text"),
            "ledger": base.query(url, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations"),
            "digests": base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in DIGEST_SQL.items()) + ")::text"), "preview": preview(url)}


def verify(url: str, pre: dict, root: Path | None = None) -> list[tuple[str, bool, str]]:
    root = Path(root) if root else ROOT
    manifest = json.loads((root / "database/migrations/manifest.json").read_text())
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"]["W"]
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
    check("ledger kept every earlier version and gained only W", set(pre["ledger"]) | {VERSION} == set(by_version), f"{len(pre['ledger'])} -> {len(by_version)}")

    cat = base.query(url, CATALOG_SQL)
    check("catalog counts equal the pinned expectation (+5 tables, +5 RLS, +5 policies; no trigger or function)", cat == expected_catalog(root, "W", by_version), f"found {json.dumps(cat, sort_keys=True)}")

    tables = {r["t"]: r for r in base.query(url, f"""SELECT COALESCE(json_agg(json_build_object('t',c.relname,'rls',c.relrowsecurity,'rows',(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text::int))::text, '[]')
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ({IN_TABLES})""")}
    check("exactly the five pinned tables exist", set(tables) == set(TABLES), f"found {sorted(tables)}")
    for t in TABLES:
        got = tables.get(t)
        check(f"{t}: RLS enabled and the table starts empty", bool(got) and got["rls"] is True and got["rows"] == 0, json.dumps(got) if got else "missing")

    privs = base.query(url, f"SELECT COALESCE(json_agg(json_build_object('t',table_name,'g',grantee,'p',privilege_type)),'[]'::json)::text FROM information_schema.table_privileges WHERE table_schema='public' AND table_name IN ({IN_TABLES})")
    for t in TABLES:
        runtime = {p["p"] for p in privs if p["t"] == t and p["g"] == "vista_app_runtime"}
        exposed = [p for p in privs if p["t"] == t and p["g"] in ("PUBLIC", "anon", "authenticated")]
        check(f"{t}: runtime role has exactly {sorted(GRANTS[t])}", runtime == GRANTS[t], f"found {sorted(runtime)}")
        check(f"{t}: nothing for PUBLIC/anon/authenticated", not exposed, f"found {exposed}")
    pols = base.query(url, f"SELECT COALESCE(json_agg(json_build_object('t',tablename,'n',policyname,'r',roles::text)),'[]'::json)::text FROM pg_policies WHERE schemaname='public' AND tablename IN ({IN_TABLES})")
    for t in TABLES:
        mine = [p for p in pols if p["t"] == t]
        check(f"{t}: exactly one backend policy for the runtime role", len(mine) == 1 and mine[0]["n"] == "vista_app_runtime_backend_access" and "vista_app_runtime" in mine[0]["r"], json.dumps(mine))

    cons = base.query(url, f"SELECT COALESCE(json_agg(json_build_object('t',conrelid::regclass::text,'d',pg_get_constraintdef(oid))),'[]'::json)::text FROM pg_constraint WHERE conrelid = ANY(ARRAY[{','.join(repr('public.' + t) for t in TABLES)}]::regclass[])")
    for table, fragments, what in CONSTRAINTS:
        ok = any(c["t"].endswith(table) and all(f in c["d"] for f in fragments) for c in cons)
        check(f"{table}: {what}", ok)

    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in DIGEST_SQL.items()) + ")::text")
    for key in DIGEST_SQL:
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
