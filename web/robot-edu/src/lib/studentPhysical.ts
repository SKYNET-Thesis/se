/**
 * Student = Web only. A student never starts the real robot from the Web: programs are run in the MuJoCo simulation and handed in; the instructor approves a
 * submitted program and the Operator runs it from VISTA Desktop. The server enforces this (403 STUDENT_PHYSICAL_EXECUTION_DISABLED); this switch only hides the
 * old "Run on Robot / Confirm & Execute" controls. It exists for lab rehearsals of the legacy path and must stay off in Production builds.
 */
export const STUDENT_PHYSICAL_RUN_UI: boolean = import.meta.env.VITE_LEGACY_STUDENT_PHYSICAL === 'true';
export const STUDENT_PHYSICAL_NOTICE = 'Your program runs in the simulation. When you submit it, your instructor can approve it and demonstrate it on the real robot. Students do not start the robot from the Web.';

/** An assignment whose only robot part is the instructor's demonstration (kind physical_lab / type robot_lab): the student has nothing to install or run. */
export function isRobotDemoOnly(constraints: unknown, assignmentType?: string | null): boolean {
  const kind = constraints && typeof constraints === 'object' && !Array.isArray(constraints) ? (constraints as { kind?: unknown }).kind : undefined;
  if (kind === 'knowledge_check') return false;
  return kind === 'physical_lab' || assignmentType === 'robot_lab';
}
export const STUDENT_ROBOT_DEMO_NOTE = 'The robot part of this activity is demonstrated by your instructor on the real robot. You do not need to install or open anything: learn, program and simulate on the web, then submit.';
