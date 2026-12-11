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

## Refused by design
Arbitrary URLs, uploaded files or code, a model naming its own permissions, a wrong version, cross-school access, validating a disabled model, a duplicate registration (409).

## Database
Staged migration `database/staged-migrations/20261210_ab_school_ai_models.sql` (additive, idempotent, not in `manifest.json`; Production needs the approval-gated release). CI applies it only to the disposable runner database.
