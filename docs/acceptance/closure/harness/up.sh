#!/usr/bin/env bash
# Brings up the disposable CLOSURE stack (same layout as QA-1 rerun). Usage: up.sh   (needs $SCRATCH)
set -euo pipefail
R=/home/quangduc/Code/vista/se-closure; H=$R/docs/acceptance/closure/harness; S=$SCRATCH
(cd $R/web/robot-edu && VISTA_E2E_JWKS_PORT=54323 nohup node $H/auth-stub.mjs > $S/jwks.log 2>&1 & echo $! > $S/jwks.pid); sleep 2
cd $R; timeout 500 bash $H/stack.sh up > $S/stack.log 2>&1; tail -1 $S/stack.log
echo "ROBOT_EXECUTION_ENABLED=true" >> /tmp/vista-qa2-api.env
P=$(ss -ltnpH 'sport = :3101' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2); kill $P; sleep 2
(cd $R/services/education-api && set -a && . /tmp/vista-qa2-api.env && set +a && nohup node dist/main.js >> /tmp/vista-qa2-api.log 2>&1 &); sleep 8
curl -fsS http://127.0.0.1:3101/api/v1/health | head -c 40; echo
source $S/qa_env.sh
(nohup $S/edgevenv/bin/python $S/qa_agent.py > $S/qa_agent.log 2>&1 & echo $! > $S/qa_agent.pid); sleep 4
$S/edgevenv/bin/python $H/post_up.py | tail -2 | cut -c1-120
rm -rf $S/qa2/desk $S/qa2/desk_accounts.json; mkdir -p $S/qa2
$S/edgevenv/bin/python $H/desk_env.py | cut -c1-80; $S/edgevenv/bin/python $H/desk_provision.py | cut -c1-100
