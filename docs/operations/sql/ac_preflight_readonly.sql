-- Read-only. Run BEFORE migration AC (and again right before the deploy). Changes nothing.
BEGIN TRANSACTION READ ONLY;
-- 1. Robot programs still open. Expect no rows before the release; otherwise wait for them or revoke them in the Web UI.
SELECT state, count(*) FROM public.python_robot_executions WHERE state IN ('APPROVED','CLAIMED','RUNNING') GROUP BY state;
-- 2. Indexes on the table. Before AC: ..._one_open_per_robot present, ..._one_active_per_robot and ix_python_robot_executions_queue absent.
SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='python_robot_executions' ORDER BY 1;
-- 3. Row counts per state; keep this output to compare with the post-check (AC touches no row).
SELECT state, count(*) FROM public.python_robot_executions GROUP BY state ORDER BY 1;
ROLLBACK;
