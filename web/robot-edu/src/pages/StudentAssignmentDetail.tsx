import { prefetchPracticeWorkspace } from '../lib/routePrefetch';
import { useRef, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { BackToModule } from '../components/learning/BackToModule';
import { AttemptHistory } from '../components/submission/AttemptHistory';
import { assignmentKind, kindLabel, nextAction, windowLabel, windowState, type WindowState } from '../components/submission/submissionState';
import { StatusBadge } from '../components/ui/StatusBadge';
import type { StatusKey } from '../components/ui/statusTones';
import { LevelBadge } from '../components/academic/LevelBadge';
import { PhysicalDemonstration } from '../components/robot/PhysicalDemonstration';
import { Alert } from '../components/ui/Alert';
import { LoadingState } from '../components/ui/LoadingState';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { assignmentApi, learnerApi } from '../lib/api';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { STUDENT_ROBOT_DEMO_NOTE, isRobotDemoOnly } from '../lib/studentPhysical';
import { practicalLabPath } from '../lib/pythonLabModel';
import { studentGradingText } from '../queries/assignmentEvaluation';

const WINDOW_STATUS: Record<WindowState, StatusKey> = { not_open: 'notOpen', open: 'open', due_soon: 'dueSoon', past_due: 'pastDue', closed: 'closed' };
const fmt = (value?: string | null) => (value ? new Date(value).toLocaleString() : null);

/**
 * Unified student view of one classroom assignment (quiz or programming): what it is, when it is open, how many
 * attempts are used, the primary start/resume action, and the history of every attempt with its own files and
 * released result. Working on an attempt happens in the existing /practice/:attemptId experience.
 */
const ASSIGNMENT_TYPE_LABEL: Record<string, string> = { knowledge: 'Knowledge-based', quiz: 'Quiz', blockly: 'Blockly programming', simulation: 'Simulation', robot_lab: 'Robot Lab', manual_final: 'Instructor-graded final' };

export function StudentAssignmentDetail() {
  useEffect(() => prefetchPracticeWorkspace(), []);
  const { classroomAssignmentId = '' } = useParams();
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const navigate = useNavigate();
  const client = useQueryClient();
  const actionLock = useRef(false);
  const enabled = Boolean(token && classroomAssignmentId);
  const assignment = useQuery({ queryKey: studentLearningKeys.assignment(classroomAssignmentId), queryFn: () => assignmentApi.detail(classroomAssignmentId, token), enabled });
  const history = useQuery({ queryKey: studentLearningKeys.history(classroomAssignmentId), queryFn: () => learnerApi.attemptHistory(classroomAssignmentId, token), enabled });
  const start = useMutation({
    mutationFn: () => learnerApi.createAttempt(classroomAssignmentId, token),
    onSuccess: (attempt) => { void client.invalidateQueries({ queryKey: studentLearningKeys.history(classroomAssignmentId) }); navigate(`/practice/${attempt.id}`, { state: { kind: assignmentKind(assignment.data?.constraints) } }); },
    onSettled: () => { actionLock.current = false; },
  });

  if (assignment.isLoading || history.isLoading) return <main className="mx-auto max-w-4xl px-5 py-10"><LoadingState label="Loading assignment…" className="justify-start" compact /></main>;
  if (assignment.error || !assignment.data) return <main className="mx-auto max-w-4xl px-5 py-10"><EmptyState title="Assignment unavailable" description={assignment.error instanceof Error ? assignment.error.message : 'This assignment is unavailable.'} /></main>;

  const item = assignment.data;
  const attempts = history.data ?? [];
  const kind = assignmentKind(item.constraints);
  const win = windowState(item);
  // Never promise automatic grading that nothing can perform; the stored method is left as it is.
  const gradingText = studentGradingText(item.constraints, item.challenge_id, item.grading_method);
  const max = item.max_attempts ?? null;
  // The server refuses runs and attempts for a locked module; the page says why instead of offering them.
  const locked = item.lock_reason ?? null;
  const action = locked ? { kind: 'blocked' as const, reason: 'Module locked' } : nextAction(attempts, win, max);
  // A failed result turns red only when no further try exists: closed, or every attempt used with none still open.
  const noRetry = win === 'closed' || (typeof max === 'number' && attempts.length >= max && !attempts.some((a) => a.status === 'in_progress'));
  // A Python practical is worked on in the Python Lab; the Lab creates the attempt when the student submits a run.
  const openAttempt = (attemptId: string) => navigate(kind === 'python' || kind === 'blockly' ? practicalLabPath(kind, classroomAssignmentId, attemptId) : `/practice/${attemptId}`, { state: { kind } });
  const proceed = () => {
    if (actionLock.current || start.isPending) return;
    if (kind === 'python' || kind === 'blockly') { if (action.kind !== 'blocked') navigate(practicalLabPath(kind, classroomAssignmentId)); return; }
    if (action.kind === 'continue') return openAttempt(action.attemptId);
    if (action.kind !== 'start') return;
    actionLock.current = true;
    start.mutate();
  };
  // A robot demonstration belongs to a SUBMITTED practical (the newest attempt that was handed in). Read only.
  const [submittedPractical, ...earlierPracticals] = kind === 'python' || kind === 'blockly' ? [...attempts].filter((a) => a.submission_id).sort((a, b) => b.attempt_number - a.attempt_number) : [];
  const label = (kind === 'python' || kind === 'blockly') && action.kind !== 'blocked' ? 'Open Coding Studio' : action.kind === 'continue' ? 'Continue attempt' : action.kind === 'start' ? (attempts.length ? 'Start a new attempt' : 'Start attempt') : action.reason;

  return <main className="mx-auto max-w-4xl px-5 py-8 sm:px-8">
    <BackToModule classroomAssignmentId={classroomAssignmentId} fallback={{ to: '/my-learning', label: '← My Learning' }} className="text-sm text-ink-muted hover:text-ink" />
    <p className="mt-6 text-[13px] text-ink-muted">{kindLabel[kind]}</p>
    <h1 className="mt-1.5 text-balance break-words text-page-title text-ink">{item.title}</h1>
    <div className="mt-3 flex flex-wrap items-center gap-2"><StatusBadge status={WINDOW_STATUS[win]}>{windowLabel[win]}</StatusBadge></div>
    <p className="mt-4 max-w-prose whitespace-pre-wrap text-[15px] leading-relaxed text-ink-muted">{item.instructions ?? 'Follow the lesson instructions and submit your work.'}</p>
    {locked && <Alert tone="warn" className="mt-4 max-w-prose">{locked}</Alert>}
    {!locked && isRobotDemoOnly(item.constraints, item.assignment_type) && <p role="status" className="mt-4 rounded-lg border border-line bg-sunken p-4 text-sm text-ink-muted" data-testid="robot-demo-note">{STUDENT_ROBOT_DEMO_NOTE}</p>}
    {(item.difficulty || item.assignment_type || gradingText || item.pass_score != null || (item.learning_objectives?.length ?? 0) > 0) && <section aria-label="Assignment details" className="mt-4 max-w-prose rounded-lg border border-line bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><LevelBadge level={item.difficulty} prefix="Assignment" />
        {item.assignment_type && <span data-testid="assignment-type" className="text-ink-muted">Type: {ASSIGNMENT_TYPE_LABEL[item.assignment_type] ?? item.assignment_type}</span>}
        {gradingText && <span className="text-ink-muted">Grading: {gradingText}</span>}
        {item.pass_score != null && <span className="text-ink-muted">Pass score: {item.pass_score}</span>}</div>
      {(item.learning_objectives?.length ?? 0) > 0 && <div className="mt-3"><p className="font-medium text-ink">Learning objectives</p><ul className="mt-1 list-disc pl-5 text-ink-muted">{item.learning_objectives!.map((objective) => <li key={objective}>{objective}</li>)}</ul></div>}
    </section>}
    {/* min-w-0 + break-words: a long module title without spaces (e.g. VISTA_ACCEPTANCE_..._M1) must wrap inside its own cell, never run into the next column. */}
    <dl data-testid="assignment-facts" className="mt-6 grid gap-4 border-y border-line py-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="min-w-0"><dt className="text-helper text-ink-subtle">Module</dt><dd data-testid="fact-module" className="mt-1 min-w-0 break-words font-medium text-ink">{item.lesson_title ?? 'Module'}</dd></div>
      {item.challenge_title && <div className="min-w-0"><dt className="text-helper text-ink-subtle">Challenge</dt><dd data-testid="fact-challenge" className="mt-1 min-w-0 break-words font-medium text-ink">{item.challenge_title}</dd></div>}
      <div className="min-w-0"><dt className="text-helper text-ink-subtle">Available</dt><dd className="mt-1 min-w-0 break-words font-medium text-ink">{fmt(item.available_from) ?? 'Now'}{item.close_at ? ` – ${fmt(item.close_at)}` : ''}</dd></div>
      <div className="min-w-0"><dt className="text-helper text-ink-subtle">Due</dt><dd className="mt-1 min-w-0 break-words font-medium text-ink">{fmt(item.due_at) ?? 'No due date'}</dd></div>
      <div className="min-w-0"><dt className="text-helper text-ink-subtle">Attempts</dt><dd className="mt-1 min-w-0 break-words font-medium text-ink">{history.data ? `${attempts.length}${typeof max === 'number' ? ` of ${max}` : ''} used` : 'Unavailable'}</dd></div>
    </dl>
    {(item.rubric?.length ?? 0) > 0 && (
      <section className="mt-8" aria-label="Grading rubric">
        <h2 className="text-section-title text-ink">How this is graded</h2>
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {(item.rubric ?? []).map((criterion) => (
            <li key={criterion.id ?? criterion.title} className="px-4 py-3 text-sm"><div className="flex items-start justify-between gap-4"><div><p className="font-medium text-ink">{criterion.title}</p>{criterion.description && <p className="mt-0.5 text-ink-muted">{criterion.description}</p>}</div><span className="shrink-0 text-ink-muted">{criterion.maxPoints} points</span></div>
              {criterion.descriptors && <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2" aria-label={`Achievement levels for ${criterion.title}`}>{['4 — Excellent', '3 — Good', '2 — Developing', '1 — Beginning'].map((label, k) => <div key={label} className="rounded-md bg-sunken px-2 py-1"><dt className="font-medium text-ink">{label}</dt><dd className="text-ink-muted">{criterion.descriptors?.[k]}</dd></div>)}</dl>}</li>
          ))}
        </ul>
        <p className="mt-2 text-right text-xs text-ink-muted tabular-nums" data-testid="rubric-total">Total: {(item.rubric ?? []).reduce((sum, criterion) => sum + Number(criterion.maxPoints), 0)} points</p>
      </section>
    )}
    <section className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-prose"><h2 className="text-section-title text-ink">Your attempts</h2><p className="mt-1 text-sm text-ink-muted">{kind === 'programming' ? 'Opens your Blockly workspace with your saved program.' : kind === 'python' ? 'Opens the Python Lab: write the program, run it in simulation, then submit a passed run.' : kind === 'quiz' ? 'Answers are saved as a draft while you work and graded when you submit.' : 'Each attempt keeps its own work, files and result.'}</p></div>
        {history.data && <Button loading={start.isPending} disabled={action.kind === 'blocked'} onClick={proceed}>{label}</Button>}
      </div>
      {start.error && <Alert tone="danger" className="mt-4">{start.error instanceof Error ? start.error.message : 'Unable to start attempt.'}</Alert>}
      {history.error && <Alert tone="danger" className="mt-4" action={<Button size="sm" variant="secondary" onClick={() => void history.refetch()}>Retry</Button>}>Your attempts could not be loaded.</Alert>}
      {history.data && <AttemptHistory attempts={attempts} kind={kind} token={token} noRetry={noRetry} onOpen={openAttempt} />}
    </section>
    {submittedPractical?.submission_id && <PhysicalDemonstration submissionId={submittedPractical.submission_id} earlierSubmissionIds={earlierPracticals.map((a) => a.submission_id!)} token={token} />}
  </main>;
}
