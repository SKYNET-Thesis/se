import type { ApiNotification } from '../lib/api';

/**
 * Notifications are written by the server at the moment a business event happens (assignment published, submission received, grade released,
 * simulation finished, approved robot program started or finished, device or AI-model status changed). The web only shows them: this file turns
 * a stored record into what the Notification Center displays, and never invents an event or a destination.
 */
export type NotificationKind = 'success' | 'error' | 'warning' | 'info';
export interface NotificationDetail { label: string; value: string }
export interface NotificationCta { label: string; to: string }
export type NotificationCategory = 'assignments' | 'submissions' | 'simulations' | 'robot' | 'devices' | 'admin';
export interface NotificationItem {
  /** The server's notification id: the identity used for read state and for toast de-duplication. */
  id: string;
  kind: NotificationKind;
  category: NotificationCategory;
  /** Short origin label shown above the title (for example "Grades"). */
  source: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  details: NotificationDetail[];
  cta: NotificationCta | null;
}

export const CATEGORIES: Array<{ value: NotificationCategory; label: string }> = [
  { value: 'assignments', label: 'Assignments' }, { value: 'submissions', label: 'Submissions & grades' }, { value: 'simulations', label: 'Simulation results' },
  { value: 'robot', label: 'Robot execution' }, { value: 'devices', label: 'Device status' }, { value: 'admin', label: 'Administration' },
];

/** Which group an event belongs to, from the server's `domain.event` name. */
export function categoryOf(eventType: string): NotificationCategory {
  const domain = eventType.split('.')[0];
  if (domain === 'assignment') return 'assignments';
  if (domain === 'submission' || domain === 'grade' || domain === 'feedback' || domain === 'coding') return 'submissions';
  if (domain === 'simulation') return 'simulations';
  if (domain === 'execution') return 'robot';
  if (domain === 'device') return 'devices';
  return 'admin';
}
const SOURCE: Record<NotificationCategory, string> = { assignments: 'Assignments', submissions: 'Submissions & grades', simulations: 'Simulation', robot: 'Robot execution', devices: 'Devices', admin: 'Administration' };

/** The server only stores internal paths, but the browser checks again before it ever renders a link. */
export function internalPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 32) return null;   // no control characters in a link
  return value;
}
function ctaLabel(path: string): string {
  if (path.startsWith('/my-learning/')) return 'Open assignment';
  if (path.startsWith('/teacher/classes/')) return 'Open submission';
  if (path.startsWith('/teacher/submissions')) return 'Review submissions';
  if (path.startsWith('/teacher/coding-studio/')) return 'Open request';
  if (path.startsWith('/teacher/coding-studio')) return 'Review requests';
  if (path.startsWith('/coding-requests')) return 'Open my request';
  if (path === '/school/devices') return 'Open devices';
  if (path === '/school/ai-models') return 'Open AI models';
  if (path === '/school/users') return 'Open members';
  if (path.startsWith('/python-lab')) return 'Open Python Lab';
  if (path.startsWith('/blockly-lab')) return 'Open Blockly Lab';
  return 'Open';
}
const DETAIL_LABELS: Record<string, string> = {
  assignment: 'Assignment', classroom: 'Class', dueAt: 'Due', submittedAt: 'Submitted', student: 'Student', robot: 'Robot', program: 'Program', mode: 'Mode', state: 'Result', attempt: 'Attempt',
  score: 'Score', maxScore: 'Out of', device: 'Device', kind: 'Type', model: 'AI model', version: 'Version', status: 'Status', member: 'Member', role: 'Role', lastSeenAt: 'Last seen', source: 'Lab',
};
const KIND_LABELS: Record<string, string> = { assignment_submission: 'Assignment submission', coding_studio_request: 'Coding Studio request' };
const formatDetail = (key: string, value: unknown): string => {
  if (key === 'kind' && typeof value === 'string') return KIND_LABELS[value] ?? value;
  if ((key === 'dueAt' || key === 'submittedAt' || key === 'lastSeenAt') && typeof value === 'string') { const date = new Date(value); if (!Number.isNaN(date.getTime())) return date.toLocaleString(); }
  return String(value);
};
export function detailsOf(metadata: Record<string, unknown>): NotificationDetail[] {
  return Object.entries(DETAIL_LABELS)
    .filter(([key]) => ['string', 'number'].includes(typeof metadata[key]) && String(metadata[key]) !== '')
    .map(([key, label]) => ({ label, value: formatDetail(key, metadata[key]) }));
}

export function toItem(row: ApiNotification): NotificationItem {
  const category = categoryOf(row.eventType); const to = internalPath(row.actionUrl);
  return { id: row.id, kind: row.severity, category, source: SOURCE[category], title: row.title, message: row.message, createdAt: row.createdAt, read: row.readAt !== null, details: detailsOf(row.metadata ?? {}), cta: to ? { label: ctaLabel(to), to } : null };
}
