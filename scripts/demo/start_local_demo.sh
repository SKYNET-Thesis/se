#!/usr/bin/env bash
# Start (or re-use) the LOCAL demo: disposable PostgreSQL + API, local IdP stand-in, web dev server, demo accounts, Edge Agent (MuJoCo).
# Everything is loopback-only and disposable; nothing touches Production, AWS, hardware or a serial port. A reboot wipes it: just run this script again.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd); RUN=/tmp/vista-demo; mkdir -p "$RUN"; chmod 700 "$RUN"
VENV="$ROOT/edge/ubuntu-agent/.venv"
up() { curl -fsS -o /dev/null "$1" 2>/dev/null; }
if ! up http://127.0.0.1:3001/api/v1/health; then echo "[1/6] starting PostgreSQL + API (scripts/local_integration_stack.sh up) ..."; scripts/local_integration_stack.sh up; else echo "[1/6] API already up"; fi
if ! up http://127.0.0.1:54323/auth/v1/.well-known/jwks.json; then echo "[2/6] starting the local IdP stand-in"; (cd web/robot-edu && VISTA_E2E_JWKS_PORT=54323 setsid nohup node tests/e2e/local-jwks-server.mjs > "$RUN/idp.log" 2>&1 & echo $! > "$RUN/idp.pid"); sleep 2; else echo "[2/6] IdP stand-in already up"; fi
if [ ! -x "$VENV/bin/python" ]; then echo "[3/6] creating the Edge virtualenv"; python3 -m venv "$VENV"; "$VENV/bin/pip" install -q -r edge/ubuntu-agent/requirements.txt; else echo "[3/6] Edge virtualenv present"; fi
command -v bwrap >/dev/null || { echo "bubblewrap is required (sudo apt install bubblewrap)"; exit 1; }
echo "[4/6] demo accounts, Python assignment, Edge enrolment"; "$VENV/bin/python" scripts/demo/setup_local_demo.py > "$RUN/setup.json"
if ! up http://127.0.0.1:4173/; then echo "[5/6] starting the web app"; (cd web/robot-edu && [ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null; VITE_API_BASE_URL=http://127.0.0.1:3001/api/v1 VITE_SUPABASE_URL=http://127.0.0.1:54323 VITE_SUPABASE_ANON_KEY=local-e2e-anon-key-not-a-secret setsid nohup npm run dev -- --host 127.0.0.1 --port 4173 --strictPort > "$RUN/web.log" 2>&1 & echo $! > "$RUN/web.pid"); for _ in $(seq 1 30); do up http://127.0.0.1:4173/ && break; sleep 1; done; else echo "[5/6] web already up"; fi
if systemctl --user is-active --quiet vista-edge-agent 2>/dev/null && grep -q '127.0.0.1' "$HOME/.config/vista-edge/device.json" 2>/dev/null; then
  echo "[6/6] using the systemd Edge service (vista-edge-agent, enrolled to the local API)"; install -m 600 "$RUN/edge/device.json" "$HOME/.config/vista-edge/device.json"  # re-enrolled by step 4 on the fresh local stack (only done while the service identity points at loopback)
  systemctl --user restart vista-edge-agent; sleep 6
  ~/.local/bin/vista-edge status >/dev/null && echo "Edge service healthy (MuJoCo, bubblewrap, heartbeat)" || { echo "Edge service unhealthy: vista-edge status"; exit 1; }
else
  [ -f "$RUN/agent.pid" ] && kill "$(cat "$RUN/agent.pid")" 2>/dev/null || true
  echo "[6/6] starting the Edge Agent (engine mujoco) from this checkout"; (cd edge/ubuntu-agent && setsid nohup "$VENV/bin/python" -m vista_edge.agent run --identity "$RUN/edge/device.json" --poll 1 --sandbox-timeout 10 --engine mujoco > "$RUN/agent.log" 2>&1 & echo $! > "$RUN/agent.pid"); sleep 3
  grep -q '"engine": "mujoco"' "$RUN/agent.log" && echo "Edge Agent running with the MuJoCo engine" || { echo "Edge Agent did not start: see $RUN/agent.log"; exit 1; }
fi
cat <<EOT

LOCAL DEMO READY
  Web (open in Chrome):  http://127.0.0.1:4173
  API:                   http://127.0.0.1:3001/api/v1
  Accounts:              emails in $RUN/setup.json ; passwords ONLY in $RUN/accounts.json (mode 600)
  Edge status / logs:    vista-edge status   |   vista-edge logs -f     (or: tail -f $RUN/agent.log when not using systemd)
  Stop:                  scripts/demo/stop_local_demo.sh
EOT
