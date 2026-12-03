#!/usr/bin/env bash
# Install the Edge Agent as a systemd USER service (no sudo). Idempotent. Does NOT enrol a device and does NOT start it against any API by itself:
# enrolment (one-time code from a School Admin) is a separate, explicit step:   vista-edge enroll --api <https url> --code <code>
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
APP="$HOME/.local/share/vista-edge"; CONF="$HOME/.config/vista-edge"; UNITS="$HOME/.config/systemd/user"
command -v bwrap >/dev/null || { echo "bubblewrap is required: sudo apt install bubblewrap"; exit 1; }
mkdir -p "$APP" "$CONF" "$UNITS" "$HOME/.local/bin"; chmod 700 "$CONF"
# a private copy of the agent code (the service must not depend on a working tree that may be checked out to another branch)
rm -rf "$APP/agent"; mkdir -p "$APP/agent"; cp -r "$HERE/vista_edge" "$HERE/requirements.txt" "$APP/agent/"
mkdir -p "$APP/model"; MODEL_SRC="$(cd "$HERE/../.." && pwd)/web/robot-edu/public/assets/so101"; rm -rf "$APP/model/so101"; cp -r "$MODEL_SRC" "$APP/model/so101"
[ -x "$APP/venv/bin/python" ] || python3 -m venv "$APP/venv"
"$APP/venv/bin/pip" install -q -r "$APP/agent/requirements.txt"
[ -f "$CONF/agent.env" ] || cat > "$CONF/agent.env" <<EOT
# Edge Agent configuration. No secrets live here: the device key is in the identity file (mode 600).
VISTA_EDGE_IDENTITY=$CONF/device.json
VISTA_EDGE_ENGINE=mujoco
VISTA_SO101_MODEL_DIR=$APP/model/so101
EOT
chmod 600 "$CONF/agent.env"
sed "s#%h/.local/share/vista-edge/agent#$APP/agent#" "$HERE/deploy/vista-edge-agent.service" > "$UNITS/vista-edge-agent.service"
cat > "$HOME/.local/bin/vista-edge" <<EOT
#!/usr/bin/env bash
# vista-edge status | enroll --api URL --code CODE | logs | restart | stop | start
set -e; APP="$APP"; CONF="$CONF"; . "\$CONF/agent.env"; export VISTA_SO101_MODEL_DIR
case "\${1:-status}" in
  status) PID=\$(systemctl --user show -p MainPID --value vista-edge-agent 2>/dev/null || true); echo "service: \$(systemctl --user is-active vista-edge-agent || true)  enabled: \$(systemctl --user is-enabled vista-edge-agent 2>/dev/null || true)  restarts: \$(systemctl --user show -p NRestarts --value vista-edge-agent)"; cd "\$APP/agent"; exec "\$APP/venv/bin/python" -m vista_edge.agent status --identity "\$VISTA_EDGE_IDENTITY" --engine "\$VISTA_EDGE_ENGINE" \${PID:+--pid \$PID} ;;
  enroll) shift; cd "\$APP/agent"; exec "\$APP/venv/bin/python" -m vista_edge.agent enroll --identity "\$VISTA_EDGE_IDENTITY" "\$@" ;;
  logs) shift; exec journalctl --user -u vista-edge-agent "\${@:--n 50 --no-pager}" ;;
  start|stop|restart) exec systemctl --user "\$1" vista-edge-agent ;;
  *) echo "usage: vista-edge status|enroll --api URL --code CODE|logs [journalctl args]|start|stop|restart"; exit 2 ;;
esac
EOT
chmod +x "$HOME/.local/bin/vista-edge"
systemctl --user daemon-reload; systemctl --user enable vista-edge-agent.service >/dev/null 2>&1
echo "Installed. Linger (start at boot without login): $(loginctl show-user "$USER" -p Linger --value) (if 'no': sudo loginctl enable-linger $USER)"
echo "Next: vista-edge enroll --api <url> --code <code>   then   vista-edge start   then   vista-edge status"
