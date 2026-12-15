import { apiGet, apiRequest } from './api';
import type { EdgeDevice, RegisteredDevice } from './edgeDevicesModel';

/** A robot of the school, as far as registering a device needs it. */
export interface SchoolRobotOption { id: string; name: string; serialNo: string; adminState: string }

const root = (org: string) => `/education-admin/organizations/${org}/devices`;
export const edgeDevicesApi = {
  list: (token: string, org: string) => apiGet<EdgeDevice[]>(root(org), token),
  robots: (token: string, org: string) => apiGet<SchoolRobotOption[]>(`/education-admin/organizations/${org}/robots`, token),
  /** `robotId` binds the device to that robot. Only a bound device is given approved robot programs; a simulation computer needs none. */
  register: (token: string, org: string, name: string, robotId?: string) =>
    apiRequest<RegisteredDevice>(root(org), token, 'POST', { name: name.trim(), deviceKind: 'edge_runtime', ...(robotId ? { robotId } : {}) }),
  suspend: (token: string, org: string, id: string, reason?: string) => apiRequest<EdgeDevice>(`${root(org)}/${id}/suspend`, token, 'POST', { reason }),
  resume: (token: string, org: string, id: string) => apiRequest<EdgeDevice>(`${root(org)}/${id}/resume`, token, 'POST'),
  revoke: (token: string, org: string, id: string, reason?: string) => apiRequest<EdgeDevice>(`${root(org)}/${id}/revoke`, token, 'POST', { reason }),
  reenroll: (token: string, org: string, id: string) => apiRequest<{ device: EdgeDevice; enrollmentCode: string; enrollmentExpiresAt: string }>(`${root(org)}/${id}/rotate-credential`, token, 'POST'),
};
