# AI Model Management — acceptance (test environment only)

Evidence: PostgreSQL 17 disposable (tmpfs) + Education API + local auth stub, 2026-12-10. Not Production. Not GitHub CI.

| # | Required security test | Layer | Result |
|---|---|---|---|
| 1 | System Admin authorised (read any school) | DB spec | PASS |
| 2 | School Admin own school | DB spec + HTTP | PASS |
| 3 | School Admin cross-school denied | DB spec (register/validate/activate/disable/list → 404) | PASS |
| 4 | Instructor import denied | DB spec + HTTP (404) | PASS |
| 5 | Student import denied | DB spec; HTTP list 404 | PASS |
| 6 | Unauthenticated denied | HTTP, catalogue without token → 401 (existing auth guard) | PASS |
| 7 | Inactive account denied | DB spec (403) | PASS |
| 8 | Invalid source denied | DB spec + HTTP (`MODEL_NOT_SUPPORTED`, URL as key) | PASS |
| 9 | Unsupported model denied | same | PASS |
| 10 | Invalid manifest denied | no manifest upload exists by design; wrong version → `MODEL_VERSION_MISMATCH`, DTO validation for checksum | PASS (n/a for uploads) |
| 11 | Incompatible robot denied | DB spec (`NO_COMPATIBLE_ROBOT`) | PASS |
| 12 | Not validated cannot activate | DB spec + HTTP (409) + DB CHECK | PASS |
| 13 | Disabled model gets no new use | DB spec (`assertUsable`); **no inference endpoint exists yet**, so this is the gate, not an end-to-end test | PASS (gate only) |
| 14 | Duplicate import consistent | DB spec (409) | PASS |
| 15 | No internal credentials exposed | checksum pin and storage details are not returned to instructors/catalogue (test) | PASS |
| 16 | No approval bypass | `active` ⇒ `READY` by CHECK and by service | PASS |

Counts: DB spec 5/5 (real PostgreSQL); web Vitest 4/4; `tsc --noEmit` clean for `education-api` and `web/robot-edu`; HTTP walkthrough on the running API (register → activate-before-validate 409 → wrong checksum FAILED → right checksum READY → activate → instructor sees → disable → instructor sees none).

| Acceptance item | Status |
|---|---|
| School Admin register, validate, activate, disable on a test env | **COMPLETE** (API + DB) |
| UI | PARTIAL: component tests only; no browser run at 390/768/1440 |
| Production migration / Production data | NOT DONE, needs Owner |
| GitHub CI | NOT RUN (workflow step added to `database-bootstrap.yml`) |
| Permission `education.classroom.resource.allocate` reused instead of a dedicated permission | Owner may prefer a dedicated one (needs a data migration) |
