/** Pure model for the Python Lab page (no React, no network) so it can be unit-tested. */
export type PythonJobState = 'CREATED' | 'VALIDATING' | 'SIMULATING' | 'READY_FOR_APPROVAL' | 'APPROVED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT';
export type EvaluationVerdict = 'PASS' | 'FAIL' | 'NOT_EVALUATED';
export interface EvaluationCheck { id: string; status: 'pass' | 'fail' | 'unknown'; expected?: unknown; actual?: unknown; message: string }
/** The server's judgement of a COMPLETED run (`result.evaluation`, decided from the MuJoCo report and the assignment's criteria). The browser never decides it. */
export interface PythonEvaluation { verdict: EvaluationVerdict; reason: string | null; engine: string | null; criteriaVersion: number | null; checks: EvaluationCheck[]; detail?: string }
export interface PythonJob {
  id: string; organizationId: string; mode: string; state: PythonJobState; source: string; sourceSha256: string;
  plan: { steps: Array<Record<string, unknown>> } | null; stdout: string; diagnostic: { kind?: string; type?: string; code?: string; message?: string; line?: number | null; step?: number | null; sandboxStatus?: string; jointOrder?: unknown; trajectory?: unknown } | null;
  result: { simulation?: { engine?: string; duration_s?: number; simTime?: number; mjSteps?: number; maxSpeedDegPerS?: number; maxTrackingErrorDeg?: number; collisions?: unknown[]; finalPose?: Record<string, number>; jointOrder?: unknown; trajectory?: unknown; stepReports?: unknown } | null; evaluation?: PythonEvaluation | null } | null;
  submission?: { state?: string; submissionId?: string; attemptId?: string; submittedAt?: string; autoGraded?: boolean } | null;
  attempts: number; cancelRequested: boolean; createdAt: string; finishedAt: string | null;
  assignmentContext?: { classroomAssignmentId?: string } | null;
}
const TERMINAL: ReadonlySet<PythonJobState> = new Set(['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT']);
export const isTerminal = (s: PythonJobState) => TERMINAL.has(s);
export const isActive = (s: PythonJobState) => !TERMINAL.has(s);

/**
 * The verdict of a COMPLETED run. A COMPLETED job only means "the plan was valid and the simulator ran it"; it is a PASS only when the server says so
 * AND the run really came from the MuJoCo engine. A run without a verdict (made before evaluation existed) is NOT_EVALUATED, never a pass.
 */
export function evaluationOf(job: Pick<PythonJob, 'state' | 'result'> | null): PythonEvaluation | null {
  if (!job || job.state !== 'COMPLETED') return null;
  const engine = job.result?.simulation?.engine ?? null;
  const reported = job.result?.evaluation;
  if (reported && (reported.verdict === 'PASS' || reported.verdict === 'FAIL' || reported.verdict === 'NOT_EVALUATED')) {
    if (reported.verdict === 'PASS' && engine !== 'mujoco') return { verdict: 'NOT_EVALUATED', reason: 'ENGINE_NOT_MUJOCO', engine, criteriaVersion: reported.criteriaVersion ?? null, checks: [] };
    return { ...reported, checks: Array.isArray(reported.checks) ? reported.checks : [] };
  }
  return { verdict: 'NOT_EVALUATED', reason: 'NO_EVALUATION', engine, criteriaVersion: null, checks: [] };
}

/** Why a run could not be evaluated, in words a learner can act on. */
export const NOT_EVALUATED_TEXT: Record<string, string> = {
  ENGINE_NOT_MUJOCO: 'This run used a test engine, not the MuJoCo simulator, so it cannot be evaluated.',
  NO_CRITERIA: 'This practice has no automatic check, so the run was simulated but not evaluated.',
  CRITERIA_INVALID: 'The check for this assignment is not set up correctly. Tell your instructor.',
  EVIDENCE_MISSING: 'The simulator did not report everything needed to check this run.',
  NO_EVALUATION: 'This run was made before automatic evaluation existed, so it was not evaluated.',
};

