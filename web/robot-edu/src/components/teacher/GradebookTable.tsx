import { useQuery } from '@tanstack/react-query';
import { instructorApi, type ApiGradebookRow } from '../../lib/api';
import { formatPercent } from '../../utils/format';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { LoadingState } from '../ui/LoadingState';
import { StatStrip } from '../ui/StatStrip';
import { StatusBadge } from '../ui/StatusBadge';
import { notPassedStatus, type StatusKey } from '../ui/statusTones';

function result(row: ApiGradebookRow) {
  if (row.resultKind === 'quiz') return formatPercent(row.latestScore);
  if (row.resultKind === 'rubric' && row.rubric && row.rubric.gradedCriteria > 0) return `${row.rubric.awarded} / ${row.rubric.max} · ${formatPercent(row.rubric.percentage)} · ${row.rubric.scoreOutOf10}/10`;
  return '—';
}
function status(row: ApiGradebookRow): { label: string; key: StatusKey } {
  if (row.resultKind === 'quiz' && !row.graded) return { label: 'Not graded yet', key: 'notGraded' };
  // The gradebook row carries no attempt limit, so a failed quiz stays a warning.
  if (row.resultKind === 'quiz') return { label: row.passed ? 'Passed' : 'Not passed', key: row.passed ? 'passed' : notPassedStatus() };
  if (row.resultKind === 'other') return { label: 'No rubric', key: 'noRubric' };
  if (row.graded === 'none') return { label: 'Awaiting grading', key: 'awaitingGrading' };
  if (row.graded === 'partial') return row.released ? { label: 'Released (incomplete)', key: 'releasedIncomplete' } : { label: 'Draft · partly graded', key: 'partlyGraded' };
  return row.released ? { label: 'Released', key: 'released' } : { label: 'Graded · not released', key: 'gradedUnreleased' };
}

function OfficialGrade({ row }: { row: ApiGradebookRow }) {
  if (row.resultKind !== 'rubric') return <>—</>;
  if (!row.official) return <span className="text-ink-muted">Ungraded</span>;
  return <>{formatPercent(row.official.percentage)} · {row.official.awarded} / {row.official.max}
    {row.official.attemptId !== row.attemptId && <span className="block text-xs text-ink-muted">From an earlier submission</span>}</>;
}

/** Instructor Gradebook: quizzes (best and latest stored percentage) and rubric assignments (latest submission and official released grade), never mixed or double counted. */
export function GradebookTable({ classroomId, token }: { classroomId: string; token: string }) {
  const grades = useQuery({ queryKey: ['teacher-gradebook', classroomId], queryFn: () => instructorApi.gradebook(classroomId, token), enabled: Boolean(classroomId && token) });
  const rows = grades.data ?? [];
  // The server returns every row, so this count is complete.
  const releasedRows = rows.filter((row) => row.released).length;
  return <section aria-label="Gradebook" className="mt-6 rounded-lg border border-line bg-surface p-5 sm:p-6">
    <h2 className="text-lg font-semibold text-ink">Gradebook</h2>
    <p className="mt-1 text-sm text-ink-muted">One row per student and assignment. Quizzes show the best and latest graded score and are passed once any attempt passed. For rubric work, Latest score is the newest submission (it may be an unreleased draft) and Official grade is the newest released grade; a criterion not yet graded still counts in the maximum.</p>
    {grades.isLoading && <LoadingState compact label="Loading gradebook…" />}
    {grades.error && <Alert tone="danger" className="mt-3" action={<Button size="sm" onClick={() => void grades.refetch()}>Retry</Button>}>The gradebook could not be loaded.</Alert>}
    {grades.data && !grades.data.length && <EmptyState compact className="py-4" title="No submitted work yet." />}
    {rows.length > 0 && <StatStrip className="mt-4" stats={[{ label: 'Rows released', value: releasedRows }]} />}
    {!!grades.data?.length && <div role="region" aria-label="Scrollable grades" tabIndex={0} className="relative mt-4 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><table className="w-full min-w-[52rem] text-left text-sm">
      <thead className="bg-sunken text-sm text-ink-muted"><tr><th scope="col" className="px-3 py-2.5 font-medium">Student</th><th scope="col" className="px-3 py-2.5 font-medium">Assignment</th><th scope="col" className="px-3 py-2.5 font-medium">Type</th><th scope="col" className="px-3 py-2.5 font-medium">Best score</th><th scope="col" className="px-3 py-2.5 font-medium">Latest score</th><th scope="col" className="px-3 py-2.5 font-medium">Official grade</th><th scope="col" className="px-3 py-2.5 font-medium">Status</th></tr></thead>
      <tbody className="divide-y divide-line">{grades.data.map((row) => { const s = status(row); return <tr key={row.attemptId} className="hover:bg-sunken/40">
        <td className="px-3 py-2.5 font-medium text-ink">{row.fullName ?? 'Student'}</td>
        <td className="px-3 py-2.5">{row.title}</td>
        <td className="px-3 py-2.5 text-ink-muted">{row.resultKind === 'quiz' ? 'Quiz (auto)' : row.resultKind === 'rubric' ? 'Rubric' : 'Assignment'}</td>
        <td className="px-3 py-2.5 tabular-nums" data-testid={`gradebook-best-${row.attemptId}`}>{row.resultKind === 'quiz' ? formatPercent(row.bestScore) : '—'}</td>
        <td className="px-3 py-2.5 tabular-nums" data-testid={`gradebook-result-${row.attemptId}`}>{result(row)}</td>
        <td className="px-3 py-2.5 tabular-nums" data-testid={`gradebook-official-${row.attemptId}`}><OfficialGrade row={row} /></td>
        <td className="px-3 py-2.5"><StatusBadge status={s.key}>{s.label}</StatusBadge></td>
      </tr>; })}</tbody></table></div>}
  </section>;
}
