import { Link, useParams } from 'react-router-dom';
import { isAdvancedLevel, pythonLabLessonPath } from '../lib/pythonLabModel';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, FileQuestionIcon, LockIcon } from 'lucide-react';
import { ApiError, catalogApi, progressionApi } from '../lib/api';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { LoadingState } from '../components/ui/LoadingState';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { LinkButton } from '../components/ui/LinkButton';
import { CourseLearningShell } from '../components/learning/CourseLearningShell';
import { LessonActivitySections } from '../components/learning/LessonActivitySections';
import { LessonPracticalAssignments } from '../components/learning/LessonPracticalAssignments';

export function LessonViewer() {
  const { courseId = '', lessonId = '' } = useParams<{ courseId: string; lessonId: string }>();
  const { session, loading: authLoading, sessionRevision } = useSupabaseSession();
  const lessonQuery = useQuery({ queryKey: studentLearningKeys.lessonDetail(lessonId, session?.user?.id, sessionRevision), queryFn: () => catalogApi.lessonDetail(lessonId, session?.access_token ?? ''), enabled: Boolean(session?.access_token && lessonId) });
  const lesson = lessonQuery.data;
  // Same key and function as the course shell, so this is one request, not two. The level is the course's own structured level.
  const pathQuery = useQuery({ queryKey: ['course-learning-shell', courseId, session?.user.id], queryFn: () => progressionApi.coursePath(courseId, session?.access_token ?? ''), enabled: Boolean(session?.access_token && courseId), staleTime: 30_000 });
  const showPythonLab = isAdvancedLevel(pathQuery.data?.course.level);
  if (authLoading || (lessonQuery.isLoading && !lesson)) return <div className="mx-auto w-full max-w-5xl px-4"><LoadingState label="Loading lesson…" /></div>;
  if (lessonQuery.isError || !lesson) {
    const message = lessonQuery.error instanceof Error ? lessonQuery.error.message : 'This module could not be loaded.';
    // A 409 here is the progression rule talking: say so, and name what to finish, instead of a generic "unavailable".
    const lockedByRule = lessonQuery.error instanceof ApiError && lessonQuery.error.status === 409;
    return <EmptyState icon={lockedByRule ? <LockIcon className="h-10 w-10 text-warn" /> : <FileQuestionIcon className="h-10 w-10 text-warn" />} title={lockedByRule ? 'This module is locked' : 'Module unavailable'} description={lockedByRule ? `${message} Your instructor set this order; your progress on the course path shows what is left.` : message} action={<LinkButton to={`/courses/${courseId}`}>Back to Course Path</LinkButton>} />;
  }
  const locked = lesson.status === 'locked';
  const status = lesson.status === 'completed' ? 'Completed' : locked ? 'Locked' : lesson.status === 'in_progress' ? 'In progress' : 'Current';
  return <CourseLearningShell courseId={courseId} lessonId={lessonId} lesson={lesson}><main className="mx-auto w-full px-0 py-2 md:py-4"><nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-ink-muted"><Link to={`/courses/${courseId}`} className="inline-flex items-center gap-1 hover:text-ink"><ChevronLeftIcon className="h-4 w-4" />{lesson.course_title || 'Course Path'}</Link><span aria-hidden="true">/</span><span className="font-semibold text-ink">{lesson.title}</span></nav><header className="mt-6 border-b border-line pb-6"><p className="text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">Module</p><div className="mt-2 flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-extrabold tracking-tight text-ink">{lesson.title}</h1><Badge tone={locked ? 'neutral' : lesson.status === 'completed' ? 'ok' : 'accent'}>{status}</Badge></div>{!locked && showPythonLab && <p className="mt-4"><Link to={pythonLabLessonPath(lesson.course_title, lesson.title)} className="inline-flex items-center rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-accent-ink hover:bg-surface-muted">Practice in Coding Studio (simulation)</Link></p>}{lesson.content?.summary && <p className="mt-3 max-w-3xl text-lg leading-relaxed text-ink-muted">{lesson.content.summary}</p>}{lesson.content?.completionCriteria && !locked && <p className="mt-4 text-sm text-ink-muted">Completion: {lesson.content.completionCriteria}</p>}</header>{locked ? <section className="mt-8 rounded-xl border border-line bg-surface p-6"><LockIcon className="h-5 w-5 text-warn" /><h2 className="mt-3 font-bold text-ink">This module is locked</h2><p className="mt-1 text-sm text-ink-muted">{lesson.lockReason?.message ?? 'Complete the required modules to unlock this module.'}</p></section> : <><LessonActivitySections lesson={lesson} /><LessonPracticalAssignments lessonId={lessonId} activityAssignmentId={lesson.assignment?.classroomAssignmentId} token={session?.access_token ?? ''} userId={session?.user?.id ?? ''} /></>}</main></CourseLearningShell>;
}
