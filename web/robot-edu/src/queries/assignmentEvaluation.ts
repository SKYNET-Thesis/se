/**
 * What the Instructor is told before publishing. The API enforces the same rule (`EVALUATION_NOT_CONFIGURED`):
 * automatic grading runs on a challenge's success conditions; manual or unset grading needs no challenge.
 */
export function evaluationIssue(challengeId: string | null | undefined, gradingMethod: string | null | undefined, python = false): string | null {
  if (gradingMethod !== 'automatic' || challengeId) return null;
  if (python) return 'Python Lab assignments are graded by you with the rubric, so automatic grading cannot be published. Change the grading method to Manual under Academic settings.';
  return 'Automatic grading needs a Blockly challenge, and this assignment has none, so it cannot be published. Change the grading method to Manual under Academic settings, or create a new assignment with a challenge.';
}

type Constraints = { kind?: unknown; language?: unknown; simulationCriteria?: unknown };
const record = (constraints: unknown): Constraints => (constraints && typeof constraints === 'object' && !Array.isArray(constraints) ? constraints as Constraints : {});

/** The practical-lab language of an assignment (Blockly Lab or Python Practical), from its stored constraints. */
export function labLanguage(constraints: unknown): 'python' | 'blockly' | null {
  const { language } = record(constraints);
  return language === 'python' || language === 'blockly' ? language : null;
}

/** MuJoCo simulation criteria (`constraints.simulationCriteria`): a validation of the run, never an official grade. */
export function hasSimulationCriteria(constraints: unknown): boolean {
  const { simulationCriteria } = record(constraints);
  return Boolean(simulationCriteria) && typeof simulationCriteria === 'object' && !Array.isArray(simulationCriteria);
}

/**
 * Quizzes are graded from their questions, physical labs by their execution contract and challenges by their success conditions (same rule as the API).
 * A practical lab (Blockly Lab or Python Practical) is never an automatic grade: its simulation check only validates the run and the Instructor grades the rubric.
 */
export function hasAutomaticEvaluator(constraints: unknown, challengeId: string | null | undefined): boolean {
  const { kind } = record(constraints);
  return kind === 'knowledge_check' || kind === 'physical_lab' || Boolean(challengeId);
}

/** A Blockly activity declares `symbolic_program`, is a Blockly Lab or carries a challenge; quizzes, physical labs and Python Labs are not Blockly. */
export function isBlocklyActivity(constraints: unknown, challengeId: string | null | undefined): boolean {
  const { kind, language } = record(constraints);
  if (kind === 'knowledge_check' || kind === 'physical_lab' || language === 'python') return false;
  return kind === 'symbolic_program' || language === 'blockly' || Boolean(challengeId);
}

export type EvaluationMode = 'auto' | 'manual' | 'mixed' | 'simulation_validation' | 'instructor_review';

/**
 * How an assignment is really evaluated. The stored grading method is never changed; this only decides what we may say about it.
 * - auto: an evaluator produces the grade. manual / mixed follow the stored method when an evaluator exists.
 * - simulation_validation: a practical lab with simulationCriteria: the run is validated, the Instructor still grades the rubric.
 * - instructor_review: no evaluator can produce a grade, so the Instructor must review it.
 */
export function evaluationMode(constraints: unknown, challengeId: string | null | undefined, gradingMethod: string | null | undefined): EvaluationMode {
  if (labLanguage(constraints) && !challengeId) return hasSimulationCriteria(constraints) ? 'simulation_validation' : 'instructor_review';
  if (!hasAutomaticEvaluator(constraints, challengeId)) return gradingMethod === 'manual' ? 'manual' : 'instructor_review';
  return gradingMethod === 'manual' ? 'manual' : gradingMethod === 'mixed' ? 'mixed' : 'auto';
}

/** The "Grading:" text a student sees; null when nothing truthful can be said (never "automatic" for work only the Instructor can grade). */
export function studentGradingText(constraints: unknown, challengeId: string | null | undefined, gradingMethod: string | null | undefined): string | null {
  if (!gradingMethod) return null;
  const mode = evaluationMode(constraints, challengeId, gradingMethod);
  if (mode === 'simulation_validation') return 'simulation check, then your instructor';
  if (mode === 'instructor_review' || mode === 'manual') return gradingMethod === 'automatic' && mode === 'instructor_review' && !labLanguage(constraints) ? null : 'by your instructor';
  return mode === 'auto' ? 'automatic' : 'automatic + instructor';
}

export interface AssignmentWarningFacts { constraints?: unknown; challengeId?: string | null; assignmentType?: string | null; gradingMethod?: string | null; rubricCount?: number | null }

/** Advice for the Instructor. Never blocks saving, releasing, grading, review or physical approval; each message appears once. */
export function assignmentWarnings({ constraints, challengeId, assignmentType, gradingMethod }: AssignmentWarningFacts): string[] {
  const out: string[] = [];
  const lab = labLanguage(constraints);
  if ((assignmentType === 'knowledge' || assignmentType === 'quiz') && isBlocklyActivity(constraints, challengeId)) out.push("This is a Blockly activity. Consider 'Blockly programming'.");
  if (lab === 'python' && assignmentType === 'blockly') out.push('This is a Python Practical, not a Blockly activity.');
  if (lab && !challengeId) {
    if (gradingMethod === 'automatic') out.push('A practical lab is checked by simulation only. The official grade is yours: grade the rubric after you review the run.');
  }
  return out;
}

/** Shown beside the rubric, separate from the academic warnings: a practical lab is graded on its rubric, so an empty one is worth a note. Never blocks anything. */
export function rubricWarning({ constraints, challengeId, rubricCount }: Pick<AssignmentWarningFacts, 'constraints' | 'challengeId' | 'rubricCount'>): string | null {
  return labLanguage(constraints) && !challengeId && rubricCount === 0 ? 'This practical has no rubric yet. Add criteria so you can grade it.' : null;
}
