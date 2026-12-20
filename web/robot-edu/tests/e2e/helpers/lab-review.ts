import { expect, type Page } from '@playwright/test';
import { call } from './academic';
import { psql } from './e2e-database';

/**
 * A Lab hand-in that waits for the instructor closes further submissions of that practical (SUBMISSION_PENDING_REVIEW). A spec that hands in again
 * after an earlier spec or step did so assesses and releases the waiting work first, through the instructor's own API. Does nothing when none waits.
 */
export async function releaseWaitingWork(page: Page, instructorToken: string, classroomAssignmentId: string, learnerUserId?: string) {
  const waiting = psql(`select s.id||'|'||a.id from public.learning_assignment_attempts a join public.learning_submissions s on s.attempt_id=a.id
    where a.classroom_assignment_id='${classroomAssignmentId}' and a.status='submitted' and a.grading_released_at is null${learnerUserId ? ` and a.learner_user_id='${learnerUserId}'` : ''}`);
  for (const [submissionId, attemptId] of waiting.split('\n').filter(Boolean).map((row) => row.split('|'))) {
    const scores = psql(`select c.id||'|'||c.max_points from public.learning_rubric_criteria c join public.learning_submissions s on s.assignment_id=c.assignment_id where s.id='${submissionId}'`)
      .split('\n').map((row) => row.split('|')).map(([criterionId, max]) => ({ criterionId, awardedPoints: Number(max) }));
    const assessed = await call(page, instructorToken, 'POST', `/submissions/${submissionId}/assessment`, { scores });
    expect(assessed.status, JSON.stringify(assessed.body)).toBeLessThan(300);
    const released = await call(page, instructorToken, 'POST', `/attempts/${attemptId}/release`);
    expect(released.status, JSON.stringify(released.body)).toBeLessThan(300);
  }
}
