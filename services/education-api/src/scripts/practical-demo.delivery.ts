import { applyPatch, practicalConstraintPatch } from '../modules/learning/practical-content';
import type { DemoPractical } from './so101-practical-demo.data';

/**
 * The create-assignment payload of one demo practical: what an instructor would send to POST classrooms/:id/assignments. Pure.
 * The content goes through the same validators the API uses (practical-content.ts → starter workspace generator, simulation criteria parser).
 */
export function practicalConstraints(practical: DemoPractical, templateId?: string): Record<string, unknown> {
  const authored = practicalConstraintPatch(practical.language, {
    ...(practical.language === 'python' ? { starterCode: practical.starterCode } : { starterWorkspace: practical.starterWorkspace }),
    simulationCriteria: practical.simulationCriteria,
  });
  return { ...applyPatch({}, authored), language: practical.language, hints: practical.hints, hintsEnabled: true, ...(templateId ? { templateId } : {}) };
}

/** The slice of the Prisma client that delivery uses, so the logic can be tested without a database. */
export interface DeliveryDb {
  learning_classrooms: { findUnique(args: { where: { id: string }; select: { id: true } }): Promise<{ id: string } | null> };
  learning_classroom_assignments: { findFirst(args: { where: { classroom_id: string; learning_assignments: { title: string; classroom_authored: true } }; select: { id: true } }): Promise<{ id: string } | null>; create(args: { data: Record<string, unknown> }): Promise<{ id: string }> };
  learning_assignments: { create(args: { data: Record<string, unknown> }): Promise<{ id: string }> };
  learning_rubric_criteria: { create(args: { data: Record<string, unknown> }): Promise<unknown> };
  $transaction<T>(fn: (tx: DeliveryDb) => Promise<T>): Promise<T>;
}

export interface DeliveryResult { key: string; created: boolean }

/**
 * Puts the demo practicals into ONE existing classroom as DRAFT classroom assignments, the way the Assignment Editor does (classroom-authored copy + rubric +
 * a draft delivery). Idempotent per (classroom, title): a second run creates nothing. It creates no classroom, user, enrollment or lab session, never publishes
 * and never touches robots. The instructor still publishes each assignment.
 */
export async function deliverPracticals(db: DeliveryDb, classroomId: string, practicals: readonly DemoPractical[], moduleLessonIds: readonly string[], templateIds: Readonly<Record<string, string>>): Promise<DeliveryResult[]> {
  if (!(await db.learning_classrooms.findUnique({ where: { id: classroomId }, select: { id: true } }))) throw new Error('The classroom does not exist in this database.');
  const results: DeliveryResult[] = [];
  for (const practical of practicals) {
    const lessonId = moduleLessonIds[practical.moduleIndex];
    if (!lessonId) throw new Error(`No module ${practical.moduleIndex} for ${practical.key}.`);
    const constraints = practicalConstraints(practical, templateIds[practical.key]);
    results.push(await db.$transaction(async (tx) => {
      const existing = await tx.learning_classroom_assignments.findFirst({ where: { classroom_id: classroomId, learning_assignments: { title: practical.title, classroom_authored: true } }, select: { id: true } });
      if (existing) return { key: practical.key, created: false };
      const assignment = await tx.learning_assignments.create({ data: { lesson_id: lessonId, title: practical.title, instructions: practical.instructions, allowed_blocks: [], constraints, classroom_authored: true, difficulty: 'BEGINNER', assignment_type: 'simulation', grading_method: practical.submission.grading, pass_score: practical.submission.passScore, learning_objectives: practical.objectives } });
      for (const [i, c] of practical.rubric.entries()) await tx.learning_rubric_criteria.create({ data: { assignment_id: assignment.id, ordinal: i + 1, title: c.title, description: c.description, max_points: c.maxPoints } });
      await tx.learning_classroom_assignments.create({ data: { classroom_id: classroomId, assignment_id: assignment.id, status: 'draft', max_attempts: practical.submission.maxAttempts } });
      return { key: practical.key, created: true };
    }));
  }
  return results;
}
