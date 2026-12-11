/**
 * Evaluation readiness of a classroom assignment. Only what the existing evaluator already requires:
 *  - symbolic evaluation runs on the success conditions of the assignment's challenge ("The experiment assignment has no
 *    challenge." otherwise), so a challenge assignment needs at least one such condition;
 *  - `grading_method = automatic` therefore needs a challenge. Manual and unset grading need neither a challenge nor a rubric.
 * Quizzes are graded from their question versions and physical labs from their own execution contract: neither is judged here.
 */
export const EVALUATION_NOT_CONFIGURED = 'EVALUATION_NOT_CONFIGURED';
export const CHALLENGE_HAS_NO_EVALUATION = 'CHALLENGE_HAS_NO_EVALUATION';

export type EvaluationReadinessInput = { constraints?: unknown; challengeId?: string | null; gradingMethod?: string | null; successConditionCount?: number | null };

export function usesSymbolicEvaluation(constraints: unknown): boolean {
  const kind = constraints && typeof constraints === 'object' && !Array.isArray(constraints) ? (constraints as { kind?: unknown }).kind : undefined;
  return kind !== 'knowledge_check' && kind !== 'physical_lab';
}

/** Python Lab assignments (`constraints.language = 'python'`) never take a challenge and nothing grades them automatically. */
function isPythonAssignment(constraints: unknown): boolean {
  return Boolean(constraints) && typeof constraints === 'object' && (constraints as { language?: unknown }).language === 'python';
}
function isBlocklyLabAssignment(constraints: unknown): boolean {
  return Boolean(constraints) && typeof constraints === 'object' && (constraints as { language?: unknown }).language === 'blockly';
}

export function evaluationReadinessIssue(input: EvaluationReadinessInput): { code: string; message: string } | null {
  if (!usesSymbolicEvaluation(input.constraints)) return null;
  if (input.gradingMethod === 'automatic' && !input.challengeId) {
    if (isBlocklyLabAssignment(input.constraints)) return { code: EVALUATION_NOT_CONFIGURED, message: 'Blockly Lab assignments are graded by the instructor with the rubric, so automatic grading is not available. Change the grading method to Manual.' };
    if (isPythonAssignment(input.constraints)) return { code: EVALUATION_NOT_CONFIGURED, message: 'Python Lab assignments are graded by the instructor with the rubric, so automatic grading is not available. Change the grading method to Manual.' };
    return { code: EVALUATION_NOT_CONFIGURED, message: 'Automatic grading needs a Blockly challenge with success conditions. Change the grading method to Manual, or create a new assignment with a challenge.' };
  }
  if (input.challengeId && input.successConditionCount === 0) {
    return { code: CHALLENGE_HAS_NO_EVALUATION, message: 'The selected challenge has no success conditions, so submissions cannot be evaluated. Add success rules to the challenge, or create a new assignment with another challenge.' };
  }
  return null;
}
