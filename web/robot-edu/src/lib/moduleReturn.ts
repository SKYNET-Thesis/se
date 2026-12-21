import { useEffect, useState } from 'react';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { buildLessonActivities } from '../components/learning/lessonActivities';
import { assignmentApi, catalogApi, type LessonDetailResponse } from './api';
import { scopeLessonToActivity } from './practiceState';

/**
 * Where "Back" goes from an assignment page or its lab: the module activity the learner was working in. The activity is remembered per
 * classroom assignment (so per classroom) in this tab; for a deep link it is derived from the module itself, and never guessed: when
 * several activities (or none) point at the assignment, the module page is the answer.
 */
export interface ModuleOrigin { lessonId: string; activityId: string }

const key = (classroomAssignmentId: string) => `vista.return.${classroomAssignmentId}`;

export function rememberModuleOrigin(classroomAssignmentId: string, origin: ModuleOrigin): void {
  try { sessionStorage.setItem(key(classroomAssignmentId), JSON.stringify(origin)); } catch { /* storage refused: the deep-link rule below applies */ }
}

function rememberedActivity(classroomAssignmentId: string, lessonId: string): string | null {
  try {
    const origin = JSON.parse(sessionStorage.getItem(key(classroomAssignmentId)) ?? 'null') as ModuleOrigin | null;
    return origin?.lessonId === lessonId ? origin.activityId : null;
  } catch { return null; }
}

export function moduleReturnPath(lesson: LessonDetailResponse, classroomAssignmentId: string): string {
  const module = `/courses/${lesson.course_id}/lessons/${lesson.id}`;
  const linked = buildLessonActivities(lesson).filter((activity) =>
    activity.action === 'practice' || activity.action === 'knowledge_check'
      ? scopeLessonToActivity(lesson, activity.id).lesson.assignment?.classroomAssignmentId === classroomAssignmentId
      : false);
  const remembered = rememberedActivity(classroomAssignmentId, lesson.id);
  const target = linked.find((activity) => activity.id === remembered) ?? (linked.length === 1 ? linked[0] : null);
  return target ? `${module}/activities/${target.id}` : module;
}

/** `to` is null until it is known, or when the assignment has no module this learner can open. The labs run without a query cache. */
export function useModuleReturn(classroomAssignmentId: string): { to: string | null; loading: boolean } {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const signedIn = Boolean(token);
  const [found, setFound] = useState<{ id: string; to: string | null } | null>(null);
  useEffect(() => {
    if (!signedIn || !classroomAssignmentId) return;
    let alive = true;
    void (async () => {
      let to: string | null = null;
      try {
        const assignment = await assignmentApi.detail(classroomAssignmentId, token);
        const lesson = assignment?.lesson_id ? await catalogApi.lessonDetail(assignment.lesson_id, token) : null;
        if (lesson && lesson.id === assignment.lesson_id && lesson.course_id) to = moduleReturnPath(lesson, classroomAssignmentId);
      } catch { /* the module cannot be read (locked, withdrawn, offline): the page keeps its own fallback */ }
      if (alive) setFound({ id: classroomAssignmentId, to });
    })();
    return () => { alive = false; };
    // A refreshed token is the same learner; only the assignment changes the answer.
  }, [signedIn, classroomAssignmentId]);
  const known = found?.id === classroomAssignmentId;
  return { to: known ? found.to : null, loading: signedIn && Boolean(classroomAssignmentId) && !known };
}
