import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { ProgressBar } from '../components/ui/ProgressBar';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { countLabel } from '../lib/terms';
import { progressionApi, type ApiStudentQuiz, type CoursePathResponse } from '../lib/api';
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

export function getQuizStatusBadge(
  status: ApiStudentQuiz['status']
): { tone: BadgeTone; label: string } {
  switch (status) {
    case 'passed':
      return { tone: 'ok', label: 'Passed' };
    case 'failed':
      return { tone: 'danger', label: 'Failed' };
    case 'in_progress':
      return { tone: 'accent', label: 'In Progress' };
    case 'not_started':
    default:
      return { tone: 'neutral', label: 'Not Started' };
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

  const loading = authLoading || coursePathsQuery.isLoading;
  const error = coursePathsQuery.error || quizzesQuery.error;
  const courses = coursePathsQuery.data ?? [];
  const quizzes = quizzesQuery.data ?? [];

  const inProgressCourses = courses.filter((cp) => !isCourseCompleted(cp));
  const completedCourses = courses.filter((cp) => isCourseCompleted(cp));

  const hasAnyLearning = courses.length > 0 || quizzes.length > 0;

  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    let targetIndex = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      targetIndex = (index + 1) % MY_LEARNING_TABS.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      targetIndex = (index - 1 + MY_LEARNING_TABS.length) % MY_LEARNING_TABS.length;
    } else if (e.key === 'Home') {
      e.preventDefault();
      targetIndex = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      targetIndex = MY_LEARNING_TABS.length - 1;
    }

    if (targetIndex >= 0) {
      const nextTab = MY_LEARNING_TABS[targetIndex];
      setActiveTab(nextTab.id);
      const tabElement = document.getElementById(`tab-${nextTab.id}`);
      tabElement?.focus();
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8">
      <PageHeader
        title="My Learning"
        description="Curriculum progress and course practice across your enrolled robotics tracks."
      />

      {loading && <p className="mt-6 text-sm text-ink-muted">Restoring your learning…</p>}

      {error && (() => {
        const failure = describeLearningLoadFailure(error);
        return (
          <div role="alert" className="mt-6 bg-danger-soft p-3 text-sm text-danger">
            <p>{failure.message}</p>
            {failure.canRetry && (
              <Button
                className="mt-3"
                variant="secondary"
                onClick={() => {
                  void coursePathsQuery.refetch();
                  void quizzesQuery.refetch();
                }}
              >
                Retry
              </Button>
            )}
            {failure.kind === 'session' && <Link to="/login" className="mt-3 inline-block font-medium underline">Sign in again</Link>}
          </div>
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
        <div className="mt-8 space-y-6">
          <div className="border-b border-line">
            <nav
              role="tablist"
              aria-label="My Learning Sections"
              className="flex space-x-8 overflow-x-auto no-scrollbar"
            >
              {MY_LEARNING_TABS.map((tab, index) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`tab-${tab.id}`}
                    role="tab"
                    type="button"
                    aria-selected={isActive}
                    aria-controls={`panel-${tab.id}`}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, index)}
                    className={cn(
                      'relative pb-3 pt-1 text-sm font-medium border-b-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 whitespace-nowrap',
                      isActive
                        ? 'border-accent text-accent-ink font-semibold'
                        : 'border-transparent text-ink-muted hover:border-line hover:text-ink'
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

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
                  <div className="grid gap-6">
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
                          className="rounded-xl border border-line bg-surface p-6 shadow-sm"
                          aria-labelledby={`course-title-${coursePath.course.id}`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent-ink">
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
                                className="mt-1 text-2xl font-bold text-ink"
                              >
                                {coursePath.course.title}
                              </h2>
                            </div>
                            {totalLessons > 0 ? <Badge tone="accent">{coursePath.progressPercent}%</Badge> : <Badge tone="neutral">No content yet</Badge>}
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

                          <div className="mt-5 rounded-lg bg-sunken p-4">
                            <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                              Current module
                            </span>
                            {currentLesson ? (
                              <p className="mt-1 text-base font-semibold text-ink">
                                {currentLesson.title}
                              </p>
                            ) : (
                              <p className="mt-1 text-sm text-ink-muted">
                                All available modules completed.
                              </p>
                            )}
                          </div>
                          </>}

                          <div className="mt-6 flex flex-wrap items-center gap-3">
                            {totalLessons === 0 ? null : coursePath.currentLessonId ? (
                              <Button
                                variant="primary"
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
                              variant="secondary"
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
                  <div className="grid gap-6">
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
                          className="rounded-xl border border-line bg-surface p-6 shadow-sm"
                          aria-labelledby={`completed-course-title-${coursePath.course.id}`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <span className="text-xs font-semibold uppercase tracking-wider text-ok">
                                Completed Track
                              </span>
                              <h2
                                id={`completed-course-title-${coursePath.course.id}`}
                                className="mt-1 text-2xl font-bold text-ink"
                              >
                                {coursePath.course.title}
                              </h2>
                            </div>
                            <Badge tone="ok">✓ Completed</Badge>
                          </div>

                          <div className="mt-5 space-y-2">
                            <div className="flex items-center justify-between text-sm text-ink-muted">
                              <span>
                                {countLabel(totalLessons, 'module')} completed
                              </span>
                              <span className="font-semibold text-ok">100%</span>
                            </div>
                            <ProgressBar
                              value={100}
                              label={`${coursePath.course.title} completed`}
                            />
                          </div>

                          {latestCompletedAt && (
                            <div className="mt-5 rounded-lg bg-sunken p-4">
                              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                Completion Date
                              </span>
                              <p className="mt-1 text-sm font-semibold text-ink">
                                Completed on {new Date(latestCompletedAt).toLocaleDateString()}
                              </p>
                            </div>
                          )}

                          <div className="mt-6 flex flex-wrap items-center gap-3">
                            <Button
                              variant="secondary"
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
                  <div className="grid gap-6">
                    {quizzes.map((quiz) => {
                      const badge = getQuizStatusBadge(quiz.status);
                      // An open retake keeps the earlier result on screen; only the call to action changes.
                      const cta = getQuizCta(quiz.retake_in_progress ? 'in_progress' : quiz.status);

                      return (
                        <article
                          key={quiz.assignment_id || `${quiz.course_id}-${quiz.lesson_id}`}
                          className="rounded-xl border border-line bg-surface p-6 shadow-sm"
                          aria-labelledby={`quiz-title-${quiz.lesson_id}`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                            <div>
                              <p className="text-sm text-ink-muted">
                                {quiz.course_title} · {quiz.lesson_title}
                              </p>
                              <h2
                                id={`quiz-title-${quiz.lesson_id}`}
                                className="mt-1 text-xl font-bold text-ink"
                              >
                                {quiz.quiz_title}
                              </h2>
                            </div>
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                          </div>

                          {quiz.score !== null && quiz.score !== undefined && (
                            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm border-t border-line pt-3">
                              <span className="text-ink-muted">Latest score:</span>
                              <span
                                className={cn(
                                  'font-bold',
                                  quiz.status === 'passed' ? 'text-ok' : 'text-danger'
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

                          <div className="mt-5 flex flex-wrap items-center gap-3">
                            <Button
                              variant={cta.variant}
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
                          </div>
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
