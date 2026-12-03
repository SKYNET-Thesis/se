# Ubuntu Edge → Production enrollment (owner steps) — 2026-12-04

Simulation only: no serial port is opened, no robot is controlled, `mode=physical` is refused by the API and the database. Production web `https://skynex.best` · API `https://api.skynex.best/api/v1`.

**State today:** the Ubuntu machine passes `deploy/preflight.sh` (Ubuntu 26.04, python3 3.14, venv, bubblewrap 0.11.1, unprivileged user namespaces, systemd user manager, linger, 122 GB free, 14 GB RAM, curl) and the `vista-edge-agent` user service is active and enabled — but it is enrolled to the **local** stack (`http://127.0.0.1:3001`). Production provisioning is **enabled** (probe result in the evidence file). Nothing has been enrolled to Production yet.

## Steps (you do them; send me only the *results*, never the code or any key)
1. **Get a one-time code.** Sign in to Production as the **School Admin of the TEST school** → `/school/devices` → *Add an Edge device* → name it `VISTA Edge Ubuntu — acceptance 2026-12-04` → *Generate enrollment code*. The command is shown once (valid ~24 h, single use). Do not paste it in chat.
2. **Enroll.** On the Ubuntu machine: `vista-edge enroll --api https://api.skynex.best/api/v1 --code <code>` — this **replaces the local-demo identity** in `~/.config/vista-edge/device.json` (the local demo fallback keeps working: `scripts/demo/start_local_demo.sh` starts its own agent identity when the service is not pointed at 127.0.0.1).
3. `vista-edge restart`, then `vista-edge status`.
4. **Expect in `status`:** `identity.api` = `https://api.skynex.best/api/v1`, `transport: https`; `sandbox.ok: true` ("bubblewrap (no network, no /home, no devices)"); engine `mujoco` with the pinned model sha256; the service `active`, `restarts: 0`. In the web UI (`/school/devices`) the device shows **Online** within ~15 s and a recent *Last heartbeat*.

## What each check proves
| Check | Proof |
|---|---|
| Authentication | the Ed25519 session handshake succeeds ⇒ `DEVICE_TOKEN_SECRET` is present and ≥ 32 chars on Production (otherwise the API answers 503) |
| Device Online / Heartbeat | the UI shows Online and `Last heartbeat` advances; `vista-edge logs` shows no `offline` lines |
| Bubblewrap | `status.sandbox.ok` |
| MuJoCo | `status` engine `mujoco` + model sha; a Python Lab job result says `Simulation passed (mujoco)` with `mjSteps` > 0 |
| Job execution | E2E flow E1 in `VISTA_Production_E2E_Runbook_20261204.md` (`COMPLETED`, `claimed_by_device_id` = this device) |

## If something fails
| Symptom | Cause / minimal fix |
|---|---|
| `enroll` → 404 "Enrollment code was not found or has expired" | the code was used or expired: *Re-enroll* on the device row in the UI for a new code |
| `status` → authentication 503 | `DEVICE_TOKEN_SECRET` missing/short in the Production secret (owner-accepted-risk item; set a ≥ 32-char value and redeploy) |
| Device stays *Waiting for enrollment* | the enroll command did not reach the API (network/proxy) — `vista-edge logs` |
| Device *Offline* after a while | `vista-edge restart`; check outbound HTTPS to `api.skynex.best` |
| Wrong organisation | revoke the device in the UI and add it under the right school |
After the acceptance run, **revoke the acceptance device** in the UI if it is not meant to stay.
