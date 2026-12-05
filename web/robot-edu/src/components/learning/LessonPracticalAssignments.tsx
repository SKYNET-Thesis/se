import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { learnerApi, type ApiMyLearning } from '../../lib/api';
import { requiresDesktopLab } from '../../lib/desktopLabLink';
import { assignmentKind } from '../submission/submissionState';
import { Badge } from '../ui/Badge';
import { DesktopLabLauncher } from './DesktopLabLauncher';

const STATUS = {
  assigned: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'Draft', tone: 'warn' },
  submitted: { label: 'Submitted', tone: 'accent' },
  evaluated: { label: 'Reviewed', tone: 'ok' },
} as const;

/** The practical assignments of this module that the signed-in student was actually given (`/me/learning` applies enrollment). */
export function practicalAssignments(rows: ApiMyLearning[], lessonId: string, activityAssignmentId?: string | null): ApiMyLearning[] {
  return rows.filter((row) => row.lesson_id === lessonId && assignmentKind(row.constraints) !== 'quiz'
    // the module's own activity already links its curriculum assignment; repeat it here only when it needs the Desktop button
    && (row.classroom_assignment_id !== activityAssignmentId || requiresDesktopLab(row.constraints, row.assignment_type)));
}

export function LessonPracticalAssignments({ lessonId, activityAssignmentId, token, userId }: { lessonId: string; activityAssignmentId?: string | null; token: string; userId: string }) {
  const mine = useQuery({ queryKey: ['lesson-practicals', userId], queryFn: () => learnerApi.myLearning(token), enabled: Boolean(token) });
  if (mine.isError) return <p role="alert" className="mt-8 text-sm text-ink-muted">Practical assignments could not be loaded. <Link className="font-semibold text-accent-ink underline" to="/assignments">Open Assignments</Link></p>;
  const items = practicalAssignments(Array.isArray(mine.data) ? mine.data : [], lessonId, activityAssignmentId);
  if (!items.length) return null;
  return (
    <section aria-labelledby="practicals-heading" className="mt-8">
      <h2 id="practicals-heading" className="border-b border-line pb-4 text-2xl font-bold text-ink">Practical assignments</h2>
      <ul className="divide-y divide-line">
        {items.map((item) => {
          const status = STATUS[item.status ?? 'assigned'];
          return (
            <li key={item.classroom_assignment_id} className="py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <Link className="break-words font-semibold text-ink underline-offset-4 hover:underline" to={`/my-learning/${item.classroom_assignment_id}`}>{item.title}</Link>
                  <p className="text-xs text-ink-muted">{item.classroom_name}</p>
                </div>
                <Badge tone={status.tone}>{status.label}</Badge>
              </div>
              {requiresDesktopLab(item.constraints, item.assignment_type) && <DesktopLabLauncher classroomAssignmentId={item.classroom_assignment_id} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
