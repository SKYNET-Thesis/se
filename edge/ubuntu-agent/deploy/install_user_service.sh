#!/usr/bin/env bash
# Install the Edge Agent as a systemd USER service (no sudo). Idempotent. Does NOT enrol a device and does NOT start it against any API by itself:
# enrolment (one-time code from a School Admin) is a separate, explicit step:   vista-edge enroll --api <https url> --code <code>
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
APP="$HOME/.local/share/vista-edge"; CONF="$HOME/.config/vista-edge"; UNITS="$HOME/.config/systemd/user"
"$HERE/deploy/preflight.sh" || { echo "Preflight failed; nothing was installed."; exit 1; }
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
sed -e "s#@APP@#$APP#" -e "s#@CONF@#$CONF#" "$HERE/deploy/vista-edge.sh" > "$HOME/.local/bin/vista-edge"
echo "$(cd "$HERE/../.." && pwd)" > "$CONF/source"
chmod +x "$HOME/.local/bin/vista-edge"
systemctl --user daemon-reload; systemctl --user enable vista-edge-agent.service >/dev/null 2>&1
echo "Installed. Linger (start at boot without login): $(loginctl show-user "$USER" -p Linger --value) (if 'no': sudo loginctl enable-linger $USER)"
echo "Next: vista-edge enroll --api <url> --code <code>   then   vista-edge start   then   vista-edge status"
