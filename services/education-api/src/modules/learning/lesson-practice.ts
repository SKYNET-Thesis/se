/**
 * Guided Practice opened from a Lesson.
 *
 * A course imported or authored with the Course Builder links an activity to a practical TEMPLATE (`learning_assignments`, referenced by `content_ref.id`).
 * That template is not a classroom delivery: a delivery (`learning_classroom_assignments`) exists only after an Instructor assigns it, and it is what carries
 * attempts, submissions and grades. Opening a practice from the Lesson must therefore work from the template alone, and must never create a graded record.
 *
 * Pure rules live here so they can be tested without a database.
 */
export type PracticeLanguage = 'python' | 'blockly';
/** `lesson_practice`: simulation PASS completes the activity, nothing is graded. `classroom_assignment`: completion needs an Instructor's delivery. */
export type PracticeMode = 'lesson_practice' | 'classroom_assignment';

export interface PracticeTemplate {
  language: PracticeLanguage;
  starterCode?: string;
  starterWorkspace?: Record<string, unknown>;
  simulationCriteria?: unknown;
  hints: string[];
  hintsEnabled: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The practical content of an assignment's `constraints`, or null when the assignment is not a Blockly/Python practical. */
export function practiceTemplateOf(constraints: unknown): PracticeTemplate | null {
  if (!isObject(constraints)) return null;
  const language = constraints.language;
  if (language !== 'python' && language !== 'blockly') return null;
  const hintsEnabled = constraints.hintsEnabled !== false;
  const hints = hintsEnabled && Array.isArray(constraints.hints) ? constraints.hints.filter((h): h is string => typeof h === 'string') : [];
  return {
    language,
    ...(language === 'python' && typeof constraints.starterCode === 'string' ? { starterCode: constraints.starterCode } : {}),
    ...(language === 'blockly' && isObject(constraints.starterWorkspace) ? { starterWorkspace: constraints.starterWorkspace } : {}),
    ...(constraints.simulationCriteria !== undefined && constraints.simulationCriteria !== null ? { simulationCriteria: constraints.simulationCriteria } : {}),
    hints, hintsEnabled,
  };
}

/** What passing a simulation in the Lesson means for this activity type. Driven by the activity type, never by a title or a count. */
export function practiceModeFor(activityType: string, delivered: boolean): PracticeMode {
  return activityType === 'guided_practice' && !delivered ? 'lesson_practice' : 'classroom_assignment';
}

export interface PracticeNotice { code: 'LESSON_PRACTICE' | 'DELIVERED' | 'ASSIGNMENT_NOT_DELIVERED'; message: string }

export function practiceNotice(activityType: string, delivered: boolean): PracticeNotice {
  if (delivered) return { code: 'DELIVERED', message: 'Your Instructor has assigned this practical. Work on it from the assignment so the result is handed in and graded.' };
  if (activityType === 'guided_practice') return { code: 'LESSON_PRACTICE', message: 'Guided practice: a passing simulation completes this activity. Nothing is submitted or graded.' };
  return { code: 'ASSIGNMENT_NOT_DELIVERED', message: 'Your Instructor has not assigned this practical to your class yet. You can try it in the simulation, but it only counts once it is assigned, handed in and graded.' };
}
