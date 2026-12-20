import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { instructorApi, type ApiLearnerProgress, type ApiLessonResult } from '../../lib/api';
import { formatPercent } from '../../utils/format';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { LoadingState } from '../ui/LoadingState';
import { StatusBadge } from '../ui/StatusBadge';
import type { StatusKey } from '../ui/statusTones';

const statusLabel: Record<string, string> = { completed: 'Completed', in_progress: 'In progress', not_started: 'Not started', locked: 'Locked' };
const lessonStatus: Record<string, StatusKey> = { completed: 'completed', in_progress: 'inProgress', not_started: 'notStarted', locked: 'notOpen' };

const latestSubmissionLabel = { none: 'No submission yet', awaiting_grade: 'Latest submission awaiting grading', graded: 'Latest submission graded' } as const;

function LessonResult({ item }: { item: ApiLessonResult }) {
  const detail = item.quiz
    ? item.quiz.evaluatedAttempts === 0 ? 'Quiz · Not graded yet' : `Quiz · Best ${formatPercent(item.quiz.bestScore)} · Latest ${formatPercent(item.quiz.latestScore)} · ${item.quiz.passed ? 'Passed' : 'Not passed'}`
    : item.rubric ? `Rubric · ${item.rubric.official ? `Official grade ${formatPercent(item.rubric.official.percentage)}` : 'Ungraded'} · ${latestSubmissionLabel[item.rubric.latestSubmission]}` : '';
  return <li className="flex flex-wrap justify-between gap-x-3 text-ink-muted"><span className="min-w-0 break-words text-ink">{item.title}</span><span className="tabular-nums">{detail}</span></li>;
}

function LessonDrillDown({ classroomId, learnerUserId, token }: { classroomId: string; learnerUserId: string; token: string }) {
  const lessons = useQuery({ queryKey: ['teacher-learner-lessons', classroomId, learnerUserId], queryFn: () => instructorApi.learnerLessons(classroomId, learnerUserId, token) });
  if (lessons.isLoading) return <LoadingState compact className="justify-start px-0 py-2" label="Loading lessons…" />;
  if (lessons.error || !lessons.data) return <Alert tone="danger">Lesson progress could not be loaded.</Alert>;
  return <ol aria-label={`Lessons of ${lessons.data.fullName ?? 'student'}`} className="divide-y divide-line rounded-md border border-line bg-surface">
    {lessons.data.lessons.map((l) => <li key={l.lessonId} className="px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-ink">{l.ordinal}. {l.title}</span>
        <span className="flex items-center gap-3 text-ink-muted"><StatusBadge status={lessonStatus[l.status] ?? 'none'}>{statusLabel[l.status] ?? l.status}</StatusBadge><span>{l.attempts} attempt{l.attempts === 1 ? '' : 's'}</span></span>
      </div>
      {l.assignments.length > 0 && <ul aria-label={`Graded work in ${l.title}`} className="mt-1 space-y-1">{l.assignments.map((item) => <LessonResult key={item.assignmentId} item={item} />)}</ul>}
    </li>)}
  </ol>;
}

function OfficialGrade({ learner }: { learner: ApiLearnerProgress }) {
  const grade = learner.latestOfficialGrade;
  if (grade) return <><span className="tabular-nums">{formatPercent(grade.percentage)}</span><span className="block max-w-48 break-words text-xs text-ink-muted">{grade.title}</span></>;
  return <span className="text-ink-muted">{learner.rubricsApplicable ? 'Ungraded' : '—'}</span>;
}

