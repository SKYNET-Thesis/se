import type { QueryClient } from '@tanstack/react-query';
import { buildLessonActivities } from '../components/learning/lessonActivities';
import { studentLearningKeys } from '../queries/studentLearningQueries';
import { catalogApi, type CoursePathLesson } from './api';

/** The module after this one on the Course Path: null after the last module, undefined while the path does not say. */
export function nextModuleOf(lessons: CoursePathLesson[] | undefined, lessonId: string): CoursePathLesson | null | undefined {
  const at = lessons?.findIndex((item) => item.id === lessonId) ?? -1;
  return at < 0 ? undefined : lessons![at + 1] ?? null;
}

/** Where a module starts: its first activity, or the module page when that cannot be read. */
export async function firstActivityPath(client: QueryClient, { courseId, lessonId, token, userId, sessionRevision }: {
  courseId: string; lessonId: string; token: string; userId?: string; sessionRevision?: number;
}): Promise<string> {
  const modulePath = `/courses/${courseId}/lessons/${lessonId}`;
  try {
    const lesson = await client.fetchQuery({ queryKey: studentLearningKeys.lessonDetail(lessonId, userId, sessionRevision), queryFn: () => catalogApi.lessonDetail(lessonId, token), staleTime: 0 });
    const first = buildLessonActivities(lesson)[0];
    return first ? `${modulePath}/activities/${first.id}` : modulePath;
  } catch {
    return modulePath;
  }
}
