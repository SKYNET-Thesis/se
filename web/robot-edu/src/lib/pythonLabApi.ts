import { apiGet, apiRequest } from './api';
import type { PythonJob } from './pythonLabModel';

export const pythonLabApi = {
  create: (token: string, body: { organizationId: string; source: string; idempotencyKey: string; lessonRef?: string }) => apiRequest<PythonJob & { duplicate?: boolean }>('/me/python-jobs', token, 'POST', body),
  list: (token: string) => apiGet<PythonJob[]>('/me/python-jobs', token),
  get: (token: string, id: string) => apiGet<PythonJob>(`/me/python-jobs/${id}`, token),
  cancel: (token: string, id: string) => apiRequest<PythonJob>(`/me/python-jobs/${id}/cancel`, token, 'POST'),
  forOrganization: (token: string, organizationId: string) => apiGet<PythonJob[]>(`/education/organizations/${organizationId}/python-jobs`, token),
};
