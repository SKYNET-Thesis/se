import { summarizeRubric, type RubricCriterionInput, type RubricSummary } from "./rubric-score";

/**
 * D1 v2 - which attempt counts. Pure selection over the attempts of ONE learner for ONE classroom delivery;
 * the caller owns the class scoping. Nothing here writes, and no score or PASS is ever recalculated.
 */
export interface PolicyAttempt {
  attemptId: string;
  attemptNumber: number;
  status: string;
  score: number | null;
  /** `result_snapshot.passed` as recorded when the attempt was graded. */
  passed: boolean | null;
  releasedAt: Date | null;
  /** Rubric criteria of the attempt's submission (every criterion, ungraded ones with `awardedPoints: null`). */
  criteria?: RubricCriterionInput[];
}

export interface QuizResult {
  bestScore: number | null;
  latestScore: number | null;
  /** True when ANY evaluated attempt passed; null while nothing is evaluated. */
  passed: boolean | null;
  evaluatedAttempts: number;
}

export interface OfficialRubricGrade {
  attemptId: string;
  attemptNumber: number;
  releasedAt: Date;
  summary: RubricSummary;
}

export const newestFirst = <T extends { attemptNumber: number }>(attempts: T[]): T[] =>
  [...attempts].sort((a, b) => b.attemptNumber - a.attemptNumber);

/** BR-D1-01: only evaluated attempts carry a quiz result; an open or ungraded retake changes nothing. */
export function quizResult(attempts: PolicyAttempt[]): QuizResult {
  const evaluated = newestFirst(attempts.filter((attempt) => attempt.status === "evaluated"));
  const scores = evaluated.map((attempt) => attempt.score).filter((score): score is number => score !== null);
  return {
    bestScore: scores.length ? Math.max(...scores) : null,
    latestScore: evaluated[0]?.score ?? null,
    passed: evaluated.length ? evaluated.some((attempt) => attempt.passed === true) : null,
    evaluatedAttempts: evaluated.length,
  };
}

/**
 * BR-D1-02: the latest attempt whose grading is currently released. A withdrawn release clears `releasedAt`,
 * so it falls back by itself. A release without any scored criterion is not a grade (never an artificial 0).
 */
export function officialRubricGrade(attempts: PolicyAttempt[]): OfficialRubricGrade | null {
  for (const attempt of newestFirst(attempts)) {
    if (attempt.releasedAt === null || !attempt.criteria?.length) continue;
    const summary = summarizeRubric(attempt.criteria);
    if (summary.gradedCriteria === 0) continue;
    return { attemptId: attempt.attemptId, attemptNumber: attempt.attemptNumber, releasedAt: attempt.releasedAt, summary };
  }
  return null;
}

export type LatestSubmissionState = "none" | "awaiting_grade" | "graded";

/** Where the newest submitted work stands, independently of which attempt holds the official grade. */
export function latestSubmissionState(attempts: PolicyAttempt[]): LatestSubmissionState {
  const latest = newestFirst(attempts)[0];
  if (!latest) return "none";
  return officialRubricGrade([latest]) ? "graded" : "awaiting_grade";
}
