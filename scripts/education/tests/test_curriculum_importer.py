import json, shutil, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import curriculum_importer as I

PKG = Path.home() / 'Code/vista/Curriculum/LMS_PACKAGE'

class FakeApi:
    """In-memory stand-in for the Education API routes the importer uses (records every call)."""
    def __init__(self): self.calls, self.courses, self.lessons, self.sections = [], {}, {}, {}
    def call(self, method, path, body=None, raw=None, headers=None):
        self.calls.append((method, path))
        if path.startswith('/courses?'): return 200, {'items': [{'id': i, 'tags': c['tags']} for i, c in self.courses.items()]}
        if method == 'POST' and path == '/admin/courses': i = f'c{len(self.courses)}'; self.courses[i] = body; return 201, {'id': i}
        if path.endswith('/lessons') and method == 'GET': cid = path.split('/')[2]; return 200, [{'id': i, 'title': t} for i, (c, t) in self.lessons.items() if c == cid]
        if method == 'POST' and path.endswith('/lessons'): i = f'm{len(self.lessons)}'; self.lessons[i] = (path.split('/')[3], body['title']); return 201, {'id': i}
        if '/sections' in path and method == 'GET': mid = path.split('/')[3]; return 200, [{'id': i, 'title': t} for i, (m, t) in self.sections.items() if m == mid]
        if method == 'POST' and path.endswith('/sections'): i = f's{len(self.sections)}'; self.sections[i] = (path.split('/')[3], body['title']); return 201, {'id': i}
        if '/objectives' in path: return 200, [] if method == 'GET' else (201, {})
        if '/activities' in path: return 201, {'id': 'a'}
        return 404, {}

@unittest.skipUnless(PKG.is_dir(), 'curriculum package not present')
class ImporterTests(unittest.TestCase):
    def test_real_package_is_valid(self):
        cur, man = I.load_package(PKG); errors, _ = I.validate_package(PKG, cur, man); self.assertEqual(errors, [])
        self.assertEqual((len(cur['courses']), len(cur['modules']), sum(len(m['lessons']) for m in cur['modules'])), (2, 11, 49))
    def test_dry_run_writes_nothing(self):
        api = FakeApi(); r = I.run(PKG, api, 'dry-run', questions='skip')
        self.assertEqual(r['verdict'], 'DRY_RUN_OK'); self.assertTrue(all(m == 'GET' for m, _ in api.calls), api.calls[:3])
    def test_commit_is_idempotent_and_never_publishes(self):
        api = FakeApi(); first = I.run(PKG, api, 'commit', questions='skip')
        self.assertEqual(first['verdict'], 'COMMIT_OK'); self.assertEqual(len(api.courses), 2); self.assertEqual(len(api.lessons), 11); self.assertEqual(len(api.sections), 49)
        n = len(api.calls); second = I.run(PKG, api, 'commit', questions='skip')
        self.assertTrue(all(c['action'] == 'exists' for c in second['courses'])); self.assertEqual((len(api.courses), len(api.lessons), len(api.sections)), (2, 11, 49))
        self.assertFalse([p for m, p in api.calls if 'publish' in p or p.endswith('/status')], 'the importer never publishes')
    def test_tampered_package_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(PKG, d, dirs_exist_ok=True, ignore=shutil.ignore_patterns('*.pdf', '*.xlsx'))
            cur = json.loads(Path(d, 'curriculum.json').read_text(encoding='utf-8')); cur['modules'][0]['lessons'][0]['title'] = 'tampered'
            Path(d, 'curriculum.json').write_text(json.dumps(cur, ensure_ascii=False), encoding='utf-8')
            c, m = I.load_package(Path(d)); errors, _ = I.validate_package(Path(d), c, m)
            self.assertTrue(any('SHA-256' in e for e in errors))
            r = I.run(Path(d), FakeApi(), 'commit', questions='skip'); self.assertEqual(r['verdict'], 'INVALID_PACKAGE')
    def test_reading_pointing_into_teacher_restricted_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            shutil.copytree(PKG, d, dirs_exist_ok=True, ignore=shutil.ignore_patterns('*.pdf', '*.xlsx'))
            cur = json.loads(Path(d, 'curriculum.json').read_text(encoding='utf-8'))
            cur['modules'][0]['lessons'][0]['reading_blocks_ref'] = 'content/B1/teacher_restricted/B1_module_quiz.IMPORT_PENDING_VALIDATION.csv'
            Path(d, 'curriculum.json').write_text(json.dumps(cur, ensure_ascii=False), encoding='utf-8')
            man = json.loads(Path(d, 'import_manifest.json').read_text(encoding='utf-8'))
            import hashlib; man['curriculum']['sha256'] = hashlib.sha256(Path(d, 'curriculum.json').read_bytes()).hexdigest()
            Path(d, 'import_manifest.json').write_text(json.dumps(man, ensure_ascii=False), encoding='utf-8')
            c, m = I.load_package(Path(d)); errors, _ = I.validate_package(Path(d), c, m)
            self.assertTrue(any('teacher_restricted' in e for e in errors))
    def test_refuses_non_loopback_without_explicit_flag(self):
        with self.assertRaises(SystemExit): I.Api('https://api.example.org/api/v1', 't')
        I.Api('http://127.0.0.1:3001/api/v1', 't'); I.Api('https://api.example.org/api/v1', 't', allow_remote=True)
    def test_token_must_come_from_environment(self):
        import os; os.environ.pop('VISTA_IMPORT_TOKEN', None)
        with self.assertRaises(SystemExit): I.main(['--package', str(PKG), '--api', 'http://127.0.0.1:3001/api/v1'])

if __name__ == '__main__': unittest.main()
