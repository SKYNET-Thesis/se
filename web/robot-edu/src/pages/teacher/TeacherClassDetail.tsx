import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { assignmentKind } from '../../components/submission/submissionState';
import { Link, useParams } from 'react-router-dom';
import { ClipboardCheckIcon, FileQuestionIcon } from 'lucide-react';
import { QuizResultsTable } from '../../components/teacher/QuizResultsTable';
import { LearnerProgressTable } from '../../components/teacher/LearnerProgressTable';
import { GradebookTable } from '../../components/teacher/GradebookTable';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { LinkButton } from '../../components/ui/LinkButton';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatStrip } from '../../components/ui/StatStrip';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { assignmentStatusKey } from '../../components/ui/statusTones';
import { LabSessionPanel } from '../../components/robot/LabSessionPanel';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { assignmentApi, classroomApi, instructorApi, type ApiClassroomAssignment } from '../../lib/api';
import { canPublishAssignment, teacherLearningInvalidations, teacherLearningKeys } from '../../queries/teacherLearningQueries';
import { awaitingSubmissionsPath, stageLabel, stageStatus, submissionStage, summarizeSubmissions } from '../../queries/teacherSubmissionsModel';

export function TeacherClassDetail() {
  const { classroomId = '' } = useParams();
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const enabled = Boolean(classroomId && token);
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const classroom = useQuery({ queryKey: teacherLearningKeys.classroom(classroomId), queryFn: () => classroomApi.detail(classroomId, token), enabled });
  const roster = useQuery({ queryKey: teacherLearningKeys.roster(classroomId), queryFn: () => classroomApi.students(classroomId, token), enabled });
  const assignments = useQuery({ queryKey: teacherLearningKeys.assignments(classroomId), queryFn: () => assignmentApi.list(classroomId, token), enabled });
  const submissions = useQuery({ queryKey: teacherLearningKeys.submissions(classroomId), queryFn: () => instructorApi.submissions(classroomId, token), enabled });

  const invalidateAssignments = async () => {
    await Promise.all(teacherLearningInvalidations(classroomId).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  };
  const publishAssignment = useMutation({
    mutationFn: (assignment: ApiClassroomAssignment) => assignmentApi.publish(classroomId, assignment.assignment_id, token),
    onSuccess: async () => { setActionError(null); await invalidateAssignments(); },
    onError: (reason) => setActionError(reason instanceof Error ? reason.message : 'Unable to publish the assignment.'),
  });

  const queryError = [classroom.error, roster.error, assignments.error, submissions.error].find(Boolean);
  if (queryError) {
    const message = queryError instanceof Error ? queryError.message : 'Classroom was not found.';
    return <main className="p-8"><EmptyState title="Classroom unavailable" description={message} action={<Link to="/teacher/classes" className="font-medium text-accent-ink underline underline-offset-4 hover:text-accent-hover">Back to My Classes</Link>} /></main>;
  }

  const robot = classroom.data?.allocated_robot;
  const robotCount = classroom.data?.allocated_robots?.length ?? (robot ? 1 : 0);
  const isLoading = classroom.isLoading || roster.isLoading || assignments.isLoading || submissions.isLoading;
  // The roster also returns students who were removed from the class; only active ones belong on this page.
  // These three lists are not paginated, so each count is complete once its list has arrived.
  const activeStudents = roster.data?.filter((student) => student.status === 'active');
  const publishedCount = assignments.data?.filter((assignment) => assignment.status === 'published').length;
  // Open now: published, past its opening time and not yet closed.
  const openQuizCount = assignments.data?.filter((assignment) => assignment.status === 'published' && assignmentKind(assignment.constraints) === 'quiz'
    && (!assignment.available_from || new Date(assignment.available_from).getTime() <= Date.now())
    && (!assignment.close_at || new Date(assignment.close_at).getTime() > Date.now())).length;
  const awaiting = submissions.data ? summarizeSubmissions(submissions.data).awaiting : undefined;

  return (
    <main className="mx-auto w-full min-w-0 max-w-6xl px-5 py-8 sm:px-8">
      <PageHeader title={classroom.data?.name ?? 'Classroom'}
        eyebrow={<><Link to="/teacher/classes" className="text-accent-ink underline underline-offset-4">My Classes</Link><span aria-hidden>/</span><span>Classroom delivery</span></>}
        actions={<nav aria-label="Assign learning" className="flex flex-wrap gap-2">
          <LinkButton to={`/teacher/quizzes?classroomId=${classroomId}`} icon={<FileQuestionIcon className="h-4 w-4" aria-hidden />}>Assign a quiz</LinkButton>
          <LinkButton to={`/teacher/assignments/new?classroomId=${classroomId}`} variant="primary" icon={<ClipboardCheckIcon className="h-4 w-4" aria-hidden />}>New assignment</LinkButton>
        </nav>} />

      <section aria-label="Summary" className="mt-6">
        <StatStrip wrap stats={[
          { label: 'Active students', value: activeStudents?.length ?? '—' },
          { label: 'Published assignments', value: publishedCount ?? '—' },
          { label: 'Awaiting your review', value: awaiting ?? '—', attentionTo: awaitingSubmissionsPath(classroomId) },
          { label: 'Open quizzes', value: openQuizCount ?? '—' },
        ]} />
      </section>

      <section className="mt-6 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-line bg-surface px-5 py-3.5" aria-label="Robot Resource">
        <h2 className="text-sm font-semibold text-ink">Robot Resource</h2>
        {robot ? <p className="text-sm text-ink-muted">Allocated: <span className="font-medium text-ink">{robot.name}</span> · {robot.modelName} · {robot.serialNo}{robotCount > 1 ? ` · +${robotCount - 1} more allocated` : ''}</p> : <p className="text-sm text-ink-muted">No robot resource allocated to this class.</p>}
      </section>
      <LabSessionPanel classroomId={classroomId} token={token} role="instructor" />

      {actionError && <Alert tone="danger" className="mt-5">{actionError}</Alert>}
      {isLoading && <LoadingState compact label="Loading classroom delivery…" />}

      <section className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-line bg-surface p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-ink">Students</h2>
          <ul className="mt-4 divide-y divide-line">{(activeStudents ?? []).map((student) => <li key={String(student.id)} className="py-3"><p className="font-medium text-ink">{String(student.full_name)}</p><p className="text-sm text-ink-muted">{student.email ? String(student.email) : 'No email on file'}</p></li>)}</ul>
          {!roster.isLoading && !activeStudents?.length && <p className="mt-3 text-sm text-ink-muted">No students in this classroom.</p>}
        </div>
        <div className="rounded-lg border border-line bg-surface p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-ink">Assigned learning</h2><p className="mt-1 text-sm text-ink-muted">Programming assignments and quizzes delivered to this classroom.</p>
          <ul className="mt-4 divide-y divide-line">
            {(assignments.data ?? []).map((assignment) => (
              <li key={assignment.id} className="py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 break-words"><p className="font-medium text-ink">{assignment.title} <span className="ml-1 text-[13px] font-normal text-ink-muted">{({ quiz: 'Quiz', python: 'Python', programming: 'Blockly', blockly: 'Blockly', other: 'Assignment' } as const)[assignmentKind(assignment.constraints)]}</span></p><p className="mt-1 text-sm text-ink-muted">{assignment.lesson_title ?? 'Module'}{assignment.challenge_title ? ` · ${assignment.challenge_title}` : ''}</p>{assignment.due_at && <p className="mt-1 text-xs text-ink-muted">Due {new Date(assignment.due_at).toLocaleString()}</p>}</div>
                  <StatusBadge status={assignmentStatusKey(assignment.status)} className="capitalize">{assignment.status}</StatusBadge>
                </div>
                {canPublishAssignment(assignment.status) && <div className="mt-3 flex items-center justify-between gap-3"><p className="text-xs text-ink-muted">Not visible to students.</p><Button size="sm" variant="secondary" loading={publishAssignment.isPending} disabled={publishAssignment.isPending} onClick={() => publishAssignment.mutate(assignment)}>Publish</Button></div>}
              </li>
            ))}
          </ul>
          {!assignments.isLoading && !assignments.data?.length && <p className="mt-3 text-sm text-ink-muted">No learning assigned yet.</p>}
        </div>
      </section>

      <GradebookTable classroomId={classroomId} token={token} />
      <LearnerProgressTable classroomId={classroomId} token={token} />
      <QuizResultsTable classroomId={classroomId} token={token} />

      <section className="mt-6 rounded-lg border border-line bg-surface p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-ink">Submitted results</h2>
        <ul className="mt-4 divide-y divide-line">{(submissions.data ?? []).map((result) => <li key={result.id} className="flex items-center justify-between gap-4 py-3"><div className="min-w-0 break-words"><p className="font-medium text-ink">{result.full_name ?? 'Student'} · {result.assignment_title??'Assignment'}{result.attempt_number?` · Attempt ${result.attempt_number}`:''}</p><p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted"><StatusBadge status={stageStatus[submissionStage(result)]}>{stageLabel[submissionStage(result)]}</StatusBadge><span className="tabular-nums">{result.submitted_at?new Date(result.submitted_at).toLocaleString():'Not timestamped'}</span></p></div><LinkButton to={`/teacher/classes/${classroomId}/submissions/${result.id}`} size="sm">Review</LinkButton></li>)}</ul>
        {!submissions.isLoading && !submissions.data?.length && <EmptyState compact className="py-4" title="No submitted results yet." />}
      </section>
    </main>
  );
}
