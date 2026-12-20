/**
 * The single progress formula. Progress is ACTIVITY-based: required published activities completed / required published activities.
 * A module counts as completed only when the module itself is completed (its prerequisites and evidence rules are not re-derived here).
 * Example: a course with 7 required activities and 2 Readings done is 2/7 = 28.6 %, its first module 2/4 = 50 %, 0 of 2 modules completed, status in_progress.
 */
export interface CourseActivityCounts {
  completed: number; total: number; percent: number;
  /** Per module (lesson): the same formula restricted to that module's required activities. */
  byLesson: Record<string, { completed: number; total: number; percent: number }>;
}
export type CourseProgressStatus = 'not_started' | 'in_progress' | 'completed';

/** One decimal, never rounded up to 100 while an activity is open and never down to 0 while one is done. */
export function activityPercent(completed: number, total: number): number {
  if (!(total > 0) || completed <= 0) return 0;
  if (completed >= total) return 100;
  return Math.min(99.9, Math.max(0.1, Math.round((completed / total) * 1000) / 10));
}

export function summarizeActivityCounts(required: Array<{ lessonId: string; done: boolean }>, lessonIds: string[] = []): CourseActivityCounts {
  const byLesson: CourseActivityCounts['byLesson'] = {};
  for (const id of lessonIds) byLesson[id] = { completed: 0, total: 0, percent: 0 };
  for (const a of required) {
    const entry = (byLesson[a.lessonId] ??= { completed: 0, total: 0, percent: 0 });
    entry.total += 1; if (a.done) entry.completed += 1;
  }
  let completed = 0; let total = 0;
  for (const entry of Object.values(byLesson)) { entry.percent = activityPercent(entry.completed, entry.total); completed += entry.completed; total += entry.total; }
  return { completed, total, percent: activityPercent(completed, total), byLesson };
}

export function courseProgressStatus(input: { completedActivities: number; totalActivities: number; completedModules: number; totalModules: number }): CourseProgressStatus {
  const allModules = input.totalModules > 0 && input.completedModules >= input.totalModules;
  const allActivities = input.totalActivities > 0 && input.completedActivities >= input.totalActivities;
  if (allModules && (input.totalActivities === 0 || allActivities)) return 'completed';
  if (input.completedActivities > 0 || input.completedModules > 0) return 'in_progress';
  return 'not_started';
}

/** The course path with the unified progress: `progressPercent` is activity-based; modules completed and the status are reported alongside it. */
export function decorateCoursePath<L extends { id: string; status: string; progressPercent: number }, P extends { progressPercent: number; lessons: L[] }>(path: P, counts: CourseActivityCounts | null) {
  const modulesCompleted = path.lessons.filter((lesson) => lesson.status === 'completed').length;
  const activityBased = counts !== null && counts.total > 0;
  const lessons = path.lessons.map((lesson) => {
    const own = counts?.byLesson[lesson.id];
    const hasActivities = Boolean(own && own.total > 0);
    return { ...lesson, progressPercent: lesson.status === 'completed' ? 100 : hasActivities ? own!.percent : lesson.progressPercent,
      ...(hasActivities ? { activityProgress: { completed: own!.completed, total: own!.total } } : {}) };
  });
  const progress = {
    basis: activityBased ? 'activities' as const : 'lessons' as const,
    completedActivities: activityBased ? counts!.completed : null,
    totalActivities: activityBased ? counts!.total : null,
    completedModules: modulesCompleted, totalModules: path.lessons.length,
  };
  const status = courseProgressStatus({ completedActivities: progress.completedActivities ?? 0, totalActivities: progress.totalActivities ?? 0, completedModules: modulesCompleted, totalModules: path.lessons.length });
  return { ...path, lessons, progressPercent: activityBased ? counts!.percent : path.progressPercent, progress, status };
}
