import { createHash, randomUUID } from "node:crypto";

/**
 * Test seed for the robot execution DB specs: a FINAL submission together with the simulation run behind it.
 *
 * Production order (python-lab-submission.service -> programming.service.submit): the student's simulation job exists and is COMPLETED first, then the
 * submission row is INSERTed already carrying its frozen `submitted_workspace` ({language, jobId, sourceSha256, source}). Migration J then makes a
 * submitted/reviewed row immutable (trigger guard_learning_submission_attempt), so a seed must never UPDATE `submitted_workspace` afterwards. This helper
 * follows the production order and leaves the trigger, the approval rules and the immutability untouched.
 *
 * Since PR-W1 an Instructor can only approve a program whose run completed in MuJoCo, so a submission without this job (or with `engine` other than
 * mujoco, or a job that is not COMPLETED) is refused. Pass `engine: "mock"` / `state` to seed those refused cases.
 */
export type SeedDb = {
  $queryRaw: (...a: any[]) => Promise<any>;
  learning_submissions: { create: (args: { data: any }) => Promise<{ id: string }> };
};

const SOURCE = "robot.home()";

export async function createSubmissionWithSimulation(
  db: SeedDb,
  seed: {
    organizationId: string; learnerUserId: string; classroomId: string; assignmentId: string; attemptId: string;
    submittedProgram: Record<string, unknown>; engine?: string; state?: string; status?: "submitted" | "reviewed";
  },
): Promise<{ submission: { id: string }; jobId: string }> {
  const engine = seed.engine ?? "mujoco"; const state = seed.state ?? "COMPLETED";
  const sha = createHash("sha256").update(SOURCE).digest("hex");
  const result = JSON.stringify({ simulation: { ok: true, engine } });
  const [job] = await db.$queryRaw`
    INSERT INTO public.python_lab_jobs(organization_id, learner_user_id, classroom_id, state, source_code, source_sha256, idempotency_key, result, finished_at)
    VALUES (${seed.organizationId}::uuid, ${seed.learnerUserId}::uuid, ${seed.classroomId}::uuid, ${state}, ${SOURCE}, ${sha}, ${`seed-${randomUUID()}`}, ${result}::jsonb,
            CASE WHEN ${state} IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN now() ELSE NULL END)
    RETURNING id::text AS id`;
  const submission = await db.learning_submissions.create({
    data: {
      assignment_id: seed.assignmentId, learner_user_id: seed.learnerUserId, attempt_id: seed.attemptId, status: seed.status ?? "submitted", submitted_at: new Date(),
      submitted_workspace: { language: "python", jobId: job.id, sourceSha256: sha, source: SOURCE },
      submitted_program: seed.submittedProgram,
    },
  });
  return { submission, jobId: job.id as string };
}
