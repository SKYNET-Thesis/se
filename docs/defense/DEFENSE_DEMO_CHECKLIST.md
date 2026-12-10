# Defense demo checklist

Tick each item the evening before and again 30 minutes before. "Evidence" = what you can show if asked.

## Environment
- [ ] Laptop on power; 14 GiB RAM machine has ≥ 6 GiB free before starting; no other heavy jobs
- [ ] Internet works **or** the local stack is up (`scripts/defense_demo_local.sh up`, health 200)
- [ ] Simulation Edge agent online (the Run & Evaluate panel reports an Edge online; MuJoCo engine, not mock)
- [ ] Browser profiles: Student L1, Student L2, Instructor already signed in on separate windows; no saved real passwords on screen
- [ ] Desktop 0.3.7 installed on the station PC (title shows `0.3.7 (58b4ada)`); Edge release `09a6fc6` selected in `execution.json`

## Data
- [ ] Six demo accounts sign in (System Admin, School Admin, Instructor, Student L1, Student L2, Operator)
- [ ] Level 1, Level 2 and Theory classrooms exist; students enrolled
- [ ] Practical course and theory course visible; Blockly 1/2 and Python 1/2 published
- [ ] Operator account holds `robot.control` (Production: NOT VERIFIED until the Owner confirms)
- [ ] Idempotency check: re-run the seed once on the local stack, counts unchanged

## Safety
- [ ] No physical flag is switched on unless the Owner decided so and two people are at the robot with the stop control in reach
- [ ] Default in the approval dialog is Fake Follower; the real option is not pre-selected
- [ ] SO-101 physical acceptance for this release: **not done** — do not announce a physical run as proven

## Just before Part D
- [ ] Lab Session active
- [ ] Approval made less than 10 minutes ago (it expires after 600 s)
- [ ] Operator logged in on the Desktop

## After
- [ ] Stop the stack (`scripts/defense_demo_local.sh down`); do not leave an approval or Lab Session open