export const STARTER_CODE = `# VISTA Python Lab — SIMULATION only (no robot is connected or moved)
# Allowed commands:
#   robot.home()
#   robot.move_joint(joint, degrees, duration_s)   # duration_s: 0.5 .. 10 seconds
#   robot.open_gripper()      robot.close_gripper()
#   robot.wait(seconds)                            # more than 0, up to 30 seconds
# Joints and limits (degrees): shoulder_pan, shoulder_lift, elbow_flex, wrist_flex: -90..90 | wrist_roll: -150..150
# A move may not exceed 60 degrees per second. Any other command is rejected, never ignored.

robot.home()
robot.move_joint("shoulder_pan", 30, 2)
robot.move_joint("elbow_flex", 40, 2)
robot.open_gripper()
robot.wait(1)
robot.close_gripper()
robot.home()
print("done")
`;

/** The program a student starts from: the assignment's own `constraints.starterCode` when it is usable text, otherwise null (the generic STARTER_CODE applies). */
export const MAX_STARTER_BYTES = 32 * 1024; // the server's MAX_SOURCE_BYTES: a starter the Lab could not run is not a starter
export function starterCodeOf(constraints: unknown): string | null {
  if (!constraints || typeof constraints !== 'object' || Array.isArray(constraints)) return null;
  const code = (constraints as { starterCode?: unknown }).starterCode;
  if (typeof code !== 'string' || !code.trim() || code.includes('\u0000') || new TextEncoder().encode(code).length > MAX_STARTER_BYTES) return null;
  return code;
}

/** The blocks a Blockly assignment starts from (`constraints.starterWorkspace`) when it is a usable workspace, otherwise null (the blank start block applies). */
export function starterWorkspaceOf(constraints: unknown): Record<string, unknown> | null {
  if (!constraints || typeof constraints !== 'object' || Array.isArray(constraints)) return null;
  const ws = (constraints as { starterWorkspace?: unknown }).starterWorkspace;
  if (!ws || typeof ws !== 'object' || Array.isArray(ws)) return null;
  const blocks = (ws as { blocks?: { blocks?: unknown } }).blocks?.blocks;
  return Array.isArray(blocks) && blocks.length > 0 ? ws as Record<string, unknown> : null;
}

export const STATE_LABEL: Record<PythonJobState, string> = {
  CREATED: 'Queued — waiting for an Edge device', VALIDATING: 'Running in the sandbox', SIMULATING: 'Simulating the robot plan',
  READY_FOR_APPROVAL: 'Waiting for approval', APPROVED: 'Approved', RUNNING: 'Running', COMPLETED: 'Completed', FAILED: 'Failed', CANCELLED: 'Cancelled', TIMED_OUT: 'Timed out',
};
export function stateTone(s: PythonJobState): 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' {
  if (s === 'COMPLETED') return 'ok';
  if (s === 'FAILED' || s === 'TIMED_OUT') return 'danger';
  if (s === 'CANCELLED') return 'warn';
  return s === 'CREATED' ? 'neutral' : 'accent';
}

/** A human message for a failed job; never shows a bare code to the learner. */
export function describeFailure(job: Pick<PythonJob, 'state' | 'diagnostic'>): string | null {
  if (job.state === 'TIMED_OUT') return 'No Edge device picked up this program in time. Ask your instructor to check that the Edge device is online.';
  if (job.state === 'CANCELLED') return job.diagnostic?.code === 'MEMBERSHIP_INVALID' ? 'Your membership is not active, so the program was not run.' : 'The run was cancelled.';
  if (job.state !== 'FAILED') return null;
  const d = job.diagnostic ?? {};
  const where = typeof d.line === 'number' ? ` (line ${d.line})` : typeof d.step === 'number' ? ` (command ${d.step + 1})` : '';
  if (d.sandboxStatus === 'timeout' || d.kind === 'limit') return 'The program ran too long and was stopped (limit: 10 seconds). Check for loops that never end.';
  if (d.kind === 'syntax') return `Syntax error${where}: ${d.message ?? 'the program could not be read'}`;
  if (d.kind === 'worker') return 'The Edge worker stopped responding several times. Try again later.';
  if (d.kind === 'sandbox') return 'The program could not be run safely (memory/CPU limit or crash). Simplify it and try again.';
  if (d.kind === 'server_validation' || d.kind === 'validation' || d.kind === 'simulation') return `The robot plan was rejected${where}: ${d.message ?? d.code ?? 'invalid'}`;
  return `Runtime error${where}: ${d.message ?? d.type ?? 'the program stopped'}`;
}

