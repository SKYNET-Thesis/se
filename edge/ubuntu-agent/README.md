# VISTA Ubuntu Edge Agent (Student Python Lab, simulation only)

Outbound-HTTPS worker. It claims Python Lab jobs, runs the student program in a bubblewrap sandbox, validates the recorded robot plan and simulates it.
It never opens a serial port and has no motor path.

    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt     # needs bubblewrap (apt install bubblewrap)
    .venv/bin/python -m vista_edge.agent enroll --api https://<api>/api/v1 --code <enrollment code from a School Admin>
    .venv/bin/python -m vista_edge.agent run --engine mujoco                 # default; `--engine mock` is for tests, never a silent fallback

- Identity: Ed25519 key in `~/.config/vista-edge/device.json` (mode 0600). No service-role key, nothing hard-coded.
- Model: the SO-101 URDF in `web/robot-edu/public/assets/so101` (override with `VISTA_SO101_MODEL_DIR`).
- Tests: `python3 -m unittest discover -s tests` (MuJoCo tests are skipped without mujoco; run them in the venv).
- Local end-to-end (real API + disposable PostgreSQL + real agent processes): `e2e/run_local_e2e.py` (`VISTA_E2E_ENGINE=mujoco` for MuJoCo); evidence in `e2e/last-run-evidence-*.json`.
- Limits: self-collision only (no table/objects), no gripper grasp physics, no real-servo dynamics. Physical execution is NOT implemented.
