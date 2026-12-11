#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope AB (School Admin AI Models: the school_ai_models registry and its two permissions).

Modes (every query runs in an explicit `BEGIN READ ONLY` transaction via the shared helper; nothing is ever written):

  --preview          counts only: what the migration will meet (bound into the release plan)
  --snapshot FILE    record counts and the ledger BEFORE the release
  --verify   FILE    after the release: ledger entry, pinned catalog delta, exact columns / indexes / foreign keys / checks / RLS / privileges of the new
                     table, that it starts empty and that no existing row count changed

The connection comes from DATABASE_URL (never printed). A loopback vista_test_* database may be used for rehearsals; anything else must be the
Production Supabase project. Applying the table turns nothing on and never enables any model execution (registering a model only stores metadata). The API checks the schema (readiness) before it serves AI Models.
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
VERSION = "20261210_ab_school_ai_models"
TABLE = "school_ai_models"
TS = "timestamp with time zone"
COLUMNS = {  # name -> (data_type, is_nullable)
    "id": ("uuid", "NO"), "organization_id": ("uuid", "NO"), "catalog_key": ("text", "NO"), "name": ("text", "NO"), "version": ("text", "NO"), "source": ("text", "NO"),
    "license": ("text", "NO"), "checksum_sha256": ("text", "NO"), "robot_type": ("text", "NO"), "runtime": ("text", "NO"), "status": ("text", "NO"), "active": ("boolean", "NO"),
    "validation": ("jsonb", "NO"), "registered_by": ("uuid", "NO"), "updated_by": ("uuid", "YES"), "created_at": (TS, "NO"), "updated_at": (TS, "NO"),
}
REFERENCES = ["organizations", "users", "users"]
PERMISSIONS = {"education.ai_model.manage": ["school_admin"], "education.ai_model.view": ["instructor", "school_admin"]}
PARENTS = ["organizations", "users", "roles", "permissions", "role_permissions"]


def preview(url: str) -> dict:
    """Counts only, no identifiers or content."""
    parents = " AND ".join(f"to_regclass('public.{t}') IS NOT NULL" for t in PARENTS)
    return base.query(url, f"""SELECT json_build_object(
      'table_already_present',(to_regclass('public.{TABLE}') IS NOT NULL),
      'referenced_tables_present',({parents}),
      'runtime_role_present',EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime'),
      'school_admin_role_present',EXISTS (SELECT 1 FROM public.roles WHERE code='school_admin' AND scope='organization'),
      'instructor_role_present',EXISTS (SELECT 1 FROM public.roles WHERE code='instructor' AND scope='organization'),
      'ai_model_permissions_already_present',(SELECT count(*) FROM public.permissions WHERE code LIKE 'education.ai_model.%'))::text""")


