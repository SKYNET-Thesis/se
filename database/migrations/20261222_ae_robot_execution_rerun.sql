-- AE: an Instructor may let the Operator run one approved program again inside its Lab Session. Additive only: three nullable columns and two indexes.
-- An existing approval is NOT widened: rerun_granted_at is NULL for every row until an Instructor grants it. Run by the SQL release runner; never by Prisma.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.python_robot_executions') IS NULL THEN
    RAISE EXCEPTION 'python_robot_executions (AA) is required';
  END IF;
END $$;
ALTER TABLE public.python_robot_executions ADD COLUMN IF NOT EXISTS rerun_granted_at timestamptz;
ALTER TABLE public.python_robot_executions ADD COLUMN IF NOT EXISTS rerun_granted_by_user_id uuid REFERENCES public.users(id);
ALTER TABLE public.python_robot_executions ADD COLUMN IF NOT EXISTS rerun_of uuid REFERENCES public.python_robot_executions(id);
CREATE INDEX IF NOT EXISTS ix_python_robot_executions_rerun_of ON public.python_robot_executions (rerun_of) WHERE rerun_of IS NOT NULL;
-- one waiting or running rerun per approval: a double click or a second station cannot queue two
CREATE UNIQUE INDEX IF NOT EXISTS ux_python_robot_executions_one_open_rerun ON public.python_robot_executions (rerun_of) WHERE rerun_of IS NOT NULL AND state IN ('APPROVED','CLAIMED','RUNNING');
COMMIT;
