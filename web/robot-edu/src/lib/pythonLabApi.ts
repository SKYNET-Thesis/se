import { apiGet, apiRequest } from './api';
import type { PythonAssignment, PythonJob } from './pythonLabModel';

export const pythonLabApi = {
  create: (token: string, body: { organizationId: string; source: string; idempotencyKey: string; lessonRef?: string }) => apiRequest<PythonJob & { duplicate?: boolean }>('/me/python-jobs', token, 'POST', body),
  list: (token: string) => apiGet<PythonJob[]>('/me/python-jobs', token),
  get: (token: string, id: string) => apiGet<PythonJob>(`/me/python-jobs/${id}`, token),
  cancel: (token: string, id: string) => apiRequest<PythonJob>(`/me/python-jobs/${id}/cancel`, token, 'POST'),
  assignments: (token: string) => apiGet<PythonAssignment[]>('/me/python-assignments', token),
  submit: (token: string, id: string, body: { classroomAssignmentId: string; reflection?: string }) => apiRequest<{ submissionId: string; attemptId: string; alreadySubmitted: boolean }>(`/me/python-jobs/${id}/submit`, token, 'POST', body),
  forOrganization: (token: string, organizationId: string) => apiGet<PythonJob[]>(`/education/organizations/${organizationId}/python-jobs`, token),
};
