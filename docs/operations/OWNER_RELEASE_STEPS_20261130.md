# Owner release steps — develop → main (2026-11-30 evening)

All facts below were read-only on 2026-11-30. Nothing was merged, deployed, migrated or changed by the assistant.

## 1. Verified state
| Item | Value | How |
|---|---|---|
| Production API/Web | `main` `26c4a1d` (#293); `/api/v1/version`, `/version.json` agree | curl skynex.best |
| `develop` vs `main` | 103 commits ahead; **no `database/` or `infra/` change**; 35 API, 25 web files | `git diff --name-only` |
| Migrations T and U | already in `main` manifest → already released; **no database release is needed** for this delta | manifest on both branches |
| IAM, EC2 role policy | contains `ExperimentEvidenceObjectAccess` (D-03/D-08 IAM fix is applied) | `aws iam get-role-policy`, Sids only |
| IoT | Thing `vista-demo-f1c066c4-…` has 1 certificate, **ACTIVE** (created 2026-11-27); 4 SQS queues (feedback/dlq, recordings-events/dlq) all 0 messages | `aws iot`, `aws sqs` |
| Edge cert files | present on this machine in `~/vista-edge-certs/` (CA, device cert, private key, public key; dir 0700) | `ls` (names only) |
| API secret `vista/demo/education-api/env` | `VISTA_IOT_ENABLED=true`, feedback worker + telemetry bridge + Twin enabled. **Missing:** `STAFF_TEMP_PASSWORD_ENABLED`, all `MAIL_*`, `SUPABASE_INVITE_REDIRECT_URL`. Only `STUDENT_TEMP_PASSWORD_ENABLED` exists | key names only; values not displayed |
| Robot entitlement / allocation | NOT verified (needs System Admin UI or DB) — ended 27/11 per handoff | — |

(The 30/11 handoff said `VISTA_IOT_ENABLED=false`; the live secret says `true`.)

## 2. PRs to merge into `develop` first (CI green)
`#300` (D-11 deprecation header, SMTP guide, tsc fixes, SO-101 checklist, this page) → then Codex's `#294` (assigned lab launch; deep link default OFF `VITE_VISTA_LAB_DEEP_LINK_ENABLED=false`) after a rebase. Desktop repo `vista_lab` `#12` (deep link handler; installer registers the protocol only when `APP_PROTOCOL_ENABLED=1`, currently 0) is **not** needed for this release.

## 3. Release (all owner actions)
1. Merge a develop→main PR (open a new one; #266 is already merged).
2. API secret: add the keys in §4 (Secrets Manager → `vista/demo/education-api/env`).
3. Approve `deploy-api`, then `deploy-web` (environment `aws-demo`). `schema-gate` must pass (no new migration).
4. Verify `/api/v1/version` = new main sha; `GET /api/v1/auth/staff/capabilities` → `staffDirectAccountsEnabled: true`, `mailConfigured: true`.
5. Production acceptance (below).

## 4. Secret keys to add
| Key | Value |
|---|---|
| `STAFF_TEMP_PASSWORD_ENABLED` | `true` |
| `SUPABASE_INVITE_REDIRECT_URL` | `https://skynex.best/accept-invitation` (also allow-list in Supabase Auth → URL configuration) |
| `MAIL_FROM`, `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT`, `MAIL_SMTP_USER`, `MAIL_SMTP_PASSWORD` | see `docs/education/SMTP_RESEND_SETUP.md` |

## 5. Production acceptance after deploy (four workflows)
WF-01: System Admin grants a fresh entitlement; School Admin creates an Instructor (e-mail ticked) → mail arrives → forced password change → allocates robot to a classroom. WF-02: course/lesson edit (two tabs: second save gets the "changed by someone else" message, nothing lost). WF-03: assigned lab run in simulation → telemetry, Twin, evidence object stored (D-03/D-08/D-09 retest). WF-04: instructor review → rubric (partial draft, explicit 0) → release → student sees result → Gradebook consistent.
