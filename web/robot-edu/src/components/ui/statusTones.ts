import type { BadgeTone } from './Badge';

/**
 * The one place that decides the colour of a status. Pages choose the meaning; the words they show stay their own.
 * info = waiting for a teacher to start · accent = work under way, or graded but not released · warn = needs attention.
 * Coloured words are only for what someone has to act on. Finished states keep ink words with an ok dot; neutral ones are grey.
 */
export const STATUS_TONE = {
  draft: 'outline',
  noRubric: 'outline',

  published: 'ok',
  released: 'ok',
  evaluated: 'ok',
  passed: 'ok',
  completed: 'ok',
  open: 'ok',

  submitted: 'info',
  awaitingGrading: 'info',
  awaitingAssessment: 'info',
  awaitingReview: 'info',
  needsReview: 'info',
  notGraded: 'info',

  gradedUnreleased: 'accent',
  partlyGraded: 'accent',
  inProgress: 'accent',

  releasedIncomplete: 'warn',
  dueSoon: 'warn',
  pastDue: 'warn',
  notPassed: 'warn',

  notPassedFinal: 'danger',
  /** A failed check or simulation on submitted work: the attempt is locked, so it cannot change. */
  submittedCheckFailed: 'danger',

  closed: 'neutral',
  archived: 'neutral',
  notStarted: 'neutral',
  notOpen: 'neutral',
  assigned: 'neutral',
  abandoned: 'neutral',
  none: 'neutral',
} as const satisfies Record<string, BadgeTone>;

export type StatusKey = keyof typeof STATUS_TONE;

/** Text colour of each tone. */
export const TONE_TEXT: Record<BadgeTone, string> = {
  info: 'text-info',
  accent: 'text-accent-ink',
  warn: 'text-warn',
  danger: 'text-danger',
  ok: 'text-ink',
  neutral: 'text-ink-muted',
  outline: 'text-ink-muted',
};

/** Dot colour of each tone. */
export const TONE_DOT: Record<BadgeTone, string> = {
  info: 'bg-info',
  accent: 'bg-accent-ink',
  warn: 'bg-warn',
  danger: 'bg-danger',
  ok: 'bg-ok',
  neutral: 'bg-ink-subtle',
  outline: 'bg-ink-subtle',
};

/** A count of work waiting for the reader. */
export const ATTENTION_TEXT = 'text-highlight-ink';

/**
 * A failed result is red only when the page knows nothing more can be done (no attempts left, or closed).
 * Without that data it stays a warning.
 */
export const notPassedStatus = (noRetry?: boolean): StatusKey => (noRetry ? 'notPassedFinal' : 'notPassed');

/** Persisted status of a classroom assignment. */
export function assignmentStatusKey(status: string): StatusKey {
  return status === 'draft' || status === 'published' || status === 'closed' || status === 'archived' ? status : 'none';
}