export interface PythonAssignment { classroomAssignmentId: string; title: string; instructions: string; dueAt: string | null; classroomName: string; organizationId: string; maxAttempts: number | null; /** 'python' | 'blockly' (the assignment's own constraints.language). Absent on older servers = python. */ language?: string }
export const canSubmit = (job: Pick<PythonJob, 'state' | 'submission'> | null) => Boolean(job && job.state === 'COMPLETED' && !job.submission?.submissionId);
/**
 * Why this run cannot be handed in to an assignment that checks runs, or null. The server enforces the same rule (409 SIMULATION_NOT_PASSED); this only tells the
 * student before they click. A FAIL verdict implies criteria; otherwise the assignment's own `constraints.simulationCriteria` decides whether a verdict is required.
 */
export function submitBlockedReason(job: Pick<PythonJob, 'state' | 'result'> | null, constraints: unknown): string | null {
  const verdict = evaluationOf(job)?.verdict;
  if (!verdict || verdict === 'PASS') return null;
  const criteria = constraints && typeof constraints === 'object' ? (constraints as { simulationCriteria?: unknown }).simulationCriteria : null;
  return verdict === 'FAIL' || criteria ? 'Your last run did not meet the assignment criteria. Fix the program and run it again before submitting.' : null;
}
export const newIdempotencyKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`).replace(/-/g, '').slice(0, 40).padEnd(8, '0');
export function pickOrganizationId(memberships: Array<{ organizationId: string; status: string; roleCode: string }>): string | null {
  return memberships.find((m) => m.status === 'active' && m.roleCode === 'student')?.organizationId ?? null;
}

/** A lesson hands the lab a short, human-readable reference (course / lesson). It is only a label stored on the job: it grants nothing and changes no progress. */
export const LESSON_REF_MAX = 120;
/** The course's structured academic level (existing `courses.level`, e.g. ADVANCED), not its title: renaming a course cannot move the link. */
export const isAdvancedLevel = (level?: string | null) => (level ?? '').trim().toUpperCase() === 'ADVANCED';
export const pythonLabLessonPath = (courseTitle: string | null | undefined, lessonTitle: string) =>
  `/python-lab?lessonRef=${encodeURIComponent([courseTitle, lessonTitle].filter(Boolean).join(' / ').slice(0, LESSON_REF_MAX))}`;
export const lessonRefFromSearch = (search: string): string | undefined => {
  // eslint-disable-next-line no-control-regex
  const value = new URLSearchParams(search).get('lessonRef')?.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, LESSON_REF_MAX);
  return value || undefined;
};

/** The programming mode of an activity is the assignment's own configuration (`constraints.language`), never the course level or title. */
export const isPythonAssignment = (constraints: unknown): boolean =>
  Boolean(constraints) && typeof constraints === 'object' && !Array.isArray(constraints) && (constraints as { language?: unknown }).language === 'python';
export const pythonLabAssignmentPath = (classroomAssignmentId: string, attemptId?: string | null) =>
  `/python-lab?assignment=${encodeURIComponent(classroomAssignmentId)}${attemptId ? `&attempt=${encodeURIComponent(attemptId)}` : ''}`;

/** A Blockly practical (Level 1) is a normal assignment whose `constraints.language` is 'blockly'; it generates Python and runs through the same simulation. */
export const isBlocklyAssignment = (constraints: unknown): boolean =>
  Boolean(constraints) && typeof constraints === 'object' && !Array.isArray(constraints) && (constraints as { language?: unknown }).language === 'blockly';
export const blocklyLabAssignmentPath = (classroomAssignmentId: string, attemptId?: string | null) =>
  `/blockly-lab?assignment=${encodeURIComponent(classroomAssignmentId)}${attemptId ? `&attempt=${encodeURIComponent(attemptId)}` : ''}`;
/** Where a practical opens: its own lab, chosen from the assignment's language. */
export const practicalLabPath = (language: string | null | undefined, classroomAssignmentId: string, attemptId?: string | null) =>
  language === 'blockly' ? blocklyLabAssignmentPath(classroomAssignmentId, attemptId) : pythonLabAssignmentPath(classroomAssignmentId, attemptId);
