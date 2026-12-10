# Defense demo — recovery and fallback

Principle: never replace a live step with a recording and call it live. If something fails, say what failed, show the evidence file, continue with the next part.

| Failure | Detect | Recovery | Honest wording |
|---|---|---|---|
| No internet / Production slow | Login or health fails | Switch to the local stack (`scripts/defense_demo_local.sh up`, ~2 min; start it before the session) | "We run the same release on an isolated local server." |
| Simulation Edge offline | Run & Evaluate reports Edge offline after ~20 s | Start the simulation agent (see `docs/acceptance/closure/harness`), or cancel and show the stored run of the prepared QA submission | "No simulator is online right now; here is the stored result of the same program." |
| MuJoCo run fails or is slow | Job Failed/Timed out | Press Run & Evaluate again (idempotent); if still failing, use the pre-submitted QA submission for Parts C–D | State that the live simulation failed |
| Approval expired (600 s) | Desktop shows "not started in time" | Instructor approves again (C5), Operator continues | Normal behaviour: approvals expire |
| Desktop cannot list programs | Empty list | Check the Operator account, Lab Session, school; confirm the Edge release path; restart the Desktop (never restart the station's Edge Agent service) | |
| Desktop / Edge crash | Window closes | Reopen; unfinished results are kept in the durable outbox and delivered when the API is reachable | |
| Robot not available / physical part not authorised | — | Run Part D with the **fake follower**; say so explicitly. Show `QA1_WEB_DESKTOP_FAKE_FOLLOWER_2026-12-09.md` and the Release V2 report | "Physical SO-101 acceptance of this release is a separate step that is not claimed." |
| Student result not visible on Web | Card empty | Reload; check the execution state in the Instructor dialog (`View Result`) | |
| Operator login works but Start leaves the execution `APPROVED` and the Desktop shows `MODEL_MISSING` | Desktop result panel | Copy the SO-101 model folder (`web/robot-edu/public/assets/so101`) to the Desktop user-data `model/` | Station setup issue, not a failed program |
| Approved Programs list is empty although the Instructor approved | Empty list | The Edge device must be bound to **that robot** (SEC-1). Check the binding in School Admin → Devices; re-provision through the official flow, never SQL | "The server only shows a station the programs of its own robot." |
| `engineVersion` is 4.x or Run & Evaluate fails the MuJoCo check | Evaluation card / agent log | Reinstall the Edge requirements (`mujoco==3.17.0`) | |
| VLA question that goes beyond the registry | — | Say what `EVO1_VLA_INTEGRATION_REPORT.md` §4 says; do not improvise | "That level is not verified." |
| Anything unexpected near the robot | — | Press STOP (Desktop or Web). Stop first, discuss afterwards | |

Not allowed: playing a video of a robot run as if live; editing the database during the demo; enabling physical flags on the spot.
