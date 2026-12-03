"""Runs INSIDE the bubblewrap sandbox (no network, no /home, no devices, own PID/IPC/UTS namespaces, read-only root, tmpfs /tmp).
Executes the student's program against a RECORDING `robot`; no driver, serial port or file is reachable from here.
The result goes to a pipe fd inherited from the host (VISTA_RESULT_FD). The host treats it as untrusted data and re-validates it.
"""
import json, os, resource, sys, traceback

sys.path.insert(0, '/opt/vista')
import plan as P  # noqa: E402  (same module the host uses)

OUT_CAP = 8192
_buf = []


class _Out:
    def __init__(self): self.n = 0
    def write(self, s):
        if self.n < OUT_CAP:
            _buf.append(s[: OUT_CAP - self.n]); self.n += len(s)
        return len(s)
    def flush(self): pass


class Robot:
    """The whole student-visible API. Anything else raises: nothing is silently ignored."""
    def __init__(self): self._steps = []

    def _add(self, step):
        step = P.validate_step(step, len(self._steps))
        if len(self._steps) >= P.MAX_STEPS:
            raise P.PlanError('TOO_MANY_STEPS', f'more than {P.MAX_STEPS} steps')
        self._steps.append(step)

    def home(self): self._add({'op': 'home'})
    def move_joint(self, joint, degrees, duration_s=2.0): self._add({'op': 'move_joint', 'joint': joint, 'degrees': degrees, 'duration_s': duration_s})
    def open_gripper(self, duration_s=1.0): self._add({'op': 'gripper', 'percent': 100.0, 'duration_s': duration_s})
    def close_gripper(self, duration_s=1.0): self._add({'op': 'gripper', 'percent': 0.0, 'duration_s': duration_s})
    def wait(self, seconds): self._add({'op': 'wait', 'seconds': seconds})
    def __getattr__(self, name): raise AttributeError(f"robot.{name} is not supported by the VISTA robot API (supported: home, move_joint, open_gripper, close_gripper, wait)")


def _diag(exc, kind):
    frames = [f for f in traceback.extract_tb(exc.__traceback__) if f.filename == '<student>']
    line = frames[-1].lineno if frames else getattr(exc, 'lineno', None)
    code = getattr(exc, 'code', None)
    return {'kind': kind, 'type': type(exc).__name__, 'message': str(exc)[:300], 'line': line, 'code': code}


def main():
    limit = int(os.environ.get('VISTA_MEM_BYTES', 256 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
    resource.setrlimit(resource.RLIMIT_CPU, (int(os.environ.get('VISTA_CPU_S', 5)),) * 2)
    resource.setrlimit(resource.RLIMIT_FSIZE, (1 << 20, 1 << 20))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    src = open('/work/main.py', encoding='utf-8').read()
    robot, result = Robot(), {}
    sys.stdout = sys.stderr = _Out()
    try:
        code = compile(src, '<student>', 'exec')
    except SyntaxError as e:
        result = {'status': 'syntax_error', 'diagnostic': _diag(e, 'syntax')}
    else:
        try:
            exec(code, {'__name__': '__main__', 'robot': robot})
            result = {'status': 'ok', 'plan': {'schema': P.SCHEMA, 'schemaVersion': P.SCHEMA_VERSION, 'steps': robot._steps}}
        except BaseException as e:  # student code can raise anything, including SystemExit
            result = {'status': 'runtime_error', 'diagnostic': _diag(e, 'runtime')}
    result['stdout'] = ''.join(_buf)[:OUT_CAP]
    os.write(int(os.environ['VISTA_RESULT_FD']), json.dumps(result).encode())


main()
