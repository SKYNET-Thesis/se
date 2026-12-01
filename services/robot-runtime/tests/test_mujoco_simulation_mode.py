import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))
import simulation_proof as proof_lib
from runtime import Runtime

MODEL = "a" * 64
OTHER_MODEL = "b" * 64
SECRET = "unit-test-shared-secret-not-a-real-secret"
KEY = proof_lib.attestation_key(SECRET)


def config(**overrides):
    cfg = {"hardwareEnabled": False, "adapterMode": "mujoco_simulation", "simulation": {"enabled": True, "modelSha256": MODEL},
           "profiles": {"lesson": {"maxWaitMs": 60000, "maxRunMs": 2000}}, "arms": {"left": {"enabled": True}}}
    cfg.update(overrides)
    return cfg


def snapshot(**overrides):
    value = {"mode": "mujoco_simulation", "hardwareEnabled": False, "backend": {"motionEnabled": True, "latchedMotionLock": False}, "readiness": {"ready": True},
             "simulation": {"engine": "MuJoCo", "engineVersion": "3.17.0", "modelSha256": MODEL, "timestep": 0.005}}
    value.update(overrides)
    return value


def frame(robot_id):
    names = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper")
    return {"schema_version": 1, "robot_id": robot_id, "source_mode": "SIMULATION", "controller_id": "mujoco-sim-adapter", "measured_at": "2026-12-01T00:00:00+00:00",
            "sequence": 1, "connection": "connected", "measured": [{"name": n, "position": 0.0, "unit": "percent" if n == "gripper" else "rad"} for n in names]}


class SimAdapter:
    """In-process stand-in that signs proofs with the real proof module (no MuJoCo needed to test R1's verification)."""

    def __init__(self, status=None, key=KEY, mutate=None):
        self.snapshot = status or snapshot()
        self.key, self.mutate, self.calls, self.cancelled = key, mutate, 0, []
        self.digest, self.mj = None, 0

    def status(self):
        return self.snapshot

    def execute(self, run_id, robot_id, step, timeout_ms):
        index = self.calls
        self.calls += 1
        if self.digest is None:
            self.digest = proof_lib.initial_digest(MODEL, run_id)
        self.mj += 40
        self.digest = proof_lib.next_digest(self.digest, [0.0] * 6, self.mj)
        proof = {"version": proof_lib.PROOF_VERSION, "engine": "MuJoCo", "engineVersion": "3.17.0", "modelSha256": MODEL, "timestep": 0.005, "runId": run_id,
                 "robotId": robot_id, "stepIndex": index, "stepType": step["type"], "mjSteps": self.mj, "simTime": self.mj * 0.005, "stateDigest": self.digest}
        if self.mutate:
            proof = self.mutate(index, proof)
        return {"ok": True, "command": step["type"], "telemetry": frame(robot_id), "proof": proof, "signature": proof_lib.sign(self.key, proof)}

    def cancel(self, run_id):
        self.cancelled.append(run_id)

    def stop(self, run_id=None):
        self.cancelled.append(run_id or "all")


def request(steps=None):
    steps = steps or [{"type": "arm.select", "arm": "left"}, {"type": "home"}, {"type": "wait", "durationMs": 5}]
    return {"runId": "run-1", "robotId": "robot-a", "programVersionId": "version-1", "profile": "lesson", "program": {"kind": "robot_program", "schemaVersion": 1, "steps": steps}}


def finish(runtime, run_id="run-1"):
    deadline = time.time() + 2
    while runtime.get(run_id)["state"] not in {"succeeded", "failed", "cancelled", "stopped", "preflight_failed"} and time.time() < deadline:
        time.sleep(0.01)
    return runtime.get(run_id)


