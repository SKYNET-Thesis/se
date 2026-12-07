/**
 * Test seed for the robot execution DB specs: the simulation run behind a submission. Since PR-W1 an Instructor can only approve a program whose run completed
 * in MuJoCo, so a submission without this row (or with `engine` other than mujoco) is refused. Pass `engine: "mock"` to seed the refused case.
 */
export async function attachSimulationJob(
  db: { $queryRaw: (...a: any[]) => Promise<any>; $executeRaw: (...a: any[]) => Promise<any> },
  seed: { organizationId: string; learnerUserId: string; classroomId: string; submissionId: string; engine?: string; state?: string },
): Promise<string> {
  const engine = seed.engine ?? "mujoco"; const state = seed.state ?? "COMPLETED";
  const result = JSON.stringify({ simulation: { ok: true, engine } });
  const [job] = await db.$queryRaw`
    INSERT INTO public.python_lab_jobs(organization_id, learner_user_id, classroom_id, state, source_code, source_sha256, idempotency_key, result, finished_at)
    VALUES (${seed.organizationId}::uuid, ${seed.learnerUserId}::uuid, ${seed.classroomId}::uuid, ${state}, 'robot.home()', repeat('a', 64), ${`seed-${seed.submissionId}`}, ${result}::jsonb,
            CASE WHEN ${state} IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN now() ELSE NULL END)
    RETURNING id::text AS id`;
  await db.$executeRaw`UPDATE public.learning_submissions SET submitted_workspace = jsonb_build_object('language', 'python', 'jobId', ${job.id}::text) WHERE id=${seed.submissionId}::uuid`;
  return job.id as string;
}
