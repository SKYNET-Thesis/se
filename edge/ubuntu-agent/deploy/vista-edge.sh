#!/usr/bin/env bash
# vista-edge: install / enroll / status / logs / restart / update / uninstall for the VISTA Edge Agent (systemd user service). No root is needed or used.
set -euo pipefail
APP="@APP@"; CONF="@CONF@"; SRC_FILE="$CONF/source"
[ -f "$CONF/agent.env" ] && { . "$CONF/agent.env"; export VISTA_SO101_MODEL_DIR; }
src() { [ -f "$SRC_FILE" ] && cat "$SRC_FILE" || { echo "unknown source checkout (re-run deploy/install_user_service.sh from the repository)" >&2; exit 2; }; }
case "${1:-status}" in
  status)
    PID=$(systemctl --user show -p MainPID --value vista-edge-agent 2>/dev/null || true)
    echo "service: $(systemctl --user is-active vista-edge-agent || true)  enabled: $(systemctl --user is-enabled vista-edge-agent 2>/dev/null || true)  restarts: $(systemctl --user show -p NRestarts --value vista-edge-agent)"
    cd "$APP/agent"; exec "$APP/venv/bin/python" -m vista_edge.agent status --identity "$VISTA_EDGE_IDENTITY" --engine "$VISTA_EDGE_ENGINE" ${PID:+--pid $PID} ;;
  doctor) "$(src)/edge/ubuntu-agent/deploy/preflight.sh"; echo; "$0" status ;;
  install|update) "$(src)/edge/ubuntu-agent/deploy/install_user_service.sh"; [ "$1" = update ] && systemctl --user restart vista-edge-agent && echo "updated and restarted" || true ;;
  enroll) shift; cd "$APP/agent"; exec "$APP/venv/bin/python" -m vista_edge.agent enroll --identity "$VISTA_EDGE_IDENTITY" "$@" ;;
  logs) shift; exec journalctl --user -u vista-edge-agent "${@:--n 50 --no-pager}" ;;
  start|stop|restart) exec systemctl --user "$1" vista-edge-agent ;;
  uninstall)
    PURGE=no; [ "${2:-}" = "--purge" ] && PURGE=yes
    echo "Stopping and removing the service (the device identity is kept unless --purge)."
    echo "Reminder: also REVOKE the device in VISTA (School Admin > Edge devices) so its credentials can never be used again."
    systemctl --user disable --now vista-edge-agent 2>/dev/null || true
    rm -f "$HOME/.config/systemd/user/vista-edge-agent.service"; systemctl --user daemon-reload
    rm -rf "$APP"
    if [ "$PURGE" = yes ]; then rm -rf "$CONF"; echo "identity and configuration deleted"; else echo "kept: $CONF (device identity). Delete with: vista-edge uninstall --purge (run before removing the CLI)"; fi
    rm -f "$HOME/.local/bin/vista-edge"; echo "uninstalled" ;;
  *) echo "usage: vista-edge status|doctor|install|update|enroll --api URL --code CODE|logs [journalctl args]|start|stop|restart|uninstall [--purge]"; exit 2 ;;
esac
