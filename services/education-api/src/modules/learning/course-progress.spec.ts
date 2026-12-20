import { activityPercent, courseProgressStatus, decorateCoursePath, summarizeActivityCounts } from './course-progress';
import { summarizeRubric } from './rubric-score';

describe('the single progress formula', () => {
  const required = [
    { lessonId: 'm1', done: true }, { lessonId: 'm1', done: true }, { lessonId: 'm1', done: false }, { lessonId: 'm1', done: false },
    { lessonId: 'm2', done: false }, { lessonId: 'm2', done: false }, { lessonId: 'm2', done: false },
  ];
  it('is activities completed / required activities: 2 of 7 = 28.6 %, first module 2 of 4 = 50 %', () => {
    const counts = summarizeActivityCounts(required, ['m1', 'm2']);
    expect(counts).toMatchObject({ completed: 2, total: 7, percent: 28.6 });
    expect(counts.byLesson).toEqual({ m1: { completed: 2, total: 4, percent: 50 }, m2: { completed: 0, total: 3, percent: 0 } });
  });
  it('never shows 100 % while one is open nor 0 % once one is done', () => {
    expect(activityPercent(999, 1000)).toBe(99.9);
    expect(activityPercent(1, 100000)).toBe(0.1);
    expect(activityPercent(3, 3)).toBe(100);
    expect(activityPercent(0, 0)).toBe(0);
  });
  it('reports in_progress with 0 modules completed, and completed only when modules and activities are all done', () => {
    expect(courseProgressStatus({ completedActivities: 2, totalActivities: 7, completedModules: 0, totalModules: 2 })).toBe('in_progress');
    expect(courseProgressStatus({ completedActivities: 0, totalActivities: 7, completedModules: 0, totalModules: 2 })).toBe('not_started');
    expect(courseProgressStatus({ completedActivities: 6, totalActivities: 7, completedModules: 2, totalModules: 2 })).toBe('in_progress');
    expect(courseProgressStatus({ completedActivities: 7, totalActivities: 7, completedModules: 2, totalModules: 2 })).toBe('completed');
  });
  it('decorates a path: activity-based percent, modules reported separately, and keeps the lesson figure for a course without activities', () => {
    const path = { progressPercent: 0, lessons: [{ id: 'm1', status: 'in_progress', progressPercent: 0 }, { id: 'm2', status: 'locked', progressPercent: 0 }] };
    const out = decorateCoursePath(path, summarizeActivityCounts(required, ['m1', 'm2']));
    expect(out).toMatchObject({ progressPercent: 28.6, status: 'in_progress', progress: { basis: 'activities', completedActivities: 2, totalActivities: 7, completedModules: 0, totalModules: 2 } });
    expect(out.lessons[0]).toMatchObject({ progressPercent: 50, activityProgress: { completed: 2, total: 4 } });
    const legacy = decorateCoursePath({ progressPercent: 50, lessons: [{ id: 'a', status: 'completed', progressPercent: 100 }, { id: 'b', status: 'available', progressPercent: 0 }] }, null);
    expect(legacy).toMatchObject({ progressPercent: 50, progress: { basis: 'lessons', completedActivities: null, completedModules: 1, totalModules: 2 } });
  });
});

describe('score scales in a prerequisite (minimum score 60)', () => {
  /** `minimum_score` is a PERCENT (0-100): attempt.score is stored as a percent. A 10-point rubric is only comparable through its percentage. */
  it('compares a 10-point rubric by its percentage, never by its out-of-10 value', () => {
    const rubric = summarizeRubric([{ maxPoints: 4, awardedPoints: 3 }, { maxPoints: 3, awardedPoints: 2 }, { maxPoints: 3, awardedPoints: 1 }]);
    expect(rubric.max).toBe(10);
    expect(rubric.scoreOutOf10).toBe(6);
    expect(rubric.percentage).toBe(60);
    const minimumScore = 60;
    expect(rubric.percentage >= minimumScore).toBe(true);
    expect(rubric.scoreOutOf10 >= minimumScore).toBe(false);   // the scale mistake this guards against
  });
});
