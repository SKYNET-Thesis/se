"""Verifiable execution proof for the MuJoCo simulation adapter.

One definition, shared by R1 (verifies), the adapter (produces) and any offline verifier (replays):

* every executed step returns a signed proof; the signature is an HMAC-SHA256 over the canonical JSON of the proof, keyed from a secret that only R1 and the
  adapter hold, and the proof is bound to the run id and the robot id;
* `stateDigest` is a hash chain over the physical state (the six joint positions as little-endian float64 plus the cumulative `mj_step` count) at the end of every
  program step, so anyone with the pinned model and the program can replay the run with MuJoCo and compare the digest;
* the model is identified by `model_dir_digest`: a hash over the relative path and content hash of every file of the model directory.

A label (`adapterMode`, `source_mode`) proves nothing by itself; this proof is what lets the server treat a run as a real simulation.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import struct
from pathlib import Path
from typing import Any, Sequence

PROOF_VERSION = "vista.sim.proof.v1"
JOINT_COUNT = 6
_HEX64 = re.compile(r"^[0-9a-f]{64}$")


def is_hex64(value: Any) -> bool:
    return isinstance(value, str) and _HEX64.fullmatch(value) is not None


def attestation_key(secret: str) -> bytes:
    return hmac.new(secret.encode(), b"vista.simulation.attestation.v1", hashlib.sha256).digest()


def canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def sign(key: bytes, proof: dict[str, Any]) -> str:
    return hmac.new(key, canonical(proof), hashlib.sha256).hexdigest()


def signature_valid(key: bytes, proof: Any, signature: Any) -> bool:
    return isinstance(proof, dict) and isinstance(signature, str) and hmac.compare_digest(sign(key, proof), signature)


def initial_digest(model_sha256: str, run_id: str) -> str:
    return hashlib.sha256(f"vista.sim.state.v1|{model_sha256}|{run_id}".encode()).hexdigest()


def next_digest(previous_hex: str, qpos: Sequence[float], mj_steps: int) -> str:
    if len(qpos) != JOINT_COUNT:
        raise ValueError("six joint positions are required")
    return hashlib.sha256(bytes.fromhex(previous_hex) + struct.pack("<6d", *[float(q) for q in qpos]) + struct.pack("<Q", int(mj_steps))).hexdigest()


def model_dir_digest(directory: str | Path) -> str:
    root = Path(directory)
    digest = hashlib.sha256()
    files = sorted(p for p in root.rglob("*") if p.is_file() and not any(part.startswith(".") or part == "__pycache__" for part in p.relative_to(root).parts))
    if not files:
        raise ValueError("model directory has no files")
    for path in files:
        digest.update(path.relative_to(root).as_posix().encode() + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def check_step_proof(key: bytes, proof: Any, signature: Any, *, run_id: str, robot_id: str, step_index: int,
                     previous: dict[str, Any] | None, pinned_model_sha256: str | None) -> str | None:
    """Return None when the proof is acceptable, else a short reason code. R1 calls this for every executed step."""
    if not signature_valid(key, proof, signature):
        return "signature_invalid"
    assert isinstance(proof, dict)
    if proof.get("version") != PROOF_VERSION or proof.get("engine") != "MuJoCo":
        return "engine_not_mujoco"
    if proof.get("runId") != run_id or proof.get("robotId") != robot_id:
        return "binding_mismatch"
    if proof.get("stepIndex") != step_index:
        return "step_sequence_invalid"
    model_sha = proof.get("modelSha256")
    if not is_hex64(model_sha) or (pinned_model_sha256 is not None and model_sha != pinned_model_sha256):
        return "model_not_pinned"
    steps, timestep, digest = proof.get("mjSteps"), proof.get("timestep"), proof.get("stateDigest")
    if not isinstance(steps, int) or isinstance(steps, bool) or steps < 0 or not isinstance(timestep, (int, float)) or isinstance(timestep, bool) or not 0 < timestep <= 0.1:
        return "counters_invalid"
    sim_time = proof.get("simTime")
    if not isinstance(sim_time, (int, float)) or isinstance(sim_time, bool) or abs(sim_time - steps * timestep) > 1e-9 * max(1, steps):
        return "sim_time_inconsistent"
    if not is_hex64(digest) or not isinstance(proof.get("engineVersion"), str) or not proof["engineVersion"]:
        return "digest_or_version_invalid"
    if previous is not None:
        if steps < previous["mjSteps"] or model_sha != previous["modelSha256"] or timestep != previous["timestep"] or proof["engineVersion"] != previous["engineVersion"]:
            return "chain_inconsistent"
    return None
