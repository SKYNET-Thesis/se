#!/usr/bin/env python3
"""Private WF-03 CHECKIK command boundary backed by a REAL MuJoCo simulation (SO-101 model).

Not a follower, not hardware: no serial / LeRobot / servo SDK is imported (the process refuses to start if one is loaded) and `hardwareEnabled` is a constant
False. Every executed step runs real `mujoco.mj_step` calls and returns, next to the telemetry frame, a signed proof (see
services/robot-runtime/src/simulation_proof.py): cumulative `mj_step` count, simulated time, a hash chain over the joint state, the engine version and the digest
of the model directory. R1 verifies it; the API treats a run as SIMULATION only with a verified proof and a pinned model.

    VISTA_CHECKIK_ADAPTER_TOKEN=... python3 wf03_mujoco_adapter.py --model-dir <SO-101 model dir> --port 8016
    python3 wf03_mujoco_adapter.py --model-dir <dir> --print-model-digest        # the value to pin in the R1 and API configuration
"""
from __future__ import annotations

import argparse
import math
import os
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[1] / "services" / "robot-runtime" / "src"))
from wf03_command_adapter import AdapterError, make_handler  # noqa: E402
import simulation_proof as proof_lib  # noqa: E402

JOINTS = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper")
HOME = (0.0, -0.55, 1.05, -0.50, 0.0, -0.10)
GRIPPER_OPEN_MARGIN_RAD = 0.02
HARDWARE_MODULES = ("serial", "lerobot", "scservo_sdk", "feetech_servo_sdk")
CHUNK = 10  # mj_step calls between cancellation / deadline checks


def refuse_if_hardware_loaded() -> None:
    loaded = [name for name in HARDWARE_MODULES if name in sys.modules]
    if loaded:
        raise AdapterError("hardware_driver_loaded")


class _RunState:
    def __init__(self, run_id: str, robot_id: str, data: Any, targets: list[float], digest: str) -> None:
        self.run_id, self.robot_id, self.data, self.targets, self.digest = run_id, robot_id, data, targets, digest
        self.index = 0
        self.mj_steps = 0
        self.sequence = 0
        self.selected_arm: str | None = None


