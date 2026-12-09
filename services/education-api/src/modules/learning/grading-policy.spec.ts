import { latestSubmissionState, officialRubricGrade, quizResult, type PolicyAttempt } from './grading-policy';

const attempt = (attemptNumber: number, over: Partial<PolicyAttempt> = {}): PolicyAttempt =>
  ({ attemptId: `t${attemptNumber}`, attemptNumber, status: 'evaluated', score: null, passed: null, releasedAt: null, ...over });
const graded = (attemptNumber: number, points: number | null, released = true) =>
  attempt(attemptNumber, { status: 'submitted', releasedAt: released ? new Date() : null, criteria: [{ maxPoints: 10, awardedPoints: points }] });

describe('D1 v2 grading policy', () => {
  it('takes the best and the latest evaluated score regardless of input order', () => {
    expect(quizResult([attempt(1, { score: 90, passed: true }), attempt(2, { score: 50, passed: false })]))
      .toEqual({ bestScore: 90, latestScore: 50, passed: true, evaluatedAttempts: 2 });
  });

  it('ignores open, submitted-but-ungraded and abandoned attempts', () => {
    const attempts = [attempt(1, { score: 80, passed: true }), attempt(2, { status: 'in_progress' }), attempt(3, { status: 'submitted', score: 10 }), attempt(4, { status: 'abandoned', score: 100 })];
    expect(quizResult(attempts)).toEqual({ bestScore: 80, latestScore: 80, passed: true, evaluatedAttempts: 1 });
  });

  it('never derives PASS from the score', () => {
    expect(quizResult([attempt(1, { score: 95, passed: false })]).passed).toBe(false);
    expect(quizResult([attempt(1, { status: 'in_progress' })])).toEqual({ bestScore: null, latestScore: null, passed: null, evaluatedAttempts: 0 });
  });

  it('takes the official rubric grade from the latest released attempt, not the latest submission', () => {
    const attempts = [graded(1, 8), graded(2, 3, false)];
    expect(officialRubricGrade(attempts)).toMatchObject({ attemptId: 't1', summary: { percentage: 80 } });
    expect(latestSubmissionState(attempts)).toBe('awaiting_grade');
  });

  it('has no official grade rather than a zero when nothing released carries a score', () => {
    expect(officialRubricGrade([graded(1, null), graded(2, 5, false)])).toBeNull();
    expect(officialRubricGrade([graded(1, 0)])).toMatchObject({ summary: { percentage: 0 } }); // an explicit zero is a grade
    expect(latestSubmissionState([])).toBe('none');
  });
});
