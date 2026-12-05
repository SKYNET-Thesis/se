import type { ApiAttempt, ApiClassroomAssignment } from '../../lib/api';
import { windowState } from './submissionState';

/** Why the Blockly workspace of an assignment attempt cannot be changed. Mirrors the server rule `assertAttemptOpen`. */
export type WorkspaceLock = 'submitted' | 'evaluated' | 'graded' | 'abandoned' | 'closed';

export function workspaceLock(attempt: Pick<ApiAttempt, 'status' | 'grading_released_at'>, assignment: Pick<ApiClassroomAssignment, 'status' | 'available_from' | 'due_at' | 'close_at'>, now = new Date()): WorkspaceLock | null {
  if (attempt.status === 'abandoned') return 'abandoned';
  if (attempt.status !== 'in_progress') return attempt.grading_released_at ? 'graded' : attempt.status === 'evaluated' ? 'evaluated' : 'submitted';
  return windowState(assignment, now) === 'closed' ? 'closed' : null;
}

export const lockNotice: Record<WorkspaceLock, { title: string; detail: string }> = {
  submitted: { title: 'Submitted · awaiting review', detail: 'This attempt is final and can no longer be edited. You are viewing the work you submitted.' },
  evaluated: { title: 'Submitted · evaluated, awaiting review', detail: 'This attempt is final and can no longer be edited. You are viewing the work you submitted.' },
  graded: { title: 'Graded', detail: 'This attempt is final and can no longer be edited. Your grade and feedback are with your attempts.' },
  abandoned: { title: 'Abandoned', detail: 'This attempt was closed without a submission and can no longer be edited.' },
  closed: { title: 'Assignment closed', detail: 'The closing time has passed, so this attempt can no longer be changed or submitted. Your saved work is shown read-only.' },
};

/** The frozen copy written at submit time; older attempts without one fall back to the saved program. */
export function displayedWorkspace(lock: WorkspaceLock | null, attempt: Pick<ApiAttempt, 'workspace_snapshot'>, programWorkspace: Record<string, unknown>): Record<string, unknown> {
  const snapshot = attempt.workspace_snapshot;
  const final = lock === 'submitted' || lock === 'evaluated' || lock === 'graded';
  if (final && snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && Object.keys(snapshot).length > 0) return snapshot as Record<string, unknown>;
  return programWorkspace;
}
