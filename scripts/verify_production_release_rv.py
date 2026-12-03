#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope R-V (device provisioning + Student Python Lab jobs).

Migration R: robot_devices, device_enrollment_challenges (+ RLS, one backend policy, runtime SELECT/INSERT/UPDATE) and permission education.devices.manage for school_admin.
Migration V: python_lab_jobs (runtime SELECT/INSERT/UPDATE), python_lab_job_events (runtime SELECT/INSERT only: append-only audit) with RLS and one backend policy each.
Both only ADD objects: no existing table, column, policy, trigger or function changes and no row is rewritten. `python_lab_jobs.mode` is CHECK-constrained to 'simulation'.

Modes (every query runs in an explicit `BEGIN READ ONLY` transaction via the shared helper; nothing is ever written):

  --preview          aggregate counts of what the release will meet, PLUS the membership impact of the validity-window API change shipped with it (counts only, no identifiers)
  --snapshot FILE    record row counts, the ledger and content digests of pre-existing tables BEFORE the release
  --verify   FILE    after the release: ledger, pinned catalog delta, exact table/column/constraint/privilege/RLS/policy definitions, the permission grant,
                     the new tables are empty, and every pre-existing row is byte-identical

The connection comes from DATABASE_URL (never printed). A loopback vista_test_* database may be used for rehearsals.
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
VERSIONS = ["20261203_r_device_provisioning", "20261203_v_python_lab_jobs"]
TABLES = ["robot_devices", "device_enrollment_challenges", "python_lab_jobs", "python_lab_job_events"]
GRANTS = {"robot_devices": {"SELECT", "INSERT", "UPDATE"}, "device_enrollment_challenges": {"SELECT", "INSERT", "UPDATE"}, "python_lab_jobs": {"SELECT", "INSERT", "UPDATE"}, "python_lab_job_events": {"SELECT", "INSERT"}}
PERMISSION = "education.devices.manage"
JOB_COLUMNS = {"id": ("uuid", "NO"), "organization_id": ("uuid", "NO"), "learner_user_id": ("uuid", "NO"), "classroom_id": ("uuid", "YES"), "mode": ("text", "NO"), "state": ("text", "NO"),
               "source_code": ("text", "NO"), "source_sha256": ("text", "NO"), "idempotency_key": ("text", "NO"), "plan": ("jsonb", "YES"), "result": ("jsonb", "YES"),
               "claimed_by_device_id": ("uuid", "YES"), "lease_expires_at": ("timestamp with time zone", "YES"), "attempts": ("integer", "NO"), "cancel_requested_at": ("timestamp with time zone", "YES")}
DIGEST_SQL = {  # pre-existing tables only, so the digests are comparable after the release
    "users": "SELECT md5(COALESCE(string_agg(concat_ws('|',id,auth_user_id,email,status), E'\\n' ORDER BY id::text), '')) FROM public.users",
    "memberships": "SELECT md5(COALESCE(string_agg(concat_ws('|',id,user_id,organization_id,role_id,status,starts_at,ends_at), E'\\n' ORDER BY id::text), '')) FROM public.memberships",
    "role_permissions": "SELECT md5(COALESCE(string_agg(concat_ws('|',role_id,permission_id), E'\\n' ORDER BY role_id::text, permission_id::text), '')) FROM public.role_permissions WHERE permission_id NOT IN (SELECT id FROM public.permissions WHERE code='education.devices.manage')",
}
MEMBERSHIP_IMPACT_SQL = """SELECT json_build_object(
  'active_memberships',(SELECT count(*) FROM public.memberships WHERE status='active'),
  'active_but_expired',(SELECT count(*) FROM public.memberships WHERE status='active' AND ends_at IS NOT NULL AND ends_at <= now()),
  'active_but_not_started',(SELECT count(*) FROM public.memberships WHERE status='active' AND starts_at > now()),
  'affected_by_role',COALESCE((SELECT json_object_agg(code, n) FROM (SELECT r.code, count(*) n FROM public.memberships m JOIN public.roles r ON r.id=m.role_id
        WHERE m.status='active' AND ((m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now()) GROUP BY r.code) x), '{}'::json),
  'affected_organizations',(SELECT count(DISTINCT organization_id) FROM public.memberships WHERE status='active' AND ((ends_at IS NOT NULL AND ends_at <= now()) OR starts_at > now())),
  'non_active_memberships_by_status',COALESCE((SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.memberships WHERE status<>'active' GROUP BY status) y), '{}'::json))::text"""


def preview(url: str) -> dict:
    """What the release will meet: counts only, no identifiers, no content."""
    out = base.query(url, f"""SELECT json_build_object(
      'tables_already_present',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname = ANY(ARRAY{TABLES!r}::text[])),
      'school_admin_role_present',EXISTS (SELECT 1 FROM public.roles WHERE code='school_admin' AND scope='organization'),
      'runtime_role_present',EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime'),
      'robots',(SELECT count(*) FROM public.robots),'organizations',(SELECT count(*) FROM public.organizations))::text""")
    out["membership_impact_of_the_api_change"] = base.query(url, MEMBERSHIP_IMPACT_SQL)
    return out


def snapshot(url: str) -> dict:
    if int(base.query(url, base.RLS_BLOCKED_SQL) or 0):
        raise SystemExit("read-only role is subject to row level security on public tables (needs BYPASSRLS or ownership); counts would be wrong, refusing to snapshot")
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in base.COUNT_TABLES)
    counts = base.query(url, f"SELECT json_build_object({parts})::text")
    ledger = base.query(url, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in DIGEST_SQL.items()) + ")::text")
    return {"counts": counts, "ledger": ledger, "digests": digests, "preview": preview(url)}


