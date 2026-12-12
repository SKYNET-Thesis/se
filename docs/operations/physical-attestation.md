# Physical SO-101 attestation (server side) — M6

No migration, no schema change, no secret provisioned by this change. Production keys are NOT created here.

**Rule:** `PHYSICAL_ROBOT` is a label only the server can give, and only from a verified attestation. A declared physical adapter mode (`VISTA_PHYSICAL_RUNTIME_MODES`) is necessary but no longer sufficient: without a verified verdict the run is `UNVERIFIED_RUNTIME`. A fake/mock adapter can never be `PHYSICAL_ROBOT`. The MuJoCo attestation cannot satisfy this one (own domain `vista-phys-attest-v1`, own key registry, own verdict `output_snapshot.physical`).

## Flow
Desktop Edge (physical transport) runs a cloud lesson command → publishes `status: physical_attestation` after the terminal `completed`: `{ runId, result:"completed", kid, runtimeIdentity (Thing), attestation (JSON string), signature }` → IoT Rule → SQS → worker → `FeedbackRepository.processPhysicalAttestation`.
Signed bytes: `vista-phys-attest-v1\n<commandId>\n<runId>\n<robotId>\n<runtimeIdentity>\n<result>\n<attestation string>` (HMAC-SHA256). The attestation names the follower by `SHA-256(deviceId)`, the `calibrationDigest` (sha256 of the owner-verified profile incl. the pinned calibration-file hash), the arm, step/action counts, timestamps and the arming-session hash. The raw device id, the key and the signature are never stored.

## Server checks
1. Authenticity (no database write on failure): known `kid`; key **bound to this robot id AND to this runtime identity**; not expired; constant-time HMAC; proof ≤ 1 h old and not from the future; JSON.
2. Binding: lifecycle exists (else retry), same robot, `runId` = the experiment's `runtimeRunId`, run is `real_robot` with a declared physical adapter mode, lifecycle is **completed** (earlier → retry: SQS does not order), one verdict per run (same event again = duplicate).
3. Content (`judgePhysicalAttestation`) → `verified:true`, or `verified:false` with a reason: `fake_or_mock_device`, `not_a_physical_attestation`, `adapter_mode_mismatch`, `device_mismatch` (hash not the registered device), `calibration_mismatch` (digest not in the registered set), `counters_invalid`, `time_inconsistent`, `arm_invalid`.

## Key registry (proposal; owner provisions; not done)
`VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS` (API secret) = `{"<kid>": {"robotId","runtimeIdentity","deviceIdSha256","calibrationDigests":["<hex64>"],"key":"<base64 ≥32 bytes>","notAfter"?}}`. Edge: `VISTA_EDGE_PHYSICAL_ATTESTATION_KID` + `VISTA_EDGE_PHYSICAL_ATTESTATION_KEY_FILE` (0600). One key per robot, separate from every MuJoCo key. The calibration digest to register is printed by the Desktop's *Physical commissioning* panel / `physical_status.profile.digest` after the owner verified the arm. Rotation: add the new `kid`, switch the Edge, remove the old `kid` after one attestation window. Revocation: remove the `kid` (runs become UNVERIFIED_RUNTIME). Limit: symmetric key — the API secret holder could also sign; Ed25519 is the next step.

## Changed provenance sites
`classifyExecution({..., physicalVerified})` is read from `output_snapshot.physical.verified` in the execution DTO, experiment evidence, assessment and the physical-practical completion. The physical telemetry relay is gated on the *declared* physical mode inside the commissioning window (the label is decided later by the attestation).

## Tests
`physical-attestation.spec` 25; `iot-physical-attestation.db.spec` (real PostgreSQL + worker): verified → PHYSICAL_ROBOT; replay; wrong key, tamper, unsigned, expired, other command, other runtime, other robot, MuJoCo-domain signature → refused with no write; fake follower / other device / other calibration → `verified:false`; fake run never physical; retry before completion; worker reorder. `physical-attestation.captured.spec` verifies the event the Desktop Edge really published over mutual TLS (needs `VISTA_PHYSICAL_CAPTURE_DIR`).
These are LOCAL results with a fake follower; none is physical verification.