/** Instructor monitoring: each enrolled learner's course progress (same rule as the learner's own course path), with a per-lesson drill-down. */
export function LearnerProgressTable({ classroomId, token }: { classroomId: string; token: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const progress = useQuery({ queryKey: ['teacher-learner-progress', classroomId], queryFn: () => instructorApi.learnerProgress(classroomId, token), enabled: Boolean(classroomId && token) });
  return <section aria-label="Learner progress" className="mt-10">
    <h2 className="text-xl font-semibold text-ink">Learner progress</h2>
    <p className="mt-1 text-sm text-ink-muted">Quizzes passed, rubric work graded and the latest official grade per enrolled student, counting this class only. Open a student to see each lesson.</p>
    <p className="mt-1 text-sm text-ink-muted">Lesson completion is shared across classes using the same course version.</p>
    {progress.isLoading && <LoadingState compact className="mt-3 justify-start px-0" label="Loading learner progress…" />}
    {progress.error && <Alert tone="danger" className="mt-3" action={<Button size="sm" onClick={() => void progress.refetch()}>Retry</Button>}>Learner progress could not be loaded.</Alert>}
    {progress.data && !progress.data.length && <EmptyState compact className="mt-4 rounded-lg border border-line bg-surface" title="No enrolled students yet." />}
    {!!progress.data?.length && <div role="region" aria-label="Scrollable progress" tabIndex={0} className="relative mt-4 overflow-x-auto rounded-lg border border-line bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><table className="w-full text-left text-sm">
      <thead className="bg-sunken text-sm text-ink-muted"><tr><th scope="col" className="px-4 py-2.5 font-medium">Student</th><th scope="col" className="px-3 py-2.5 font-medium">Course progress</th><th scope="col" className="hidden xl:table-cell px-3 py-2.5 font-medium">Quizzes</th><th scope="col" className="hidden xl:table-cell px-3 py-2.5 font-medium">Rubric work</th><th scope="col" className="px-3 py-2.5 font-medium">Latest official grade</th><th scope="col" className="hidden xl:table-cell px-3 py-2.5 font-medium">Attempts submitted</th><th scope="col" className="hidden xl:table-cell px-3 py-2.5 font-medium">Last activity</th><th scope="col" className="px-3 py-2.5 font-medium"><span className="sr-only">Details</span></th></tr></thead>
      <tbody className="divide-y divide-line">{progress.data.map((p) => <Fragment key={p.learnerUserId}>
        <tr>
          <td className="break-words px-4 py-3 font-medium text-ink">{p.fullName ?? 'Student'}
            <div className="mt-1 space-y-0.5 text-xs font-normal tabular-nums text-ink-muted xl:hidden">
              <p>{p.quizzesApplicable ? `Quizzes: ${p.quizzesPassed} / ${p.quizzesApplicable} passed` : 'No quizzes'}</p>
              <p>Rubric work: {p.rubricsApplicable ? `${p.rubricsGraded} / ${p.rubricsApplicable} graded` : 'none assigned'}</p>
              <p>{p.attemptsSubmitted} attempt{p.attemptsSubmitted === 1 ? '' : 's'} submitted</p>
              {p.lastActivityAt && <p>Last activity {new Date(p.lastActivityAt).toLocaleDateString()}</p>}
            </div></td>
          <td className="px-3 py-3"><div className="flex items-center gap-2"><div className="h-2 w-24 overflow-hidden rounded bg-sunken" role="progressbar" aria-valuenow={p.progressPercent} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.fullName ?? 'Student'} course progress`}><div className="h-full bg-accent" style={{ width: `${p.progressPercent}%` }} /></div><span>{formatPercent(p.progressPercent)}</span></div><span className="text-xs tabular-nums text-ink-muted">{p.activitiesTotal ? `${p.activitiesCompleted ?? 0} / ${p.activitiesTotal} activities · ` : ''}{p.lessonsCompleted} / {p.lessonCount} modules</span></td>
          <td className="hidden px-3 py-3 tabular-nums xl:table-cell">{p.quizzesApplicable ? `${p.quizzesPassed} / ${p.quizzesApplicable} passed` : 'No quizzes'}</td>
          <td className="hidden px-3 py-3 tabular-nums xl:table-cell">{p.rubricsApplicable ? `${p.rubricsGraded} / ${p.rubricsApplicable} graded` : 'None assigned'}</td>
          <td className="px-3 py-3"><OfficialGrade learner={p} /></td>
          <td className="hidden px-3 py-3 tabular-nums xl:table-cell">{p.attemptsSubmitted}</td>
          <td className="hidden px-3 py-3 tabular-nums text-ink-muted xl:table-cell">{p.lastActivityAt ? new Date(p.lastActivityAt).toLocaleDateString() : '—'}</td>
          <td className="px-3 py-3 text-right"><Button size="sm" variant="ghost" className="text-accent-ink underline underline-offset-4 hover:text-accent-hover" aria-expanded={open === p.learnerUserId} aria-label={`${open === p.learnerUserId ? 'Hide' : 'Show'} lessons for ${p.fullName ?? 'student'}`} onClick={() => setOpen(open === p.learnerUserId ? null : p.learnerUserId)}>{open === p.learnerUserId ? 'Hide lessons' : 'Lessons'}</Button></td>
        </tr>
        {open === p.learnerUserId && <tr><td colSpan={8} className="bg-sunken/40 px-4 py-3"><LessonDrillDown classroomId={classroomId} learnerUserId={p.learnerUserId} token={token} /></td></tr>}
      </Fragment>)}</tbody></table></div>}
  </section>;
}
