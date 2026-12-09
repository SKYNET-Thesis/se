import sys, time
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent/e2e')
import run_local_e2e as L
ident = L.make_identity(L.U['schoolAdmin']['authUserId'], L.ORG, 'qa-sim-edge')
p = L.start_agent(ident, 20, 'qa2sim')
print('agent pid', p.pid, 'engine', L.ENGINE, flush=True)
p.wait()
