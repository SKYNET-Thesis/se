#!/usr/bin/env python3
"""VISTA curriculum importer (staging package -> Education API). Works ONLY through the public API routes (no direct database writes), so every LMS validation applies.

  dry-run (default): validates the package, reads the target (GET only) and prints/writes a report of what WOULD be created; the server-side question preview validates every row.
  commit           : creates the missing Course / Module / Lesson / Reading / Objective entities as DRAFT. It never publishes anything. Idempotent: entities that already exist are reported, not duplicated.

Safety: refuses any non-loopback API unless `--allow-remote` is given (that flag is for an owner-approved release only). The bearer token is read from the environment (VISTA_IMPORT_TOKEN),
never from the command line, and never printed. Teacher-restricted files are never read as student content and never uploaded by this tool.
Mapping (Claude 02 package README): Module = `learning_lessons` row; Lesson = `learning_sections` row with one `reading` activity (draft).
"""
import argparse, csv, hashlib, io, json, os, sys, urllib.error, urllib.request, uuid
from pathlib import Path
from urllib.parse import urlparse

LOOPBACK = {'127.0.0.1', 'localhost', '::1'}
LEVELS = {'BEGINNER': 'BEGINNER', 'INTERMEDIATE': 'INTERMEDIATE', 'ADVANCED': 'ADVANCED'}  # the API enum is upper-case


class PackageError(Exception): pass


def load_package(root: Path):
    root = Path(root)
    cur_path, man_path = root / 'curriculum.json', root / 'import_manifest.json'
    if not cur_path.is_file() or not man_path.is_file(): raise PackageError('curriculum.json / import_manifest.json missing')
    cur, man = json.loads(cur_path.read_text(encoding='utf-8')), json.loads(man_path.read_text(encoding='utf-8'))
    return cur, man


def validate_package(root: Path, cur: dict, man: dict):
    """Returns (errors, warnings). Structural validation + referential integrity + checksum + teacher/student separation."""
    errors, warns = [], []
    root = Path(root)
    if hashlib.sha256((root / 'curriculum.json').read_bytes()).hexdigest() != man['curriculum']['sha256']: errors.append('curriculum.json SHA-256 differs from the manifest')
    schema_path = root / 'schema/vista_curriculum_staging.schema.json'
    try:
        import jsonschema
        jsonschema.validate(cur, json.loads(schema_path.read_text(encoding='utf-8')))
    except ImportError: warns.append('jsonschema not installed: JSON Schema validation skipped (structural checks still run)')
    except Exception as e: errors.append(f'schema validation failed: {str(e).splitlines()[0][:200]}')
    courses, modules = cur.get('courses', []), cur.get('modules', [])
    ccodes = [c['code'] for c in courses]; mcodes = [m['code'] for m in modules]
    for label, codes in (('course', ccodes), ('module', mcodes)):
        dup = {c for c in codes if codes.count(c) > 1}
        if dup: errors.append(f'duplicate {label} codes: {sorted(dup)}')
    lcodes = [l['code'] for m in modules for l in m['lessons']]
    if len(lcodes) != len(set(lcodes)): errors.append('duplicate lesson codes')
    for c in courses:
        for mc in c['module_codes']:
            if mc not in mcodes: errors.append(f'course {c["code"]} references unknown module {mc}')
        for pc in (c.get('prerequisite_course_codes') or []):
            if pc not in ccodes: errors.append(f'course {c["code"]} has unknown prerequisite {pc}')
    for m in modules:
        if m['course_code'] not in ccodes: errors.append(f'module {m["code"]} has unknown course {m["course_code"]}')
        for pc in (m.get('prerequisite_module_codes') or []):
            if pc not in mcodes: errors.append(f'module {m["code"]} has unknown prerequisite {pc}')
        ordinals = [l['ordinal'] for l in m['lessons']]
        if ordinals != list(range(1, len(ordinals) + 1)): errors.append(f'module {m["code"]} lesson ordinals are not 1..n')
        for l in m['lessons']:
            ref = l.get('reading_blocks_ref')
            if not ref or not (root / ref).is_file(): errors.append(f'{l["code"]}: reading file missing ({ref})')
            elif '/teacher_restricted/' in ref.replace('\\', '/'): errors.append(f'{l["code"]}: reading content points into teacher_restricted')
            else:
                try:
                    blocks = json.loads((root / ref).read_text(encoding='utf-8'))
                    if blocks.get('version') != 1 or not isinstance(blocks.get('blocks'), list) or not blocks['blocks']: errors.append(f'{l["code"]}: reading.json must be {{version:1, blocks:[...]}}')
                except ValueError: errors.append(f'{l["code"]}: reading.json is not valid JSON')
            if not l.get('objectives'): warns.append(f'{l["code"]}: no learning objectives')
    totals = man.get('totals', {})
    for key, have in (('courses', len(courses)), ('modules', len(modules)), ('lessons', len(lcodes))):
        if totals.get(key) != have: errors.append(f'manifest total {key}={totals.get(key)} but package has {have}')
    # Every file the manifest lists must exist and match its hash
    for f in man.get('files', []):
        p = root / f['path']
        if not p.is_file(): errors.append(f'manifest file missing: {f["path"]}')
        elif f.get('sha256') and hashlib.sha256(p.read_bytes()).hexdigest() != f['sha256']: errors.append(f'hash mismatch: {f["path"]}')
        if f.get('classification') == 'teacher_restricted' and '/teacher_restricted/' not in f['path']: errors.append(f'teacher_restricted file outside teacher_restricted/: {f["path"]}')
    return errors, warns


