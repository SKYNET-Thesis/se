import contextlib, io, json, os, shutil, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    from vista_edge import agent as A
    HAVE = True
except ImportError:
    HAVE = False

@unittest.skipUnless(HAVE and shutil.which('bwrap'), 'needs cryptography and bubblewrap')
class StatusTests(unittest.TestCase):
    def run_status(self, path, **kw):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf): code = A.status(str(path), engine_name='mock', local_only=True, **kw)
        return code, json.loads(buf.getvalue())
    def identity(self, mode, api='http://127.0.0.1:1/api/v1'):
        d = Path(tempfile.mkdtemp()); p = d / 'device.json'; A.Identity.create(p, api, '00000000-0000-4000-8000-000000000001'); os.chmod(p, mode); self.addCleanup(shutil.rmtree, d, True); return p
    def test_healthy_identity_passes_local_gates_and_reports_physical_blocked(self):
        code, out = self.run_status(self.identity(0o600))
        self.assertEqual(code, 0); self.assertTrue(all(c['ok'] for c in out['checks'].values())); self.assertIn('BLOCKED', out['physical']); self.assertEqual(out['checks']['sandbox']['isolation'].split(' ')[0], 'bubblewrap')
        self.assertNotIn('privateKeyPem', json.dumps(out))
    def test_an_identity_readable_by_others_fails_closed(self):
        code, out = self.run_status(self.identity(0o644)); self.assertEqual(code, 1); self.assertFalse(out['checks']['identity']['ok'])
    def test_a_plain_http_non_loopback_api_is_refused(self):
        with self.assertRaises(SystemExit): A.check_base('http://api.example.org/api/v1')
        self.assertEqual(A.check_base('https://api.example.org/api/v1'), 'https://api.example.org/api/v1')
    def test_serial_descriptors_are_detected(self):
        self.assertTrue(os.path.exists(f'/proc/{os.getpid()}/fd'))
        code, out = self.run_status(self.identity(0o600), service_pid=os.getpid()); self.assertEqual(out['checks']['no_serial_access']['serialDescriptorsHeld'], 0)

if __name__ == '__main__': unittest.main()
