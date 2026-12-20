import { useState } from 'react';
import { courseProgressLine, courseProgressLabel, formatPercent } from '../lib/courseProgress';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightIcon, ChevronDownIcon, ChevronLeftIcon, CircleDotIcon, Clock3Icon, FileQuestionIcon, LockIcon } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { LinkButton } from '../components/ui/LinkButton';
import { ProgressBar } from '../components/ui/ProgressBar';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useOptionalRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { countLabel } from '../lib/terms';
import { catalogApi, progressionApi, type CoursePathLesson } from '../lib/api';
import { studentLearningKeys } from '../queries/studentLearningQueries';

export function CourseDetail() {
  const { courseId = '' } = useParams();
  const { session, loading: authLoading, sessionRevision } = useSupabaseSession();
  const token = session?.access_token ?? '';
  // The learner path (progress, locks) only exists for students; authoring roles open the course in the course builder instead.
  const role = useOptionalRole()?.role;
  const staffRedirect = role === 'admin' || role === 'teacher' || role === 'school_admin';

  const pathQuery = useQuery({
    queryKey: studentLearningKeys.coursePath(courseId, session?.user.id, sessionRevision),
    queryFn: () => progressionApi.coursePath(courseId, token),
    enabled: Boolean(!authLoading && token && courseId && !staffRedirect),
    staleTime: 30_000,
  });

  const courseQuery = useQuery({
    queryKey: ['catalog', 'course', courseId, sessionRevision],
    queryFn: () => catalogApi.course(courseId, token).catch(() => null),
    enabled: Boolean(!authLoading && token && courseId),
    staleTime: 60_000,
  });

  if (staffRedirect && courseId) return <Navigate to={`/admin/courses/${courseId}`} replace />;

  const loading = authLoading || pathQuery.isLoading;
  const error = pathQuery.error;
  const path = pathQuery.data;
  const course = path?.course ?? courseQuery.data;

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-page px-4 py-10 md:px-8">
        <LoadingState label="Loading course path…" className="justify-start" compact />
      </div>
    );
  }

  if (error || !path || !course) {
    return (
      <EmptyState
        icon={<FileQuestionIcon />}
        title="Course path unavailable"
        description={
          error instanceof Error
            ? error.message
            : 'This course path may no longer be available to your account.'
        }
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void pathQuery.refetch()}>
              Try again
            </Button>
            <LinkButton to="/my-learning">My Learning</LinkButton>
          </div>
        }
      />
    );
  }

  const completedLessons = path.lessons.filter((l) => l.status === 'completed').length;
  const totalLessons = path.lessons.length;
  const isComplete = !path.currentLessonId && completedLessons === totalLessons && totalLessons > 0;

  return (
    <main className="mx-auto w-full max-w-page px-4 py-6 md:px-8 md:py-8">
      <Link
        to="/my-learning"
        className="inline-flex items-center gap-1 text-[13px] text-ink-muted hover:text-ink"
      >
        <ChevronLeftIcon className="h-4 w-4" /> My Learning
      </Link>

      <header className="mt-4 grid gap-6 border-b border-line pb-7 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="max-w-3xl">
          <h1 className="text-[clamp(1.5rem,3.5vw,2rem)] font-semibold leading-tight tracking-[-0.02em] text-ink">
            {course.title}
          </h1>
          <LinkButton to={`/courses/${course.id}/info`} variant="secondary" className="mt-4">
            Course Info
          </LinkButton>
        </div>

        <aside className="rounded-lg border border-line bg-surface p-5" aria-label="Course progress">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-label text-ink-muted">Your progress</p>
              <p className="mt-2 text-sm text-ink-muted" data-testid="course-progress-line">{courseProgressLine(path)}</p>
              <p className="mt-1 text-xs font-semibold text-ink-muted" data-testid="course-progress-status">{courseProgressLabel(path)}</p>
            </div>
            <span className="font-mono text-3xl font-semibold tabular-nums text-ink">{formatPercent(path.progressPercent)}</span>
          </div>
          <div className="mt-4"><ProgressBar value={path.progressPercent} label="Course completion progress" /></div>
          <div className="mt-5">
          {path.currentLessonId ? (
            <LinkButton
              to={`/courses/${course.id}/lessons/${path.currentLessonId}`}
              variant="primary"
              icon={<ArrowRightIcon className="h-4 w-4" />}
            >
              Continue Learning
            </LinkButton>
          ) : isComplete ? (
            <span className="text-sm font-semibold text-ok">
              ✓ Course Completed
            </span>
          ) : null}
          </div>
        </aside>
      </header>

      {path.course.unmetPrerequisites?.length ? (
        <div role="status" data-testid="course-prerequisite-lock" className="mt-6 flex items-start gap-3 rounded-lg border border-line bg-surface p-4 text-sm text-ink-muted">
          <LockIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold text-ink">This course is locked until its prerequisites are complete.</p>
            <p className="mt-1">Complete {path.course.unmetPrerequisites.map((item) => item.title).join(' and ')} first. Your progress in those courses unlocks this one automatically. <Link to="/learning-path" className="font-medium text-accent-ink underline">See your learning path</Link>.</p>
          </div>
        </div>
      ) : null}

      <section className="mt-8" aria-labelledby="lessons-heading">
        <div className="max-w-3xl">
          <h2 id="lessons-heading" className="text-xl font-semibold text-ink">Curriculum</h2>
          <p className="mt-1 text-sm text-ink-muted">This course has {countLabel(totalLessons, 'module')}. Locked modules can be previewed, but their activities stay unavailable until the modules they depend on are complete.</p>
        </div>

        {path.lessons.length === 0 ? (
          <p className="mt-3 text-sm text-ink-muted">No modules have been published yet.</p>
        ) : (
          <ol className="mt-5 space-y-2.5">
            {path.lessons.map((lesson: CoursePathLesson) => {
              return <LessonRow key={lesson.id} lesson={lesson} courseId={course.id} />;
            })}
          </ol>
        )}
      </section>
    </main>
  );
}

