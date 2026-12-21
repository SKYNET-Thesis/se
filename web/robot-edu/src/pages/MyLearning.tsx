import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Tabs } from '../components/ui/Tabs';
import { Alert } from '../components/ui/Alert';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ProgressBar } from '../components/ui/ProgressBar';
import { notPassedStatus, type StatusKey } from '../components/ui/statusTones';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { countLabel } from '../lib/terms';
import { learnerApi, progressionApi, type ApiStudentQuiz, type CoursePathResponse } from '../lib/api';
import { formatPercent } from '../utils/format';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { describeLearningLoadFailure } from '../queries/learningLoadError';
import { cn } from '../utils/cn';

export type MyLearningTabKey = 'in-progress' | 'completed' | 'quizzes';

export interface TabConfig {
  id: MyLearningTabKey;
  label: string;
}

export const MY_LEARNING_TABS: TabConfig[] = [
  { id: 'in-progress', label: 'In Progress' },
  { id: 'completed', label: 'Completed' },
  { id: 'quizzes', label: 'Quizzes' },
];

export function isCourseCompleted(coursePath: CoursePathResponse): boolean {
  const completedLessons = coursePath.lessons.filter((l) => l.status === 'completed').length;
  const totalLessons = coursePath.lessons.length;
  if (totalLessons === 0) return false; // a course without content cannot be completed
  return (
    (!coursePath.currentLessonId && completedLessons === totalLessons) ||
    coursePath.progressPercent === 100
  );
}

/** Closed by the teacher or past its close time: no start or retake, whatever the result. */
function isQuizClosed(quiz: Pick<ApiStudentQuiz, 'status' | 'delivery_status' | 'close_at'>): boolean {
  return quiz.status === 'closed' || quiz.delivery_status === 'closed' || Boolean(quiz.close_at && new Date(quiz.close_at) <= new Date());
}

export function getQuizStatusBadge(
  status: ApiStudentQuiz['status'],
  closed = false
): { status: StatusKey; label: string } {
  switch (status) {
    case 'passed':
      return { status: 'passed', label: 'Passed' };
    case 'failed':
      // The quiz list carries no attempt limit, so a failed quiz stays a warning until the quiz is closed.
      return { status: notPassedStatus(closed), label: 'Failed' };
    case 'in_progress':
      return { status: 'inProgress', label: 'In Progress' };
    case 'closed':
      return { status: 'closed', label: 'Closed' };
    case 'not_started':
    default:
      return { status: 'notStarted', label: 'Not Started' };
  }
}

export function getQuizCta(
  status: ApiStudentQuiz['status']
): { label: string; variant: 'primary' | 'secondary' } {
  switch (status) {
    case 'passed':
      return { label: 'View Result', variant: 'secondary' };
    case 'failed':
      return { label: 'Retry Quiz', variant: 'primary' };
    case 'in_progress':
      return { label: 'Continue Quiz', variant: 'primary' };
    case 'not_started':
    default:
      return { label: 'Start Quiz', variant: 'primary' };
  }
}

