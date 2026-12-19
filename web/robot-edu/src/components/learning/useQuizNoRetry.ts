import { useQuery } from '@tanstack/react-query';
import { assignmentApi, learnerApi } from '../../lib/api';
import { studentLearningKeys } from '../../queries/studentLearningQueries';
import { nextAction, windowState } from '../submission/submissionState';

export function useQuizNoRetry(classroomAssignmentId: string, token: string): boolean {
  // Same rule and cache as the assignment page. Until both are known, a fail stays a warning.
  const enabled = !!token && !!classroomAssignmentId;
  const assignment = useQuery({ queryKey: studentLearningKeys.assignment(classroomAssignmentId), queryFn: () => assignmentApi.detail(classroomAssignmentId, token), enabled });
  const history = useQuery({ queryKey: studentLearningKeys.history(classroomAssignmentId), queryFn: () => learnerApi.attemptHistory(classroomAssignmentId, token), enabled });
  return !!assignment.data && !!history.data && nextAction(history.data, windowState(assignment.data), assignment.data.max_attempts).kind === 'blocked';
}
