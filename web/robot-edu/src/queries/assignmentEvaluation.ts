/**
 * What the Instructor is told before publishing. The API enforces the same rule (`EVALUATION_NOT_CONFIGURED`):
 * automatic grading runs on a challenge's success conditions; manual or unset grading needs no challenge.
 */
export function evaluationIssue(challengeId: string | null | undefined, gradingMethod: string | null | undefined): string | null {
  if (gradingMethod !== 'automatic' || challengeId) return null;
  return 'Automatic grading needs a Blockly challenge, and this assignment has none, so it cannot be published. Change the grading method to Manual under Academic settings, or create a new assignment with a challenge.';
}
