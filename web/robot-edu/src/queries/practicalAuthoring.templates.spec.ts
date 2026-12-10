import { describe, expect, it } from 'vitest';
import type { ApiPracticalTemplate } from '../lib/api';
import { emptyPracticalDraft, draftFromTemplate, practicalBody, templateCopySummary, templatesOf } from './practicalAuthoring';

const rubric = [{ title: 'A', description: null, maxPoints: 2, descriptors: null }, { title: 'B', description: null, maxPoints: 3, descriptors: null }] as never;
const workspace = { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start' }] } };
const criteria = { version: 1, endsAtHome: true };
const blockly: ApiPracticalTemplate = { id: 'b', title: 'B', language: 'blockly', instructions: 'Do it.', objectives: ['x', 'y'], hints: ['ignored for blocks'], hintsEnabled: true, starterCode: null, starterWorkspace: workspace, simulationCriteria: criteria, rubric };
const python: ApiPracticalTemplate = { ...blockly, id: 'p', title: 'P', language: 'python', hints: ['h'], starterCode: 'robot.home()\n', starterWorkspace: null };

describe('practical template helpers', () => {
  it('turns a template into the form draft of its own language only', () => {
    expect(draftFromTemplate(blockly)).toMatchObject({ starterWorkspace: workspace, starterCode: '' });
    expect(draftFromTemplate(python)).toMatchObject({ starterCode: 'robot.home()\n', starterWorkspace: null });
    expect(draftFromTemplate({ ...blockly, starterWorkspace: null, simulationCriteria: null })).toEqual(emptyPracticalDraft());
  });

  it('lists templates of both languages, and still understands an older API with only the Python template', () => {
    expect(templatesOf({ practical_templates: [blockly, python] }).map((t) => t.id)).toEqual(['b', 'p']);
    expect(templatesOf({ practical_templates: [blockly, { ...python, language: 'quiz' as never }] }).map((t) => t.id)).toEqual(['b']);
    const legacy = templatesOf({ practical_template: { id: 'old', title: 'Old', rubric } });
    expect(legacy).toHaveLength(1); expect(legacy[0]).toMatchObject({ id: 'old', language: 'python', starterCode: null });
    expect(templatesOf(undefined)).toEqual([]); expect(templatesOf({})).toEqual([]);
  });

  it('says what choosing a template copies', () => {
    expect(templateCopySummary(blockly)).toBe('instructions, 2 learning objectives, a rubric of 2 criteria, starter blocks, simulation criteria');
    expect(templateCopySummary(python)).toBe('instructions, 2 learning objectives, 1 hint, a rubric of 2 criteria, starter code, simulation criteria');
    expect(templateCopySummary({ ...python, instructions: '', objectives: null, hints: [], rubric: [], starterCode: null, simulationCriteria: null })).toBe('nothing but its link to the course');
  });

  it('sends an emptied field explicitly when created from a template, so the template cannot bring it back; without a template it omits it', () => {
    const empty = emptyPracticalDraft();
    expect(practicalBody('python', empty, 'create', { fromTemplate: true })).toEqual({ starterCode: '', simulationCriteria: null });
    expect(practicalBody('blockly', empty, 'create', { fromTemplate: true })).toEqual({ starterWorkspace: null, simulationCriteria: null });
    expect(practicalBody('python', empty, 'create')).toEqual({});
    expect(practicalBody('python', empty, 'update')).toEqual({ starterCode: null, simulationCriteria: null });
    expect(practicalBody('python', { ...empty, starterCode: 'robot.home()\n' }, 'create', { fromTemplate: true })).toMatchObject({ starterCode: 'robot.home()\n' });
  });
});
