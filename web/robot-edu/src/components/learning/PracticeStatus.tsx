import { Link } from 'react-router-dom';
import type { LessonDelivery } from '../../lib/api';
import { NO_SUBMISSIONS_LEFT, SUBMISSION_BEING_EVALUATED, practiceState } from '../../lib/practiceState';
import { Button, buttonClasses } from '../ui/Button';
import { StatusBadge } from '../ui/StatusBadge';
import { notPassedStatus } from '../ui/statusTones';

const day = (value: string | null | undefined) => (value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)) : null);

function scoreText(result: LessonDelivery['result']): string | null {
  if (!result) return null;
  if (result.autoGraded && result.percent !== null) return `Auto-graded ${result.percent}%`;
  if (result.points !== null && result.maxPoints !== null) return `Score ${result.points}/${result.maxPoints}`;
  return result.percent === null ? null : `Score ${result.percent}%`;
}

/** Where the learner stands on this activity's practice, and what they can do next. Nothing here changes the grade. */
export function PracticeStatus({ delivery, onPractice }: { delivery: LessonDelivery; onPractice: () => void }) {
  const state = practiceState(delivery);
  const left = delivery.attemptsLeft;
  const exhausted = left === 0;
  const canSubmitAgain = !exhausted && !delivery.pendingReview;
  const reAttempt = left === null ? 'Re-attempt' : `Re-attempt (${left} of ${delivery.maxAttempts} left)`;
  const retryFirst = state === 'not_passed' && canSubmitAgain;
  const facts = [state === 'awaiting' ? day(delivery.latestAttempt?.submittedAt) : day(delivery.completedAt ?? delivery.latestAttempt?.submittedAt), state === 'awaiting' ? null : scoreText(delivery.result)];
  const note = exhausted && state !== 'awaiting' ? NO_SUBMISSIONS_LEFT : state === 'completed' && delivery.pendingReview ? SUBMISSION_BEING_EVALUATED : null;
  const another = <Button key="again" variant={retryFirst ? 'primary' : 'secondary'} className="min-h-11" onClick={onPractice}>{state !== 'awaiting' && canSubmitAgain ? reAttempt : 'Practice again'}</Button>;
  // The learner's own submission page already exists: a real link, so it can be opened in a new tab.
  const view = <Link key="view" to={`/my-learning/${delivery.classroomAssignmentId}`} className={buttonClasses(retryFirst ? 'secondary' : 'primary', 'md', 'min-h-11')}>View submission</Link>;

  return (
    <div data-testid="practice-status">
      <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-muted">
        {state === 'completed' ? <StatusBadge status="completed">Completed</StatusBadge>
          : state === 'awaiting' ? <StatusBadge status="awaitingGrading">Awaiting evaluation</StatusBadge>
            : <StatusBadge status={notPassedStatus(exhausted)}>Not passed</StatusBadge>}
        {facts[0] && <span className="tabular-nums">{state === 'completed' ? 'Completed on' : 'Submitted'} {facts[0]}</span>}
        {facts[1] && <span className="tabular-nums font-medium text-ink">{facts[1]}</span>}
      </p>
      <div className="mt-3 flex flex-wrap gap-3">{retryFirst ? [another, view] : [view, another]}</div>
      {note && <p className="mt-2 max-w-prose text-sm text-ink-muted">{note}</p>}
    </div>
  );
}
