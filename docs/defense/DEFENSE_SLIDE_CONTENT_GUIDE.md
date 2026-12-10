# Defense slide content guide (Feedback 1)

**Purpose:** a content guide for the team. It is not a finished deck. The supervisor asked the team to rebuild the slides themselves, so this file gives structure, key messages, what to draw and which evidence to cite; the wording, layout and design are the team's.
**Feedback 1 stays PARTIAL until the team confirms the slides are finished.**

Rules for every slide: one message; few words; every number from a real report; no marketing adjectives; no claim of VLA, dual-arm, real-camera or physical acceptance unless the evidence line below says so.

## Suggested outline (≈ 15 slides, 20 min + demo)
| # | Slide | Key message | Draw / show yourself | Evidence to cite |
|---|---|---|---|---|
| 1 | Title, team, supervisor | — | — | — |
| 2 | Problem | Teaching robot programming needs hardware, a safe path from block code to real code, and a teacher in control | A simple "student → robot" picture with the teacher in the middle | Report 1 problem statement |
| 3 | Objectives | Web-only learning for students; teacher grades and approves; operator runs the robot | 3 actor boxes | Master plan decisions AD-1…AD-6 |
| 4 | Architecture | Two apps (Web LMS, Desktop Lab Station) on one shared server and database | Redraw the diagram in `DEFENSE_ARCHITECTURE_EXPLANATION.md` | that file |
| 5 | Main workflow | Student → simulation → submit → instructor grade → approval → operator → result | One horizontal swim-lane | `DEFENSE_DEMO_SCRIPT.md` |
| 6 | Learning path | Level 1 Blockly, Level 2 Python, same five `robot.*` commands | Blocks next to generated Python | `blocklyToPython.ts`, the five API commands |
| 7 | MuJoCo simulation | Run & Evaluate runs MuJoCo; the Digital Twin plays automatically; PASS only from MuJoCo | Screenshot of Python Lab + Twin | `FINAL_RELEASE_2026-12-09/shots`, `ui5-shots` |
| 8 | Grading vs Approval | Two separate teacher actions; approval freezes plan + SHA-256, expires in 10 min | Two buttons, one frozen-plan icon | `FINAL_RELEASE_V2_2026-12-09.md` |
| 9 | Desktop robot execution | Only the Operator runs the robot; claim, heartbeat, STOP, result | Screenshot of Approved Programs / UI5 modal | `ui5-shots` |
| 10 | Course management | Course JSON/XLSX import & export is separate from program submission and from approved-execution delivery | Three arrows with different colours | `FEEDBACK5_UI_EDITOR_COURSE_VERIFICATION.md` |
| 11 | Testing | Counts by layer and what is *not* automated | Table from `TEST_AUTOMATION_COVERAGE_MATRIX.md` | that file; CI results only if a GitHub run exists |
| 12 | Results | Local simulation workflow accepted; physical robot status exactly as the acceptance report states | Evidence table | `VISTA_Physical_SO101_Acceptance_Report.md`, Final Release V2 report |
| 13 | AI / VLA status | A real SO-101 VLA checkpoint ran locally; its output is refused by the validator until units are verified; not connected to the robot | Pipeline with the validator box highlighted | `VLA_INTEGRATION_REPORT.md` |
| 14 | Limitations | Production DB/flags not verified; physical acceptance open; CI not run on GitHub; VLA partial | Plain list | `VISTA_SUPERVISOR_FEEDBACK_FINAL_ACCEPTANCE.md` |
| 15 | Future work / thanks | Units mapping, camera pipeline, Desktop adapter | — | `VLA_INTEGRATION_REPORT.md` §4 |

## Real screenshots to use (do not use mock-ups)
Take them from the Final Release folders `FINAL_RELEASE_2026-12-09/shots` and `ui5-shots`, or capture new ones during the rehearsal on the local demo stack (`scripts/defense_demo_local.sh up`). Hide any email, token and URL with a key.

## Presenter split
No split is documented in the repository. The team decides; a natural cut is: Problem/Objectives/Architecture (one person), Student & Instructor workflow + demo (one person), Desktop/Operator, Testing, VLA & limitations (one person).

## Do not write on slides
"AI-powered", "revolutionary", "fully automated", "VLA controls the robot", "dual-arm", "production-ready" (the Production release is not verified), "7/7 requirements".