def snapshot(url: str) -> dict:
    if int(base.query(url, base.RLS_BLOCKED_SQL) or 0):
        raise SystemExit("read-only role is subject to row level security on public tables (needs BYPASSRLS or ownership); counts would be wrong, refusing to snapshot")
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in base.COUNT_TABLES)
    counts = base.query(url, f"SELECT json_build_object({parts})::text")
    ledger = base.query(url, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
    return {"counts": counts, "ledger": ledger, "preview": preview(url)}


def verify(url: str, pre: dict, root: Path | None = None) -> list[tuple[str, bool, str]]:
    root = Path(root) if root else ROOT
    manifest = json.loads((root / "database/migrations/manifest.json").read_text())
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"]["AB"]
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
    check("catalog counts equal the pinned post-release schema (+1 table, +1 RLS table, +1 backend policy)", cat == expected_catalog(root, "AB", by_version), f"found {json.dumps(cat, sort_keys=True)}")

    cols = {r["c"]: r for r in base.query(url, f"""SELECT COALESCE(json_agg(json_build_object('c',column_name,'t',data_type,'n',is_nullable)),'[]'::json)::text
        FROM information_schema.columns WHERE table_schema='public' AND table_name='{TABLE}'""")}
    check(f"{TABLE} has exactly the pinned columns", set(cols) == set(COLUMNS), f"found {sorted(cols)}")
    for name, (dtype, nullable) in COLUMNS.items():
        got = cols.get(name)
        check(f"column {TABLE}.{name}: {dtype}, nullable={nullable}", bool(got) and got["t"] == dtype and got["n"] == nullable, json.dumps(got) if got else "missing")

    idx = {r["n"]: r["d"] for r in base.query(url, f"""SELECT COALESCE(json_agg(json_build_object('n',indexname,'d',indexdef)),'[]'::json)::text FROM pg_indexes WHERE schemaname='public' AND tablename='{TABLE}'""")}
    unique = [d for d in idx.values() if "UNIQUE" in d and "(organization_id, catalog_key, version)" in d]
    check("UNIQUE (organization_id, catalog_key, version) and the organization lookup index exist", len(unique) == 1 and "ix_school_ai_models_org" in idx, json.dumps(sorted(idx)))

    fks = base.query(url, f"""SELECT COALESCE(json_agg(json_build_object('t',c.relname,'d',k.confdeltype::text) ORDER BY c.relname),'[]'::json)::text
        FROM pg_constraint k JOIN pg_class c ON c.oid=k.confrelid WHERE k.conrelid='public.{TABLE}'::regclass AND k.contype='f'""")
    check("foreign keys reference exactly the expected tables, none with ON DELETE action", [f["t"] for f in fks] == REFERENCES and all(f["d"] == "a" for f in fks), json.dumps(fks))
    checks = base.query(url, f"SELECT COALESCE(json_agg(pg_get_constraintdef(oid) ORDER BY conname),'[]'::json)::text FROM pg_constraint WHERE conrelid='public.{TABLE}'::regclass AND contype='c'")
    check("CHECKs: an active model must be READY, the status set and the SHA-256 shape are constrained",
          all(s in str(checks) for s in ("NOT active", "READY", "REGISTERED", "VALIDATING", "FAILED", "DISABLED", "[0-9a-f]{64}")), str(checks)[:240])

    sec = base.query(url, f"""SELECT json_build_object('rls',(SELECT relrowsecurity FROM pg_class WHERE oid='public.{TABLE}'::regclass),
      'public_or_exposed',(SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='{TABLE}' AND grantee IN ('PUBLIC','anon','authenticated')),
      'runtime',(SELECT COALESCE(json_agg(privilege_type ORDER BY privilege_type),'[]'::json) FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='{TABLE}' AND grantee='vista_app_runtime'),
      'policy',(SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='{TABLE}'),
      'backend_policy',(SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='{TABLE}' AND policyname='vista_app_runtime_backend_access'))::text""")
    check("RLS enabled and nothing granted to PUBLIC/anon/authenticated", sec["rls"] is True and sec["public_or_exposed"] == 0, json.dumps(sec))
    check("runtime role has exactly SELECT, INSERT, UPDATE (no DELETE) and the single backend policy", sec["runtime"] == ["INSERT", "SELECT", "UPDATE"] and sec["policy"] == sec["backend_policy"] == 1, json.dumps(sec))

    held = {r["p"]: r["r"] for r in base.query(url, """SELECT COALESCE(json_agg(json_build_object('p',p.code,'r',(SELECT COALESCE(json_agg(r.code ORDER BY r.code),'[]'::json)
        FROM public.role_permissions rp JOIN public.roles r ON r.id=rp.role_id WHERE rp.permission_id=p.id))),'[]'::json)::text
        FROM public.permissions p WHERE p.code LIKE 'education.ai_model.%'""")}
    check("exactly the two AI model permissions exist and only school_admin (manage) and school_admin + instructor (view) hold them; students and any other role hold none", held == PERMISSIONS, json.dumps(held, sort_keys=True))

    rows = base.query(url, f"SELECT count(*)::text FROM public.{TABLE}")
    check(f"{TABLE} starts empty", int(rows) == 0, f"rows={rows}")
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
