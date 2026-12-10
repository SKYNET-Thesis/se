"""PR-REL-1 integration against the disposable stack: real Education API (:3101) + fault proxy (:3102) + the real vista_edge.robot_execution (fake follower)."""
import json, os, subprocess, sys, time, glob
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/docs/acceptance/closure/harness')
import qa_api as Q
S = '/tmp/claude-1000/s/130045504269/scratchpad'; R = S + '/rel'; PY = S + '/edgevenv/bin/python'; EDGE = '/home/quangduc/Code/vista/se-rel1/edge/ubuntu-agent'
IDENT = R + '/old/ident/device.json'; BOX = R + '/old/ident/outbox'; SUBS = json.load(open(R + '/subs.json'))
def ev(**k): print('EVIDENCE', json.dumps(k), flush=True)
def mode(**m): json.dump(m, open(R + '/mode.json', 'w'))
def edge(*args, ident=None, stdin=None, timeout=240):
    ident = ident or IDENT
    errf = open(R + '/edge.err', 'w')
    p = subprocess.Popen([PY, '-m', 'vista_edge.robot_execution', '--identity', ident, '--engine', 'mock', *args], cwd=EDGE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errf, text=True)
    import threading; tm = threading.Timer(timeout, p.kill); tm.daemon = True; tm.start()
    out = p.stdout.read(); p.wait(); err = open(R + '/edge.err').read()   # stdin stays OPEN while it runs: the Desktop closing it means STOP
    lines = [json.loads(l) for l in out.splitlines() if l.startswith('{')]
    return lines, err[-300:]
def db(i): return Q.psql(f"select state||'|'||coalesce(result_code,'-')||'|'||coalesce(steps_done::text,'-') from python_robot_executions where id='{i}'")
def box(i=None):
    out = {}
    for f in sorted(glob.glob(BOX + '/*.json')):
        d = json.load(open(f)); out[d['executionId']] = (d['delivery']['status'], d['delivery'].get('lastError'), d['delivery']['attempts'], d['report']['state'], d.get('delivery', {}).get('serverState'))
    return out if i is None else out.get(i)
def fresh():
    Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')")
    s, _ = Q.open_session(); return s
def approve(n):
    s, b = Q.call('POST', f'/submissions/{SUBS[n]}/robot-executions', {'robotId': Q.ROBOT}, Q.tok('instructor')); assert s in (200, 201), (s, b); return b['id']
def run(n, **m):
    mode(**m); fresh(); i = approve(n); t = time.time(); lines, err = edge('--run', i); mode()
    res = [l for l in lines if l['type'] == 'result']; ev(scenario=m, exec=i[:8], seconds=round(time.time() - t), result=(res[0]['state'], res[0].get('delivery')) if res else None, db=db(i), outbox=box(i), err=err[-120:])
    return i
def wait_due(i, extra=1):
    f = f'{BOX}/{i}.json'; d = json.load(open(f))['delivery']['nextAttemptAt']; time.sleep(max(0, d - time.time()) + extra)

if __name__ == '__main__':
    c = sys.argv[1]
    if c == 'online':
        i = run(0)
    elif c == 'down20':                     # 5 s of Edge retries are not enough: this is the 25 s outage
        mode(result='drop'); fresh(); i = approve(1); t = time.time()
        import threading; tm2 = threading.Timer(25, lambda: mode()); tm2.daemon = True; tm2.start()
        lines, err = edge('--run', i); mode()
        ev(scenario='result endpoint down ~25 s', exec=i[:8], seconds=round(time.time() - t), db_after_run=db(i), outbox=box(i))
        if box(i)[0] == 'PENDING':
            wait_due(i); lines, _ = edge('--flush'); ev(step='flush after recovery', delivery=lines[-1], outbox=box(i), db=db(i))
    elif c == 'down_long':                  # outage beyond the retry window AND beyond the DEVICE_LOST window (180 s)
        mode(result='drop'); fresh(); i = approve(2); lines, err = edge('--run', i)
        ev(step='run done, API refuses results', exec=i[:8], db=db(i), outbox=box(i))
        time.sleep(200)
        lines, _ = edge('--list'); ev(step='after 200 s (a device read ran the sweep)', db=db(i), outbox=box(i))
        mode(); wait_due(i); lines, _ = edge('--flush'); ev(step='flush after recovery', delivery=lines[-1], outbox=box(i), db=db(i))
        ev(step='second flush sends nothing', delivery=edge('--flush')[0][-1])
    elif c in ('http500', 'http429', 'timeout'):
        n, m = {'http500': (3, '500'), 'http429': (4, '429'), 'timeout': (5, 'hang')}[c]
        i = run(n, result=m)
        if box(i) and box(i)[0] == 'PENDING': wait_due(i); lines, _ = edge('--flush'); ev(step='flush after the fault is gone', delivery=lines[-1], outbox=box(i), db=db(i))

