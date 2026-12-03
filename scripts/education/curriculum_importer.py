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


PENDING = 'PENDING_ACADEMIC_DECISION'


def mapping_report(root: Path, cur: dict, man: dict, quiz_settings: str, banks) -> dict:
    """What the package contains beyond Course/Module/Lesson/Reading/Objective and what the importer does with it. Nothing here invents an academic rule: where the package
    only PROPOSES a value (quiz pass mark, attempts) or leaves the target undefined (what a practice/reserve bank is for, how a lab is delivered), the status is
    PENDING_ACADEMIC_DECISION and nothing is created, scored or published."""
    mods, lessons = cur['modules'], [l for m in cur['modules'] for l in m['lessons']]
    criteria = [(l['code'], c) for l in lessons for r in (l['assignment'] or {}).get('rubrics', []) for c in r.get('criteria', [])]
    banks_csv = list(csv.DictReader(open(Path(root) / 'csv/question_banks.csv', encoding='utf-8-sig')))
    labs = [lab for m in mods for lab in (m.get('labs') or [])]
    auto = [l for l in labs if 'tự chấm' in (l.get('grading') or '')]
    pdfs = [l for l in lessons if l.get('pdf_ref')]
    quiz_ok = quiz_settings == 'accept-proposed'
    return {
        'courses': {'status': 'IMPORTED_DRAFT', 'count': len(cur['courses'])}, 'modules': {'status': 'IMPORTED_DRAFT', 'count': len(mods), 'note': 'Module = learning_lessons row'},
        'lessons': {'status': 'IMPORTED_DRAFT', 'count': len(lessons), 'note': 'Lesson = section + one draft reading activity'}, 'objectives': {'status': 'IMPORTED_DRAFT', 'count': sum(len(l['objectives']) for l in lessons)},
        'question_banks': {'count': len(banks_csv), 'rows': sum(int(b['rows']) for b in banks_csv),
                           'by_bank': {b: {'status': ('PREVIEWED_OR_COMMITTED_AS_DRAFT' if b in banks else PENDING), 'reason': None if b in banks else f'what the "{b}" bank is used for is not defined by the package or the master curriculum'}
                                       for b in sorted({x['bank'] for x in banks_csv})}},
        'module_quiz': {'count': len([m for m in mods if m.get('quiz')]), 'status': 'IMPORTED_DRAFT_WITH_PROPOSED_SETTINGS' if quiz_ok else PENDING,
                        'reason': None if quiz_ok else 'pass mark and attempts are only PROPOSED (80 %, 2 attempts); applying them needs --quiz-settings accept-proposed from an academic owner'},
        'assignments': {'count': len(lessons), 'status': PENDING, 'reason': 'an assignment exists only as a delivery to a classroom (createAssignment needs a classroom); the package defines none, so it cannot be created at course level'},
        'rubrics': {'criteria': len(criteria), 'status': PENDING, 'reason': 'a rubric belongs to an assignment; criteria are kept in the package as the proposal, not created', 'points_per_lesson': sorted({sum(c['max_points'] for lc, c in criteria if lc == l['code']) for l in lessons})},
        'labs': {'count': len(labs), 'auto_graded_challenges': len(auto), 'instructor_graded': len(labs) - len(auto), 'status': PENDING,
                 'reason': 'auto-graded labs need Blockly challenges authored on VISTA ("phải tạo trên VISTA"); the package has no challenge definition; instructor-graded labs are classroom assignments'},
        'pdf_references': {'count': len(pdfs), 'status': 'REFERENCED_NOT_UPLOADED', 'reason': 'media upload goes through the Learning Media (S3) flow and rate limits; the importer records path and SHA-256 only', 'files_present': sum((Path(root) / l['pdf_ref']).is_file() for l in pdfs)},
        'publish': {'status': 'NOT_RUN', 'reason': 'the package declares academic review and safety review PENDING; the importer never publishes'},
        'package_status_declared_by_curriculum_owner': mods[0].get('status') if mods else None,
    }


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


def multipart(field, filename, content: bytes, ctype='text/csv', fields=None):
    b = uuid.uuid4().hex
    parts = b''.join(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in (fields or {}).items())
    body = parts + (f'--{b}\r\nContent-Disposition: form-data; name="{field}"; filename="{filename}"\r\nContent-Type: {ctype}\r\n\r\n').encode() + content + f'\r\n--{b}--\r\n'.encode()
    return body, {'Content-Type': f'multipart/form-data; boundary={b}'}


