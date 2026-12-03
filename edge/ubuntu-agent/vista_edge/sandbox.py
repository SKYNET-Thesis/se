"""Host side of the Python sandbox. Student code only ever runs inside bubblewrap; there is NO fallback to running it in-process.

Isolation (verified by tests/test_sandbox.py on the host): new user/pid/ipc/uts/net/cgroup namespaces, read-only /usr, empty tmpfs /tmp, no /home,
no real /dev (so no /dev/ttyACM*), no network, die-with-parent, wall-clock kill, rlimits (AS/CPU/FSIZE), capped output.
Not provided: a cgroup memory/pids limit (a fork bomb is bounded only by the wall-clock kill and the PID namespace teardown). Treat as a residual risk.
If bubblewrap cannot create the sandbox, the result is `sandbox_unavailable` and nothing is executed.
"""
import json, os, select, shutil, subprocess, tempfile, time
from pathlib import Path

from . import plan as plan_mod

HERE = Path(__file__).resolve().parent
MAX_SOURCE_BYTES = 32 * 1024
RESULT_CAP = 256 * 1024
PY = '/usr/bin/python3'


def _bwrap_cmd(workdir, fd):
    return ['bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
            '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
            '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
            '--ro-bind', str(HERE / 'plan.py'), '/opt/vista/plan.py', '--ro-bind', str(HERE / '_child.py'), '/opt/vista/_child.py',
            '--ro-bind', str(Path(workdir) / 'main.py'), '/work/main.py', '--chdir', '/tmp',
            '--setenv', 'PATH', '/usr/bin', '--setenv', 'VISTA_RESULT_FD', str(fd), '--setenv', 'PYTHONDONTWRITEBYTECODE', '1',
            PY, '-I', '-S', '/opt/vista/_child.py']


def run_python(source, timeout_s=10.0, cancel_event=None):
    if not isinstance(source, str) or '\x00' in source:
        return {'status': 'rejected', 'diagnostic': {'kind': 'input', 'message': 'source must be text'}}
    if len(source.encode('utf-8')) > MAX_SOURCE_BYTES:
        return {'status': 'rejected', 'diagnostic': {'kind': 'input', 'message': f'source exceeds {MAX_SOURCE_BYTES} bytes'}}
    if not shutil.which('bwrap'):
        return {'status': 'sandbox_unavailable', 'diagnostic': {'kind': 'sandbox', 'message': 'bubblewrap is not installed'}}
    with tempfile.TemporaryDirectory(prefix='vista-py-') as work:
        Path(work, 'main.py').write_text(source, encoding='utf-8')
        os.chmod(work, 0o700)
        r, w = os.pipe()
        try:
            proc = subprocess.Popen(_bwrap_cmd(work, w), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, pass_fds=(w,), env={'PATH': '/usr/bin'}, close_fds=True)
        except OSError as e:
            os.close(r); os.close(w)
            return {'status': 'sandbox_unavailable', 'diagnostic': {'kind': 'sandbox', 'message': f'cannot start sandbox: {type(e).__name__}'}}
        os.close(w)
        data, deadline, timed_out = b'', time.monotonic() + timeout_s, False
        try:
            while True:
                if cancel_event is not None and cancel_event.is_set():
                    proc.kill(); return {'status': 'cancelled', 'diagnostic': {'kind': 'cancel', 'message': 'cancelled'}}
                left = deadline - time.monotonic()
                if left <= 0:
                    timed_out = True; break
                ready, _, _ = select.select([r], [], [], min(left, 0.2))
                if ready:
                    chunk = os.read(r, 65536)
                    if not chunk: break
                    data += chunk
                    if len(data) > RESULT_CAP: timed_out = True; break
                elif proc.poll() is not None:
                    break
        finally:
            if proc.poll() is None:
                proc.kill()
            try: proc.wait(timeout=5)
            except subprocess.TimeoutExpired: pass
            os.close(r)
            if proc.stderr: proc.stderr.close()
        if timed_out:
            return {'status': 'timeout', 'diagnostic': {'kind': 'limit', 'message': f'the program did not finish within {timeout_s:g} s (or produced too much output)'}}
        if not data:
            return {'status': 'sandbox_error', 'diagnostic': {'kind': 'sandbox', 'message': f'the sandbox produced no result (exit {proc.returncode}; memory/CPU limit or crash)'}}
    try:
        res = json.loads(data.decode('utf-8'))
        assert isinstance(res, dict)
    except Exception:
        return {'status': 'sandbox_error', 'diagnostic': {'kind': 'sandbox', 'message': 'unreadable sandbox result'}}
    if res.get('status') == 'ok':  # the sandbox is never trusted: re-validate on the host
        try:
            res['plan'] = plan_mod.validate_plan(res.get('plan'))
        except plan_mod.PlanError as e:
            res = {'status': 'invalid_plan', 'diagnostic': {'kind': 'validation', **e.as_dict()}, 'stdout': str(res.get('stdout', ''))[:8192]}
    return {k: res[k] for k in ('status', 'plan', 'diagnostic', 'stdout') if k in res}
