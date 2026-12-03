#!/usr/bin/env bash
# Read-only preflight for an Ubuntu Edge machine: nothing is installed or changed. Exit 0 = ready, 1 = a blocker, with the exact fix to apply (some fixes need sudo; YOU decide).
# Usage: deploy/preflight.sh
fail=0; warn=0
ok() { printf '  [ ok ] %s\n' "$1"; }
bad() { printf '  [FAIL] %s\n         fix: %s\n' "$1" "$2"; fail=1; }
wrn() { printf '  [warn] %s\n         note: %s\n' "$1" "$2"; warn=1; }
echo "VISTA Edge preflight ($(date -u +%FT%TZ))"
. /etc/os-release 2>/dev/null || true
if [ "${ID:-}" = ubuntu ]; then major="${VERSION_ID%%.*}"; if [ "${major:-0}" -ge 22 ]; then ok "Ubuntu ${VERSION_ID}"; else bad "Ubuntu ${VERSION_ID} is older than 22.04" "use Ubuntu 22.04 or newer"; fi; else wrn "OS is ${PRETTY_NAME:-unknown}, not Ubuntu" "only Ubuntu 22.04+/24.04 is tested"; fi
if command -v python3 >/dev/null && python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)'; then ok "python3 $(python3 -c 'import sys;print(".".join(map(str,sys.version_info[:3])))')"; else bad "python3 >= 3.10 not found" "sudo apt install python3 python3-venv"; fi
python3 -c 'import venv, ensurepip' 2>/dev/null && ok "python3-venv available" || bad "python3-venv is missing" "sudo apt install python3-venv"
if command -v bwrap >/dev/null; then ok "bubblewrap $(bwrap --version | awk '{print $2}')"; else bad "bubblewrap is not installed (mandatory: student code only ever runs inside it)" "sudo apt install bubblewrap"; fi
if command -v bwrap >/dev/null; then
  if bwrap --unshare-all --die-with-parent --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp /usr/bin/true 2>/dev/null; then ok "unprivileged user namespaces work for bubblewrap (no network/home/devices inside the sandbox)"; else bad "bubblewrap cannot create a sandbox (user namespaces blocked, e.g. AppArmor restrict_unprivileged_userns)" "ask the owner to approve an AppArmor profile for /usr/bin/bwrap or sysctl change (needs sudo); NEVER run the agent without the sandbox"; fi
fi
command -v systemctl >/dev/null && systemctl --user is-system-running >/dev/null 2>&1 && ok "systemd user manager running" || { systemctl --user is-system-running 2>&1 | grep -qE "running|degraded" && ok "systemd user manager running (degraded)" || bad "systemd user manager not available" "log in with a normal user session (loginctl enable-linger \$USER needs sudo)"; }
[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = yes ] && ok "linger enabled (service starts at boot without a login)" || wrn "linger is off: the service only runs while you are logged in" "sudo loginctl enable-linger $USER"
free_gb=$(df -Pk "$HOME" | awk 'NR==2{printf "%d", $4/1048576}'); [ "${free_gb:-0}" -ge 2 ] && ok "free disk in \$HOME: ${free_gb} GB (>= 2)" || bad "only ${free_gb} GB free in \$HOME (need >= 2: venv, MuJoCo, model)" "free disk space"
mem_gb=$(awk '/MemTotal/{printf "%d", $2/1048576}' /proc/meminfo); [ "${mem_gb:-0}" -ge 3 ] && ok "memory: ${mem_gb} GB (>= 3 recommended; the service is capped at 2 GB)" || wrn "memory ${mem_gb} GB is low" "MuJoCo jobs may be killed at the 2 GB cap"
ls /dev/ttyACM* /dev/ttyUSB* >/dev/null 2>&1 && wrn "serial devices are present ($(ls /dev/ttyACM* /dev/ttyUSB* 2>/dev/null | tr '\n' ' '))" "the agent never opens them and the sandbox cannot see them; nothing to do" || ok "no serial device needed or touched"
if command -v curl >/dev/null; then ok "curl available (outbound HTTPS is the only network use)"; fi
[ $fail -eq 0 ] && echo "RESULT: READY$([ $warn -eq 1 ] && echo ' (with warnings)')" || echo "RESULT: NOT READY — fix the [FAIL] items above"
exit $fail
