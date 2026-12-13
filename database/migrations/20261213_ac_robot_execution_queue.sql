-- Migration AC (additive, idempotent): the Operator queue may hold SEVERAL approved programs for one robot; only ONE may be claimed or running at a time.
-- Before: ux_python_robot_executions_one_open_per_robot allowed a single row in ('APPROVED','CLAIMED','RUNNING') per robot, so a second Instructor approval was refused (ROBOT_BUSY)
--         and a class of 10 could never have 6 approved programs waiting for the Operator.
-- After:  ux_python_robot_executions_one_active_per_robot allows a single row in ('CLAIMED','RUNNING') per robot (the physical exclusivity is unchanged: a robot never runs two
--         programs at once; a second claim fails with a unique violation the API reports as ROBOT_BUSY) and any number of 'APPROVED' rows wait in the queue.
-- No row is changed. The old index is dropped only after the new, stricter-per-state one exists, so the exclusivity is never absent.
CREATE UNIQUE INDEX IF NOT EXISTS ux_python_robot_executions_one_active_per_robot ON public.python_robot_executions(robot_id) WHERE state IN ('CLAIMED','RUNNING');
CREATE INDEX IF NOT EXISTS ix_python_robot_executions_queue ON public.python_robot_executions(robot_id, created_at, id) WHERE state = 'APPROVED';
DROP INDEX IF EXISTS public.ux_python_robot_executions_one_open_per_robot;
