/** Pure model for School Admin Edge device management (no React, no network). */
export type DeviceStatus = 'pending' | 'active' | 'suspended' | 'revoked';
export interface EdgeDevice {
  id: string; organizationId: string; name: string; deviceKind: string; robotId: string | null; status: DeviceStatus; keyFingerprint: string | null; credentialVersion: number;
  createdAt: string; enrolledAt: string | null; lastSeenAt: string | null; suspendedAt: string | null; revokedAt: string | null; revokeReason: string | null;
}
export interface RegisteredDevice { device: EdgeDevice; enrollmentCode: string; enrollmentExpiresAt: string }

/** The agent sends a heartbeat every 15 s; three missed beats means Offline. */
export const ONLINE_WINDOW_MS = 45_000;
export type Connectivity = 'online' | 'offline' | 'waiting' | 'blocked';

export function connectivity(d: Pick<EdgeDevice, 'status' | 'lastSeenAt'>, now = Date.now()): Connectivity {
  if (d.status === 'pending') return 'waiting';
  if (d.status !== 'active') return 'blocked';
  if (!d.lastSeenAt) return 'offline';
  const seen = Date.parse(d.lastSeenAt);
  return Number.isFinite(seen) && now - seen <= ONLINE_WINDOW_MS ? 'online' : 'offline';
}
export const CONNECTIVITY_LABEL: Record<Connectivity, string> = { online: 'Online', offline: 'Offline', waiting: 'Waiting for enrollment', blocked: 'Not allowed to run jobs' };
export const STATUS_LABEL: Record<DeviceStatus, string> = { pending: 'Pending enrollment', active: 'Enrolled', suspended: 'Suspended', revoked: 'Revoked' };

export function lastSeenText(d: Pick<EdgeDevice, 'lastSeenAt'>, now = Date.now()): string {
  if (!d.lastSeenAt) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(d.lastSeenAt)) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(d.lastSeenAt).toLocaleString();
}
/** Which actions the server will accept for a status (the server enforces it; the UI only hides what cannot work). */
export function actionsFor(status: DeviceStatus): Array<'suspend' | 'resume' | 'reenroll' | 'revoke'> {
  if (status === 'active') return ['suspend', 'reenroll', 'revoke'];
  if (status === 'suspended') return ['resume', 'reenroll', 'revoke'];
  if (status === 'pending') return ['reenroll', 'revoke'];
  return [];
}
export const validName = (name: string) => /\S/.test(name) && name.trim().length <= 120;
export function enrollCommand(apiBase: string, code: string): string { return `vista-edge enroll --api ${apiBase} --code ${code}`; }
export function absoluteApiBase(base: string, origin: string): string { return new URL(base, origin).href.replace(/\/$/, ''); }
/** Whether an enrollment code can still be used. */
export const codeExpired = (expiresAt: string, now = Date.now()) => Date.parse(expiresAt) <= now;
