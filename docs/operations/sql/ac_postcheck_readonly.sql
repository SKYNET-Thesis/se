-- Read-only. Run AFTER migration AC, and once more after the new API is deployed. Changes nothing.
BEGIN TRANSACTION READ ONLY;
-- 1. Expect ..._one_active_per_robot and ix_python_robot_executions_queue present, ..._one_open_per_robot absent.
SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='python_robot_executions' ORDER BY 1;
-- 2. Expect NO rows: a robot with more than one claimed/running program.
SELECT robot_id, count(*) FROM public.python_robot_executions WHERE state IN ('CLAIMED','RUNNING') GROUP BY robot_id HAVING count(*) > 1;
-- 3. Expect NO rows: one submission waiting or running more than once (possible only if the OLD API approved during the window). Revoke the surplus in the Web UI.
SELECT submission_id, count(*) FROM public.python_robot_executions WHERE state IN ('APPROVED','CLAIMED','RUNNING') GROUP BY submission_id HAVING count(*) > 1;
ROLLBACK;