def part2(c):
    sys.path.insert(0, EDGE)
    from vista_edge import agent as A
    if c == 'wrong':                     # an execution the device never claimed / that does not exist; and a device that is not the claimant
        import uuid; from vista_edge import result_outbox as O
        ident = A.Identity(IDENT); b = O.Outbox(BOX, ident.device_id, ident.api); fake = str(uuid.uuid4())
        b.save(fake, {'state': 'COMPLETED', 'code': None, 'stepsDone': 1, 'engine': 'fake-follower', 'physical': False})
        lines, _ = edge('--flush'); ev(scenario='wrong execution id', delivery=lines[-1]['results'], outbox=box(fake))
        i = run(6)      # delivered normally, then another device (same school, same robot) tries to report on it
        so = A.Session(A.Identity(R + '/other/ident/device.json'))
        try: so.call('POST', f'/devices/me/robot-executions/{i}/result', {'state': 'FAILED', 'code': 'X', 'stepsDone': 0, 'engine': 'fake-follower', 'physical': False}); ev(scenario='wrong device', accepted=True)
        except Exception as e: ev(scenario='wrong device', status=getattr(e, 'status', None), db_unchanged=db(i))
        try: so.call('POST', f'/devices/me/robot-executions/{i}/result', {'state': 'COMPLETED', 'engine': 'mock', 'physical': False}); ev(scenario='wrong engine', accepted=True)
        except Exception as e: ev(scenario='wrong engine (other device)', status=getattr(e, 'status', None))
    elif c == 'stopped':                 # the server already holds STOPPED (closed elsewhere) when the device's COMPLETED arrives
        i = run(7, result='drop')
        Q.psql(f"update python_robot_executions set state='STOPPED', result_code='STOP_REQUESTED', finished_at=now() where id='{i}'")
        wait_due(i); lines, _ = edge('--flush'); ev(step='existing STOPPED on server', delivery=lines[-1]['results'], outbox=box(i), db=db(i))
    elif c == 'corrupt':                 # a corrupt outbox file must not stop --list, and a pending result is delivered by --list too (the Desktop path)
        import uuid; i = run(8, result='drop'); bad = f'{BOX}/{uuid.uuid4()}.json'; open(bad, 'w').write('{"trunc'); os.chmod(bad, 0o600)
        wait_due(i); lines, err = edge('--list'); l = lines[-1]
        ev(scenario='corrupt file + pending', list_ok=l['type'] == 'list', delivery=l.get('delivery'), quarantined=len(glob.glob(BOX + '/*.corrupt-*')), outbox=box(i), db=db(i), err=err[-80:])
    elif c == 'revoked':
        i = run(9, result='drop'); Q.psql("update robot_devices set status='revoked' where name='rel1-edge'"); wait_due(i)
        lines, err = edge('--flush'); ev(scenario='revoked device', delivery=lines[-1]['results'] if lines else None, outbox=box(i), db=db(i), err=err[-200:])
    elif c == 'perms':
        ev(outbox_dir=oct(os.stat(BOX).st_mode & 0o777), files={os.path.basename(f)[:8]: oct(os.stat(f).st_mode & 0o777) for f in glob.glob(BOX + '/*.json')},
           secrets_found=any(w in open(f).read().lower() for f in glob.glob(BOX + '/*.json') for w in ('token', 'privatekey', 'bearer', 'eyj')))
if __name__ == '__main__' and sys.argv[1] in ('wrong', 'stopped', 'corrupt', 'revoked', 'perms'): part2(sys.argv[1])
