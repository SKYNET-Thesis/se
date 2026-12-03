# Production Edge E2E report — 2026-12-03

**Verdict: `NOT RUN — BLOCKED`.** Production has neither scope R-V nor the API that serves `/devices/*` and `/me/python-jobs`, so there is nothing to enroll an Edge device against. No Production action was taken.

| Step | Production | Local evidence (disposable stack) |
|---|---|---|
| School Admin adds a device on `/school/devices`, gets a one-time code | BLOCKED (R-V + deploy) | `edge-devices.spec.ts` (UI → code → enroll → Online → revoke; single-use and expiry; other school isolated) |
| `vista-edge enroll --api <Production API> --code <code>` on the owner's Ubuntu | BLOCKED | the systemd user service `vista-edge-agent` is installed and healthy against the **local** API only; its Production switch needs owner approval |
| Student Python Lab → Run simulation → `COMPLETED`, `mujoco` | BLOCKED | `python-lab.spec.ts`; real agent E2E 38/38 (`edge/ubuntu-agent/e2e/run_local_e2e.py`) |
| Submit to a Python assignment; Instructor sees it | BLOCKED | covered in `python-lab.spec.ts` |
| Invalid program / 500° refused; "Run on real robot" disabled; `mode=physical` refused | BLOCKED | `python-lab.spec.ts`, plan/guard unit tests, DB CHECK `mode='simulation'` |
| Learning-support and technical-support scenarios | only after **W** is approved and applied | `support.spec.ts` (local) |

Acceptance rule (unchanged): ACCEPTED only with the five criteria of `VISTA_Release_Approval_Table.md` observed on Production with demo accounts the owner types in.
