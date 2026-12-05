import { validateActivityContent } from '../modules/learning/activity-content.schema';
import { ROBOTICS_COURSE, ROBOTICS_MODULES, ROBOTICS_PRACTICAL } from './robotics-fundamentals.data';

describe('Robotics Fundamentals course package', () => {
  const lessons = ROBOTICS_MODULES.flatMap((m) => m.lessons);

  it('has the five modules in order, with about five lessons each and the two requested quizzes', () => {
    expect(ROBOTICS_MODULES.map((m) => m.title)).toEqual(['Programming Fundamentals', 'Introduction to Robotics', 'VISTA Robot API', 'Robot Simulation', 'Practical Application']);
    expect(ROBOTICS_MODULES.map((m) => m.lessons.length + (m.quiz ? 1 : 0))).toEqual([5, 5, 5, 5, 5]);
    expect(ROBOTICS_MODULES.map((m) => Boolean(m.quiz))).toEqual([true, true, false, false, false]);
    expect(new Set(lessons.map((l) => l.title)).size).toBe(lessons.length);
    expect(ROBOTICS_COURSE.title).toContain('SO-101');
  });

  it('every lesson passes the server content validator', () => {
    for (const lesson of lessons) expect(() => validateActivityContent('reading', { version: 1, blocks: lesson.blocks })).not.toThrow();
  });

  it('quiz questions have one valid answer and refer to a lesson of their module', () => {
    const questions = ROBOTICS_MODULES.flatMap((m) => (m.quiz?.questions ?? []).map((q) => ({ q, count: m.lessons.length })));
    expect(new Set(questions.map(({ q }) => q.code)).size).toBe(questions.length);
    for (const { q, count } of questions) {
      expect(q.options[q.answer]).toBeDefined();
      expect(q.lesson).toBeLessThan(count);
    }
  });

  it('never publishes the practical reference solution and keeps hints partial', () => {
    const readable = JSON.stringify([ROBOTICS_MODULES, ROBOTICS_PRACTICAL]);
    expect(readable).not.toMatch(/move_joint\(\\?"shoulder_lift\\?",\s*20/);
    expect(readable).not.toMatch(/move_joint\(\\?"elbow_flex\\?",\s*-20/);
    expect(ROBOTICS_PRACTICAL.hints).toHaveLength(3);
    expect(ROBOTICS_PRACTICAL.hints.join(' ')).not.toMatch(/shoulder_lift|elbow_flex/);
  });

  it('proposes a ten point rubric, labelled as proposed', () => {
    expect(ROBOTICS_PRACTICAL.rubric.map((c) => c.maxPoints)).toEqual([2, 3, 2, 2, 1]);
    expect(ROBOTICS_PRACTICAL.rubric.every((c) => c.title.endsWith('(proposed)'))).toBe(true);
  });
});
