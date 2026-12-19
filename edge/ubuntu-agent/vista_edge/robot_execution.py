"""WF-03 on the Edge: fetch an Instructor-approved plan, check and simulate it, ask the person at the robot, run it, report.

`python -m vista_edge.robot_execution --identity <device.json> [--commissioning <file.json>]`.
An execution approved for the fake follower never touches a port. A physical one additionally needs the commissioning file of exactly that robot.
"""
import argparse
import hashlib
import json
import os
import signal
import sys
import threading
import time

from . import commissioning as C
from . import executor as X
from . import plan as P
from . import result_outbox as O
from .telemetry import TelemetryEmitter

STOP_POLL_S = 0.5
RETRIES = 5                # claim and result are idempotent on the server for the same device, so a lost response is retried
HEARTBEAT_LOST_S = 5.0     # cannot ask the server whether to stop for this long = stop


class FakeFollower:
    is_fake = True

    def __init__(self):
        self.pose = {f'{j}.pos': 0.0 for j in P.JOINT_LIMITS_DEG}
        self.pose['gripper.pos'] = 0.0

    def get_observation(self):
        return dict(self.pose)

    def send_action(self, action):
        self.pose.update(action)


def wire_sha256(plan):
    """Same bytes the API hashes (JSON.stringify with sorted keys: integral numbers have no ".0")."""
    def norm(v):
        if isinstance(v, dict): return {k: norm(x) for k, x in v.items()}
        if isinstance(v, list): return [norm(x) for x in v]
        return int(v) if isinstance(v, float) and v.is_integer() else v
    return hashlib.sha256(json.dumps(norm(plan), sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


def _commissioned_driver(profile):
    from .so101_adapter import from_commissioning
    return from_commissioning(profile)


def path_check_of(simulate):
    """The transit-path check belongs to the MuJoCo engine; the mock engine has none, and then nothing physical runs."""
    return getattr(getattr(simulate, '__self__', None), 'check_path', None)


def preflight(driver, profile, path_check):
    """Read-only check before a physical run (torque off, nothing moves): can the run start from where the arm is?"""
    pose = {f'{name}.pos': float(value) for name, value in driver.read_pose().items()}
    shown = {key[:-4]: round(value, 1) for key, value in pose.items()}
    try:
        C.check_pose(pose, profile)
        path_check(pose, X.HOME_POSE)
    except Exception as error:
        return {'ok': False, 'tolerance': 'trong dải calibration', 'pose': shown, 'away': {'lý do': str(error)}}
    return {'ok': True, 'tolerance': 'trong dải calibration', 'pose': shown, 'away': {}}


def deliver(call, path, body, sleep=time.sleep):
    """POST with retry on network errors only; a refusal from the server (it has a `status`) is final."""
    for attempt in range(RETRIES):
        try:
            return call('POST', path, body)
        except Exception as error:
            if getattr(error, 'status', None) is not None or attempt == RETRIES - 1: raise
            sleep(min(2 ** attempt, 10))


def settle_result(call, outbox, execution_id, report, retry_sleep, say):
    """The final result is stored first (when there is an outbox), then sent with a short bounded retry. It leaves the outbox's "to send" set only on a clear server answer.
    Returns DELIVERED / SUPERSEDED / REJECTED / PENDING (kept, will be sent later) / UNSAVED (no outbox or it could not be written: the old best-effort behaviour)."""
    entry = None
    if outbox is not None:
        try: entry = outbox.save(execution_id, report)
        except (O.OutboxError, OSError) as error: say(f'Result could not be stored ({error}); sending it directly.')
    path = f"/devices/me/robot-executions/{execution_id}/result"
    try:
        response = deliver(call, path, report, retry_sleep)
    except Exception as error:
        if entry is None:
            say(f'Result could NOT be delivered ({type(error).__name__}); the server will close this execution as DEVICE_LOST.'); return 'UNSAVED'
        kind = O.classify(error)
        try:
            if kind == 'permanent': outbox.update(execution_id, status='REJECTED', attempts=entry['delivery']['attempts'] + 1, lastAttemptAt=outbox.now(), lastError=O.describe(error))
            else: outbox.update(execution_id, attempts=entry['delivery']['attempts'] + 1, lastAttemptAt=outbox.now(), nextAttemptAt=outbox.now() + O.backoff_s(1, error), lastError=O.describe(error))
        except (O.OutboxError, OSError): pass
        say('Result REFUSED by the server and kept in the outbox.' if kind == 'permanent' else 'Result stored; it will be sent when the server can be reached.')
        return 'REJECTED' if kind == 'permanent' else 'PENDING'
    if entry is None: return 'UNSAVED'
    verdict = O.confirm(response, execution_id, report)
    try:
        if verdict == 'UNCLEAR': outbox.update(execution_id, attempts=entry['delivery']['attempts'] + 1, lastAttemptAt=outbox.now(), nextAttemptAt=outbox.now() + O.backoff_s(1), lastError='unclear_response'); return 'PENDING'
        outbox.update(execution_id, attempts=entry['delivery']['attempts'] + 1, lastAttemptAt=outbox.now(), status=verdict, serverState=response['state'], serverCode=response.get('resultCode'), settledAt=outbox.now(), lastError=None)
    except (O.OutboxError, OSError): pass
    return verdict


def run_one(call, *, outbox=None, ask=input, say=print, simulate=None, driver_factory=FakeFollower, sleep=time.sleep, clock=time.monotonic, poll_s=STOP_POLL_S, retry_sleep=time.sleep, stop_requested=None, execution_id=None, commissioning=None, physical_driver=None, path_check=None, on_sample=None):
    """`call(method, path, body=None)` is the authenticated device client. Returns the reported result, or None when nothing was run."""
    waiting = _queue(call)
    if execution_id is not None:
        waiting = [e for e in waiting if e['id'] == execution_id]
    if not waiting:
        say('No approved execution is waiting for this school.'); return None
    item = waiting[0]
    if wire_sha256(item['plan']) != item['planSha256']:
        say('REFUSED: the plan does not match the approved fingerprint.'); return None
    try:
        plan = P.validate_plan(item['plan'])
        preview = simulate(plan) if simulate else None
    except Exception as error:
        say(f'REFUSED before approval: {type(error).__name__}: {error}'); return None
    physical = item.get('physical') is True
    if physical:
        if commissioning is None or commissioning['robotId'] != item['robotId']:
            say('REFUSED: this machine is not commissioned for that robot.'); return None
        if preview is None or preview.get('engine') != 'mujoco' or preview.get('ok') is not True:
            say('REFUSED: a real run needs a passing physics simulation on this machine.'); return None
        if path_check is None:
            say('REFUSED: a real run needs the transit path check (MuJoCo).'); return None
        try:
            C.check_plan(plan, commissioning)
        except C.CommissioningError as error:
            say(f'REFUSED: {error}'); return None
    say(f"Execution {item['id']} (robot {item['robotId']}): {len(plan['steps'])} steps")
    for step in plan['steps']:
        say(f'  {json.dumps(step)}')
    if preview is not None:
        say(f"Simulation: {preview.get('engine')} ok={preview.get('ok')}")
        if not preview.get('ok'):
            say('REFUSED: the simulation did not pass.'); return None
    expected = f"ROBOT {item['id'][:8]}" if physical else item['id'][:8]
    say('REAL ROBOT: the arm will move from where it is, run the program and return. Be at the robot with the power switch in reach.' if physical else 'FAKE follower only: no real robot will move.')
    if ask(f"Operator: type {expected} to start, anything else to cancel: ").strip() != expected:
        say('Not started.'); return None

    claimed = deliver(call, f"/devices/me/robot-executions/{item['id']}/claim", {}, retry_sleep)
    if wire_sha256(claimed['plan']) != item['planSha256']:
        say('REFUSED: the plan changed after approval.'); return None
    approval = X.Approval(item['id'], X.plan_sha256(plan), 'operator-at-robot', start_before=clock() + 60, clock=clock)
    stop, finished, last_ok = threading.Event(), threading.Event(), [clock()]

    def beat():
        try:
            if call('POST', f"/devices/me/robot-executions/{item['id']}/heartbeat", {}).get('stop') is not False: stop.set()
            last_ok[0] = clock()
        except Exception:
            if not clock() - last_ok[0] < HEARTBEAT_LOST_S: stop.set()

    def watch():
        while not finished.wait(poll_s):
            if stop_requested is not None and stop_requested.is_set(): stop.set()
            beat()

    if stop_requested is not None and stop_requested.is_set(): stop.set()
    beat()                                   # a Stop pressed before the first command is honoured
    watcher = threading.Thread(target=watch, daemon=True); watcher.start()
    try:
        driver = (physical_driver or _commissioned_driver)(commissioning) if physical else driver_factory()
        result = X.execute_plan(plan, request_id=item['id'], approval=approval, driver=driver, stop=stop, clock=clock, sleep=sleep,
                                commissioning=commissioning if physical else None, path_check=path_check if physical else None, on_sample=on_sample)
    except KeyboardInterrupt:
        result = {'state': 'STOPPED', 'code': 'OPERATOR_INTERRUPT', 'stepsDone': 0, 'engine': 'so101-follower' if physical else 'fake-follower', 'physical': physical}
    except Exception as error:   # the commissioned arm could not even be opened (not connected, port busy)
        result = {'state': 'FAILED', 'code': getattr(error, 'code', None) or f'DRIVER_ERROR:{type(error).__name__}', 'stepsDone': 0,
                  'engine': 'so101-follower' if physical else 'fake-follower', 'physical': physical}
    finally:
        finished.set(); watcher.join(timeout=5)
    report = {'state': result['state'], 'code': result.get('code'), 'stepsDone': result.get('stepsDone', 0), 'engine': result['engine'], 'physical': result['physical']}
    report['delivery'] = settle_result(call, outbox, item['id'], report, retry_sleep, say)
    say(f"Result: {report['state']} {report['code'] or ''}")
    return report


QUEUE_PAGE = 50
QUEUE_MAX_PAGES = 40


def queue_sources(env=None):
    """Which kinds of approved program this station asks for, from VISTA_QUEUE_SOURCES (e.g. `ASSIGNMENT,CODING_STUDIO`). Unset or unknown = ask for none, and the server then
    sends ASSIGNMENT only, exactly as before: a Desktop that does not know Coding Studio programs never receives one."""
    raw = (os.environ if env is None else env).get('VISTA_QUEUE_SOURCES', '')
    asked = [v for v in (x.strip().upper() for x in raw.split(',')) if v in ('ASSIGNMENT', 'CODING_STUDIO')]
    return ','.join(dict.fromkeys(asked))


def _queue(call):
    """EVERY approved execution of this station's robot: the server pages the queue (keyset cursor), so follow nextCursor until it ends. Nothing is skipped or listed twice;
    an error on any page fails the whole listing (a partial queue is never shown as the complete one)."""
    seen, items, cursor = set(), [], None
    sources = queue_sources()
    for _ in range(QUEUE_MAX_PAGES):
        path = f'/devices/me/robot-executions?limit={QUEUE_PAGE}' + (f'&sources={sources}' if sources else '') + (f'&cursor={cursor}' if cursor else '')
        page = call('GET', path)
        for item in page['executions']:
            if item['id'] not in seen:
                seen.add(item['id']); items.append(item)
        cursor = page.get('nextCursor')
        if not cursor:
            return items
    raise RuntimeError('the approved queue has more pages than this station reads')


def pending(call):
    """For the Desktop: what is waiting, each with the plan it would run. A plan that does not match its fingerprint or is invalid is marked refused."""
    out = []
    for item in _queue(call):
        try:
            ok = wire_sha256(item['plan']) == item['planSha256'] and bool(P.validate_plan(item['plan']))
        except Exception:
            ok = False
        out.append({'id': item['id'], 'sourceType': item.get('sourceType') or 'ASSIGNMENT', 'codingStudioRequestId': item.get('codingStudioRequestId'), 'submissionId': item.get('submissionId'), 'robotId': item['robotId'], 'state': item.get('state'), 'startBefore': item.get('startBefore'), 'planSha256': item.get('planSha256'),
                    'physical': item.get('physical') is True, 'context': item.get('context'), 'steps': item['plan'].get('steps', []), 'valid': ok})
    return out


def refused(run, api_error):
    """A 409 means the server would not hand the program over (changed, superseded, student inactive, robot busy, session ended): nothing moved. Report which, not a traceback."""
    try:
        return run()
    except api_error as error:
        if error.status != 409: raise
        code = error.body.get('code') if isinstance(error.body, dict) else None
        return {'state': 'NOT_STARTED', 'code': code or 'CLAIM_REFUSED'}


def stop_on_input(stream, stop):
    """Desktop STOP: a line "STOP", or the pipe closing (the Desktop is gone), stops the run."""
    def read():
        for line in stream:
            if line.strip() == 'STOP': break
        stop.set()
    threading.Thread(target=read, daemon=True).start()


def main(argv=None):
    from .agent import ApiError, Identity, Session, TokenStore, build_engine
    ap = argparse.ArgumentParser(prog='vista-edge-robot-execution')
    ap.add_argument('--identity', default=os.path.expanduser('~/.config/vista-edge/device.json'))
    ap.add_argument('--engine', choices=['mujoco', 'mock'], default='mujoco')
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument('--list', action='store_true', help='print the waiting executions as one JSON line')
    mode.add_argument('--flush', action='store_true', help='send the stored results that are still waiting for the server; one JSON line, nothing moves')
    mode.add_argument('--preflight', action='store_true', help='read the arm pose with torque off (needs --commissioning); one JSON line, nothing moves')
    mode.add_argument('--run', metavar='ID', help='run one execution already confirmed by the Operator in the Desktop; JSON lines out, "STOP" on stdin')
    ap.add_argument('--commissioning', help='commissioning file of the real follower (see vista_edge.commissioning); without it only the fake follower runs')
    ap.add_argument('--confirm-physical', action='store_true', help='with --run: the Operator confirmed a REAL robot run in the Desktop')
    a = ap.parse_args(argv)
    if a.preflight:
        if not a.commissioning: raise SystemExit('--preflight needs --commissioning')
        try:
            profile = C.load(a.commissioning)
            report = preflight(_commissioned_driver(profile), profile, path_check_of(build_engine(a.engine)))
        except Exception as error:
            report = {'ok': False, 'code': getattr(error, 'code', None) or type(error).__name__}
        return print(json.dumps({'type': 'preflight', **report}), flush=True)
    if os.stat(a.identity).st_mode & 0o077: raise SystemExit('identity file must be readable only by its owner (chmod 600)')
    ident = Identity(a.identity)
    session = Session(ident, TokenStore(os.path.join(os.path.dirname(os.path.abspath(a.identity)), 'tokens'), ident))
    output = threading.Lock()   # the telemetry thread and the main thread share stdout; the control loop never takes this lock

    def emit(**data):
        with output:
            print(json.dumps(data), flush=True)
    outbox = O.Outbox(os.path.join(os.path.dirname(os.path.abspath(a.identity)), 'outbox'), session.ident.device_id, session.ident.api)
    def flush_stored():
        try: return O.flush(session.call, outbox)
        except Exception: return {}   # a stored result must never keep the Operator from listing or running
    if a.flush:
        return emit(type='delivery', results=flush_stored())
    if a.list:
        stored = flush_stored()
        try: executions = pending(session.call)
        except ApiError as error:
            emit(type='list_error', status=error.status, retryAfter=error.retry_after)   # a status and a delay only: never a body, a header or a token
            raise SystemExit(1)
        return emit(type='list', executions=executions, delivery=stored)
    engine = build_engine(a.engine)
    simulate = engine if callable(engine) else engine.simulate
    path_check = path_check_of(simulate)
    profile = C.load(a.commissioning) if a.commissioning else None
    stop = threading.Event()
    for name in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(name, lambda *_: stop.set())   # a polite kill must still turn torque off
    if not a.run:
        return run_one(session.call, outbox=outbox, simulate=simulate, commissioning=profile, stop_requested=stop, path_check=path_check)
    stop_on_input(sys.stdin, stop)
    confirmed = f'ROBOT {a.run[:8]}' if a.confirm_physical else a.run[:8]   # a physical run needs the separate physical confirmation
    # opt-in by environment (not a flag) so a newer Desktop keeps working with an older installed agent
    telemetry = TelemetryEmitter(lambda message: emit(**message)) if os.environ.get('VISTA_EXECUTION_TELEMETRY') == '1' else None
    try:
        report = refused(lambda: run_one(session.call, outbox=outbox, execution_id=a.run, ask=lambda _: confirmed, say=lambda text: emit(type='log', text=text), simulate=simulate, stop_requested=stop, commissioning=profile,
                                         path_check=path_check, on_sample=telemetry.offer if telemetry else None), ApiError)
    finally:
        if telemetry: telemetry.close()
    emit(type='result', **(report or {'state': 'NOT_STARTED'}))
    stored = flush_stored()   # after the run, never before: an older stored result must not delay the Operator's run
    if stored: emit(type='delivery', results=stored)


if __name__ == '__main__':
    main()
