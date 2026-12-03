import { apiGet, apiRequest } from './api';
import type { Question, QuestionDetail, SupportDetail, SupportRequest, Warranty } from './supportModel';

export interface Page<T> { items: T[]; page: number; pageSize: number; total?: number; awaitingReply?: number }
const q = (params: Record<string, string | number | undefined>) => { const s = new URLSearchParams(); for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v)); const t = s.toString(); return t ? `?${t}` : ''; };
export interface ClassroomRef { id: string; name: string; code?: string; organization_name?: string; organizationName?: string }

export const supportApi = {
  create: (t: string, deviceId: string, body: { category: string; title: string; description: string }) => apiRequest<SupportDetail>(`/education/devices/${deviceId}/support-requests`, t, 'POST', body),
  forOrganization: (t: string, org: string, status?: string, page = 1) => apiGet<Page<SupportRequest>>(`/education/organizations/${org}/support-requests${q({ status, page, pageSize: 20 })}`, t),
  inbox: (t: string, status?: string, page = 1) => apiGet<Page<SupportRequest>>(`/support/requests${q({ status, page, pageSize: 20 })}`, t),
  get: (t: string, id: string) => apiGet<SupportDetail>(`/support/requests/${id}`, t),
  comment: (t: string, id: string, message: string) => apiRequest<SupportDetail>(`/support/requests/${id}/comments`, t, 'POST', { message }),
  status: (t: string, id: string, status: string) => apiRequest<SupportDetail>(`/support/requests/${id}/status`, t, 'POST', { status }),
  assign: (t: string, id: string) => apiRequest<SupportDetail>(`/support/requests/${id}/assign`, t, 'POST'),
  warranty: (t: string, deviceId: string) => apiGet<Warranty>(`/education/devices/${deviceId}/warranty`, t),
  setWarranty: (t: string, deviceId: string, body: { status: string; provider?: string; reference?: string; validFrom?: string; validUntil?: string; note?: string }) => apiRequest<Warranty>(`/support/devices/${deviceId}/warranty`, t, 'PUT', body),
};
export const questionsApi = {
  myClassrooms: async (t: string): Promise<ClassroomRef[]> => { const r = await apiGet<{ items?: ClassroomRef[] } | ClassroomRef[]>('/me/classrooms', t); return Array.isArray(r) ? r : (r.items ?? []); },
  teaching: (t: string) => apiGet<ClassroomRef[]>('/me/teaching-classrooms', t),
  ask: (t: string, classroomId: string, body: { title: string; body: string; lessonRef?: string }) => apiRequest<QuestionDetail>(`/me/classrooms/${classroomId}/questions`, t, 'POST', body),
  mine: (t: string, page = 1) => apiGet<Page<Question>>(`/me/questions${q({ page, pageSize: 20 })}`, t),
  get: (t: string, id: string) => apiGet<QuestionDetail>(`/me/questions/${id}`, t),
  followUp: (t: string, id: string, body: string) => apiRequest<QuestionDetail>(`/me/questions/${id}/messages`, t, 'POST', { body }),
  resolve: (t: string, id: string) => apiRequest<QuestionDetail>(`/me/questions/${id}/resolve`, t, 'POST'),
  queue: (t: string, classroomId: string, status?: string, page = 1) => apiGet<Page<Question>>(`/learning/classrooms/${classroomId}/questions${q({ status, page, pageSize: 20 })}`, t),
  instructorGet: (t: string, id: string) => apiGet<QuestionDetail>(`/learning/questions/${id}`, t),
  reply: (t: string, id: string, body: string) => apiRequest<QuestionDetail>(`/learning/questions/${id}/replies`, t, 'POST', { body }),
  instructorResolve: (t: string, id: string) => apiRequest<QuestionDetail>(`/learning/questions/${id}/resolve`, t, 'POST'),
};
