import { apiGet, apiRequest } from './api';

export interface RobotExecution {
  id: string; submissionId: string; classroomId: string; robotId: string; state: 'APPROVED' | 'CLAIMED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED' | 'TIMED_OUT' | 'CANCELLED';
  startBefore: string; stopRequested: boolean; engine: string | null; physical: boolean; resultCode: string | null; stepsDone: number | null; createdAt: string; finishedAt: string | null;
}
export interface ApprovalEligibility {
  eligible: boolean; problems: Array<{ code: string; message: string }>; simulation: { engine: string | null; state: string | null; verdict: string | null };
}
export const robotExecutionApi = {
  eligibility: (token: string, submissionId: string) => apiGet<ApprovalEligibility>(`/submissions/${submissionId}/robot-executions/eligibility`, token),
  forSubmission: (token: string, submissionId: string) => apiGet<RobotExecution[]>(`/submissions/${submissionId}/robot-executions`, token),
  capabilities: (token: string) => apiGet<{ physicalEnabled: boolean }>('/robot-execution-capabilities', token),
  approve: (token: string, submissionId: string, robotId: string, physical = false) => apiRequest<RobotExecution>(`/submissions/${submissionId}/robot-executions`, token, 'POST', physical ? { robotId, physical: true } : { robotId }),
  stop: (token: string, id: string) => apiRequest<RobotExecution>(`/robot-executions/${id}/stop`, token, 'POST', {}),
  mine: (token: string) => apiGet<RobotExecution[]>('/me/robot-executions', token),
};
