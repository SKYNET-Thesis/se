import { useQueries, useQuery } from '@tanstack/react-query';
import { ClipboardCheckIcon, LibraryIcon, PlusIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ClassroomTable, type ReviewCount } from '../../components/teacher/ClassroomTable';
import { Alert } from '../../components/ui/Alert';
import { EmptyState } from '../../components/ui/EmptyState';
import { LinkButton } from '../../components/ui/LinkButton';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatStrip } from '../../components/ui/StatStrip';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { instructorApi } from '../../lib/api';
import { teacherLearningKeys } from '../../queries/teacherLearningQueries';
import { awaitingSubmissionsPath, summarizeSubmissions } from '../../queries/teacherSubmissionsModel';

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
  const toReview: ReviewCount[] = awaiting.map((count, index) => count ?? (submissions[index]?.isError ? 'error' : 'loading'));
  // The submissions page works on one classroom: name it when only one has work waiting, otherwise let the teacher choose.
  const waitingRooms = rooms.filter((_, index) => awaiting[index]);

  return <main className="mx-auto w-full max-w-[1180px] px-4 py-6 md:px-8 md:py-9">
    <PageHeader title="Teaching overview" description="Your classrooms, and the submissions that are waiting for you."
      actions={<><LinkButton to="/teacher/classes" icon={<LibraryIcon className="h-4 w-4" aria-hidden />}>My classes</LinkButton><LinkButton to="/teacher/assignments/new" variant="primary" icon={<PlusIcon className="h-4 w-4" aria-hidden />}>New assignment</LinkButton></>} />
    {classrooms.error && <Alert tone="danger" className="mt-6">{classrooms.error instanceof Error ? classrooms.error.message : 'Teaching data could not be loaded.'}</Alert>}
    {classrooms.isLoading && <LoadingState label="Loading teaching data…" />}
    {classrooms.data && <>
      <section aria-label="Summary" className="mt-6">
        <StatStrip stats={[
          { label: 'Classrooms', value: rooms.length },
          { label: 'Students', value: studentCount },
          { label: 'Awaiting your review', value: allKnown ? totalAwaiting : '—', hint: rooms.length && !allKnown ? 'Counting submissions…' : undefined, attentionTo: awaitingSubmissionsPath(waitingRooms.length === 1 ? waitingRooms[0].id : undefined) },
        ]} />
      </section>
      <section className="mt-8">
        <div className="flex items-end justify-between gap-4">
          <h2 className="text-lg font-semibold text-ink">Your classrooms</h2>
          <Link to="/teacher/assignments" className="text-sm font-semibold text-accent-ink underline underline-offset-4">All assignments</Link>
        </div>
        {rooms.length === 0 ? <div className="mt-4"><EmptyState icon={<ClipboardCheckIcon />} title="No teaching classrooms" description="Ask a school administrator to add you to a classroom." /></div> : (
          <div className="mt-4"><ClassroomTable rooms={rooms} toReview={toReview} /></div>
        )}
      </section>
    </>}
  </main>;
}
