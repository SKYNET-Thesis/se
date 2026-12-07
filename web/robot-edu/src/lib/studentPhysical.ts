/**
 * Student = Web only. A student never starts the real robot from the Web: programs are run in the MuJoCo simulation and handed in; the instructor approves a
 * submitted program and the Operator runs it from VISTA Desktop. The server enforces this (403 STUDENT_PHYSICAL_EXECUTION_DISABLED); this switch only hides the
 * old "Run on Robot / Confirm & Execute" controls. It exists for lab rehearsals of the legacy path and must stay off in Production builds.
 */
export const STUDENT_PHYSICAL_RUN_UI: boolean = import.meta.env.VITE_LEGACY_STUDENT_PHYSICAL === 'true';
export const STUDENT_PHYSICAL_NOTICE = 'Your program runs in the simulation. When you submit it, your instructor can approve it and demonstrate it on the real robot. Students do not start the robot from the Web.';
