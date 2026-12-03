/** Pure rules for the technical-support and Ask-instructor screens (mirrors the server state machine; the server remains the authority). */
export type SupportStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_FOR_USER' | 'RESOLVED' | 'CLOSED';
export type SupportActor = 'school_admin' | 'support_operator';
export const SUPPORT_CATEGORIES = ['HARDWARE', 'CONNECTIVITY', 'SOFTWARE', 'CALIBRATION', 'OTHER'] as const;
export const CATEGORY_LABEL: Record<(typeof SUPPORT_CATEGORIES)[number], string> = { HARDWARE: 'Hardware', CONNECTIVITY: 'Connectivity', SOFTWARE: 'Software', CALIBRATION: 'Calibration', OTHER: 'Other' };
export const SUPPORT_STATUS_LABEL: Record<SupportStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_FOR_USER: 'Waiting for your reply', RESOLVED: 'Resolved', CLOSED: 'Closed' };
export const SUPPORT_STATUS_TONE: Record<SupportStatus, 'warn' | 'accent' | 'neutral' | 'ok'> = { OPEN: 'warn', IN_PROGRESS: 'accent', WAITING_FOR_USER: 'warn', RESOLVED: 'ok', CLOSED: 'neutral' };
const TRANSITIONS: Record<SupportStatus, Partial<Record<SupportStatus, SupportActor[]>>> = {
  OPEN: { IN_PROGRESS: ['support_operator'], CLOSED: ['school_admin', 'support_operator'] },
  IN_PROGRESS: { WAITING_FOR_USER: ['support_operator'], RESOLVED: ['support_operator'] },
  WAITING_FOR_USER: { IN_PROGRESS: ['school_admin', 'support_operator'], RESOLVED: ['support_operator'], CLOSED: ['school_admin', 'support_operator'] },
  RESOLVED: { CLOSED: ['school_admin', 'support_operator'], IN_PROGRESS: ['school_admin', 'support_operator'] },
  CLOSED: {},
};
export const TRANSITION_LABEL: Partial<Record<SupportStatus, string>> = { IN_PROGRESS: 'Start / reopen work', WAITING_FOR_USER: 'Ask school for information', RESOLVED: 'Mark resolved', CLOSED: 'Close' };
export function nextStatuses(from: SupportStatus, actor: SupportActor): SupportStatus[] {
  return (Object.entries(TRANSITIONS[from]) as Array<[SupportStatus, SupportActor[]]>).filter(([, who]) => who.includes(actor)).map(([to]) => to);
}
export const canComment = (status: SupportStatus) => status !== 'CLOSED';

export type WarrantyStatus = 'UNKNOWN' | 'ACTIVE' | 'EXPIRED' | 'NOT_COVERED';
export interface Warranty { status: WarrantyStatus; verified: boolean; provider?: string | null; reference?: string | null; validFrom?: string | null; validUntil?: string | null; verifiedAt?: string | null; note?: string | null }
export const WARRANTY_LABEL: Record<WarrantyStatus, string> = { UNKNOWN: 'Unknown — no verified warranty record', ACTIVE: 'Active (verified)', EXPIRED: 'Expired (verified)', NOT_COVERED: 'Not covered (verified)' };
/** Coverage is only ever shown from a verified record; never guess it from dates the client happens to hold. */
export const warrantyText = (w: Warranty | undefined | null) => WARRANTY_LABEL[w && w.verified ? w.status : 'UNKNOWN'];

export interface SupportRequest { id: string; organizationId: string; deviceId: string; deviceName: string; category: string; title: string; description: string; status: SupportStatus; assigned: boolean; createdAt: string; updatedAt: string; closedAt: string | null }
export interface SupportEvent { at: string; actorRole: string; kind: string; fromStatus: string | null; toStatus: string | null; message: string | null }
export interface SupportDetail extends SupportRequest { warranty: Warranty; events: SupportEvent[] }

export type QuestionStatus = 'OPEN' | 'ANSWERED' | 'RESOLVED';
export const QUESTION_LABEL: Record<QuestionStatus, string> = { OPEN: 'Waiting for instructor', ANSWERED: 'Answered', RESOLVED: 'Resolved' };
export const QUESTION_TONE: Record<QuestionStatus, 'warn' | 'accent' | 'ok'> = { OPEN: 'warn', ANSWERED: 'accent', RESOLVED: 'ok' };
export interface Question { id: string; classroomId: string; lessonRef: string | null; title: string; status: QuestionStatus; createdAt: string; updatedAt: string; resolvedAt: string | null; awaitingStudent: boolean }
export interface QuestionMessage { authorRole: 'student' | 'instructor'; body: string; createdAt: string }
export interface QuestionDetail extends Question { messages: QuestionMessage[] }
export const validText = (value: string, min: number, max: number) => { const t = value.trim(); return t.length >= min && t.length <= max; };
export const TITLE_MAX = 160; export const BODY_MAX = 4000;
/** Number shown on the student's bell/menu: answers they have not yet acted on. */
export const awaitingReplyCount = (items: Question[]) => items.filter((q) => q.awaitingStudent).length;
