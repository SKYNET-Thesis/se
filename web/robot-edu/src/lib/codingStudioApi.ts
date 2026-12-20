import { apiGet, apiRequest } from './api';

/** Coding Studio requests: a Student's own program sent to an Instructor, outside any assignment. The server decides everything; this file only carries it. */
export type ReviewStatus = 'SUBMITTED' | 'UNDER_REVIEW' | 'CHANGES_REQUESTED' | 'REVIEWED' | 'REJECTED';
export type ExecutionStatus = 'NOT_REQUESTED' | 'APPROVED' | 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
export interface CodingExecutionSummary { status: ExecutionStatus; state?: string | null; physical?: boolean | null }
export interface CodingRequestRow {
  id: string; title: string; language: 'python' | 'blockly'; classroomId: string; classroomName: string; studentName?: string; instructorName: string | null; reviewerName?: string | null;
  revisionGroupId: string; revisionNumber: number; superseded: boolean; submittedAt: string;
  simulation: { ok: boolean; engine: string | null }; reviewStatus: ReviewStatus; score: number | null; scoreMax: number; execution: CodingExecutionSummary;
}
export interface CodingRequestList { total: number; requests: CodingRequestRow[] }
export interface CodingExecutionHistory { id: string; state: string; status: ExecutionStatus; physical: boolean; stepsDone: number | null; createdAt: string; finishedAt: string | null; engine?: string | null }
export interface CodingRequestStudentDetail extends CodingRequestRow {
  description: string; sourceSha256: string; source: string; blocklyWorkspace: Record<string, unknown> | null; feedback: string | null; reviewedAt: string | null; previousRequestId: string | null;
  generatedPython?: string | null;
  simulationJobId?: string; simulationSummary?: unknown;
  /** The Edge's MuJoCo report of the run behind this request, for the Digital Twin replay. */
  simulationEvidence?: { jobId: string; state: string; completedAt: string; simulation: Record<string, unknown> } | null;
  history?: Array<{ at: string; actorRole: string; actorName: string | null; action: string }>;
  revisions?: Array<{ id: string; revisionNumber: number; submittedAt: string; reviewStatus: ReviewStatus; sourceSha256: string; score: number | null; current: boolean }>;
  execution: { status: ExecutionStatus; history: CodingExecutionHistory[] };
}
export interface CodingRequestInstructorDetail {
  id: string; title: string; description: string; language: 'python' | 'blockly'; classroomId: string; classroomName: string; student: { id: string; name: string };
  revisionGroupId: string; revisionNumber: number; superseded: boolean; submittedAt: string; source: string; sourceSha256: string; blocklyWorkspace: Record<string, unknown> | null;
  generatedPython: string | null; plan: { steps?: Array<Record<string, unknown>> } | null; planSha256: string; simulationJobId: string;
  simulation: { ok: boolean; engine: string | null; steps: number | null; durationS: number | null; maxTrackingErrorDeg: number | null; collisions: number | null; verdict: string | null };
  /** The Edge's full MuJoCo report of the run behind this request, for the Digital Twin replay. */
  simulationEvidence: { jobId: string; state: string; completedAt: string; simulation: Record<string, unknown> } | null;
  reviewStatus: ReviewStatus; score: number | null; scoreMax: number; feedback: string | null; reviewedAt: string | null; feedbackPublishedAt: string | null;
  history: Array<{ at: string; actorRole: string; actorName: string | null; action: string; fromStatus: string | null; toStatus: string | null }>;
  execution: { status: ExecutionStatus; history: CodingExecutionHistory[] };
}
export interface CodingClassroom { classroomId: string; name: string; organizationId: string; instructors: Array<{ userId: string; name: string }>; contactSchoolAdmin: string | null }
export interface SubmitCodingRequest {
  jobId: string; sourceSha256: string; classroomId: string; instructorUserId?: string; title: string; description?: string; idempotencyKey: string;
  blocklyWorkspace?: Record<string, unknown>; previousRequestId?: string;
}
const qs = (o: Record<string, string | number | undefined>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : ''; };

export const codingStudioApi = {
  classrooms: (token: string) => apiGet<CodingClassroom[]>('/me/coding-studio/classrooms', token),
  submit: (token: string, body: SubmitCodingRequest) => apiRequest<CodingRequestStudentDetail & { alreadySubmitted: boolean }>('/me/coding-studio/requests', token, 'POST', body),
  mine: (token: string, page: { limit?: number; offset?: number } = {}) => apiGet<CodingRequestList>(`/me/coding-studio/requests${qs(page)}`, token),
  mineOne: (token: string, id: string) => apiGet<CodingRequestStudentDetail>(`/me/coding-studio/requests/${id}`, token),
  pendingReviewCount: (token: string) => apiGet<{ pending: number }>('/coding-studio/pending-review-count', token),
  list: (token: string, q: { classroomId?: string; status?: string; language?: string; q?: string; limit?: number; offset?: number } = {}) => apiGet<CodingRequestList>(`/coding-studio/requests${qs(q)}`, token),
  detail: (token: string, id: string) => apiGet<CodingRequestInstructorDetail>(`/coding-studio/requests/${id}`, token),
  saveAssessment: (token: string, id: string, body: { score?: number | null; feedback?: string | null }) => apiRequest<unknown>(`/coding-studio/requests/${id}/assessment`, token, 'PUT', body),
  publish: (token: string, id: string, body: { score?: number | null; feedback?: string | null }) => apiRequest<unknown>(`/coding-studio/requests/${id}/publish`, token, 'POST', body),
  requestChanges: (token: string, id: string, feedback: string) => apiRequest<unknown>(`/coding-studio/requests/${id}/request-changes`, token, 'POST', { feedback }),
  reject: (token: string, id: string, feedback: string) => apiRequest<unknown>(`/coding-studio/requests/${id}/reject`, token, 'POST', { feedback }),
};

/** Words for the review and execution statuses, shared by the Student and Instructor pages. */
export const REVIEW_LABEL: Record<ReviewStatus, string> = { SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under review', CHANGES_REQUESTED: 'Changes requested', REVIEWED: 'Reviewed', REJECTED: 'Rejected' };
export const EXECUTION_LABEL: Record<ExecutionStatus, string> = { NOT_REQUESTED: 'Not requested', APPROVED: 'Approved', QUEUED: 'Queued', RUNNING: 'Running', COMPLETED: 'Completed', FAILED: 'Failed', EXPIRED: 'Expired', CANCELLED: 'Cancelled' };
export const reviewTone = (s: ReviewStatus): 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' => s === 'REVIEWED' ? 'ok' : s === 'REJECTED' ? 'danger' : s === 'CHANGES_REQUESTED' ? 'warn' : s === 'UNDER_REVIEW' ? 'accent' : 'neutral';
export const executionTone = (s: ExecutionStatus): 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' => s === 'COMPLETED' ? 'ok' : s === 'FAILED' ? 'danger' : s === 'EXPIRED' || s === 'CANCELLED' ? 'warn' : s === 'NOT_REQUESTED' ? 'neutral' : 'accent';
