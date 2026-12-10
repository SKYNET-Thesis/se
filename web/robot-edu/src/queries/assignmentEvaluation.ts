/**
 * What the Instructor is told before publishing. The API enforces the same rule (`EVALUATION_NOT_CONFIGURED`):
 * automatic grading runs on a challenge's success conditions; manual or unset grading needs no challenge.
 */
export function evaluationIssue(challengeId: string | null | undefined, gradingMethod: string | null | undefined, python = false): string | null {
  if (gradingMethod !== 'automatic' || challengeId) return null;
  if (python) return 'Python Lab assignments are graded by you with the rubric, so automatic grading cannot be published. Change the grading method to Manual under Academic settings.';
  return 'Automatic grading needs a Blockly challenge, and this assignment has none, so it cannot be published. Change the grading method to Manual under Academic settings, or create a new assignment with a challenge.';
}

const record = (constraints: unknown) => (constraints && typeof constraints === 'object' && !Array.isArray(constraints) ? constraints as { kind?: unknown; language?: unknown } : {});

/** Quizzes are graded from their questions and physical labs by their execution contract; everything else needs a challenge (same rule as the API). */
export function hasAutomaticEvaluator(constraints: unknown, challengeId: string | null | undefined): boolean {
  const { kind } = record(constraints);
  return kind === 'knowledge_check' || kind === 'physical_lab' || Boolean(challengeId);
}

/** A Blockly activity declares `symbolic_program` or carries a challenge; quizzes, physical labs and Python Labs are not Blockly. */
export function isBlocklyActivity(constraints: unknown, challengeId: string | null | undefined): boolean {
  const { kind, language } = record(constraints);
  if (kind === 'knowledge_check' || kind === 'physical_lab' || language === 'python') return false;
  return kind === 'symbolic_program' || Boolean(challengeId);
}
