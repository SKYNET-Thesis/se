import type { CodingRequestRow } from './codingStudioApi';
import { isTerminal, type PythonJob } from './pythonLabModel';

/** Why a run cannot be sent for review yet, in the Student's words. `null` means it can. The server checks all of it again; this only avoids a pointless request. */
export function reviewBlocker(job: PythonJob | null, currentSource: string): string | null {
  if (!job) return 'Run & Evaluate your program first. A program is sent for review together with the simulation that ran it.';
  if (!isTerminal(job.state)) return 'Wait for the simulation to finish.';
  if (job.state !== 'COMPLETED') return 'The simulation did not finish. Fix the problem and run it again.';
  if (job.result?.simulation?.engine !== 'mujoco') return 'Only a MuJoCo simulation can be sent for review.';
  if (job.result?.simulation && (job.result.simulation as { ok?: boolean }).ok === false) return 'The simulation failed. Fix the program and run it again.';
  if (job.assignmentContext?.classroomAssignmentId || job.submission?.submissionId) return 'This run already belongs to an assignment. Run your program again to send it for review.';
  if (job.source !== currentSource) return 'The program changed after this simulation. Run & Evaluate again, then send it for review.';
  return null;
}

/** Who the program was sent to and who actually reviewed it. Requests made before an Instructor was named say so plainly, never "any instructor". */
export function instructorCell(r: Pick<CodingRequestRow, 'instructorName' | 'reviewerName'>): { sentTo: string; reviewedBy: string | null } {
  const sentTo = r.instructorName ?? (r.reviewerName ? r.reviewerName : 'Class Instructors');
  const reviewedBy = r.reviewerName && r.reviewerName !== r.instructorName ? r.reviewerName : null;
  return { sentTo, reviewedBy };
}

