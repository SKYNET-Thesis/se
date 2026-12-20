import type { CoursePathResponse } from './api';

/**
 * ONE way to say how far a student is in a course, for the Course card, My Learning, Course Detail and the Learning Path (the server computes the number).
 * Progress is activity-based: required activities completed / required activities. Modules completed is reported next to it and never replaces it.
 * Example: 2 of 7 required activities done is 28.6 %, 0 of 2 modules completed, status In progress.
 */
export type CourseProgressLabel = 'Not started' | 'In progress' | 'Completed';

export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

export function courseProgressLine(path: Pick<CoursePathResponse, 'progress' | 'lessons'>): string {
  const modules = path.progress?.completedModules ?? path.lessons.filter((l) => l.status === 'completed').length;
  const totalModules = path.progress?.totalModules ?? path.lessons.length;
  const moduleText = `${modules} of ${totalModules} module${totalModules === 1 ? '' : 's'} completed`;
  const p = path.progress;
  if (p?.basis === 'activities' && p.totalActivities !== null && p.completedActivities !== null) {
    return `${p.completedActivities} of ${p.totalActivities} activit${p.totalActivities === 1 ? 'y' : 'ies'} completed · ${moduleText}`;
  }
  return moduleText;
}

export function courseProgressLabel(path: { status?: CoursePathResponse['status']; progressPercent: number }): CourseProgressLabel {
  if (path.status) return path.status === 'completed' ? 'Completed' : path.status === 'in_progress' ? 'In progress' : 'Not started';
  return path.progressPercent >= 100 ? 'Completed' : path.progressPercent > 0 ? 'In progress' : 'Not started';
}

/** A module's own progress, same formula restricted to its required activities. */
export function moduleProgressLine(lesson: { activityProgress?: { completed: number; total: number } }): string | null {
  return lesson.activityProgress ? `${lesson.activityProgress.completed} of ${lesson.activityProgress.total} activities` : null;
}