export function MyLearning() {
  const { session, loading: authLoading, sessionRevision } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<MyLearningTabKey>('in-progress');

  const coursePathsQuery = useQuery({
    queryKey: studentLearningKeys.coursePaths(session?.user.id, sessionRevision),
    queryFn: () => progressionApi.coursePaths(token),
    enabled: Boolean(!authLoading && token),
    staleTime: 30_000,
  });

  const quizzesQuery = useQuery({
    queryKey: studentLearningKeys.quizzes(session?.user.id, sessionRevision),
    queryFn: () => progressionApi.quizzes(token),
    enabled: Boolean(!authLoading && token),
    staleTime: 30_000,
  });

  const classroomsQuery = useQuery({
    queryKey: ['student-classroom-context', session?.user.id, sessionRevision],
    queryFn: () => learnerApi.classroomContext(token),
    enabled: Boolean(!authLoading && token),
    staleTime: 30_000,
  });

  const loading = authLoading || coursePathsQuery.isLoading;
  const error = coursePathsQuery.error || quizzesQuery.error;
  const courses = coursePathsQuery.data ?? [];
  const quizzes = quizzesQuery.data ?? [];
  const classrooms = classroomsQuery.data ?? [];

  const inProgressCourses = courses.filter((cp) => !isCourseCompleted(cp));
  const completedCourses = courses.filter((cp) => isCourseCompleted(cp));

  const hasAnyLearning = courses.length > 0 || quizzes.length > 0 || classrooms.length > 0 || classroomsQuery.isError;

  // One primary action per list: what was started comes first; the other cards stay secondary.
  const resumable = inProgressCourses.filter((cp) => cp.currentLessonId && cp.lessons.length > 0);
  const primaryCourseId = (resumable.find((cp) => cp.progressPercent > 0) ?? resumable[0])?.course.id;
  const openQuizzes = quizzes.filter((q) => !isQuizClosed(q));
  const primaryQuiz = openQuizzes.find((q) => q.retake_in_progress || q.status === 'in_progress')
    ?? openQuizzes.find((q) => q.status === 'failed')
    ?? openQuizzes.find((q) => q.status === 'not_started');

  return (
    <main className="mx-auto max-w-page px-5 py-8 sm:px-8">
      <PageHeader
        title="My Learning"
        description="Curriculum progress and course practice across your enrolled robotics tracks."
      />

      {loading && <LoadingState compact className="mt-4 justify-start" label="Restoring your learning…" />}

      {error && (() => {
        const failure = describeLearningLoadFailure(error);
        return (
          <Alert tone="danger" className="mt-6">
            <p>{failure.message}</p>
            {failure.canRetry && (
              <Button
                className="mt-3"
                variant="secondary"
                onClick={() => {
                  void coursePathsQuery.refetch();
                  void quizzesQuery.refetch();
                  void classroomsQuery.refetch();
                }}
              >
                Retry
              </Button>
            )}
            {failure.kind === 'session' && <Link to="/login" className="mt-3 inline-block font-medium underline">Sign in again</Link>}
          </Alert>
        );
      })()}

      {!loading && !error && !hasAnyLearning && (
        <div className="mt-8">
          <EmptyState
            title="No assigned learning"
            description="You do not have any enrolled courses or learning activities yet."
          />
        </div>
      )}

      {!loading && !error && hasAnyLearning && (
        <div className="mt-6 space-y-5">
          <section aria-labelledby="my-classrooms-title" className="rounded-lg border border-line bg-surface p-4 sm:p-5">
            <h2 id="my-classrooms-title" className="text-base font-semibold text-ink">My Classroom</h2>
            {classrooms.length ? <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {classrooms.map((classroom) => <li key={classroom.classroomId} className="rounded-md border border-line bg-canvas px-3 py-3 text-sm">
                <p className="font-semibold text-ink">{classroom.classroom}</p>
                <dl className="mt-2 grid gap-1 text-ink-muted">
                  <div><dt className="inline font-medium text-ink">School: </dt><dd className="inline">{classroom.school}</dd></div>
                  <div><dt className="inline font-medium text-ink">Instructor: </dt><dd className="inline">{classroom.instructor || 'Not assigned'}</dd></div>
                  <div><dt className="inline font-medium text-ink">Course: </dt><dd className="inline">{classroom.course || 'No active course offering'}</dd></div>
                </dl>
              </li>)}</ul> : <p className="mt-2 text-sm text-ink-muted">{classroomsQuery.isError ? 'Classroom details could not be loaded.' : classroomsQuery.isLoading ? 'Loading classrooms…' : 'You are not currently a member of an active classroom.'}</p>}
          </section>
          <Tabs
            plainCounts
            label="My Learning Sections"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { id: 'in-progress', label: 'In Progress', count: inProgressCourses.length },
              { id: 'completed', label: 'Completed', count: completedCourses.length },
              { id: 'quizzes', label: 'Quizzes', count: quizzes.length },
            ]}
          />

          <div
            role="tabpanel"
            id={`panel-${activeTab}`}
            aria-labelledby={`tab-${activeTab}`}
            tabIndex={0}
            className="focus-visible:outline-none"
          >
            {activeTab === 'in-progress' && (
              <div className="space-y-6">
                {inProgressCourses.length === 0 ? (
                  <EmptyState
                    title="No courses in progress"
                    description="You do not have any curriculum courses in progress right now."
                  />
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    {inProgressCourses.map((coursePath) => {
                      const completedLessons = coursePath.lessons.filter(
                        (l) => l.status === 'completed'
                      ).length;
                      const totalLessons = coursePath.lessons.length;
                      const currentLesson = coursePath.currentLessonId
                        ? coursePath.lessons.find((l) => l.id === coursePath.currentLessonId)
                        : null;

                      return (
                        <article
                          key={coursePath.course.id}
                          className="flex flex-col rounded-lg border border-line bg-surface p-5"
                          aria-labelledby={`course-title-${coursePath.course.id}`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 break-words">
                              <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
                                <span>Course Track</span>
                                {coursePath.course.level && (
                                  <>
                                    <span>·</span>
                                    <span>Level: {coursePath.course.level}</span>
                                  </>
                                )}
                                {coursePath.course.recommendedGrades && (
                                  <>
                                    <span>·</span>
                                    <span>Grades: {coursePath.course.recommendedGrades}</span>
                                  </>
                                )}
                              </div>
                              <h2
                                id={`course-title-${coursePath.course.id}`}
                                className="mt-1 text-lg font-semibold leading-snug text-ink"
                              >
                                {coursePath.course.title}
                              </h2>
                            </div>
                            {totalLessons === 0 && <Badge tone="neutral">No content yet</Badge>}
                          </div>

                          {totalLessons === 0 ? <p className="mt-5 text-sm text-ink-muted">This course has no published modules.</p> : <>
                          <div className="mt-5 space-y-2">
                            <div className="flex items-center justify-between text-sm text-ink-muted">
                              <span>
                                {completedLessons} of {countLabel(totalLessons, 'module')} completed
                              </span>
                              <span className="font-semibold text-ink">
                                {coursePath.progressPercent}%
                              </span>
                            </div>
                            <ProgressBar
                              value={coursePath.progressPercent}
                              label={`${coursePath.course.title} progress`}
                            />
                          </div>

                          <div className="mt-4 rounded-md bg-sunken px-3 py-2.5">
                            <span className="text-xs text-ink-muted">
                              Current module
                            </span>
                            {currentLesson ? (
                              <p className="mt-0.5 text-sm font-semibold text-ink">
                                {currentLesson.title}
                              </p>
                            ) : (
                              <p className="mt-1 text-sm text-ink-muted">
                                All available modules completed.
                              </p>
                            )}
                          </div>
                          </>}

                          <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                            {totalLessons === 0 ? null : coursePath.currentLessonId ? (
                              <Button
                                variant={coursePath.course.id === primaryCourseId ? 'primary' : 'secondary'}
                                onClick={() =>
                                  navigate(
                                    `/courses/${coursePath.course.id}/lessons/${coursePath.currentLessonId}`
                                  )
                                }
                              >
                                Continue Learning
                              </Button>
                            ) : (
                              <Button
                                variant="secondary"
                                onClick={() => navigate(`/courses/${coursePath.course.id}`)}
                              >
                                Review Course
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              onClick={() => navigate(`/courses/${coursePath.course.id}`)}
                            >
                              View Course Path
                            </Button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'completed' && (
              <div className="space-y-6">
                {completedCourses.length === 0 ? (
                  <EmptyState
                    title="No completed courses"
                    description="You have not completed any curriculum courses yet."
                  />
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    {completedCourses.map((coursePath) => {
                      const totalLessons = coursePath.lessons.length;
                      const completedDates = coursePath.lessons
                        .map((l) => l.completedAt)
                        .filter((d): d is string => Boolean(d));
                      const latestCompletedAt =
                        completedDates.length > 0
                          ? [...completedDates].sort(
                              (a, b) => new Date(b).getTime() - new Date(a).getTime()
                            )[0]
                          : null;

                      return (
                        <article
                          key={coursePath.course.id}
                          className="flex flex-col rounded-lg border border-line bg-surface p-5"
                          aria-labelledby={`completed-course-title-${coursePath.course.id}`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <h2
                                id={`completed-course-title-${coursePath.course.id}`}
                                className="text-lg font-semibold leading-snug text-ink"
                              >
                                {coursePath.course.title}
                              </h2>
                            </div>
                            <StatusBadge status="completed">Completed</StatusBadge>
                          </div>

                          <div className="mt-5 space-y-2">
                            <div className="flex items-center justify-between text-sm text-ink-muted">
                              <span>
                                {countLabel(totalLessons, 'module')} completed
                              </span>
                              <span className="font-semibold text-ink">100%</span>
                            </div>
                            <ProgressBar
                              value={100}
                              label={`${coursePath.course.title} completed`}
                            />
                          </div>

                          {latestCompletedAt && <p className="mt-3 text-[13px] text-ink-muted">Completed on {new Date(latestCompletedAt).toLocaleDateString()}</p>}

                          <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                            <Button
                              variant="ghost"
                              onClick={() => navigate(`/courses/${coursePath.course.id}`)}
                            >
                              View Course Path
                            </Button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'quizzes' && (
              <div className="space-y-6">
                {quizzes.length === 0 ? (
                  <EmptyState
                    title="No practice quizzes"
                    description="No practice quizzes or knowledge checks are available in your enrolled courses."
                  />
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    {quizzes.map((quiz) => {
                      const closed = isQuizClosed(quiz);
                      const badge = getQuizStatusBadge(quiz.status, closed);
                      // An open retake keeps the earlier result on screen; only the call to action changes.
                      // A closed quiz only offers its result, and nothing when it was never taken.
                      const cta = closed
                        ? quiz.status === 'passed' || quiz.status === 'failed' ? getQuizCta('passed') : null
                        : getQuizCta(quiz.retake_in_progress ? 'in_progress' : quiz.status);

                      return (
                        <article
                          key={quiz.assignment_id || `${quiz.course_id}-${quiz.lesson_id}`}
                          className="flex flex-col rounded-lg border border-line bg-surface p-5"
                          aria-labelledby={`quiz-title-${quiz.lesson_id}`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                            <div className="min-w-0 break-words">
                              <p className="text-sm text-ink-muted">
                                {quiz.course_title} · {quiz.lesson_title}
                              </p>
                              <h2
                                id={`quiz-title-${quiz.lesson_id}`}
                                className="mt-1 text-lg font-semibold leading-snug text-ink"
                              >
                                {quiz.quiz_title}
                              </h2>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <StatusBadge status={badge.status}>{badge.label}</StatusBadge>
                              {closed && quiz.status !== 'closed' && <StatusBadge status="closed">Closed</StatusBadge>}
                            </div>
                          </div>

                          {quiz.score !== null && quiz.score !== undefined && (
                            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm border-t border-line pt-3">
                              <span className="text-ink-muted">Latest score:</span>
                              <span
                                className={cn(
                                  'font-bold',
                                  quiz.status === 'passed' ? 'text-ink' : 'text-warn'
                                )}
                              >
                                {formatPercent(quiz.score)}
                              </span>
                              {quiz.best_score !== null && quiz.best_score !== undefined && (
                                <span className="text-ink-muted">Best score: <span className="font-bold text-ink">{formatPercent(quiz.best_score)}</span></span>
                              )}
                              {quiz.pass_percent && (
                                <span className="text-xs text-ink-subtle">
                                  (Passing: {quiz.pass_percent}%)
                                </span>
                              )}
                            </div>
                          )}

                          {quiz.retake_in_progress && <p className="mt-2 text-sm text-ink-muted">Retake in progress. Your earlier result is kept until the retake is graded.</p>}

                          {cta && <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                            <Button
                              variant={quiz === primaryQuiz ? cta.variant : 'secondary'}
                              onClick={() =>
                                navigate(
                                  // Question Bank quizzes are classroom deliveries: open the delivery page (attempts, points, grading), not a lesson activity.
                                  quiz.classroom_assignment_id
                                    ? `/my-learning/${quiz.classroom_assignment_id}`
                                    : `/courses/${quiz.course_id}/lessons/${quiz.lesson_id}`
                                )
                              }
                            >
                              {cta.label}
                            </Button>
                          </div>}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
