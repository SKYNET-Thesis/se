# PR-SEC-1: device-robot binding (F-B), Station reconcile (F-A), Operator STOP (F-D), F-C audit

## F-B — device ↔ robot binding (backend, no migration)
`robot_devices.robot_id` already exists. After this change an Edge/Desktop device may see or claim an execution only when
`device.robotId === execution.robot_id` (plus the existing checks: same school, active device, APPROVED and unexpired, entitled/allocated robot).

| Case | Result |
|---|---|
| device bound to the execution's robot | ALLOW |
| device bound to another robot / another school / suspended / revoked | DENY (`EXECUTION_NOT_FOUND`, not listed) |
| device with no robot (`robot_id IS NULL`) | pending list is empty, claim denied: an unbound device never defaults to a robot |
| second device on an already-claimed execution | DENY |
| expired execution / robot no longer allocated | DENY (unchanged lifecycle rechecks) |
| heartbeat from a device that is not bound | answers `stop: true` and never advances the state |

There is no "physical=false allows every robot" exception. A fake-follower device is registered through the normal admin API with the fake robot's `robotId`.
**Operational note:** every Edge/Desktop device that runs Robot Executions MUST be registered with a `robotId`. A device registered without one stops receiving work until the School Admin re-registers it with the Robot Resource (no data is changed automatically; Production devices must be checked by the Owner before release).

## F-A — Station reconcile (Desktop)
`StationBinding.reconcile()` is called after the Operator gate by `program:list`, `program:preflight` and `program:start`. It asks the BACKEND (`/devices/me`, signed with the Edge identity's own key) and requires:
Operator's verified school = Station's pinned school = Edge Identity's school; the device is bound to a Robot Resource and it is the Station's resource. It fails closed on: no pin, no identity, unreachable/rejected/suspended/revoked identity, unbound or wrong-resource device. No result is cached. Only a reason code is logged. Switching the Station's school already logs the Operator out.
Contract gap: none for these checks. The per-execution school is implicit (the backend only ever lists executions of the device's own school), so no extra client-side check was added.

## F-D — STOP channels
`edge:disconnect`, `edge:calibration-stop`, `edge:teleop-disable`, `edge:teleop-estop`, `edge:teleop-disconnect` no longer need a Student/local session (they still need nothing else). `edge:connect`, arm, start channels are unchanged. The Edge methods behind them only release, disable, disconnect or latch the E-stop.

## F-C — Operator revoked while an execution is running (read-only audit, NO behaviour changed)
Observed behaviour:
- A revoked/expired Operator cannot list, preflight or start anything: every guarded call and the 15 s re-check fail closed.
- `onRevoked` only disarms LeLab and stops LeLab motion. It does NOT stop a running `vista_edge.robot_execution` child: the program keeps running to its end.
- Who stops it: the Operator's `program:stop` (never blocked), the physical E-stop, the server (heartbeat answers `stop`, Web `robot-executions/:id/stop`, lab-session end/expiry, DEVICE_LOST after 180 s without heartbeat), or the program finishing.
- Device lifetime and reservation are independent of the Operator's token: they follow the device credential and the server-side state machine.

Proposed policy for Owner decision (not implemented): on Operator revocation while an execution is RUNNING, Desktop calls `programs.stop()` (same graceful stop as `program:stop`) and logs `operator_revoked_stop`; the server keeps its own STOP paths. Alternative: let the current run finish but forbid any new start (today's behaviour). Recommended: graceful STOP, because the person who authorised the motion no longer has the authority.
