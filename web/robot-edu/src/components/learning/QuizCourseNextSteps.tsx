import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { learnerApi, progressionApi, type LessonDetailResponse } from '../../lib/api';
import { firstActivityPath, nextModuleOf } from '../../lib/nextModule';
import { Alert } from '../ui/Alert';
import { Button, buttonClasses } from '../ui/Button';
import { buildLessonActivities } from './lessonActivities';
import { useQuizRetry } from './useQuizNoRetry';

/** The activity of the module that holds this quiz; the module page when that cannot be told. */
export function quizLessonPath(lesson: LessonDetailResponse, classroomAssignmentId: string, assignmentId: string | undefined): string {
  const modulePath = `/courses/${lesson.course_id}/lessons/${lesson.id}`;
  const delivery = lesson.assignments?.find((item) => item.classroomAssignmentId === classroomAssignmentId);
  const wanted = [assignmentId, delivery?.id, delivery?.templateId].filter(Boolean);
  const quizzes = buildLessonActivities(lesson).filter((item) => item.type === 'knowledge_check');
  const linked = lesson.databaseSections?.flatMap((section) => section.activities)
    .find((item) => item.content_ref?.kind === 'assignment' && wanted.includes(item.content_ref.id) && quizzes.some((quiz) => quiz.id === item.id));
  const activityId = linked?.id ?? (quizzes.length === 1 ? quizzes[0].id : undefined);
  return activityId ? `${modulePath}/activities/${activityId}` : modulePath;
}

/** Where to go after a quiz that belongs to a module, so the learner stays inside the course. */
export function QuizCourseNextSteps({ lesson, classroomAssignmentId, assignmentId, passed, token }: {
  lesson: LessonDetailResponse; classroomAssignmentId: string; assignmentId?: string;
  /** null while the attempt has no result to act on. */
  passed: boolean | null; token: string;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { session, sessionRevision } = useSupabaseSession();
  const userId = session?.user?.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retry = useQuizRetry(classroomAssignmentId, token);
  // Read again after a pass: the server decides whether the next module is open now.
  const path = useQuery({
    queryKey: ['course-learning-shell', lesson.course_id, userId],
    queryFn: () => progressionApi.coursePath(lesson.course_id, token),
    enabled: passed === true && Boolean(token),
    refetchOnMount: 'always',
  });
  const next = nextModuleOf(path.data?.lessons, lesson.id);
  const locked = next?.status === 'locked';
  // Before the history is re-read it still shows this attempt as open, so no retry is offered until it is fresh.
  const canRetry = passed === false && !retry.isFetching && retry.action !== null && retry.action.kind !== 'blocked';
  const courseTo = `/courses/${lesson.course_id}`;

  const openNext = async () => {
    if (!next || busy) return;
    setBusy(true);
    navigate(await firstActivityPath(client, { courseId: lesson.course_id, lessonId: next.id, token, userId, sessionRevision }));
  };
  const retake = async () => {
    if (busy || !retry.action || retry.action.kind === 'blocked') return;
    setBusy(true); setError(null);
    try {
      const attemptId = retry.action.kind === 'continue' ? retry.action.attemptId : (await learnerApi.createAttempt(classroomAssignmentId, token)).id;
      navigate(`/practice/${attemptId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'A new attempt could not be started.');
    } finally { setBusy(false); }
  };

  let primary = null;
  if (passed === true) {
    primary = path.isFetching ? <Button variant="primary" loading>Continue to next module →</Button>
      : !next ? <Link to={courseTo} className={buttonClasses('primary')}>Back to course</Link>
        : <Button variant="primary" loading={busy} disabled={locked} aria-describedby={locked ? 'quiz-next-locked' : undefined} onClick={() => void openNext()}>Continue to next module →</Button>;
  } else if (canRetry) {
    primary = <Button variant="primary" loading={busy} onClick={() => void retake()}>Retake quiz</Button>;
  }

  return <nav aria-label="After this quiz" className="mt-5 space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      {primary}
      <Link to={quizLessonPath(lesson, classroomAssignmentId, assignmentId)} className={buttonClasses(primary ? 'secondary' : 'primary')}>Back to lesson</Link>
      <Link to={`/my-learning/${classroomAssignmentId}`} className="text-sm font-medium text-accent-ink underline underline-offset-4 hover:text-accent-hover">View attempt history</Link>
    </div>
    {passed === true && !path.isFetching && locked && <p id="quiz-next-locked" className="text-sm text-ink-muted">Complete the remaining activities in this module to unlock the next one.</p>}
    {error && <Alert tone="danger">{error}</Alert>}
  </nav>;
}