class SimulationPreflight(unittest.TestCase):
    def preflight(self, cfg=None, adapter=None, key=KEY):
        runtime = Runtime(cfg or config(), adapter or SimAdapter(), key)
        return runtime.submit(request())

    def test_a_properly_configured_simulation_run_is_accepted_and_attested(self):
        runtime = Runtime(config(), SimAdapter(), KEY)
        runtime.submit(request())
        done = finish(runtime)
        self.assertEqual(done["state"], "succeeded")
        sim = done["simulation"]
        self.assertEqual((sim["engine"], sim["modelSha256"], sim["stepCount"], sim["adapterVerified"], sim["runId"], sim["robotId"]), ("MuJoCo", MODEL, 3, True, "run-1", "robot-a"))
        self.assertEqual(sim["mjStepCount"], 120)
        self.assertTrue(proof_lib.is_hex64(sim["stateDigest"]))
        self.assertEqual(done["telemetry"]["source_mode"], "SIMULATION")

    def test_refuses_without_explicit_simulation_enablement(self):
        for cfg in (config(simulation={"modelSha256": MODEL}), config(simulation={"enabled": False, "modelSha256": MODEL}), config(simulation=None)):
            self.assertEqual(self.preflight(cfg)["errorCode"], "simulation_not_enabled")

    def test_hardware_must_be_explicitly_disabled(self):
        for value in (True, None, "false"):
            cfg = config(hardwareEnabled=value)
            self.assertEqual(self.preflight(cfg)["errorCode"], "hardware_must_be_disabled", value)

    def test_model_must_be_pinned_and_match_the_adapter(self):
        self.assertEqual(self.preflight(config(simulation={"enabled": True, "modelSha256": "not-a-digest"}))["errorCode"], "simulation_model_not_pinned")
        self.assertEqual(self.preflight(config(), SimAdapter(snapshot(simulation={"engine": "MuJoCo", "modelSha256": OTHER_MODEL})))["errorCode"], "simulation_model_mismatch")
        self.assertEqual(self.preflight(config(), SimAdapter(snapshot(simulation={"engine": "NotMuJoCo", "modelSha256": MODEL})))["errorCode"], "simulation_model_mismatch")

    def test_adapter_must_report_the_simulation_mode_with_hardware_disabled(self):
        self.assertEqual(self.preflight(adapter=SimAdapter(snapshot(mode="fake_follower")))["errorCode"], "adapter_mode_not_supported")
        self.assertEqual(self.preflight(adapter=SimAdapter(snapshot(hardwareEnabled=True)))["errorCode"], "adapter_mode_not_supported")
        self.assertEqual(self.preflight(adapter=SimAdapter(snapshot(hardwareEnabled=None)))["errorCode"], "adapter_mode_not_supported")

    def test_no_attestation_key_no_run(self):
        self.assertEqual(self.preflight(key=None)["errorCode"], "simulation_attestation_key_missing")

    def test_safety_state_and_commissioned_arm_are_still_required(self):
        locked = snapshot(backend={"motionEnabled": True, "latchedMotionLock": True})
        self.assertEqual(self.preflight(adapter=SimAdapter(locked))["errorCode"], "checkik_motion_not_authorized")
        self.assertEqual(self.preflight(adapter=SimAdapter(snapshot(readiness={"ready": False})))["errorCode"], "checkik_not_ready")
        self.assertEqual(self.preflight(config(arms={"left": {"enabled": False}}))["errorCode"], "arm_not_commissioned")

    def test_a_stopped_runtime_refuses(self):
        runtime = Runtime(config(), SimAdapter(), KEY)
        runtime.stop()
        self.assertEqual(runtime.submit(request())["errorCode"], "runtime_stopped")


