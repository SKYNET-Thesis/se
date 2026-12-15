-- Rollback of migration AC. REHEARSAL / EMERGENCY ONLY; never against Production without the Owner's written approval and a verified backup.
-- Safe ONLY while no robot has more than one open execution. Otherwise the unique index cannot be rebuilt: first stop or cancel the extra APPROVED rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.python_robot_executions WHERE state IN ('APPROVED','CLAIMED','RUNNING') GROUP BY robot_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'AC rollback refused: a robot still has more than one open execution (cancel the surplus APPROVED rows first)';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS ux_python_robot_executions_one_open_per_robot ON public.python_robot_executions(robot_id) WHERE state IN ('APPROVED','CLAIMED','RUNNING');
DROP INDEX IF EXISTS public.ux_python_robot_executions_one_active_per_robot;
DROP INDEX IF EXISTS public.ix_python_robot_executions_queue;
