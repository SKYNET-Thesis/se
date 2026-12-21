import { useQuery } from '@tanstack/react-query';
import { assignmentApi, learnerApi } from '../../lib/api';
import { studentLearningKeys } from '../../queries/studentLearningQueries';
import { nextAction, windowState } from '../submission/submissionState';

/** Whether the learner may try this quiz again. Same rule and cache as the assignment page. */
export function useQuizRetry(classroomAssignmentId: string, token: string): { action: ReturnType<typeof nextAction> | null; isFetching: boolean } {
  const enabled = !!token && !!classroomAssignmentId;
  const assignment = useQuery({ queryKey: studentLearningKeys.assignment(classroomAssignmentId), queryFn: () => assignmentApi.detail(classroomAssignmentId, token), enabled });
  const history = useQuery({ queryKey: studentLearningKeys.history(classroomAssignmentId), queryFn: () => learnerApi.attemptHistory(classroomAssignmentId, token), enabled });
  const action = assignment.data && history.data ? nextAction(history.data, windowState(assignment.data), assignment.data.max_attempts) : null;
  return { action, isFetching: Boolean(assignment.isFetching || history.isFetching) };
}

export function useQuizNoRetry(classroomAssignmentId: string, token: string): boolean {
  // Until both are known, a fail stays a warning.
  return useQuizRetry(classroomAssignmentId, token).action?.kind === 'blocked';
}