class MuJoCoCommandAdapter:
    def __init__(self, model_dir: str | Path, signing_key: bytes) -> None:
        refuse_if_hardware_loaded()
        import mujoco  # local import: this process needs MuJoCo, nothing else
        self.mujoco = mujoco
        directory = Path(model_dir).expanduser().resolve()
        scene = directory / "scene.xml"
        if not scene.is_file():
            raise AdapterError("model_missing")
        self.model = mujoco.MjModel.from_xml_path(str(scene))
        self.model_sha256 = proof_lib.model_dir_digest(directory)
        self._joint_ids = {name: mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_JOINT, name) for name in JOINTS}
        self._actuator_ids = {name: mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_ACTUATOR, name) for name in JOINTS}
        if any(v < 0 for v in self._joint_ids.values()) or any(v < 0 for v in self._actuator_ids.values()) or self.model.nq != 6 or self.model.nv != 6:
            raise AdapterError("model_not_so101")
        self.timestep = float(self.model.opt.timestep)
        self._key = signing_key
        self._lock = threading.Lock()  # one MuJoCo run at a time
        self._cancelled: set[str] = set()
        self._state: _RunState | None = None
        self._locked = False

    # ---- CHECKIK status (R1 reads it before every run)
    def status(self) -> dict[str, Any]:
        return {
            "mode": "mujoco_simulation",
            "hardwareEnabled": False,
            "backend": {"motionEnabled": not self._locked, "latchedMotionLock": self._locked},
            "readiness": {"ready": True},
            "simulation": {"engine": "MuJoCo", "engineVersion": self.mujoco.__version__, "modelSha256": self.model_sha256, "timestep": self.timestep},
        }

    # ---- physics
    def _qpos(self, state: _RunState) -> list[float]:
        return [float(state.data.qpos[self.model.jnt_qposadr[self._joint_ids[name]]]) for name in JOINTS]

    def _clamp_targets(self, targets: list[float]) -> list[float]:
        out = []
        for name, target in zip(JOINTS, targets):
            low, high = self.model.actuator_ctrlrange[self._actuator_ids[name]]
            if not math.isfinite(float(target)):
                raise AdapterError("target_invalid")
            out.append(min(float(high), max(float(low), float(target))))
        return out

    def _advance(self, state: _RunState, steps: int, run_id: str, deadline: float) -> None:
        done = 0
        while done < steps:
            if run_id in self._cancelled:
                raise AdapterError("execution_cancelled")
            if time.monotonic() >= deadline:
                raise AdapterError("execution_timeout")
            batch = min(CHUNK, steps - done)
            for _ in range(batch):
                self.mujoco.mj_step(self.model, state.data)
            state.mj_steps += batch
            done += batch

    def _move(self, state: _RunState, targets: list[float], seconds: float, run_id: str, deadline: float) -> None:
        state.targets = self._clamp_targets(targets)
        for name, target in zip(JOINTS, state.targets):
            state.data.ctrl[self._actuator_ids[name]] = target
        self._advance(state, max(1, math.ceil(seconds / self.timestep)), run_id, deadline)

    def _percent(self, q: float) -> float:
        low, high = (float(v) for v in self.model.jnt_range[self._joint_ids["gripper"]])
        return max(0.0, min(100.0, 100.0 * (high - q) / (high - low)))  # open (lower stop) = 100 %, closed = 0 %

    def _frame(self, state: _RunState, robot_id: str) -> dict[str, Any]:
        state.sequence += 1
        q = self._qpos(state)
        return {
            "schema_version": 1, "robot_id": robot_id, "source_mode": "SIMULATION", "controller_id": "mujoco-sim-adapter",
            "measured_at": datetime.now(timezone.utc).isoformat(), "sequence": state.sequence, "connection": "connected",
            "measured": [{"name": n, "position": (self._percent(v) if n == "gripper" else v), "unit": "percent" if n == "gripper" else "rad"} for n, v in zip(JOINTS, q)],
        }

    # ---- command boundary
    def execute(self, run_id: str, robot_id: str, step: dict[str, Any], cancel: threading.Event, deadline: float) -> dict[str, Any]:
        refuse_if_hardware_loaded()
        if self._locked:
            raise AdapterError("safety_stop_active")
        if cancel.is_set() or run_id in self._cancelled:
            raise AdapterError("execution_cancelled")
        if time.monotonic() >= deadline:
            raise AdapterError("execution_timeout")
        if not isinstance(step, dict) or step.get("type") not in {"arm.select", "home", "gripper.open", "gripper.close", "wait"}:
            raise AdapterError("command_not_supported")
        with self._lock:
            state = self._state
            if state is None or state.run_id != run_id:
                data = self.mujoco.MjData(self.model)
                self.mujoco.mj_resetData(self.model, data)
                self.mujoco.mj_forward(self.model, data)
                fresh = _RunState(run_id, robot_id, data, [0.0] * 6, proof_lib.initial_digest(self.model_sha256, run_id))
                fresh.targets = self._qpos(fresh)
                for name, target in zip(JOINTS, fresh.targets):
                    data.ctrl[self._actuator_ids[name]] = target
                self._state = state = fresh
                self._cancelled.discard(run_id)
            if state.robot_id != robot_id:
                raise AdapterError("robot_identity_mismatch")
            kind = step["type"]
            if kind == "arm.select":
                if step.get("arm") not in {"left", "right"}:
                    raise AdapterError("command_not_supported")
                state.selected_arm = step["arm"]
            elif kind == "home":
                self._move(state, list(HOME), 0.8, run_id, deadline)
            elif kind in {"gripper.open", "gripper.close"}:
                low, high = self.model.actuator_ctrlrange[self._actuator_ids["gripper"]]
                targets = list(state.targets)
                targets[5] = float(min(high, low + GRIPPER_OPEN_MARGIN_RAD) if kind == "gripper.open" else high)
                self._move(state, targets, 0.4, run_id, deadline)
            else:  # wait
                duration = step.get("durationMs")
                if not isinstance(duration, int) or isinstance(duration, bool) or duration < 0:
                    raise AdapterError("command_not_supported")
                self._advance(state, math.ceil(duration / 1000 / self.timestep) if duration else 0, run_id, deadline)
            state.digest = proof_lib.next_digest(state.digest, self._qpos(state), state.mj_steps)
            proof = {
                "version": proof_lib.PROOF_VERSION, "engine": "MuJoCo", "engineVersion": self.mujoco.__version__, "modelSha256": self.model_sha256,
                "timestep": self.timestep, "runId": run_id, "robotId": robot_id, "stepIndex": state.index, "stepType": kind,
                "mjSteps": state.mj_steps, "simTime": state.mj_steps * self.timestep, "stateDigest": state.digest,
            }
            state.index += 1
            return {"ok": True, "command": kind, "telemetry": self._frame(state, robot_id), "proof": proof, "signature": proof_lib.sign(self._key, proof)}

    def cancel(self, run_id: str) -> None:
        self._cancelled.add(run_id)

    def stop(self, run_id: str | None = None) -> None:
        if run_id:
            self._cancelled.add(run_id)
        self._locked = True  # latched until the process is restarted, like the fake follower's lock


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8016)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--print-model-digest", action="store_true")
    args = parser.parse_args()
    if args.print_model_digest:
        print(proof_lib.model_dir_digest(Path(args.model_dir).expanduser().resolve()))
        return
    if args.host not in {"127.0.0.1", "localhost", "::1"}:
        raise SystemExit("The simulation adapter is loopback-only")
    token = os.environ.get("VISTA_CHECKIK_ADAPTER_TOKEN", "")
    if not token:
        raise SystemExit("VISTA_CHECKIK_ADAPTER_TOKEN is required")
    key = proof_lib.attestation_key(os.environ.get("VISTA_SIMULATION_ATTESTATION_KEY", "") or token)
    adapter = MuJoCoCommandAdapter(args.model_dir, key)
    print(f"mujoco adapter ready: engine={adapter.mujoco.__version__} model_sha256={adapter.model_sha256}", file=sys.stderr, flush=True)
    ThreadingHTTPServer((args.host, args.port), make_handler(adapter, token)).serve_forever()  # type: ignore[arg-type]


if __name__ == "__main__":
    main()