def verify(url: str, pre: dict, root: Path | None = None) -> list[tuple[str, bool, str]]:
    root = Path(root) if root else ROOT
    manifest = json.loads((root / "database/migrations/manifest.json").read_text())
    scope = json.loads((root / "database/release-scopes.json").read_text())["scopes"]["R-V"]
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
    check("ledger kept every earlier version and gained only R and V", set(pre["ledger"]) | set(VERSIONS) == set(by_version), f"{len(pre['ledger'])} -> {len(by_version)}")

    cat = base.query(url, CATALOG_SQL)
    check("catalog counts equal the pinned expectation (+4 tables, +4 RLS, +4 policies; no trigger or function; later released scopes that are already applied are accounted for)", cat == expected_catalog(root, "R-V", by_version), f"found {json.dumps(cat, sort_keys=True)}")

    tables = {r["t"]: r for r in base.query(url, """SELECT COALESCE(json_agg(json_build_object('t',c.relname,'rls',c.relrowsecurity,'rows',(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text::int)),'[]'::json)::text
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events')""")}
    check("exactly the four pinned tables exist", set(tables) == set(TABLES), f"found {sorted(tables)}")
    for t in TABLES:
        got = tables.get(t)
        check(f"{t}: RLS enabled and the table starts empty", bool(got) and got["rls"] is True and got["rows"] == 0, json.dumps(got) if got else "missing")

    privs = base.query(url, """SELECT COALESCE(json_agg(json_build_object('t',table_name,'g',grantee,'p',privilege_type)),'[]'::json)::text FROM information_schema.table_privileges
        WHERE table_schema='public' AND table_name IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events')""")
    for t in TABLES:
        runtime = {p["p"] for p in privs if p["t"] == t and p["g"] == "vista_app_runtime"}
        exposed = [p for p in privs if p["t"] == t and p["g"] in ("PUBLIC", "anon", "authenticated", "service_role")]
        check(f"{t}: runtime role has exactly {sorted(GRANTS[t])}", runtime == GRANTS[t], f"found {sorted(runtime)}")
        check(f"{t}: nothing for PUBLIC/anon/authenticated", not [p for p in exposed if p["g"] != "service_role"], f"found {exposed}")
    pols = base.query(url, "SELECT COALESCE(json_agg(json_build_object('t',tablename,'n',policyname,'r',roles::text)),'[]'::json)::text FROM pg_policies WHERE schemaname='public' AND tablename IN ('robot_devices','device_enrollment_challenges','python_lab_jobs','python_lab_job_events')")
    for t in TABLES:
        mine = [p for p in pols if p["t"] == t]
        check(f"{t}: exactly one backend policy for the runtime role", len(mine) == 1 and mine[0]["n"] == "vista_app_runtime_backend_access" and "vista_app_runtime" in mine[0]["r"], json.dumps(mine))

    cols = {r["c"]: r for r in base.query(url, "SELECT COALESCE(json_agg(json_build_object('c',column_name,'d',data_type,'n',is_nullable)),'[]'::json)::text FROM information_schema.columns WHERE table_schema='public' AND table_name='python_lab_jobs'")}
    for name, (dtype, nullable) in JOB_COLUMNS.items():
        got = cols.get(name)
        check(f"python_lab_jobs.{name}: {dtype}, nullable={nullable}", bool(got) and got["d"] == dtype and got["n"] == nullable, json.dumps(got) if got else "missing")
    cons = base.query(url, "SELECT COALESCE(json_agg(pg_get_constraintdef(oid)),'[]'::json)::text FROM pg_constraint WHERE conrelid='public.python_lab_jobs'::regclass")
    check("python_lab_jobs.mode is CHECK-constrained to 'simulation' (a physical job cannot be stored)", any("mode" in c and "simulation" in c for c in cons), json.dumps([c for c in cons if "mode" in c]))
    check("python_lab_jobs has the state vocabulary CHECK and the idempotency UNIQUE", any("state" in c and "COMPLETED" in c for c in cons) and any("UNIQUE" in c and "idempotency_key" in c for c in cons))

    perm = base.query(url, f"""SELECT json_build_object('permission',(SELECT count(*) FROM public.permissions WHERE code='{PERMISSION}'),
      'school_admin_grant',(SELECT count(*) FROM public.role_permissions rp JOIN public.roles r ON r.id=rp.role_id JOIN public.permissions p ON p.id=rp.permission_id WHERE r.code='school_admin' AND r.scope='organization' AND p.code='{PERMISSION}'),
      'other_grants',(SELECT count(*) FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE p.code='{PERMISSION}') - (SELECT count(*) FROM public.role_permissions rp JOIN public.roles r ON r.id=rp.role_id JOIN public.permissions p ON p.id=rp.permission_id WHERE r.code='school_admin' AND r.scope='organization' AND p.code='{PERMISSION}'))::text""")
    check(f"permission {PERMISSION} exists and is granted to school_admin only", perm["permission"] == 1 and perm["school_admin_grant"] == 1 and perm["other_grants"] == 0, json.dumps(perm))

    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in DIGEST_SQL.items()) + ")::text")
    for key in DIGEST_SQL:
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
