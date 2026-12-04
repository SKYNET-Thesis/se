#!/usr/bin/env python3
"""Read-only preview and pre/post-flight checks for release scope Y (course versioning + course description edits).

Scope Y applies two migrations in order: 20261205_y_course_versions (version columns, lock backfill, copy/remap functions, guard triggers, per-course question code
uniqueness) and 20261205_z_course_description_edits. It is additive: no table is created or dropped, no pre-existing row is deleted, and the only data written is the
deterministic `curriculum_locked` / `classroom_authored` backfill.

  --preview          counts only (no identifiers): courses, how many the backfill will lock, assignments it will flag, duplicate (course_id, code) questions (must be 0)
  --snapshot FILE    row counts, ledger and content digests (ignoring the new columns) BEFORE the release
  --verify   FILE    after the release: ledger, pinned catalog, new columns/constraints/index, the two functions (exact signature, SECURITY INVOKER, pinned search_path,
                     EXECUTE only for the owner and vista_app_runtime), the guard triggers, the old question constraints gone, no PUBLIC/anon/authenticated table
                     privilege change, every pre-existing row unchanged, the backfill equals its definition and every course is still version 1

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
    from scripts import verify_production_release_km as km
    from scripts.verify_production_release_n import CATALOG_SQL, expected_catalog
except ModuleNotFoundError:  # executed as a script from the repository root
    import verify_production_release_d_i as base  # type: ignore
    import verify_production_release_km as km  # type: ignore
    from verify_production_release_n import CATALOG_SQL, expected_catalog  # type: ignore

ROOT = Path(__file__).resolve().parents[1]
VERSIONS = ["20261205_y_course_versions", "20261205_z_course_description_edits"]
SCOPE = "Y"
COURSE_COLUMNS = {"version_root_id": ("uuid", "YES", None), "version_number": ("integer", "NO", "1"), "curriculum_locked": ("boolean", "NO", "false")}
NEW_COLUMNS = {"learning_courses": ["version_root_id", "version_number", "curriculum_locked"], "learning_media_assets": ["source_asset_id"], "learning_assignments": ["classroom_authored"]}
TABLES = ("learning_courses", "learning_lessons", "learning_questions", "learning_enrollments", "learning_course_offerings", "learning_assignments", "learning_media_assets")
LOCK_DEFINITION = ("c.status IN ('published','archived') AND (EXISTS (SELECT 1 FROM public.learning_course_offerings o WHERE o.course_id=c.id)"
                   " OR EXISTS (SELECT 1 FROM public.learning_enrollments e WHERE e.course_id=c.id))")
ASSIGNMENT_DEFINITION = ("EXISTS (SELECT 1 FROM public.learning_classroom_assignments ca WHERE ca.assignment_id=a.id) AND NOT EXISTS (SELECT 1 FROM public.learning_activities act"
                         " WHERE act.content_ref->>'kind'='assignment' AND act.content_ref->>'id'=a.id::text)")


def _strip(table: str) -> str:
    cols = NEW_COLUMNS.get(table, [])
    return "".join(f" - '{c}'" for c in cols)


def _digest_sql(table: str) -> str:
    return f"SELECT md5(COALESCE(string_agg((to_jsonb(t){_strip(table)})::text, '|' ORDER BY t.id::text), '')) FROM public.{table} t"


DIGEST_SQL = {table: _digest_sql(table) for table in TABLES}


def preview(url: str, query=base.query) -> dict:
    """Counts only. Identical for the read-only and the privileged role (it is bound into the plan hash)."""
    return {
        "courses": query(url, "SELECT (SELECT count(*) FROM public.learning_courses)::text"),
        "courses_the_backfill_will_lock": query(url, f"SELECT (SELECT count(*) FROM public.learning_courses c WHERE {LOCK_DEFINITION})::text"),
        "assignments_the_backfill_will_flag_classroom_authored": query(url, f"SELECT (SELECT count(*) FROM public.learning_assignments a WHERE {ASSIGNMENT_DEFINITION})::text"),
        "duplicate_question_codes_per_course": query(url, "SELECT (SELECT count(*) FROM (SELECT 1 FROM public.learning_questions GROUP BY course_id, code HAVING count(*) > 1) d)::text"),
        "new_columns_already_present": query(url, "SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND ((table_name='learning_courses' AND column_name IN ('version_root_id','version_number','curriculum_locked')) OR (table_name='learning_media_assets' AND column_name='source_asset_id') OR (table_name='learning_assignments' AND column_name='classroom_authored')))::text"),
        "functions_already_present": query(url, "SELECT (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('copy_course_curriculum','remap_course_content','guard_course_curriculum','guard_course_version_metadata'))::text"),
        "runtime_role_present": query(url, "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime')::text"),
    }


def snapshot(url: str) -> dict:
    if int(base.query(url, base.RLS_BLOCKED_SQL) or 0):
        raise SystemExit("read-only role is subject to row level security on public tables (needs BYPASSRLS or ownership); counts would be wrong, refusing to snapshot")
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in sorted(set(base.COUNT_TABLES) | set(TABLES)))
    counts = base.query(url, f"SELECT json_build_object({parts})::text")
    ledger = base.query(url, "SELECT COALESCE(json_agg(version ORDER BY version),'[]'::json)::text FROM public.vista_schema_migrations")
    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in DIGEST_SQL.items()) + ")::text")
    pre = preview(url)
    return {"counts": counts, "ledger": ledger, "digests": digests, "preview": pre,
            "table_privileges": base.query(url, _PRIVILEGE_SQL)}


_PRIVILEGE_SQL = ("SELECT COALESCE(json_agg(x ORDER BY x),'[]'::json)::text FROM (SELECT c.relname || ':' || COALESCE(r.rolname,'PUBLIC') || ':' || a.privilege_type AS x "
                  "FROM pg_class c, LATERAL aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' "
                  "AND (a.grantee=0 OR r.rolname IN ('anon','authenticated','vista_app_runtime'))) s")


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
    check("ledger kept every earlier version and gained only the two Y migrations", set(pre["ledger"]) | set(VERSIONS) == set(by_version), f"{len(pre['ledger'])} -> {len(by_version)}")

    cat = base.query(url, CATALOG_SQL)
    check("catalog counts equal the pinned post-release schema (+15 triggers, +4 functions, no table/policy change)", cat == expected_catalog(root, SCOPE, by_version), f"found {json.dumps(cat, sort_keys=True)}")

    cols = base.query(url, "SELECT COALESCE(json_agg(json_build_object('t',table_name,'c',column_name,'ty',data_type,'n',is_nullable,'d',column_default)),'[]'::json)::text FROM information_schema.columns WHERE table_schema='public' AND ((table_name='learning_courses' AND column_name IN ('version_root_id','version_number','curriculum_locked')) OR (table_name='learning_media_assets' AND column_name='source_asset_id') OR (table_name='learning_assignments' AND column_name='classroom_authored'))")
    got = {(r["t"], r["c"]): (r["ty"], r["n"], r["d"]) for r in cols}
    expected_cols = {("learning_courses", k): v for k, v in COURSE_COLUMNS.items()}
    expected_cols[("learning_media_assets", "source_asset_id")] = ("uuid", "YES", None)
    expected_cols[("learning_assignments", "classroom_authored")] = ("boolean", "NO", "false")
    check("the five new columns exist with the pinned type, nullability and default", got == expected_cols, json.dumps(sorted(map(str, got.items()))))

    cons = base.query(url, "SELECT COALESCE(json_agg(conname ORDER BY conname),'[]'::json)::text FROM pg_constraint WHERE conrelid IN ('public.learning_courses'::regclass,'public.learning_questions'::regclass) AND conname IN ('learning_courses_version_shape','learning_courses_version_key','learning_questions_course_id_code_key','learning_questions_organization_id_code_key')")
    check("version shape/key and per-course question code constraints exist; the old (organization_id, code) constraint is gone",
          cons == ["learning_courses_version_key", "learning_courses_version_shape", "learning_questions_course_id_code_key"], json.dumps(cons))
    idx = base.query(url, "SELECT COALESCE(json_agg(indexname ORDER BY indexname),'[]'::json)::text FROM pg_indexes WHERE schemaname='public' AND indexname IN ('learning_courses_version_series_idx','learning_questions_global_course_code_key')")
    check("version series index present; the superseded global-question partial unique index is gone (UNIQUE (course_id, code) replaces it)", idx == ["learning_courses_version_series_idx"], json.dumps(idx))

    fn = base.query(url, f"""SELECT COALESCE(json_agg(json_build_object('sig',{km._FUNCTION_SIGNATURE_SQL},'definer',p.prosecdef,'path',COALESCE(array_to_string(p.proconfig, ','),''),
        'acl',(SELECT COALESCE(json_agg(COALESCE(r.rolname,'PUBLIC') || ':' || a.privilege_type ORDER BY 1),'[]'::json) FROM aclexplode(p.proacl) a LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE a.grantee <> p.proowner)) ORDER BY p.proname),'[]'::json)::text
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('copy_course_curriculum','remap_course_content','guard_course_curriculum','guard_course_version_metadata')""")
    by_sig = {r["sig"]: r for r in fn}
    check("the four functions exist", set(by_sig) == {*km.ALLOWED_RUNTIME_FUNCTIONS, "guard_course_curriculum()", "guard_course_version_metadata()"}, json.dumps(sorted(by_sig)))
    for sig in km.ALLOWED_RUNTIME_FUNCTIONS:
        r = by_sig.get(sig)
        check(f"{sig}: SECURITY INVOKER, pinned search_path, EXECUTE only for the owner and vista_app_runtime",
              bool(r) and not r["definer"] and "search_path=" in r["path"] and r["acl"] == ["vista_app_runtime:EXECUTE"], json.dumps(r))
    for sig in ("guard_course_curriculum()", "guard_course_version_metadata()"):
        r = by_sig.get(sig)
        check(f"{sig}: no EXECUTE for anyone but the owner", bool(r) and r["acl"] == [], json.dumps(r))
    trig = base.query(url, "SELECT (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('guard_course_curriculum','guard_course_version_metadata'))::text")
    check("guard triggers installed (14 curriculum + 1 metadata)", int(trig) == 15, f"{trig}")

    privs = base.query(url, _PRIVILEGE_SQL)
    check("table privileges for PUBLIC/anon/authenticated/vista_app_runtime are exactly what they were before the release", privs == pre["table_privileges"], f"{len(pre['table_privileges'])} -> {len(privs)}")

    state = base.query(url, f"""SELECT json_build_object(
      'not_v1',(SELECT count(*) FROM public.learning_courses WHERE version_number <> 1 OR version_root_id IS NOT NULL),
      'lock_mismatch',(SELECT count(*) FROM public.learning_courses c WHERE c.curriculum_locked IS DISTINCT FROM (SELECT ({LOCK_DEFINITION}))),
      'flag_mismatch',(SELECT count(*) FROM public.learning_assignments a WHERE a.classroom_authored IS DISTINCT FROM (SELECT ({ASSIGNMENT_DEFINITION}))),
      'locked',(SELECT count(*) FROM public.learning_courses WHERE curriculum_locked))::text""")
    check("every existing course is version 1 with no version root", state["not_v1"] == 0, f"{state['not_v1']} violations")
    check("curriculum_locked equals its definition on every course", state["lock_mismatch"] == 0, f"{state['lock_mismatch']} mismatches")
    check("classroom_authored equals its definition on every assignment", state["flag_mismatch"] == 0, f"{state['flag_mismatch']} mismatches")
    check("the lock backfill locked exactly the number the preview announced", str(state["locked"]) == str(pre["preview"]["courses_the_backfill_will_lock"]), f"{pre['preview']['courses_the_backfill_will_lock']} -> {state['locked']}")

    digests = base.query(url, "SELECT json_build_object(" + ",".join(f"'{k}',({sql})" for k, sql in DIGEST_SQL.items()) + ")::text")
    for key in DIGEST_SQL:
        check(f"content of every pre-existing row unchanged (ignoring the new columns): {key}", digests[key] == pre["digests"][key])
    parts = ",".join(f"'{t}',(SELECT count(*) FROM public.{t})" for t in sorted(set(base.COUNT_TABLES) | set(TABLES)))
    now = base.query(url, f"SELECT json_build_object({parts})::text")
    for table in sorted(pre["counts"]):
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
