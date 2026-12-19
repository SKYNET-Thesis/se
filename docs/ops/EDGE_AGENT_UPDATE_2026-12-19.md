# Edge Agent (simulation service) — safe update, 2026-12-19

## What is running (verified on the Owner's machine)
- `vista-edge-agent.service` (user unit) runs `~/.local/share/vista-edge/venv/bin/python -m vista_edge.agent run ...` with
  `WorkingDirectory=~/.local/share/vista-edge/agent`. That directory is the code of **release-4fa1fb5 (2026-12-05)** (identical file hash).
- `release-4e32b06` (2026-12-15) is NOT the simulation service: it is the `agentDir` of the **Desktop** (`~/.config/vista-lab-station/execution.json`)
  and its `edge/ubuntu-agent/vista_edge` is identical to origin/main at 632d67c. Leave it alone.
- Right release for the simulation service: origin/main (= 4e32b06 code) **plus the heartbeat fix in this PR** (`IntervalTimer`, monotonic clock).

## Why update
`time.time() - last_hb > 15` stops firing after the wall clock is stepped backwards, so the Edge looks offline until the clock catches up.
The fix uses `time.monotonic()`; wall time stays in log/business timestamps. Heartbeat is marked only after a successful call, so a failed one is retried next pass.

## Update (run only when no job is RUNNING; keep identity, API, model dir and unit file unchanged)
```bash
# 1. confirm nothing is mid-run (journal shows no job handled in the last minute)
journalctl --user -u vista-edge-agent --since "2 min ago" | grep -E '"event": "(job|sim)' | tail -5
# 2. stage the new code next to the old one (after the PR is merged; replace <SHA> with the merged commit)
cd ~/.local/share/vista-edge && git clone --depth 1 git@github.com:SKYNET-Thesis/se.git release-<SHA> && git -C release-<SHA> checkout <SHA>
# 3. swap only the vista_edge package; the old one is kept as agent.backup-20261219
cp -a agent agent.backup-20261219 && rm -rf agent/vista_edge && cp -a release-<SHA>/edge/ubuntu-agent/vista_edge agent/vista_edge
# 4. restart the user unit (same unit, same identity, same VISTA_SO101_MODEL_DIR) and verify
systemctl --user restart vista-edge-agent.service && sleep 5 && journalctl --user -u vista-edge-agent -n 5 --no-pager
```
Rollback: `rm -rf agent/vista_edge && cp -a agent.backup-20261219/vista_edge agent/vista_edge && systemctl --user restart vista-edge-agent.service`.
Restarting does not create duplicate work: jobs are claimed with a lease and results are idempotent for the claimant.
