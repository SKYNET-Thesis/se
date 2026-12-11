"""PR-EDGE-AUTH-1: counts the authentications the Edge subprocesses really make against the disposable API (default device rate limit: 10 per minute per device)."""
import json, os, sys, time, glob
sys.argv = [sys.argv[0], 'noop'] + sys.argv[1:]
import integ as I
R = I.R; S = I.S; REQ = R + '/mode.json.req'
def reqs(): return open(REQ).read().splitlines() if os.path.exists(REQ) else []
def setup(variant):
    I.IDENT = f'{R}/{variant}/ident/device.json'; I.BOX = f'{R}/{variant}/ident/outbox'
    I.EDGE = f'/home/quangduc/Code/vista/se-rel1/edge/ubuntu-agent' if variant != 'old' else f'{S}/oldcode/edge/ubuntu-agent'
def sequence(variant, sub0):
    setup(variant); I.mode(); I.fresh(); start = len(reqs()); out = {'variant': variant}
    codes = []
    for _ in range(6):                                  # six refreshes of the Approved Programs list in a row
        lines, err = I.edge('--list'); l = lines[-1] if lines else {}
        codes.append(l.get('type') if l else 'FAILED:' + (err.strip().splitlines()[-1][:60] if err.strip() else '?'))
    out['list_x6'] = codes
    after_list = reqs()[start:]
    out['auth_challenges_after_6_lists'] = sum(1 for r in after_list if r.endswith('/devices/auth/challenge'))
    out['http_429_seen_by_proxy_note'] = 'see list outcomes'
    time.sleep(61)                                      # let the per-minute window pass so --run is not starved by the lists above
    mark = len(reqs()); i = I.approve(sub0); lines, err = I.edge('--run', i); res = [l for l in lines if l['type'] == 'result']
    lines2, _ = I.edge('--flush'); lines3, _ = I.edge('--list')
    seq = reqs()[mark:]
    out['run_flush_list'] = {'result': res[0]['state'] if res else None, 'delivery': res[0].get('delivery') if res else None, 'db': I.db(i), 'auth_challenges': sum(1 for r in seq if r.endswith('/devices/auth/challenge'))}
    I.ev(**out); return out
if __name__ == "__main__" and sys.argv[2] in ("old", "new"): sequence(sys.argv[2], int(sys.argv[3]))

def scen(c):
    import shutil, subprocess
    Qp = I.Q.psql
    def sh(variant, *a): setup(variant); l, e = I.edge(*a); return l, e
    def last(l): return l[-1] if l else None
    def challenges(m): return sum(1 for r in reqs()[m:] if r.endswith('/devices/auth/challenge'))
    if c == 'revoked':                       # cached token, then the device is suspended / revoked in the database
        for status in ('suspended', 'revoked'):
            Qp(f"update robot_devices set status='active' where name='auth-new'"); shutil.rmtree(f'{R}/new/ident/tokens', ignore_errors=True)
            l, _ = sh('new', '--list'); m = len(reqs()); assert last(l)['type'] == 'list'
            Qp(f"update robot_devices set status='{status}' where name='auth-new'")
            l, e = sh('new', '--list'); I.ev(scenario=f'cached token, device {status}', out=last(l), challenges_after=challenges(m), cache_files=len(glob.glob(f'{R}/new/ident/tokens/*.json')), stderr_has_token='vd1.' in e)
        Qp("update robot_devices set status='active' where name='auth-new'"); l, _ = sh('new', '--list'); I.ev(scenario='device active again (same key)', out=last(l)['type'])
    elif c == '429':                          # exhaust the real per-device limit with the OLD code, then the NEW code meets a real 429
        setup('other'); shutil.rmtree(f'{R}/other/ident/tokens', ignore_errors=True)
        o = []
        for _ in range(6): l, e = sh('old_other', '--list') if False else (None, None)
        from_old = []
        import subprocess as sp
        for _ in range(6):
            p = sp.run([I.PY, '-m', 'vista_edge.robot_execution', '--identity', f'{R}/other/ident/device.json', '--engine', 'mock', '--list'], cwd=f'{S}/oldcode/edge/ubuntu-agent', capture_output=True, text=True, stdin=sp.DEVNULL)
            from_old.append('ok' if p.returncode == 0 else 'HTTP 429' if '429' in p.stderr else 'fail')
        m = len(reqs()); outs = []
        for _ in range(4): l, e = sh('other', '--list'); outs.append(last(l))
        I.ev(scenario='real 429 then new code', old_code=from_old, new_code=outs, server_challenges_by_new_code=challenges(m), cooldown_file=bool(glob.glob(f'{R}/other/ident/tokens/*.json')))
    elif c == 'outbox_expired':               # REL-1 outbox + expired/absent token + API outage
        setup('new'); I.fresh(); i = I.approve(2); I.mode(result='drop'); l, e = I.edge('--run', i); I.mode()
        f = glob.glob(f'{R}/new/ident/tokens/*.json')[0]; d = json.load(open(f)); d['exp'] = time.time() - 10; json.dump(d, open(f, 'w'))     # the cached token has expired
        I.ev(step='run finished, result stored', db=I.db(i), outbox=I.box(i)); I.wait_due(i); m = len(reqs()); l, e = I.edge('--flush')
        I.ev(step='flush with an EXPIRED cached token', delivery=last(l), outbox=I.box(i), db=I.db(i), challenges=challenges(m))
    elif c == 'wrong_robot':                  # a device bound to ANOTHER robot cannot claim
        fx = json.load(open('/tmp/vista-phase243-fixture-qa2.json')); setup('other')
        Qp(f"update robot_devices set robot_id='{fx['replacementRobotId']}' where name='auth-other'"); shutil.rmtree(f'{R}/other/ident/tokens', ignore_errors=True); time.sleep(61)
        I.fresh(); i = I.approve(3); l, e = I.edge('--run', i)
        I.ev(scenario='device bound to another robot', result=last(l), db=I.db(i), stderr=e.strip().splitlines()[-1][:80] if e.strip() else '')
if __name__ == '__main__' and sys.argv[2] in ('revoked', '429', 'outbox_expired', 'wrong_robot'): scen(sys.argv[2])
