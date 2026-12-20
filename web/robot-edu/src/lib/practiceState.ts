import type { LessonDelivery, LessonDetailResponse } from './api';

/**
 * Each activity of a module works with ITS OWN classroom delivery: the assignment it points at, or a classroom copy of that
 * course template. A module with one practice keeps the old behaviour; with several, an unmatched activity is "not assigned"
 * and must never fall back to another practice.
 */
export function scopeLessonToActivity(lesson: LessonDetailResponse, activityId: string): { lesson: LessonDetailResponse; delivery: LessonDelivery | null } {
  const deliveries = lesson.assignments ?? [];
  const ref = lesson.databaseSections?.flatMap((section) => section.activities).find((a) => a.id === activityId)?.content_ref;
  const wanted = ref?.kind === 'assignment' ? ref.id : null;
  const headline = deliveries.find((d) => d.classroomAssignmentId === lesson.assignment?.classroomAssignmentId) ?? null;
  if (!wanted || !deliveries.length) return { lesson, delivery: headline };

  const exact = deliveries.filter((d) => d.id === wanted);
  const matches = exact.length ? exact : deliveries.filter((d) => d.templateId === wanted);
  // Handed out twice: the copy the learner finished, else the one already worked on, else the newest.
  const chosen = matches.find((d) => d.completed) ?? matches.find((d) => d.submittedCount > 0 || d.activeAttempt) ?? matches[0] ?? null;
  if (!chosen) {
    if (deliveries.length === 1) return { lesson, delivery: headline };
    return { lesson: { ...lesson, assignment: null, activeAttempt: null, priorAttempt: null }, delivery: null };
  }
  return {
    delivery: chosen,
    lesson: {
      ...lesson,
      assignment: chosen,
      activeAttempt: chosen.activeAttempt ? { ...chosen.activeAttempt, score: null } : null,
      priorAttempt: chosen.latestAttempt ? { id: chosen.latestAttempt.id, status: chosen.latestAttempt.status, score: chosen.latestAttempt.score, submittedAt: chosen.latestAttempt.submittedAt } : null,
    },
  };
}

export const NO_SUBMISSIONS_LEFT = 'No submissions left – practice runs are not submitted.';
export const SUBMISSION_BEING_EVALUATED = 'Your last submission is being evaluated. You can practice, but not submit again yet.';

/** Why the Lab cannot hand anything in for this assignment right now, or null. The server enforces the same two rules. */
export function submissionsClosedReason(attempts: ReadonlyArray<{ status: string; grading_released?: boolean }> | null, maxAttempts: number | null | undefined): string | null {
  if (!attempts) return null;
  if (typeof maxAttempts === 'number' && attempts.filter((a) => a.status !== 'in_progress').length >= maxAttempts) return NO_SUBMISSIONS_LEFT;
  return attempts.some((a) => a.status === 'submitted' && !a.grading_released) ? SUBMISSION_BEING_EVALUATED : null;
}

export type PracticeState = 'not_submitted' | 'awaiting' | 'completed' | 'not_passed';

export function practiceState(delivery: LessonDelivery): PracticeState {
  if (delivery.completed) return 'completed';
  if (delivery.pendingReview) return 'awaiting';
  if (!delivery.latestAttempt) return 'not_submitted';
  return delivery.latestAttempt.released ? 'not_passed' : 'awaiting';
}
