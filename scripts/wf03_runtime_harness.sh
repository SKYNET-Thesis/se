#!/usr/bin/env bash
# WF-03 local runtime harness: CHECKIK fake-follower adapter (:8016) + R1 runtime (:8015) + API restarted with the robot->runtime map.
# Loopback only. Requires `scripts/local_integration_stack.sh up` first (fresh stack: the WF-03 fixture is single-use).
# This chain is MOCK_RUNTIME by design (adapterMode=fake_follower): it proves the platform path, NOT a real simulation or a physical robot.
#   scripts/wf03_runtime_harness.sh up | down
set -euo pipefail
cd "$(dirname "$0")/.."
RUN=/tmp/vista-wf03-harness; FIX=/tmp/vista-wf03-e2e-fixture-int.json; ENV_FILE=/tmp/vista-int-api.env
TOKEN=wf03-local-runtime-token-not-a-secret; ADAPTER_TOKEN=wf03-local-adapter-token-not-a-secret
stop_pid() { [ -f "$RUN/$1.pid" ] && kill "$(cat "$RUN/$1.pid")" 2>/dev/null || true; rm -f "$RUN/$1.pid"; }
api_pid() { ss -ltnp 2>/dev/null | grep -E '[:*]3001 ' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1; }
case "${1:-}" in
down) stop_pid r1; stop_pid adapter; exit 0;;
up) ;;
*) echo "usage: $0 up|down" >&2; exit 2;;
esac
[ -f "$FIX" ] && [ -f "$ENV_FILE" ] || { echo "run scripts/local_integration_stack.sh up first" >&2; exit 1; }
for port in 8015 8016; do ss -ltn | grep -q "127.0.0.1:$port " && { echo "port $port already in use (run '$0 down')" >&2; exit 1; }; done
mkdir -p "$RUN"
# wf03-safety-long-run restarts R1 from this path during its disconnect-recovery step
cp services/robot-runtime/config/runtime.fake-follower.example.json /tmp/r1-local.json
ROBOT_ID=$(python3 -c "import json;print(json.load(open('$FIX'))['robotId'])")
VISTA_CHECKIK_MODE=fake_follower VISTA_CHECKIK_ADAPTER_TOKEN=$ADAPTER_TOKEN nohup python3 web/checkIk/wf03_command_adapter.py --port 8016 >"$RUN/adapter.log" 2>&1 & echo $! >"$RUN/adapter.pid"
VISTA_RUNTIME_TOKEN=$TOKEN VISTA_CHECKIK_ADAPTER_TOKEN=$ADAPTER_TOKEN nohup python3 services/robot-runtime/src/server.py --config services/robot-runtime/config/runtime.fake-follower.example.json >"$RUN/r1.log" 2>&1 & echo $! >"$RUN/r1.pid"
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:8015/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8016/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:8015/health >/dev/null || { echo "R1 did not come up: see $RUN/r1.log" >&2; exit 1; }
# restart the API with the map (the stack script started it without one)
OLD=$(api_pid); [ -n "$OLD" ] && kill "$OLD" && sleep 2
(cd services/education-api && set -a && . "$ENV_FILE" && set +a && \
  VISTA_RUNTIME_TOKEN=$TOKEN VISTA_ROBOT_RUNTIME_MAP="{\"$ROBOT_ID\":{\"baseUrl\":\"http://127.0.0.1:8015\",\"logicalIdentity\":\"vista-classroom-fake\"}}" \
  nohup node dist/main.js >/tmp/vista-int-api.log 2>&1 &) >/dev/null 2>&1 </dev/null
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:3001/api/v1/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3001/api/v1/health >/dev/null && echo "wf03 harness up: adapter :8016, R1 :8015 (fake_follower = MOCK_RUNTIME), API :3001 mapped for robot $ROBOT_ID"
