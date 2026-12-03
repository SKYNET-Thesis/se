import { apiGet, apiRequest } from './api';
import type { EdgeDevice, RegisteredDevice } from './edgeDevicesModel';

const root = (org: string) => `/education-admin/organizations/${org}/devices`;
export const edgeDevicesApi = {
  list: (token: string, org: string) => apiGet<EdgeDevice[]>(root(org), token),
  register: (token: string, org: string, name: string) => apiRequest<RegisteredDevice>(root(org), token, 'POST', { name: name.trim(), deviceKind: 'edge_runtime' }),
  suspend: (token: string, org: string, id: string, reason?: string) => apiRequest<EdgeDevice>(`${root(org)}/${id}/suspend`, token, 'POST', { reason }),
  resume: (token: string, org: string, id: string) => apiRequest<EdgeDevice>(`${root(org)}/${id}/resume`, token, 'POST'),
  revoke: (token: string, org: string, id: string, reason?: string) => apiRequest<EdgeDevice>(`${root(org)}/${id}/revoke`, token, 'POST', { reason }),
  reenroll: (token: string, org: string, id: string) => apiRequest<{ device: EdgeDevice; enrollmentCode: string; enrollmentExpiresAt: string }>(`${root(org)}/${id}/rotate-credential`, token, 'POST'),
};
