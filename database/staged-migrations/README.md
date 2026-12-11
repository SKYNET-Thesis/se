# Staged migrations (not part of the active release manifest)

_Currently holds migration M (below). R (device provisioning) and V (python_lab_jobs) were promoted to the manifest as scope `R-V` (`20261203_r_*`, `20261203_v_*`). T and U were promoted to the manifest (scope `T-U`). S was promoted to the manifest (scope `S`). Q was promoted to the manifest (scope `O-Q`). D03 Stage 2 (`20261114_j_one_submission_per_attempt`) was activated and now lives in `database/migrations/` (manifest order 7). Release rules for it: [d03-stage2-release-runbook.md](../../docs/operations/d03-stage2-release-runbook.md)._

SQL here is **prepared but deliberately not registered** in `database/migrations/manifest.json`, and the manifest
validator ignores this directory (it only scans `database/migrations/`). A staged migration is released separately,
after its prerequisites, by the procedure in its own header and in
[`docs/operations/d03-student-submissions.md`](../../docs/operations/d03-student-submissions.md).

| File | Depends on | Release rule |
| --- | --- | --- |
| `20261116_m_revoke_public_temp_privilege.sql` (database-wide TEMP revocation) | L applied (K-L released and verified) | **Production-BLOCKED and unreleased.** Moved here byte-identical (SHA-256 `80619e7d…9f38`) so K and L can be released first (scope `K-L`); never marked applied. Hosted compatibility is unproven (platform roles beyond M's allowlist lose TEMP; see `docs/operations/production-lms-k-m-hosted-verification.md`). Released later only through its own reviewed scope `M`; PUBLIC TEMP stays an explicitly tracked residual risk until then. CI applies it to the disposable runner database so its tests keep running. |
| `20261114_j_one_submission_per_attempt.sql` (D03 Stage 2) | `20261113_i_attempt_submission_foundation` applied | Released only through the approval-gated `Production Database Release` workflow with **scope `J`** (defined in `database/release-scopes.json`, pinned SHA-256, strict pre/post catalog counts, hash-bound data preview, J-specific postflight verifier `scripts/verify_production_release_j.py`). It is plannable only after its separately reviewed manifest activation. No automatic rollback (see the ops doc). The pre-D03 API must not be running (production already runs the D03 API). |

To release a staged migration: move the file into `database/migrations/`, add its manifest entry (next contiguous
`order`, SHA-256 of the exact bytes), commit the SQL first and then point `sourceCommit` at that commit (the same
two-commit procedure as migration H), run `python3 scripts/validate_database_migration_manifest.py --release`, and
regenerate `database/baselines/dev-schema-expectation.json` with the bootstrap script on a disposable database.
Never edit a migration after it has been registered or applied.

CI: the `Database Bootstrap` workflow applies staged SQL to its throw-away runner database only (after the manifest-pinned schema
verification) with `scripts/apply_staged_migration_to_test_database.py`, so the database-backed integration tests exercise the final schema.
That script refuses anything but a loopback `vista_test_*` database and files under this directory; it is not a release mechanism.

The WF-03 execution table was promoted to the manifest as scope `AA` (`20261206_aa_python_robot_executions`); see
[ROBOT_EXECUTIONS_DB_RELEASE_PLAN.md](../../docs/operations/ROBOT_EXECUTIONS_DB_RELEASE_PLAN.md).

The school AI model registry was promoted to the manifest as scope `AB` (`20261210_ab_school_ai_models`); see
[SCHOOL_AI_MODELS_DB_RELEASE_PLAN.md](../../docs/operations/SCHOOL_AI_MODELS_DB_RELEASE_PLAN.md).