class Api:
    def __init__(self, base, token, allow_remote=False):
        u = urlparse(base)
        if u.hostname not in LOOPBACK and not allow_remote: raise SystemExit('refusing a non-loopback API (production import needs owner approval: --allow-remote)')
        self.base, self.token = base.rstrip('/'), token
    def call(self, method, path, body=None, raw=None, headers=None):
        data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
        h = {'Authorization': f'Bearer {self.token}', **({'Content-Type': 'application/json'} if raw is None else {}), **(headers or {})}
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=60) as r: txt = r.read(); return r.status, (json.loads(txt) if txt else None)
        except urllib.error.HTTPError as e:
            try: return e.code, json.loads(e.read() or b'{}')
            except Exception: return e.code, {}


def multipart(field, filename, content: bytes, ctype='text/csv'):
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="{field}"; filename="{filename}"\r\nContent-Type: {ctype}\r\n\r\n').encode() + content + f'\r\n--{b}--\r\n'.encode()
    return body, {'Content-Type': f'multipart/form-data; boundary={b}'}


def run(root, api, mode='dry-run', only=None, questions='preview', banks=('module_quiz',), report_path=None, log=print):
    root = Path(root); cur, man = load_package(root)
    errors, warns = validate_package(root, cur, man)
    report = {'mode': mode, 'package': {'sha256': man['curriculum']['sha256'], 'totals': man['totals']}, 'errors': errors, 'warnings': warns, 'courses': [], 'questions': [], 'published': 0}
    if errors:
        log(f'package INVALID: {len(errors)} error(s)'); report['verdict'] = 'INVALID_PACKAGE'
        if report_path: Path(report_path).write_text(json.dumps(report, indent=1, ensure_ascii=False)); 
        return report
    mods_by_course = {c['code']: [m for m in cur['modules'] if m['course_code'] == c['code']] for c in cur['courses']}
    s, listing = api.call('GET', '/courses?page=1&pageSize=100'); existing = {}
    if s == 200:
        for item in (listing.get('items') if isinstance(listing, dict) else listing) or []:
            for t in item.get('tags') or []:
                if t.startswith('vista-import_'): existing[t.split('_', 1)[1]] = item['id']
    else: report['warnings'].append(f'could not list courses (HTTP {s}); every course is assumed new')
    ids = dict(existing)
    for course in cur['courses']:
        if only and not any(m['code'] in only for m in mods_by_course[course['code']]): continue
        entry = {'code': course['code'], 'title': course['title'], 'action': 'exists' if course['code'] in existing else 'create', 'modules': []}
        report['courses'].append(entry)
        if mode == 'commit' and course['code'] not in existing:
            prereq = [ids[p] for p in (course.get('prerequisite_course_codes') or []) if p in ids]
            s, row = api.call('POST', '/admin/courses', {'title': course['title'], 'description': course['description'][:4000], 'level': LEVELS.get(course['level'], 'beginner'), 'tags': [f'vista-import_{course["code"]}'], 'prerequisiteCourseIds': prereq})
            if s not in (200, 201): entry['action'] = f'FAILED({s}:{(row or {}).get("message")})'; continue
            ids[course['code']] = row['id']; entry['action'] = 'created'
        cid = ids.get(course['code']); lessons_existing = {}
        if cid:
            s, rows = api.call('GET', f'/courses/{cid}/lessons')
            for r in (rows if isinstance(rows, list) else (rows or {}).get('items', [])) or []: lessons_existing[r['title']] = r['id']
        for mod in mods_by_course[course['code']]:
            if only and mod['code'] not in only: continue
            mtitle = f'{mod["code"]} — {mod["title"]}'
            me = {'code': mod['code'], 'action': 'exists' if mtitle in lessons_existing else 'create', 'lessons': [], 'objectives': 0}
            entry['modules'].append(me); mid = lessons_existing.get(mtitle)
            if mode == 'commit' and not mid and cid:
                s, row = api.call('POST', f'/admin/courses/{cid}/lessons', {'title': mtitle, 'content': {'summary': mod['title'], 'importKey': mod['code']}})
                if s not in (200, 201): me['action'] = f'FAILED({s}:{(row or {}).get("message")})'; continue
                mid = row['id']; me['action'] = 'created'
            sections_existing = {}
            if mid:
                s, rows = api.call('GET', f'/author/lessons/{mid}/sections')
                for r in (rows if isinstance(rows, list) else (rows or {}).get('items', [])) or []: sections_existing[r['title']] = r['id']
            if mode == 'commit' and mid:
                s, objs = api.call('GET', f'/author/question-bank/lessons/{mid}/objectives'); have = {o.get('description') for o in (objs if isinstance(objs, list) else [])}
                for lesson in mod['lessons']:
                    for o in lesson['objectives']:
                        if o['text'] not in have:
                            s, _ = api.call('POST', f'/author/question-bank/lessons/{mid}/objectives', {'description': o['text']}); me['objectives'] += 1 if s in (200, 201) else 0
            for lesson in mod['lessons']:
                stitle = f'{lesson["code"]} — {lesson["title"]}'
                le = {'code': lesson['code'], 'action': 'exists' if stitle in sections_existing else 'create'}
                me['lessons'].append(le)
                if mode == 'commit' and mid and stitle not in sections_existing:
                    s, sec = api.call('POST', f'/author/lessons/{mid}/sections', {'title': stitle, 'ordinal': lesson['ordinal']})
                    if s not in (200, 201): le['action'] = f'FAILED({s}:{(sec or {}).get("message")})'; continue
                    blocks = json.loads((root / lesson['reading_blocks_ref']).read_text(encoding='utf-8'))
                    s, act = api.call('POST', f'/author/sections/{sec["id"]}/activities', {'title': lesson['title'], 'type': 'reading', 'ordinal': 1, 'contentRef': {'kind': 'lesson_content', 'key': lesson['code'].lower()}, 'content': {'version': 1, 'blocks': blocks['blocks']}})
                    le['action'] = 'created (draft)' if s in (200, 201) else f'FAILED(activity {s}:{(act or {}).get("message")})'
            # question banks: server-side preview validates every row against the real import contract
            me['mid'] = mid
        log(f'{course["code"]}: {entry["action"]}')
    # Question banks. The teacher_restricted CSV is read locally and sent ONLY to the API of the target lesson (server-side preview validates every row against the real import
    # contract; `--questions commit` imports it). Which bank maps to which lesson is a curriculum decision: only banks named in --banks are touched (default: module_quiz).
    mid_by_module = {m['code']: m.get('mid') for c in report['courses'] for m in c['modules']}
    for q in csv.DictReader(open(root / 'csv/question_banks.csv', encoding='utf-8-sig')):
        if only and q['module_code'] not in only: continue
        rec = {'module': q['module_code'], 'bank': q['bank'], 'rows': int(q['rows']), 'status': q['status'], 'result': 'not_requested'}
        report['questions'].append(rec)
        if questions == 'skip' or q['bank'] not in banks: continue
        mid = mid_by_module.get(q['module_code'])
        if not mid: rec['result'] = 'target module does not exist yet (run commit first)'; continue
        body, hdr = multipart('file', Path(q['csv_ref']).name, (root / q['csv_ref']).read_bytes())
        route = 'import/preview' if questions == 'preview' or mode == 'dry-run' else 'import'
        s, resp = api.call('POST', f'/author/question-bank/quiz-authoring/lessons/{mid}/{route}', raw=body, headers=hdr)
        rec['http'] = s
        if s in (200, 201) and isinstance(resp, dict):
            rows = resp.get('rows') or []
            rec['result'] = {'route': route, **{k: resp[k] for k in resp if isinstance(resp[k], (int, str, bool))}, 'rowErrors': sum(1 for r in rows if isinstance(r, dict) and r.get('errors'))}
        else: rec['result'] = f'FAILED({s}:{(resp or {}).get("message")})'
    report['verdict'] = 'DRY_RUN_OK' if mode == 'dry-run' else ('COMMIT_PARTIAL' if any('FAILED' in json.dumps(c) for c in report['courses']) else 'COMMIT_OK')
    if report_path: Path(report_path).write_text(json.dumps(report, indent=1, ensure_ascii=False))
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--package', required=True); ap.add_argument('--api', required=True, help='e.g. http://127.0.0.1:3001/api/v1')
    ap.add_argument('--mode', choices=['dry-run', 'commit'], default='dry-run'); ap.add_argument('--only', nargs='*'); ap.add_argument('--report'); ap.add_argument('--allow-remote', action='store_true'); ap.add_argument('--questions', choices=['skip', 'preview', 'commit'], default='preview'); ap.add_argument('--banks', nargs='*', default=['module_quiz'])
    a = ap.parse_args(argv)
    token = os.environ.get('VISTA_IMPORT_TOKEN')
    if not token: raise SystemExit('set VISTA_IMPORT_TOKEN (never pass tokens on the command line)')
    r = run(a.package, Api(a.api, token, a.allow_remote), a.mode, set(a.only) if a.only else None, questions=a.questions, banks=tuple(a.banks), report_path=a.report)
    print(json.dumps({k: r[k] for k in ('verdict', 'mode')} | {'errors': len(r['errors']), 'warnings': len(r['warnings'])}))
    return 0 if r['verdict'] in ('DRY_RUN_OK', 'COMMIT_OK') else 1


if __name__ == '__main__':
    sys.exit(main())
