# MuJoCo simulation over AWS IoT: signed attestation → server-verified provenance

Nothing here changes AWS, Supabase, Production secrets or the database schema. **No migration.** Key provisioning on Production is NOT done by this change and needs owner approval.

## Chain
`Web → Education API (AWS) → IoT Core publish (QoS1, no retain) → local R1 (mujoco_simulation, real MuJoCo adapter) → ack / status / telemetry / **simulation_attestation** (status topic) → IoT Rule → SQS → feedback worker → FeedbackRepository → experiment provenance → evidence/Web`

## What is signed
After a **succeeded** run R1 publishes one `status` event `simulation_attestation` with: `commandId`, `runId`, `robotId`, `result:"completed"`, `kid`, `attestation` (the JSON string of the run's attestation, already verified step by step by R1 against the adapter's HMAC proofs), `signature` = HMAC-SHA256 over
`vista-sim-attest-v1\n<commandId>\n<runId>\n<robotId>\n<result>\n<attestation string>`. The key never travels in a payload and is never logged.

## Server side (existing module reused, no second verifier)
1. `edge-attestation.ts`: authenticity only — known `kid`, key **bound to this robot** (another runtime's key is refused), key not expired, constant-time HMAC compare, proof not older than 1 h (`DEFAULT_ATTESTATION_MAX_AGE_MS`) and not from the future, signed string is JSON. A failure writes nothing to the database and the SQS message is dropped (`iot attestation refused: <reason>`).
2. `iot-feedback.repository.ts` `processAttestation`: the command's lifecycle row (FOR UPDATE) must exist (otherwise retry), belong to the same robot, the signed `runId` must equal the experiment's `runtimeRunId`, the experiment's adapter mode must be a declared simulation mode (never fake/mock), the run must be `executing`/`completed` (an earlier-arriving attestation is retried: SQS does not order), and the run must not already carry a verdict (one verdict per run; the same event again is an idempotent `duplicate`).
3. The existing `verifySimulationAttestation` then judges the attestation itself (MuJoCo, bound to this run and robot, **operator-pinned model digest**, counters, digest) and the verdict is stored in `output_snapshot.simulation` exactly as the HTTP path stores it. `classifyExecution` alone turns that into `SIMULATION`; a signed-but-inconsistent attestation is stored as `verified:false` and the run stays `UNVERIFIED_RUNTIME`.
4. Start preflight (`physical-execution.service.ts`): a MuJoCo edge is accepted over IoT only with hardware disabled, a pinned model digest, the adapter mode declared in `VISTA_SIMULATION_RUNTIME_MODES` and an attestation key for that robot; otherwise the old `LOCAL_FAKE_RUNTIME_REQUIRED` refusal. The MOCK_RUNTIME/`fake_follower` path and the HTTP real-MuJoCo path are unchanged.

## Compatibility policy
A runtime without a signing key sends no attestation: its runs complete exactly as before and stay `UNVERIFIED_RUNTIME` (mock stays `MOCK_RUNTIME`). Nothing is ever promoted by a label, a Shadow field or a declared mode.

## Configuration (names only)
| Where | Name | Value |
|---|---|---|
| API / worker (Secrets Manager env secret) | `VISTA_EDGE_ATTESTATION_KEYS` | JSON `{"<kid>":{"robotId":"<uuid>","key":"<base64, ≥32 bytes>","notAfter":"<ISO, optional>"}}` |
| API / worker | `VISTA_SIMULATION_RUNTIME_MODES=mujoco_simulation`, `VISTA_SIMULATION_MODEL_SHA256=<hex64>` | existing variables |
| Edge host | `VISTA_EDGE_ATTESTATION_KID`, `VISTA_EDGE_ATTESTATION_KEY_FILE` | key id; path of a base64 file, mode 0600 (group/other-readable or short keys disable signing) |

## Key custody, distribution, rotation (proposal; not executed)
- **Generate** one random 32-byte key per robot on the owner's workstation (`head -c 32 /dev/urandom | base64`); never in the repository, CI, Terraform state or chat.
- **Edge**: file in a `0700` directory, mode `0600`, owned by the user running R1. **API**: the same value inside the existing Secrets Manager env secret as `VISTA_EDGE_ATTESTATION_KEYS` (the EC2 role already reads that secret).
- **Rotate**: add the new `kid` to the API secret first, deploy, switch the Edge to the new `kid`/file, wait one attestation window (1 h), then remove the old `kid` (or set `notAfter`). **Compromise of an Edge**: remove its `kid` — its runs fall back to `UNVERIFIED_RUNTIME` immediately.
- **Limit (stated plainly)**: the key is symmetric, so whoever holds the API secret could also sign. Compromise of one Edge only forges for that robot. If the owner wants the verifier unable to forge, the next step is an Ed25519 signature with the public key registered per robot (needs a Python crypto dependency on the Edge).

## Local verification (loopback; no AWS)
`scripts/iot_attestation_e2e/run.sh <workdir>` starts a mutual-TLS mosquitto, the real MuJoCo adapter and R1, and captures three real runs (correct key, wrong key, no key). `iot-simulation-attestation.captured.spec.ts` feeds the captured events, attestation first, through the real `IotFeedbackWorker` and repository on the real schema. Unit/DB specs: `edge-attestation.spec.ts`, `iot-simulation-attestation.db.spec.ts`, R1 `tests/test_runtime.py`; the Python and TypeScript sides assert the same signature vector.

## Rollback
Remove `VISTA_EDGE_ATTESTATION_KEYS` (all attestations refused, preflight refuses MuJoCo edges) or revert the PR. No data migration; stored verdicts keep the same shape as the HTTP path.