function LessonRow({ lesson, courseId }: { lesson: CoursePathLesson; courseId: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLocked = lesson.status === 'locked';
  const isCurrent = lesson.status === 'current';
  const isCompleted = lesson.status === 'completed';
  const isInProgress = lesson.status === 'in_progress';
  const panelId = `lesson-preview-${lesson.id}`;

  return (
    <li data-testid="lesson-row" className={`overflow-hidden rounded-lg border bg-surface transition-colors ${isCurrent || isInProgress ? 'border-accent' : 'border-line'}`}>
      <div className="flex items-center gap-3 p-3 sm:p-4">
        <h3 className="flex min-w-0 flex-1"><button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded((value) => !value)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-ink">{lesson.title}</span><StatusBadge status={isCompleted ? 'completed' : isCurrent || isInProgress ? 'inProgress' : isLocked ? 'notOpen' : 'notStarted'}>{isCompleted ? 'Completed' : isCurrent ? 'Current' : isInProgress ? 'In Progress' : isLocked ? 'Locked' : 'Available'}</StatusBadge></span>
            <span className="mt-1 block line-clamp-1 text-sm text-ink-muted">{lesson.summary}</span>
            {isLocked && lesson.lockReason && <span className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted"><LockIcon className="h-3.5 w-3.5 shrink-0" />{lesson.lockReason.message}</span>}
          </span>
          <ChevronDownIcon aria-hidden="true" className={`h-5 w-5 shrink-0 text-ink-subtle transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button></h3>
        <div className="hidden shrink-0 sm:block">
          {isLocked ? <Button variant="secondary" disabled aria-disabled="true">Locked</Button> : <LinkButton to={`/courses/${courseId}/lessons/${lesson.id}`} variant={isCurrent || isInProgress ? 'primary' : 'secondary'}>{isCompleted ? 'Review module' : isInProgress ? 'Continue module' : 'Start module'}</LinkButton>}
        </div>
      </div>
      {expanded && (
        <div id={panelId} className="border-t border-line bg-sunken/50 px-4 py-5 sm:px-[4.5rem]">
          <p className="max-w-[70ch] text-sm leading-6 text-ink-muted">{lesson.summary}</p>
          <div className="mt-4 grid gap-4 md:grid-cols-[1fr_auto]">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-[0.1em] text-ink-subtle">Learning steps</h4>
              <ul className="mt-2 space-y-2">{lesson.learningItems.map((item) => <li key={item} className="flex items-start gap-2 text-sm text-ink"><CircleDotIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" />{item}</li>)}</ul>
            </div>
            {lesson.estimatedMinutes && <p className="flex items-center gap-2 text-sm text-ink-muted"><Clock3Icon className="h-4 w-4" />~{lesson.estimatedMinutes} min</p>}
          </div>
          {isLocked && lesson.lockReason && <div className="mt-4 flex items-start gap-2 rounded-lg border border-line bg-surface p-3 text-sm text-ink-muted"><LockIcon className="mt-0.5 h-4 w-4 shrink-0" /><span>{lesson.lockReason.message}</span></div>}
          <div className="mt-4 sm:hidden">{isLocked ? <Button variant="secondary" disabled aria-disabled="true" className="w-full">Locked</Button> : <LinkButton to={`/courses/${courseId}/lessons/${lesson.id}`} variant={isCurrent || isInProgress ? 'primary' : 'secondary'} className="w-full">{isCompleted ? 'Review module' : isInProgress ? 'Continue module' : 'Start module'}</LinkButton>}</div>
        </div>
      )}
    </li>
  );
}

