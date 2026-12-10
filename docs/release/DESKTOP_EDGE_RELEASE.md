# Desktop 0.3.7 + Edge `09a6fc6` — install, upgrade, rollback

Not installed on any Station. Execute only with Owner approval; never during a live class.

## Artifacts (`FINAL_RELEASE_2026-12-09/`)
- `desktop-0.3.7/VISTA Lab Station-0.3.7-amd64.deb` sha256 `454fbac6b764e203a4eee31b7c600b43998c45ef85b7f879fc16d249123774bb`
- `desktop-0.3.7/VISTA Lab Station-0.3.7-x86_64.AppImage` sha256 `a30f64c26e03df51efc2de28d3aed70bca5b965cc4ccc4e2344a034341d4b463`
- `edge-runtime/vista-edge-runtime-09a6fc6.tar.gz` sha256 `fd7fb1d80a26be109090bfdb301c05941c515d64c7c3d0bff27d5b0aa1877b7c`

## Install / upgrade
1. Verify checksums (`sha256sum -c SHA256SUMS`).
2. Stop any running program execution; confirm no APPROVED/RUNNING execution for the robot; drain the outbox (open Approved Programs once while online).
3. Back up the Desktop profile and the current `execution.json`.
4. Extract the Edge tarball next to existing releases (`release-09a6fc6/`); run `preflight.sh`; check `MANIFEST.sha256`.
5. Install the .deb (`sudo dpkg -i`) or run the AppImage.
6. Point `execution.json` `agentDir` to `.../release-09a6fc6/agent` (keep identity/commissioning values unchanged).
7. Open Desktop: title must show `0.3.7 (58b4ada)`; sign in as Operator (`robot.control`); check Approved Programs lists; do not run a physical program until the Owner starts physical acceptance.

## Rollback
1. Stop executions. 2. Reinstall the previous Desktop package. 3. Restore `execution.json` from backup (old `agentDir`). 4. Keep `release-09a6fc6/` for forensics; do not delete the Edge outbox/token files.