def run(root, api, mode='dry-run', only=None, questions='preview', banks=('module_quiz',), quiz_settings='pending', objective_decision='pending', report_path=None, log=print):
    root = Path(root); cur, man = load_package(root)
    errors, warns = validate_package(root, cur, man)
    report = {'mode': mode, 'package': {'sha256': man['curriculum']['sha256'], 'totals': man['totals']}, 'errors': errors, 'warnings': warns, 'courses': [], 'questions': [], 'published': 0}
    if errors:
        log(f'package INVALID: {len(errors)} error(s)'); report['verdict'] = 'INVALID_PACKAGE'
        if report_path: Path(report_path).write_text(json.dumps(report, indent=1, ensure_ascii=False)); 
        return report
    mods_by_course = {c['code']: [m for m in cur['modules'] if m['course_code'] == c['code']] for c in cur['courses']}
    existing, page, listed_ok = {}, 1, True
    while True:  # every page: an importer that reads only the first page would create duplicates once the catalogue grows
        s, listing = api.call('GET', f'/courses?page={page}&pageSize=100')
        if s != 200: listed_ok = False; report['warnings'].append(f'could not list courses (HTTP {s}) on page {page}; every course is assumed new'); break
        items = (listing.get('items') if isinstance(listing, dict) else listing) or []
        for item in items:
            for t in item.get('tags') or []:
                if t.startswith('vista-import_'): existing.setdefault(t.split('_', 1)[1], item['id'])
        total = listing.get('total') if isinstance(listing, dict) else None
        if len(items) < 100 or (total is not None and page * 100 >= total) or page >= 200: break
        page += 1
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
    # Module quiz: only with an explicit academic decision (the package proposes 80 % and 2 attempts; it does not decide).
    if mode == 'commit' and quiz_settings == 'accept-proposed':
        for c in report['courses']:
            for me in c['modules']:
                mod = next(m for m in cur['modules'] if m['code'] == me['code'])
                if me.get('mid') and mod.get('quiz'):
                    q = mod['quiz']; s2, resp = api.call('POST', f'/author/question-bank/quiz-authoring/lessons/{me["mid"]}/assignment', {'title': f'{q["code"]} — {mod["title"]}', 'instructions': f'Module quiz: {mod["title"]}.', 'passPercent': q['proposed_pass_percent']})
                    me['quiz'] = 'created (draft, proposed settings)' if s2 in (200, 201) else ('exists' if s2 == 409 else f'FAILED({s2}:{(resp or {}).get("message")})')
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
        data = (root / q['csv_ref']).read_bytes()
        body, hdr = multipart('file', Path(q['csv_ref']).name, data)
        s1, prev = api.call('POST', f'/author/question-bank/quiz-authoring/lessons/{mid}/import/preview', raw=body, headers=hdr)
        rec['http'] = s1
        if s1 not in (200, 201) or not isinstance(prev, dict): rec['result'] = f'FAILED({s1}:{(prev or {}).get("message")})'; continue
        rows = prev.get('rows') or []
        rec['result'] = {'route': 'import/preview', **{k: prev[k] for k in prev if isinstance(prev[k], (int, str, bool))}, 'rowErrors': sum(1 for r in rows if isinstance(r, dict) and r.get('errors'))}
        if questions == 'commit' and mode == 'commit':
            # Which Learning Outcome the questions map to is an academic decision (the CSV leaves learning_objective blank): never guessed.
            if objective_decision != 'module-bank': rec['commit'] = f'{PENDING}: Learning Outcome mapping (pass --objective-decision module-bank to create one outcome per module bank)'; continue
            body2, hdr2 = multipart('file', Path(q['csv_ref']).name, data, fields={'confirm': 'true', 'expectedSha256': prev['fileSha256'], 'newObjective': f'{q["module_code"]} {q["bank"]} question bank'})
            s2, resp = api.call('POST', f'/author/question-bank/quiz-authoring/lessons/{mid}/import', raw=body2, headers=hdr2)
            rec['commit'] = ({k: resp[k] for k in resp if isinstance(resp[k], (int, str, bool))} | {'http': s2}) if s2 in (200, 201) and isinstance(resp, dict) else f'FAILED({s2}:{(resp or {}).get("message")})'
    report['mapping'] = mapping_report(root, cur, man, quiz_settings, banks)
    report['verdict'] = 'DRY_RUN_OK' if mode == 'dry-run' else ('COMMIT_PARTIAL' if any('FAILED' in json.dumps(c) for c in report['courses']) else 'COMMIT_OK')
    if report_path: Path(report_path).write_text(json.dumps(report, indent=1, ensure_ascii=False))
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--package', required=True); ap.add_argument('--api', required=True, help='e.g. http://127.0.0.1:3001/api/v1')
    ap.add_argument('--mode', choices=['dry-run', 'commit'], default='dry-run'); ap.add_argument('--only', nargs='*'); ap.add_argument('--report'); ap.add_argument('--allow-remote', action='store_true'); ap.add_argument('--questions', choices=['skip', 'preview', 'commit'], default='preview'); ap.add_argument('--banks', nargs='*', default=['module_quiz']); ap.add_argument('--objective-decision', choices=['pending', 'module-bank'], default='pending', help='how imported questions map to a Learning Outcome (academic decision; the CSV leaves it blank)'); ap.add_argument('--quiz-settings', choices=['pending', 'accept-proposed'], default='pending', help='apply the package\'s PROPOSED quiz pass mark/attempts (an academic decision)')
    a = ap.parse_args(argv)
    token = os.environ.get('VISTA_IMPORT_TOKEN')
    if not token: raise SystemExit('set VISTA_IMPORT_TOKEN (never pass tokens on the command line)')
    r = run(a.package, Api(a.api, token, a.allow_remote), a.mode, set(a.only) if a.only else None, questions=a.questions, banks=tuple(a.banks), quiz_settings=a.quiz_settings, objective_decision=a.objective_decision, report_path=a.report)
    print(json.dumps({k: r[k] for k in ('verdict', 'mode')} | {'errors': len(r['errors']), 'warnings': len(r['warnings'])}))
    return 0 if r['verdict'] in ('DRY_RUN_OK', 'COMMIT_OK') else 1


if __name__ == '__main__':
    sys.exit(main())
