import shutil, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge.sandbox import run_python

@unittest.skipUnless(shutil.which('bwrap'), 'bubblewrap required (the runner never falls back to unsandboxed exec)')
class SandboxTests(unittest.TestCase):
    def test_valid_program_returns_validated_plan_and_stdout(self):
        r = run_python("print('hello')\nrobot.home()\nfor j in ('shoulder_pan','elbow_flex'):\n    robot.move_joint(j, 20, 2)\nrobot.close_gripper()\nrobot.wait(1)")
        self.assertEqual(r['status'], 'ok'); self.assertEqual(len(r['plan']['steps']), 5); self.assertEqual(r['stdout'], 'hello\n')
    def test_syntax_and_runtime_errors_have_line_numbers(self):
        r = run_python("robot.home()\nx = (")
        self.assertEqual((r['status'], r['diagnostic']['line']), ('syntax_error', 2))
        r = run_python("robot.home()\n1/0")
        self.assertEqual((r['status'], r['diagnostic']['type'], r['diagnostic']['line']), ('runtime_error', 'ZeroDivisionError', 2))
    def test_invalid_actions_are_rejected_not_ignored(self):
        for src, code in (("robot.move_joint('elbow_flex', 500)", 'OUT_OF_RANGE'), ("robot.move_joint('elbow_flex', float('nan'))", 'NOT_FINITE'),
                          ("robot.move_joint('elbow_flex', float('inf'))", 'NOT_FINITE'), ("robot.move_joint('nose', 1)", 'UNKNOWN_JOINT'),
                          ("robot.move_joint('elbow_flex', 10, 0.01)", 'INVALID_TIMING'), ("robot.wait(-1)", 'INVALID_TIMING')):
            r = run_python(src); self.assertEqual(r['status'], 'runtime_error', src); self.assertEqual(r['diagnostic']['code'], code, src)
        r = run_python("robot.fly()"); self.assertEqual(r['diagnostic']['type'], 'AttributeError'); self.assertIn('not supported', r['diagnostic']['message'])
    def test_catching_the_error_cannot_smuggle_a_bad_step(self):
        r = run_python("try:\n    robot.move_joint('elbow_flex', 500)\nexcept Exception:\n    pass\nrobot.home()")
        self.assertEqual(r['status'], 'ok'); self.assertEqual(r['plan']['steps'], [{'op': 'home'}])
    def test_too_many_steps_and_empty_program(self):
        self.assertEqual(run_python("for _ in range(500): robot.home()")['diagnostic']['code'], 'TOO_MANY_STEPS')
        self.assertEqual(run_python("pass")['diagnostic']['code'], 'EMPTY_PLAN')
    def test_tampering_with_the_recorder_is_caught_by_the_host_revalidation(self):
        r = run_python("robot._steps.append({'op':'move_joint','joint':'elbow_flex','degrees':500,'duration_s':2})\nrobot.home()")
        self.assertEqual(r['status'], 'invalid_plan'); self.assertEqual(r['diagnostic']['code'], 'OUT_OF_RANGE')
    def test_no_network(self):
        r = run_python("import socket\ntry:\n    socket.create_connection(('1.1.1.1', 53), 2); print('OPEN')\nexcept OSError: print('BLOCKED')\nrobot.home()")
        self.assertEqual(r['stdout'].strip(), 'BLOCKED')
    def test_no_host_files_no_serial_no_secrets(self):
        r = run_python("import os\nprint(os.path.exists('/home'), os.path.exists('/dev/ttyACM0'), os.path.exists('/dev/serial'), os.path.exists('/etc/shadow'))\n"
                       "print(sorted(os.environ))\nrobot.home()")
        lines = r['stdout'].splitlines()
        self.assertEqual(lines[0], 'False False False False')
        self.assertNotIn('SUPABASE', lines[1]); self.assertNotIn('TOKEN', lines[1]); self.assertNotIn('HOME', lines[1])
    def test_bound_files_and_host_fs_are_read_only(self):
        # The sandbox root is an in-memory tmpfs, so new files in /opt or /work are ephemeral and invisible to the host; what matters is that the
        # bind-mounted files (trusted validator, the program) and the real /usr cannot be modified.
        r = run_python("import os\nfor p in ('/usr/x','/usr/bin/python3','/opt/vista/plan.py','/opt/vista/_child.py','/work/main.py'):\n    try: open(p,'a'); print('W',p)\n    except OSError: pass\nrobot.home()")
        self.assertEqual(r['stdout'], '')
        self.assertFalse(Path('/opt/vista').exists())

    def test_shell_and_subprocess_cannot_reach_the_host(self):
        r = run_python("import os, subprocess\nprint(os.getpid())\nprint(subprocess.run(['ls','/home'],capture_output=True).returncode != 0)\nrobot.home()")
        self.assertEqual(r['stdout'].split()[0], '2'); self.assertIn('True', r['stdout'])
    def test_infinite_loop_is_killed(self):
        self.assertEqual(run_python("while True: pass", timeout_s=3)['status'], 'timeout')
    def test_memory_bomb_is_contained(self):
        r = run_python("x = bytearray(2 * 1024**3)\nrobot.home()")
        self.assertIn(r['status'], ('runtime_error',)); self.assertEqual(r['diagnostic']['type'], 'MemoryError')
    def test_output_flood_is_capped(self):
        r = run_python("for _ in range(200000): print('x' * 100)\nrobot.home()", timeout_s=20)
        self.assertEqual(r['status'], 'ok'); self.assertLessEqual(len(r['stdout']), 8192)
    def test_system_exit_and_forged_result_cannot_succeed(self):
        r = run_python("import sys\nsys.exit(0)")
        self.assertEqual(r['status'], 'runtime_error')
        r = run_python("import os\nos.write(int(os.environ['VISTA_RESULT_FD']), b'{\"status\":\"ok\",\"plan\":{\"schema\":\"vista.so101-plan\",\"schemaVersion\":\"1.0\",\"steps\":[{\"op\":\"move_joint\",\"joint\":\"elbow_flex\",\"degrees\":500,\"duration_s\":2}]}}')")
        self.assertNotEqual(r['status'], 'ok')
    def test_oversized_or_bad_source_rejected(self):
        self.assertEqual(run_python('#' * 40000)['status'], 'rejected'); self.assertEqual(run_python('a\x00b')['status'], 'rejected'); self.assertEqual(run_python(None)['status'], 'rejected')

if __name__ == '__main__': unittest.main()
