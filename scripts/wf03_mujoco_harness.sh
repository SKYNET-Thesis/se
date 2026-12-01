#!/usr/bin/env bash
# WF-03 local harness with a REAL MuJoCo simulation: MuJoCo adapter (:8016) + R1 in `mujoco_simulation` mode (:8015) + the API restarted with the robot->runtime map,
# the declared simulation mode and the pinned model digest. Loopback only; no hardware, no AWS/MQTT, no Production.
# Requires `scripts/local_integration_stack.sh up` first (the WF-03 fixture is single-use) and two inputs:
#   MUJOCO_PYTHON   an interpreter that has `mujoco` (3.x) and numpy        e.g. the Desktop edge virtualenv
#   SO101_MODEL_DIR the SO-101 model directory (contains scene.xml and its assets); it is read, never written
#   [MUJOCO_ADAPTER_ATTESTATION_KEY]  optional: give the adapter a different proof key than R1's (negative test: every run must then be refused)
#   scripts/wf03_mujoco_harness.sh up | down
set -euo pipefail
cd "$(dirname "$0")/.."
RUN=/tmp/vista-wf03-mujoco-harness; FIX=/tmp/vista-wf03-e2e-fixture-int.json; ENV_FILE=/tmp/vista-int-api.env; R1_CONFIG=$RUN/r1.json
TOKEN=wf03-local-runtime-token-not-a-secret; ADAPTER_TOKEN=wf03-local-adapter-token-not-a-secret
stop_pid() { [ -f "$RUN/$1.pid" ] && kill "$(cat "$RUN/$1.pid")" 2>/dev/null || true; rm -f "$RUN/$1.pid"; }
api_pid() { ss -ltnp 2>/dev/null | grep -E '[:*]3001 ' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1; }
case "${1:-}" in
down) stop_pid r1; stop_pid adapter; exit 0;;
up) ;;
*) echo "usage: $0 up|down" >&2; exit 2;;
esac
: "${MUJOCO_PYTHON:?set MUJOCO_PYTHON to an interpreter with mujoco}" "${SO101_MODEL_DIR:?set SO101_MODEL_DIR to the SO-101 model directory}"
[ -f "$FIX" ] && [ -f "$ENV_FILE" ] || { echo "run scripts/local_integration_stack.sh up first" >&2; exit 1; }
[ -f "$SO101_MODEL_DIR/scene.xml" ] || { echo "SO101_MODEL_DIR has no scene.xml" >&2; exit 1; }
for port in 8015 8016; do ss -ltn | grep -q "127.0.0.1:$port " && { echo "port $port already in use (run '$0 down')" >&2; exit 1; }; done
mkdir -p "$RUN"
MODEL_SHA=$("$MUJOCO_PYTHON" web/checkIk/wf03_mujoco_adapter.py --model-dir "$SO101_MODEL_DIR" --print-model-digest)
python3 - "$MODEL_SHA" "$R1_CONFIG" <<'PYEOF'
import json, sys
cfg = json.load(open("services/robot-runtime/config/runtime.mujoco-simulation.example.json"))
cfg["simulation"] = {"enabled": True, "modelSha256": sys.argv[1]}
json.dump(cfg, open(sys.argv[2], "w"), indent=2)
PYEOF
ROBOT_ID=$(python3 -c "import json;print(json.load(open('$FIX'))['robotId'])")
VISTA_CHECKIK_ADAPTER_TOKEN=$ADAPTER_TOKEN VISTA_SIMULATION_ATTESTATION_KEY="${MUJOCO_ADAPTER_ATTESTATION_KEY:-}" PYTHONDONTWRITEBYTECODE=1 \
  nohup "$MUJOCO_PYTHON" web/checkIk/wf03_mujoco_adapter.py --model-dir "$SO101_MODEL_DIR" --port 8016 >"$RUN/adapter.log" 2>&1 </dev/null & echo $! >"$RUN/adapter.pid"
VISTA_RUNTIME_TOKEN=$TOKEN VISTA_CHECKIK_ADAPTER_TOKEN=$ADAPTER_TOKEN PYTHONDONTWRITEBYTECODE=1 \
  nohup python3 services/robot-runtime/src/server.py --config "$R1_CONFIG" >"$RUN/r1.log" 2>&1 </dev/null & echo $! >"$RUN/r1.pid"
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:8015/health >/dev/null 2>&1 && ss -ltn | grep -q "127.0.0.1:8016 " && break; sleep 1; done
curl -fsS http://127.0.0.1:8015/health >/dev/null || { echo "R1 did not come up: see $RUN/r1.log" >&2; exit 1; }
ss -ltn | grep -q "127.0.0.1:8016 " || { echo "adapter did not come up: see $RUN/adapter.log" >&2; exit 1; }
OLD=$(api_pid); [ -n "$OLD" ] && kill "$OLD" && sleep 2
(cd services/education-api && set -a && . "$ENV_FILE" && set +a && \
  VISTA_RUNTIME_TOKEN=$TOKEN VISTA_SIMULATION_RUNTIME_MODES=mujoco_simulation VISTA_SIMULATION_MODEL_SHA256=$MODEL_SHA \
  VISTA_ROBOT_RUNTIME_MAP="{\"$ROBOT_ID\":{\"baseUrl\":\"http://127.0.0.1:8015\",\"logicalIdentity\":\"vista-classroom-mujoco-simulation\"}}" \
  nohup node dist/main.js >/tmp/vista-int-api.log 2>&1 &) >/dev/null 2>&1 </dev/null
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:3001/api/v1/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3001/api/v1/health >/dev/null && echo "wf03 MuJoCo harness up: adapter :8016 (real MuJoCo), R1 :8015 (mujoco_simulation, hardware disabled), API :3001, model ${MODEL_SHA:0:16}…, robot $ROBOT_ID"
