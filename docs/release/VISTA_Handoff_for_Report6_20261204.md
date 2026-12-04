# Handoff to Claude 02 (Report 6) — evidence-backed, 2026-12-04

Report 6 (`Report6/`) is **not edited here**. Nothing below is invented: where evidence does not exist it says so.

**Production:** Web `https://skynex.best` · API `https://api.skynex.best` · commit `84aa30f319763392b06500a151699b8dc4765ef4` (API and Web verified; DB R/V/W/X applied, X postflight 106/0). **Production Accepted: NOT YET** (see `VISTA_Production_E2E_Runbook_20261204.md`; if still pending when you read this, describe Production as "deployed, acceptance in progress").

| # | Needed | Source of truth (existing files) | Evidence status |
|---|---|---|---|
| 1 | WF01–WF04 functionality | `docs/acceptance/WF01_WF04_MATRIX.md`, `WF03_ACCEPTANCE_REPORT.md`, `docs/release/VISTA_WF01_WF04_Screen_Acceptance_20261203.md` | local PASS (spec results); Production screens pending |
| 2 | Production URLs | above; `VISTA_Production_Evidence_20261204.md` | verified live |
| 3 | Screenshots | `Report6/evidence/` (30/11 Production captures), `docs/release/evidence_20261203/*.png` (4 LOCAL screens: Ask instructor ×2, Device support, Support inbox) | **no Production screenshot of the new features exists yet**; label local ones "local" |
| 4 | School Admin | `docs/guides/SCHOOL_ADMIN_EDGE_DEVICE_GUIDE.md`, `TECHNICAL_SUPPORT_GUIDE.md`, Report 6 §School Admin | guides exist |
| 5 | Instructor | `docs/guides/STUDENT_LEARNING_SUPPORT_GUIDE.md` (instructor part), `docs/release/REPORT_6_USER_GUIDE.md` | exist |
| 6 | Student | same files + `VISTA_Demo_Script_2026-12-04.md` §3/§3B | exist |
| 7 | System Admin | `TECHNICAL_SUPPORT_GUIDE.md` (operator inbox, warranty record) | exists |
| 8 | Edge install/enroll | `UBUNTU_EDGE_DEVICE_INSTALLATION.md`, `EDGE_PRODUCTION_ENROLLMENT_20261204.md` | install guide verified locally; Production enrollment **pending** |
| 9 | Desktop setup/calibration/teleop | `DESKTOP_FRESH_MACHINE_ONBOARDING.md`, `docs/guides/calibration.md`, `teleoperation.md`, `VISTA_Desktop_Release_Readiness_20261204.md` | onboarding implemented/tested in isolation; **not** released, **not** tested on a clean computer |
| 10 | Warranty / technical support | `TECHNICAL_SUPPORT_GUIDE.md`, `docs/policies/WARRANTY_AND_MAINTENANCE_POLICY_DRAFT.md` | feature live in Production; policy is a **DRAFT** (`PENDING_OWNER_POLICY_APPROVAL`) |
| 11 | Student Ask Instructor | `STUDENT_LEARNING_SUPPORT_GUIDE.md` | feature live in Production |
| 12 | Acceptance evidence | `VISTA_Final_Acceptance_Matrix_20261203.md` (latest addenda), `VISTA_Production_Evidence_20261204.md`, `docs/operations/INCIDENT_RW_POSTFLIGHT_20261203.md` | statuses are authoritative; copy them, do not upgrade them |
| 13 | Limitations | `VISTA_Known_Limitations.md` | current |

**Rules for Report 6:** simulation only (no robot is controlled by Python Lab/Edge); Physical SO-101 = `OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE`; Desktop v0.1.1 = not released; academic content = `PENDING_ACADEMIC_DECISION`; warranty policy = draft; no Production E2E screenshots exist until the harness/manual rows run.
