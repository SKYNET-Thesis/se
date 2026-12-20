import { practiceModeFor, practiceNotice, practiceTemplateOf } from './lesson-practice';

describe('lesson practice (a Guided Practice opened from the Lesson)', () => {
  it('reads a Blockly template from the assignment constraints', () => {
    expect(practiceTemplateOf({ language: 'blockly', starterWorkspace: { blocks: {} }, starterCode: 'ignored', simulationCriteria: { version: 1 }, hints: ['a', 5, 'b'], hintsEnabled: true }))
      .toEqual({ language: 'blockly', starterWorkspace: { blocks: {} }, simulationCriteria: { version: 1 }, hints: ['a', 'b'], hintsEnabled: true });
  });
  it('reads a Python template and hides hints the Instructor turned off', () => {
    expect(practiceTemplateOf({ language: 'python', starterCode: 'robot.home()', hints: ['x'], hintsEnabled: false }))
      .toEqual({ language: 'python', starterCode: 'robot.home()', hints: [], hintsEnabled: false });
  });
  it('is not a practical when the language is missing, unknown or the constraints are not an object', () => {
    for (const c of [null, undefined, [], 'python', {}, { language: 'java' }, { kind: 'knowledge_check' }]) expect(practiceTemplateOf(c)).toBeNull();
  });
  it('lets only a Guided Practice complete from a lesson run, and only until an Instructor has delivered it', () => {
    expect(practiceModeFor('guided_practice', false)).toBe('lesson_practice');
    expect(practiceModeFor('guided_practice', true)).toBe('classroom_assignment');
    expect(practiceModeFor('simulation', false)).toBe('classroom_assignment');
    expect(practiceModeFor('challenge', false)).toBe('classroom_assignment');
  });
  it('says plainly what is missing instead of leaving a dead button', () => {
    expect(practiceNotice('simulation', false)).toMatchObject({ code: 'ASSIGNMENT_NOT_DELIVERED' });
    expect(practiceNotice('guided_practice', false)).toMatchObject({ code: 'LESSON_PRACTICE' });
    expect(practiceNotice('guided_practice', true)).toMatchObject({ code: 'DELIVERED' });
  });
});
