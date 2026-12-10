import { useQueries, useQuery } from '@tanstack/react-query';
import { ClipboardCheckIcon, LibraryIcon, PlusIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { LinkButton } from '../../components/ui/LinkButton';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { instructorApi } from '../../lib/api';
import { teacherLearningKeys } from '../../queries/teacherLearningQueries';
import { summarizeSubmissions } from '../../queries/teacherSubmissionsModel';

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-5 shadow-hairline">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="tabular mt-3 text-3xl font-semibold tracking-[-.02em] text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-subtle">{hint}</p>}
    </div>
  );
}

export function TeacherOverview() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const classrooms = useQuery({ queryKey: teacherLearningKeys.teachingClassrooms, queryFn: () => instructorApi.teachingClassrooms(token), enabled: Boolean(token) });
  const rooms = classrooms.data ?? [];
  // Same query key and API as the classroom page and the submissions page: nothing new is computed on the server and the results are shared through the cache.
  const submissions = useQueries({ queries: rooms.map((room) => ({ queryKey: teacherLearningKeys.submissions(room.id), queryFn: () => instructorApi.submissions(room.id, token), enabled: Boolean(token) })) });
  const awaiting = rooms.map((_, index) => (submissions[index]?.data ? summarizeSubmissions(submissions[index].data!).awaiting : null));
  const allKnown = rooms.length > 0 && awaiting.every((count) => count !== null);
  const totalAwaiting = awaiting.reduce<number>((sum, count) => sum + (count ?? 0), 0);
  const studentCount = rooms.reduce((sum, classroom) => sum + classroom.student_count, 0);

  return <main className="mx-auto w-full max-w-[1180px] px-4 py-6 md:px-8 md:py-9">
    <PageHeader title="Teaching overview" description="Your classrooms, and the submissions that are waiting for you."
      actions={<><LinkButton to="/teacher/classes" icon={<LibraryIcon className="h-4 w-4" />}>My classes</LinkButton><LinkButton to="/teacher/assignments/new" variant="primary" icon={<PlusIcon className="h-4 w-4" />}>New assignment</LinkButton></>} />
    {classrooms.error && <Alert tone="danger" className="mt-6">{classrooms.error instanceof Error ? classrooms.error.message : 'Teaching data could not be loaded.'}</Alert>}
    {classrooms.isLoading && <LoadingState label="Loading teaching data…" />}
    {classrooms.data && <>
      <section aria-label="Summary" className="mt-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Teaching classrooms" value={rooms.length} />
        <Stat label="Students across classes" value={studentCount} />
        <Stat label="Awaiting your review" value={allKnown ? totalAwaiting : '—'} hint={rooms.length && !allKnown ? 'Counting submissions…' : undefined} />
      </section>
      <section className="mt-8">
        <div className="flex items-end justify-between gap-4">
          <h2 className="text-lg font-semibold text-ink">Your classrooms</h2>
          <Link to="/teacher/assignments" className="text-sm font-semibold text-accent-ink underline underline-offset-4">All assignments</Link>
        </div>
        {rooms.length === 0 ? <div className="mt-4"><EmptyState icon={<ClipboardCheckIcon />} title="No teaching classrooms" description="Ask a school administrator to add you to a classroom." /></div> : (
          <ul className="mt-4 grid gap-4 md:grid-cols-2">{rooms.map((classroom, index) => {
            const count = awaiting[index];
            return (
              <li key={classroom.id} className="flex flex-col rounded-lg border border-line bg-surface p-5 shadow-hairline transition-colors hover:border-line-strong">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><p className="truncate text-xs text-ink-muted">{classroom.organization_name}</p><h3 className="mt-1 text-lg font-semibold text-ink">{classroom.name}</h3></div>
                  {count === null ? null : count > 0 ? <Badge tone="warn" dot>{count} to review</Badge> : <Badge tone="neutral">Nothing to review</Badge>}
                </div>
                <p className="mt-3 text-sm text-ink-muted">{classroom.student_count} {classroom.student_count === 1 ? 'student' : 'students'} · {classroom.assignment_count} {classroom.assignment_count === 1 ? 'assignment' : 'assignments'}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <LinkButton to={`/teacher/classes/${classroom.id}`} size="sm">Open classroom</LinkButton>
                  {count ? <LinkButton to={`/teacher/submissions?classroomId=${classroom.id}`} size="sm" variant="secondary">Review submissions</LinkButton> : null}
                </div>
              </li>
            );
          })}</ul>
        )}
      </section>
    </>}
  </main>;
}