class SimulationProofVerification(unittest.TestCase):
    def run_with(self, adapter, steps=None):
        runtime = Runtime(config(), adapter, KEY)
        runtime.submit(request(steps))
        return finish(runtime)

    def assert_rejected(self, done, reason=None):
        self.assertEqual(done["state"], "failed")
        self.assertEqual(done["errorCode"], "simulation_attestation_invalid")
        self.assertIsNone(done["simulation"], "a failed attestation must never leave a simulation attestation behind")
        if reason:
            self.assertIn(reason, [event.get("reason") for event in done["events"]])

    def test_a_proof_signed_with_another_key_is_rejected(self):
        self.assert_rejected(self.run_with(SimAdapter(key=proof_lib.attestation_key("someone else"))), "signature_invalid")

    def test_a_proof_without_signature_or_proof_is_rejected(self):
        class Bare(SimAdapter):
            def execute(self, *args):
                value = super().execute(*args)
                return {"ok": True, "telemetry": value["telemetry"]}
        self.assert_rejected(self.run_with(Bare()), "signature_invalid")

    def test_binding_to_the_run_and_robot_is_enforced(self):
        self.assert_rejected(self.run_with(SimAdapter(mutate=lambda i, p: {**p, "runId": "another-run"})), "binding_mismatch")
        self.assert_rejected(self.run_with(SimAdapter(mutate=lambda i, p: {**p, "robotId": "robot-b"})), "binding_mismatch")

    def test_steps_must_arrive_in_sequence(self):
        self.assert_rejected(self.run_with(SimAdapter(mutate=lambda i, p: {**p, "stepIndex": i + 1})), "step_sequence_invalid")

    def test_the_model_must_stay_the_pinned_one(self):
        self.assert_rejected(self.run_with(SimAdapter(mutate=lambda i, p: {**p, "modelSha256": OTHER_MODEL})), "model_not_pinned")

    def test_the_engine_must_be_mujoco(self):
        self.assert_rejected(self.run_with(SimAdapter(mutate=lambda i, p: {**p, "engine": "FakePhysics"})), "engine_not_mujoco")

    def test_counters_and_simulated_time_must_be_consistent_and_monotonic(self):
        self.assert_rejected(self.run_with(SimAdapter(mutate=lambda i, p: {**p, "simTime": p["simTime"] + 1.0})), "sim_time_inconsistent")

        def going_back(index, proof):
            if index == 2:
                return {**proof, "mjSteps": 1, "simTime": 1 * proof["timestep"]}
            return proof
        self.assert_rejected(self.run_with(SimAdapter(mutate=going_back)), "chain_inconsistent")

    def test_a_run_whose_last_step_has_no_proof_is_never_attested(self):
        class Short(SimAdapter):
            def execute(self, run_id, robot_id, step, timeout_ms):
                value = super().execute(run_id, robot_id, step, timeout_ms)
                if self.calls == 3:
                    value.pop("proof")
                return value
        self.assert_rejected(self.run_with(Short()))

    def test_cancelling_leaves_no_attestation(self):
        class Slow(SimAdapter):
            def execute(self, *args):
                time.sleep(0.05)
                return super().execute(*args)
        runtime = Runtime(config(), Slow(), KEY)
        runtime.submit(request([{"type": "arm.select", "arm": "left"}] + [{"type": "wait", "durationMs": 1}] * 20))
        time.sleep(0.12)
        runtime.cancel_run("run-1")
        done = finish(runtime)
        self.assertIn(done["state"], {"cancelled", "stopped"})
        self.assertIsNone(done["simulation"])


class ExistingModesUnchanged(unittest.TestCase):
    def test_fake_follower_runs_need_no_proof_and_carry_no_attestation(self):
        class Fake(SimAdapter):
            def execute(self, run_id, robot_id, step, timeout_ms):
                return {"ok": True, "telemetry": frame(robot_id)}
        cfg = {"hardwareEnabled": True, "adapterMode": "fake_follower", "profiles": {"lesson": {"maxWaitMs": 60000, "maxRunMs": 1000}}, "arms": {"left": {"enabled": True, "safeHomeJointDegrees": [0, 0, 0, 0, 0], "gripperOpen": 100, "gripperClosed": 0}}}
        runtime = Runtime(cfg, Fake(snapshot(mode="fake_follower", hardwareEnabled=None)))
        runtime.submit(request())
        done = finish(runtime)
        self.assertEqual(done["state"], "succeeded")
        self.assertIsNone(done["simulation"])

    def test_a_fake_follower_can_not_be_run_through_the_simulation_configuration(self):
        runtime = Runtime(config(), SimAdapter(snapshot(mode="fake_follower")), KEY)
        self.assertEqual(runtime.submit(request())["errorCode"], "adapter_mode_not_supported")


class ProofPrimitives(unittest.TestCase):
    def test_digest_chain_depends_on_state_steps_model_and_run(self):
        a = proof_lib.initial_digest(MODEL, "r1")
        self.assertNotEqual(a, proof_lib.initial_digest(MODEL, "r2"))
        self.assertNotEqual(a, proof_lib.initial_digest(OTHER_MODEL, "r1"))
        base = proof_lib.next_digest(a, [0.1] * 6, 10)
        self.assertNotEqual(base, proof_lib.next_digest(a, [0.1, 0.1, 0.1, 0.1, 0.1, 0.2], 10))
        self.assertNotEqual(base, proof_lib.next_digest(a, [0.1] * 6, 11))
        self.assertEqual(base, proof_lib.next_digest(a, [0.1] * 6, 10))

    def test_model_digest_covers_names_and_contents(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scene.xml").write_text("<mujoco/>")
            (root / "assets").mkdir()
            (root / "assets" / "part.stl").write_bytes(b"solid")
            first = proof_lib.model_dir_digest(root)
            (root / "assets" / "part.stl").write_bytes(b"solid2")
            self.assertNotEqual(first, proof_lib.model_dir_digest(root))
            (root / ".hidden").write_text("ignored")
            (root / "assets" / "part.stl").write_bytes(b"solid")
            self.assertEqual(first, proof_lib.model_dir_digest(root))


if __name__ == "__main__":
    unittest.main()
