import { Prisma } from '@prisma/client';
import { practiceEvidenceSql, rubricTotals } from './lesson-completion';

/** A published classroom delivery of this module that the learner is enrolled in (the `lesson` query decides which). */
export interface DeliveryRow {
  assignment_id: string; classroom_assignment_id: string; title: string; instructions: string; allowed_blocks: string[] | null;
  constraints: unknown; challenge_title: string | null; challenge_description: string | null; max_attempts?: number | null;
}

interface AttemptRow {
  id: string; classroom_assignment_id: string; status: string; score: unknown; passed: boolean | null; submitted_at: Date | null;
  grading_released_at: Date | null; grading_release_origin: string | null; awarded: unknown; max: unknown;
}

const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

/** A grade the learner may see: released, or an auto-graded quiz. An unreleased score never leaves the server. */
function visibleResult(attempt: AttemptRow) {
  if (!attempt.grading_released_at && !(attempt.status === 'evaluated' && attempt.passed !== null)) return null;
  const points = num(attempt.awarded); const maxPoints = num(attempt.max);
  const fromRubric = attempt.grading_release_origin === 'instructor' && points !== null && maxPoints ? Math.round((points * 10000) / maxPoints) / 100 : null;
  const percent = num(attempt.score) ?? fromRubric;
  return { attemptId: attempt.id, percent, points: fromRubric === null ? null : points, maxPoints: fromRubric === null ? null : maxPoints, autoGraded: attempt.grading_release_origin === 'system_auto' };
}

/**
 * Every delivery of the module with the learner's OWN state on it, so that each activity can show its own practice.
 * "Completed" is the same rule that completes the module, and it is satisfied by any attempt: a later, weaker attempt never removes it.
 */
export async function lessonAssignments(db: { $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T> }, learnerId: string, lessonId: string, deliveries: DeliveryRow[]) {
  if (!deliveries.length) return [];
  const ids = deliveries.map((d) => d.classroom_assignment_id);
  const attempts = await db.$queryRaw<AttemptRow[]>`
    SELECT att.id,att.classroom_assignment_id,att.status,att.score,(att.result_snapshot->>'passed')::boolean AS passed,att.submitted_at,
      att.grading_released_at,att.grading_release_origin,rubric.awarded,rubric.max
    FROM public.learning_assignment_attempts att
    LEFT JOIN LATERAL (${rubricTotals(Prisma.sql`att.id`)}) rubric ON true
    WHERE att.learner_user_id=${learnerId}::uuid AND att.classroom_assignment_id = ANY(${ids}::uuid[])
    ORDER BY att.attempt_number DESC`;
  const evidence = await db.$queryRaw<Array<{ attempt_id: string; completed_at: Date }>>`
    SELECT practice.attempt_id,practice.completed_at FROM (${practiceEvidenceSql(learnerId, Prisma.sql`sec.lesson_id=${lessonId}::uuid`)}) practice`;

  return deliveries.map((delivery) => {
    const own = (attempts ?? []).filter((a) => a.classroom_assignment_id === delivery.classroom_assignment_id);
    const constraints = (delivery.constraints ?? {}) as { kind?: string; language?: string; templateId?: string };
    const active = own.find((a) => a.status === 'in_progress') ?? null;
    const handedIn = own.filter((a) => a.status !== 'in_progress');
    const latest = handedIn[0] ?? null;
    const done = own.map((a) => ({ attempt: a, at: (evidence ?? []).find((e) => e.attempt_id === a.id)?.completed_at ?? (constraints.kind === 'knowledge_check' && a.status === 'evaluated' && a.passed ? a.submitted_at : undefined) })).filter((d) => d.at !== undefined);
    // The best released grade counts; for a finished practice it is the best among the attempts that finished it.
    const graded = (done.length ? done.map((d) => d.attempt) : handedIn).map(visibleResult).filter((r) => r !== null).sort((a, b) => (b!.percent ?? -1) - (a!.percent ?? -1));
    const maxAttempts = delivery.max_attempts ?? null;
    return {
      id: delivery.assignment_id,
      classroomAssignmentId: delivery.classroom_assignment_id,
      title: delivery.title,
      instructions: delivery.instructions,
      allowedBlocks: delivery.allowed_blocks ?? [],
      constraints: delivery.constraints,
      challengeTitle: delivery.challenge_title,
      challengeDescription: delivery.challenge_description,
      language: constraints.language ?? null,
      templateId: constraints.templateId ?? null,
      maxAttempts,
      submittedCount: handedIn.length,
      attemptsLeft: maxAttempts === null ? null : Math.max(0, maxAttempts - handedIn.length),
      activeAttempt: active ? { id: active.id, status: active.status } : null,
      latestAttempt: latest ? { id: latest.id, status: latest.status, submittedAt: latest.submitted_at, released: Boolean(latest.grading_released_at), score: visibleResult(latest)?.percent ?? null } : null,
      pendingReview: own.some((a) => a.status === 'submitted' && !a.grading_released_at),
      completed: done.length > 0,
      completedAt: done.map((d) => d.at).filter(Boolean).sort((a, b) => +a! - +b!)[0] ?? null,
      result: graded[0] ?? null,
    };
  });
}
