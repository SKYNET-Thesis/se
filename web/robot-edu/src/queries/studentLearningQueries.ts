import { useCallback, useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { ApiAttempt } from '../lib/api';
import { teacherLearningKeys } from './teacherLearningQueries';

export const studentLearningKeys = {
  all: ['student-learning'] as const,
  list: (userId = '', sessionRevision = 0) => [...studentLearningKeys.all, 'list', userId, sessionRevision] as const,
  assignment: (classroomAssignmentId:string) => [...studentLearningKeys.all, 'assignment', classroomAssignmentId] as const,
  attempts: (classroomAssignmentId:string) => [...studentLearningKeys.assignment(classroomAssignmentId), 'attempts'] as const,
  history: (classroomAssignmentId:string) => [...studentLearningKeys.assignment(classroomAssignmentId), 'history'] as const,
  practice: (attemptId:string) => [...studentLearningKeys.all, 'practice', attemptId] as const,
  coursePaths: (userId = '', sessionRevision = 0) => [...studentLearningKeys.all, 'course-paths', userId, sessionRevision] as const,
  coursePath: (courseId = '', userId = '', sessionRevision = 0) => [...studentLearningKeys.all, 'course-path', courseId, userId, sessionRevision] as const,
  activityProgress: (courseId = '', userId = '', sessionRevision = 0) => [...studentLearningKeys.all, 'activity-progress', courseId, userId, sessionRevision] as const,
  lessonDetail: (lessonId = '', userId = '', sessionRevision = 0) => [...studentLearningKeys.all, 'lesson-detail', lessonId, userId, sessionRevision] as const,
  quizzes: (userId = '', sessionRevision = 0) => [...studentLearningKeys.all, 'quizzes', userId, sessionRevision] as const,
};

export function nextAttemptAction(attempt: Pick<ApiAttempt,'id'|'status'>|null): {kind:'continue';attemptId:string}|{kind:'start'} {
  return attempt?.status === 'in_progress' ? { kind:'continue', attemptId:attempt.id } : { kind:'start' };
}
export const allowsPhysicalExecution = (mode:'learning'|'physical-enabled') => mode === 'physical-enabled';

/**
 * After a hand-in the assignment page, its attempt history and My Learning must show the new state at once, never a cached "In progress".
 * Safe outside a QueryClientProvider (a lab opened on its own), where there is nothing cached to refresh.
 */
export function useRefreshStudentLearning(): () => Promise<void> {
  const client = useContext(QueryClientContext);
  // The Instructor's Submissions list lives under teacher-learning: when the same browser session also holds it (owner, QA, one device for both roles) it must refetch too.
  return useCallback(async () => { await Promise.all([client?.invalidateQueries({ queryKey: studentLearningKeys.all }), client?.invalidateQueries({ queryKey: teacherLearningKeys.root })]); }, [client]);
}
