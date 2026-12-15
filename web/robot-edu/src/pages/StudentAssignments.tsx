import { prefetchPracticeWorkspace } from '../lib/routePrefetch';
import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Alert } from '../components/ui/Alert';
import { LoadingState } from '../components/ui/LoadingState';
import { Tabs } from '../components/ui/Tabs';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge } from '../components/ui/StatusBadge';
import { notPassedStatus, type StatusKey } from '../components/ui/statusTones';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { learnerApi, type ApiMyLearning } from '../lib/api';
import { assignmentKind, kindLabel } from '../components/submission/submissionState';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { cn } from '../utils/cn';
import { formatPercent } from '../utils/format';

export type AssignmentsTabKey = 'in-progress' | 'completed';

export interface TabConfig {
  id: AssignmentsTabKey;
  label: string;
}

export const ASSIGNMENTS_TABS: TabConfig[] = [
  { id: 'in-progress', label: 'In Progress' },
  { id: 'completed', label: 'Completed' },
];

/** `9 / 10` using the real maximum; an older API without `score_max` keeps the percentage reading. */
export function formatScore(score: number, max?: number | null): string {
  const shown = Number.isInteger(score) ? String(score) : score.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${shown} / ${typeof max === 'number' && max > 0 ? max : 100}`;
}

/**
 * Results already earned, whatever the newest attempt is doing: quiz best/latest/PASS from graded attempts, or the
 * official released grade. Renders nothing while there is no result (never an artificial zero).
 */
function AssignmentResult({ item, className }: { item: ApiMyLearning; className?: string }) {
  const isQuiz = item.best_score !== null && item.best_score !== undefined;
  const hasScore = item.score !== null && item.score !== undefined;
  if (!isQuiz && !hasScore) return null;
  const max = typeof item.score_max === 'number' && item.score_max > 0 ? item.score_max : 100;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 text-sm', className)}>
      {isQuiz ? (
        <>
          <span className="text-ink-muted">Best score: <span className="font-bold tabular-nums text-ink">{formatPercent(item.best_score)}</span></span>
          <span className="text-ink-muted">Latest score: <span className="font-bold tabular-nums text-ink">{formatPercent(item.latest_score)}</span></span>
          <StatusBadge status={item.passed ? 'passed' : notPassedStatus()}>{item.passed ? 'Passed' : 'Not passed'}</StatusBadge>
        </>
      ) : (
        <span className="text-ink-muted">
          Official grade: <span className="font-bold tabular-nums text-ink">{formatPercent((Number(item.score) / max) * 100)}</span>
          <span className="tabular-nums"> ({formatScore(Number(item.score), item.score_max)})</span>
        </span>
      )}
      {!isQuiz && item.awaiting_grade && <span className="text-ink-muted">Latest submission: awaiting grading</span>}
    </div>
  );
}

export function isAssignmentCompleted(item: ApiMyLearning): boolean {
  return item.status === 'evaluated';
}

export function getAssignmentStatusBadge(
  status: ApiMyLearning['status']
): { status: StatusKey; label: string } {
  switch (status) {
    case 'evaluated':
      return { status: 'evaluated', label: 'Evaluated' };
    case 'submitted':
      return { status: 'awaitingReview', label: 'Awaiting Evaluation' };
    case 'in_progress':
      return { status: 'inProgress', label: 'In Progress' };
    case 'assigned':
    default:
      return { status: 'assigned', label: 'Assigned' };
  }
}

/** The one card to resume: work already started first, then the nearest due date. Submitted work has nothing to resume. */
function nextToResume(items: ApiMyLearning[]): string | undefined {
  const due = (item: ApiMyLearning) => (item.due_at ? new Date(item.due_at).getTime() : Number.MAX_SAFE_INTEGER);
  const rank = (item: ApiMyLearning) => (item.status === 'in_progress' ? 0 : 1);
  return items
    .filter((item) => item.status === 'assigned' || item.status === 'in_progress')
    .sort((a, b) => rank(a) - rank(b) || due(a) - due(b))[0]?.classroom_assignment_id;
}

export function StudentAssignments() {
  useEffect(() => prefetchPracticeWorkspace(), []);
  const { session, loading: authLoading, sessionRevision } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<AssignmentsTabKey>('in-progress');

  const assignmentsQuery = useQuery({
    queryKey: studentLearningKeys.list(session?.user.id, sessionRevision),
    queryFn: () => learnerApi.myLearning(token),
    enabled: Boolean(!authLoading && token),
    staleTime: 30_000,
  });

  const loading = authLoading || assignmentsQuery.isLoading;
  const error = assignmentsQuery.error;
  const assignments = assignmentsQuery.data ?? [];

  const inProgressAssignments = assignments.filter((a) => !isAssignmentCompleted(a));
  const completedAssignments = assignments.filter((a) => isAssignmentCompleted(a));

  const hasAnyAssignments = assignments.length > 0;
  const primaryId = nextToResume(inProgressAssignments);

  const open = (item: ApiMyLearning) => navigate(`/my-learning/${item.classroom_assignment_id}`);
  const resume = (item: ApiMyLearning) => {
    const kind = assignmentKind(item.constraints);
    if (item.attempt_id && kind !== 'python' && kind !== 'blockly') navigate(`/practice/${item.attempt_id}`, { state: { kind } });
    else open(item);
  };

  const renderList = (items: ApiMyLearning[], done: boolean) => (
    <div className="grid gap-4 lg:grid-cols-2">
      {items.map((item) => {
        const badge = getAssignmentStatusBadge(item.status);
        const titleId = `assignment-title-${item.classroom_assignment_id}`;
        return (
          <article key={item.classroom_assignment_id} className="flex flex-col rounded-lg border border-line bg-surface p-5" aria-labelledby={titleId}>
            <div className="flex items-start justify-between gap-3">
              <p className="text-[13px] text-ink-muted">{kindLabel[assignmentKind(item.constraints)]}</p>
              <StatusBadge status={badge.status}>{badge.label}</StatusBadge>
            </div>
            <h2 id={titleId} className="mt-2 break-words text-lg font-semibold leading-snug text-ink">{item.title}</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {item.course_title} · {item.lesson_title}
              {item.challenge_title && <span> · {item.challenge_title}</span>}
            </p>
            <p className="mt-0.5 text-xs text-ink-subtle">
              {item.classroom_name}
              {item.due_at && <span> · Due {new Date(item.due_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
            </p>

            {!done && item.instructions && <p className="mt-3 line-clamp-2 text-sm text-ink-muted">{item.instructions}</p>}
            {!done && item.status === 'submitted' && (
              <p className="mt-3 rounded-md bg-sunken px-3 py-2 text-xs text-ink-muted"><span className="font-semibold text-ink">Submitted</span> · Awaiting teacher evaluation</p>
            )}
            {!done && <AssignmentResult item={item} className="mt-3" />}
            {done && (item.score != null || item.best_score != null || item.teacher_feedback) && (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                <AssignmentResult item={item} />
                {item.teacher_feedback && (
                  <div className="rounded-md bg-sunken px-3 py-2.5">
                    <span className="text-xs font-medium text-ink-muted">Teacher Feedback</span>
                    <p className="mt-0.5 text-sm text-ink">{item.teacher_feedback}</p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
              {item.status === 'assigned' && <Button variant={item.classroom_assignment_id === primaryId ? 'primary' : 'secondary'} onClick={() => open(item)}>Start Assignment</Button>}
              {item.status === 'in_progress' && (
                <>
                  <Button variant={item.classroom_assignment_id === primaryId ? 'primary' : 'secondary'} onClick={() => resume(item)}>Continue Assignment</Button>
                  <Button variant="ghost" onClick={() => open(item)}>View Assignment</Button>
                </>
              )}
              {item.status === 'submitted' && (
                <>
                  <Button variant="secondary" onClick={() => open(item)}>View Submission</Button>
                  <Button variant="ghost" onClick={() => open(item)}>View Assignment</Button>
                </>
              )}
              {done && (
                <>
                  <Button variant="secondary" onClick={() => open(item)}>View Assignment</Button>
                  <Button variant="ghost" onClick={() => open(item)}>View Submission</Button>
                  {item.teacher_feedback && <Button variant="ghost" onClick={() => open(item)}>View Feedback</Button>}
                </>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );

  return (
    <main className="mx-auto max-w-page px-5 py-8 sm:px-8">
      <PageHeader title="Assignments" description="Classroom assignments and teacher-assigned robotics challenges." />

      {loading && <LoadingState compact className="mt-4 justify-start" label="Loading assignments…" />}

      {error && (
        <Alert tone="danger" className="mt-6" action={<Button size="sm" variant="secondary" onClick={() => void assignmentsQuery.refetch()}>Retry</Button>}>
          {error instanceof Error ? error.message : 'Unable to load assignments.'}
        </Alert>
      )}

      {!loading && !error && !hasAnyAssignments && (
        <div className="mt-8">
          <EmptyState title="No assignments" description="You do not have any classroom assignments assigned yet." />
        </div>
      )}

      {!loading && !error && hasAnyAssignments && (
        <div className="mt-6 space-y-5">
          <Tabs
            plainCounts
            label="Assignments Sections"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { id: 'in-progress', label: 'In Progress', count: inProgressAssignments.length },
              { id: 'completed', label: 'Completed', count: completedAssignments.length },
            ]}
          />
          <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`} tabIndex={0} className="focus-visible:outline-none">
            {activeTab === 'in-progress' && (inProgressAssignments.length === 0
              ? <EmptyState title="No assignments in progress" description="You do not have any assignments requiring action right now." />
              : renderList(inProgressAssignments, false))}
            {activeTab === 'completed' && (completedAssignments.length === 0
              ? <EmptyState title="No completed assignments" description="You do not have any completed or evaluated assignments yet." />
              : renderList(completedAssignments, true))}
          </div>
        </div>
      )}
    </main>
  );
}
