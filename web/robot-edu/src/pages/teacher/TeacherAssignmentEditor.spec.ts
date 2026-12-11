import { describe, expect, it } from 'vitest';
import { validateAssignmentForm } from './TeacherAssignmentEditor';
import { createDraftBody, createUpdateBody } from '../../queries/teacherLearningQueries';

describe('validateAssignmentForm', () => {
  const valid = { classroomId: 'c', lessonId: 'l', challengeId: '', title: 'Gripper', instructions: '' };
  it('accepts a complete form (challenge and instructions are optional)', () => expect(validateAssignmentForm(valid)).toEqual({}));
  it('requires classroom, lesson and a non-blank title', () => {
    expect(Object.keys(validateAssignmentForm({ ...valid, classroomId: '', lessonId: '', title: '   ' })).sort()).toEqual(['classroomId', 'lessonId', 'title']);
  });
  it('rejects a title above 200 characters', () => expect(validateAssignmentForm({ ...valid, title: 'x'.repeat(201) }).title).toMatch(/200/));
});

describe('course practical template in the request bodies', () => {
  const base = { lessonId: 'l', challengeId: '', title: 'Any name', instructions: 'x' };
  it('names the template only when creating a Python practical without a challenge', () => {
    expect(createDraftBody({ ...base, language: 'python', templateAssignmentId: 't' })).toMatchObject({ templateAssignmentId: 't', language: 'python' });
    expect(createDraftBody({ ...base, language: 'python' })).not.toHaveProperty('templateAssignmentId');
    expect(createDraftBody({ ...base, language: 'blockly', templateAssignmentId: 't' })).toMatchObject({ templateAssignmentId: 't', language: 'blockly' });
    expect(createDraftBody({ ...base, templateAssignmentId: 't' })).not.toHaveProperty('templateAssignmentId');
    expect(createDraftBody({ ...base, challengeId: 'c', language: 'python', templateAssignmentId: 't' })).not.toHaveProperty('templateAssignmentId');
  });
  it('never sends a template, hints or rubric when an existing assignment is saved again', () => {
    expect(Object.keys(createUpdateBody('Renamed', 'x', false)).sort()).toEqual(['instructions', 'requiresDesktop', 'title']);
  });
});
