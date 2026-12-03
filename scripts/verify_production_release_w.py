#!/usr/bin/env python3
"""LIBRARY of the combined release scope R-W (see verify_production_release_rw.py, the registered verifier). Read-only preview/snapshot and the structural checks for W (device technical support + Student 'Ask instructor').

Migration W adds five tables and nothing else: device_support_requests, device_support_events (append-only), device_warranty_records,
learning_help_questions, learning_help_messages (append-only). Each has RLS enabled and exactly one backend policy for vista_app_runtime.
No existing table, column, policy, trigger, function or permission changes and no row is rewritten. A device without a device_warranty_records row is UNKNOWN.

  --preview          aggregate counts of what the release will meet (counts only)
  --snapshot FILE    record row counts, the ledger and content digests of pre-existing tables BEFORE the release
  --verify   FILE    after the release: ledger, pinned catalog delta, exact table/privilege/RLS/policy/constraint definitions, new tables empty, every pre-existing row unchanged

The connection comes from DATABASE_URL (never printed). Every query runs in an explicit BEGIN READ ONLY transaction via the shared helper.
"""
from __future__ import annotations

import json
from pathlib import Path

try:
    from scripts import verify_production_release_d_i as base
    from scripts.verify_production_release_rv import DIGEST_SQL
except ModuleNotFoundError:  # executed as a script from the repository root
    import verify_production_release_d_i as base  # type: ignore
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


def structure(url: str, check) -> None:
    """Structural checks (tables, RLS, grants, policies, constraints) shared by this scope verifier and the combined R-W verifier."""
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
