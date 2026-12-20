# School AI Model Management — guide

Scope: a **registry** of VLA models per school. It does not load a model, run inference or move a robot.

## Who can do what
| Role | Catalogue | Own-school models | Register / Validate / Activate / Disable |
|---|---|---|---|
| System Admin | read | read any school | no (the catalogue itself is code, changed by a release) |
| School Admin | read | read, own school only | yes, own school only (permission `education.classroom.resource.allocate`, already held by `school_admin`) |
| Instructor | – | read **active** models of own school, no checksum | no |
| Operator, Student | – | no | no |
Every check is on the server (`SchoolAiModelService`); another school's id returns 404.

## Flow
1. **Import model** (UI: School Admin → AI Models): choose a catalogue entry, review source/licence/robot/runtime, confirm. Needs at least one non-retired SO-101 robot owned by the school (`NO_COMPATIBLE_ROBOT` otherwise). Status `REGISTERED`.
2. **Validate**: on the runtime machine run `python3 scripts/vla_attest_artifact.py <model.safetensors>` and paste the SHA-256. Equal to the catalogue pin → `READY`; different → `FAILED`. The server never reads the file; the record says `artifactVerifiedByServer:false, inferenceVerified:false`.
3. **Activate** (only `READY`) / **Disable** (any state; clears active; a disabled model fails `assertUsable` with `MODEL_NOT_ACTIVE`). A database CHECK forbids `active` without `READY`.
4. Every step writes `audit_logs` (`ai_model.registered|validated|validation_failed|activated|disabled`).

## Added 2026-12-17: ACT, SmolVLA and a three-field Hugging Face import
- **Catalogue**: `act-so101-lichtphyz`, `act-so101-jenyao`, `smolvla-so101-elbarbary` (Apache-2.0 on their Hugging Face cards, full commit pinned, checkpoint SHA-256 pinned, cameras, 6-in/6-out). Each carries `physicalAcceptance: NOT_ACCEPTED`: inference on recorded frames is not a robot test.
- **Import from Hugging Face** (UI: Import model → From Hugging Face; API `POST organizations/:org/ai-models/huggingface/resolve` then `POST .../ai-models/huggingface`): the administrator types a name, a type and `owner/name`. The server reads only the public huggingface.co page and pins the commit, the checkpoint SHA-256 (from Hugging Face's own listing), the licence and the tensor sizes. It refuses: private/gated repositories, a licence outside Apache-2.0/MIT/BSD/CC0, a checkpoint that is not `model.safetensors` or is over 3 GB, a policy type different from the one chosen, a state/action size other than 6, and **YOLO** (its `.pt` weights are pickles that can run code). Nothing is downloaded by the server; the client supplies no metadata. The model still starts `REGISTERED` and needs the checksum attestation to become READY.
- **Desktop sync**: `GET organizations/:org/ai-models/sync` returns only ACTIVE + READY models of the school with the pins a station needs (permission `education.ai_model.view`; no `robot.control` involved). Another school, a Student or an account without the permission gets 404.
- No migration: the extra metadata lives in the existing `validation` jsonb (`validation.registry`), which `validate` now merges instead of replacing.

## Refused by design
Arbitrary URLs, uploaded files or code, a model naming its own permissions, a wrong version, cross-school access, validating a disabled model, a duplicate registration (409).

## Database
Staged migration `database/staged-migrations/20261210_ab_school_ai_models.sql` (additive, idempotent, not in `manifest.json`; Production needs the approval-gated release). CI applies it only to the disposable runner database.

## Automatic registry validation (no file, no hash for the administrator)

1. **Import** (Hugging Face): the server pins the commit and reads the file SHA-256 Hugging Face reports for that commit (`registry.reference`, `artifactSha256Source: huggingface-lfs`). Without a file checksum the import is refused (`CHECKPOINT_NOT_SAFETENSORS`): verification is never skipped.
2. **Approve & activate**: `POST .../ai-models/:id/activate` accepts a `REGISTERED` model when the reference is complete and consistent (40-hex revision, reference commit = revision, reference SHA-256 = stored checksum; `model-approval.ts`). Otherwise `409 MODEL_REFERENCE_UNTRUSTED` and the administrator must use the file validation. The row becomes `READY`+`active` (the existing CHECK needs it; no migration) with `validation.approval = {method:'reference-checksum', artifactVerifiedByServer:false}`; `checksumMatches` stays unset, so nothing says "verified".
3. **Station verification**: the Desktop downloads the pinned revision, hashes `model.safetensors` on disk, compares it with the pin and reports it through `POST .../verifications` (`VERIFIED | CHECKSUM_MISMATCH | REVISION_MISMATCH`). The Web shows these per station.
4. **Validate file (advanced)** is unchanged and optional.

Five separate facts on the Web: metadata registered, approved for distribution, station checksum verified, runtime, physical acceptance. Active is not verified and is not permission to run a robot.
