# Defense demo checklist

Tick each item the evening before and again 30 minutes before. "Evidence" = what you can show if asked.

## Environment
- [ ] Laptop on power; 14 GiB RAM machine has ≥ 6 GiB free before starting; no other heavy jobs
- [ ] Internet works **or** the local stack is up (`scripts/defense_demo_local.sh up`, health 200)
- [ ] Simulation Edge agent online (the Run & Evaluate panel reports an Edge online; MuJoCo engine, not mock)
- [ ] Browser profiles: Student L1, Student L2, Instructor already signed in on separate windows; no saved real passwords on screen
- [ ] Edge pinned to **MuJoCo 3.17.0** (`pip show mujoco`); 4.x was never accepted
- [ ] Desktop 0.3.7 installed on the station PC (title shows `0.3.7 (58b4ada)`); Edge release `09a6fc6` selected in `execution.json`

## Data
- [ ] Six demo accounts sign in (System Admin, School Admin, Instructor, Student L1, Student L2, Operator)
- [ ] Level 1, Level 2 and Theory classrooms exist; students enrolled
- [ ] Practical course and theory course visible; Blockly 1/2 and Python 1/2 published
- [ ] Operator account holds `robot.control` (Production: NOT VERIFIED until the Owner confirms)
- [ ] Idempotency check: `scripts/defense_demo_inventory.sh` before and after re-running the seed and `scripts/defense_demo_device.py` — no difference (done 2026-12-10 on the local stack)
- [ ] Edge device is **bound to the demo robot through the official device API** (`defense_demo_device.py`; never SQL). `GET /devices/me/robot-executions` returns only that robot's approvals
- [ ] Desktop user-data `model/` holds the SO-101 URDF + meshes (else `MODEL_MISSING` and the approval stays APPROVED)
- [ ] No stale active Lab Sessions left from rehearsals (an old session changes what the approval dialog shows)

## Safety
- [ ] No physical flag is switched on unless the Owner decided so and two people are at the robot with the stop control in reach
- [ ] Default in the approval dialog is Fake Follower; the real option is not pre-selected
- [ ] SO-101 physical acceptance for this release: **not done** — do not announce a physical run as proven

## Just before Part D
- [ ] Lab Session active
- [ ] Approval made less than 10 minutes ago (it expires after 600 s)
- [ ] Operator logged in on the Desktop

## VLA introduction (separate)
- [ ] AI Models page shows the Evo-1 entry with the licence warning; no screen claims a working VLA
- [ ] Presenter has read `EVO1_VLA_INTEGRATION_REPORT.md` §4 acceptance levels

## After
- [ ] Stop the stack (`scripts/defense_demo_local.sh down`); do not leave an approval or Lab Session open
