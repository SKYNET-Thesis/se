import { apiGet, apiRequest } from './api';

export interface RobotExecution {
  id: string; submissionId: string | null; sourceType?: 'ASSIGNMENT' | 'CODING_STUDIO'; codingStudioRequestId?: string | null; classroomId: string; robotId: string; state: 'APPROVED' | 'CLAIMED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED' | 'TIMED_OUT' | 'CANCELLED';
  startBefore: string; stopRequested: boolean; engine: string | null; physical: boolean; resultCode: string | null; stepsDone: number | null; createdAt: string; finishedAt: string | null;
  /** Only from a server that supports running again: the original approval this run repeats, and whether that approval may be repeated. */
  rerunOf?: string | null; rerunGranted?: boolean;
}
/** What a Student gets for their OWN submission: no robot, device, classroom or plan hash, and `note` is already worded for them by the server. */
export interface StudentRobotExecution {
  id: string; submissionId: string; state: RobotExecution['state']; engine: string | null; physical: boolean; startBefore: string; stepsDone: number | null; createdAt: string; finishedAt: string | null; note: string | null;
}
export interface ApprovalEligibility {
  eligible: boolean; problems: Array<{ code: string; message: string }>; simulation: { engine: string | null; state: string | null; verdict: string | null };
}
export const robotExecutionApi = {
  eligibility: (token: string, submissionId: string) => apiGet<ApprovalEligibility>(`/submissions/${submissionId}/robot-executions/eligibility`, token),
  forSubmission: (token: string, submissionId: string) => apiGet<RobotExecution[]>(`/submissions/${submissionId}/robot-executions`, token),
  /** Student, read only: the same endpoint the Instructor panel uses; the server answers the owner with the sanitized shape. */
  forMySubmission: (token: string, submissionId: string) => apiGet<StudentRobotExecution[]>(`/submissions/${submissionId}/robot-executions`, token),
  capabilities: (token: string) => apiGet<{ physicalEnabled: boolean }>('/robot-execution-capabilities', token),
  approve: (token: string, submissionId: string, robotId: string, physical = false) => apiRequest<RobotExecution>(`/submissions/${submissionId}/robot-executions`, token, 'POST', physical ? { robotId, physical: true } : { robotId }),
  /** The Instructor's separate decision: reject physical execution for this submission and robot (recorded; nothing is queued). */
  reject: (token: string, submissionId: string, robotId: string) => apiRequest<RobotExecution>(`/submissions/${submissionId}/robot-executions/reject`, token, 'POST', { robotId }),
  stop: (token: string, id: string) => apiRequest<RobotExecution>(`/robot-executions/${id}/stop`, token, 'POST', {}),
  /** Instructor: allow or withdraw running this approval again during its Lab Session. */
  rerunGrant: (token: string, id: string, allowed: boolean) => apiRequest<RobotExecution>(`/robot-executions/${id}/rerun-grant`, token, 'POST', { allowed }),
  mine: (token: string) => apiGet<StudentRobotExecution[]>('/me/robot-executions', token),
};

/** The same approval calls for a Coding Studio request (its own id, never a submission id). The server decides what is allowed. */
export const codingRobotExecutionApi = {
  eligibility: (token: string, requestId: string) => apiGet<ApprovalEligibility>(`/coding-studio/requests/${requestId}/robot-executions/eligibility`, token),
  forRequest: (token: string, requestId: string) => apiGet<RobotExecution[]>(`/coding-studio/requests/${requestId}/robot-executions`, token),
  approve: (token: string, requestId: string, robotId: string, physical = false) => apiRequest<RobotExecution>(`/coding-studio/requests/${requestId}/robot-executions`, token, 'POST', physical ? { robotId, physical: true } : { robotId }),
  reject: (token: string, requestId: string, robotId: string) => apiRequest<RobotExecution>(`/coding-studio/requests/${requestId}/robot-executions/reject`, token, 'POST', { robotId }),
};
