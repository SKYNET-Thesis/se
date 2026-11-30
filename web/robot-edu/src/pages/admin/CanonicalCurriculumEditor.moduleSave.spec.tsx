import { describe, expect, it } from 'vitest';
import { moduleUpdate } from './CanonicalCurriculumEditor';

const content = { version: 1, summary: 'Old', courseOverview: { label: 'Course 1' }, conceptSections: [{ title: 'A', content: 'B' }] };

describe('saving a module', () => {
  it('changes only the title when the summary is unchanged, so lesson content is not rewritten', () => {
    expect(moduleUpdate({ content }, { title: 'New title', summary: 'Old' })).toEqual({ title: 'New title' });
  });

  it('keeps every other content field when the summary changes', () => {
    expect(moduleUpdate({ content }, { title: 'Intro', summary: 'New summary' })).toEqual({
      title: 'Intro',
      content: { version: 1, summary: 'New summary', courseOverview: { label: 'Course 1' }, conceptSections: [{ title: 'A', content: 'B' }] },
    });
  });
});
