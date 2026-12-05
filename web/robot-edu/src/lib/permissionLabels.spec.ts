import { describe, expect, it } from 'vitest';
import { capabilityGroups, hasTask, KEY_TASKS } from './permissionLabels';

describe('capabilityGroups', () => {
  it('groups known codes by area in a fixed order, one capability per code', () => {
    const groups = capabilityGroups(['learning.assessment.assess', 'education.members.provision', 'learning.work.review']);
    expect(groups.map((group) => group.label)).toEqual(['Assignments & grading', 'Accounts']);
    expect(groups[0].capabilities.map((capability) => capability.codes)).toEqual([['learning.assessment.assess'], ['learning.work.review']]);
  });

  it('turns classroom management into both a classroom and a course-offering capability', () => {
    const groups = capabilityGroups(['education.classroom.manage']);
    expect(groups.map((group) => [group.id, group.capabilities.map((capability) => capability.label)])).toEqual([
      ['classrooms', ['Create, edit, archive and reactivate classrooms']],
      ['content', ['Create, edit and activate course offerings']],
    ]);
  });

  it('adds the role scope only for the role it applies to', () => {
    expect(capabilityGroups(['learning.delivery.manage'], 'instructor')[0].capabilities[0].label).toMatch(/in classrooms they teach$/);
    expect(capabilityGroups(['learning.delivery.manage'], 'school_admin')[0].capabilities[0].label).toMatch(/in any classroom of the school$/);
    expect(capabilityGroups(['learning.delivery.manage'])[0].capabilities[0].label).toBe('Create, schedule and publish assignments and quizzes');
  });

  it('never drops a permission: unknown codes are listed under Other with their raw code', () => {
    const groups = capabilityGroups(['robot.control', 'brand.new.permission', 'brand.new.permission']);
    expect(groups.map((group) => group.id)).toEqual(['robots', 'other']);
    expect(groups[1].capabilities).toEqual([{ label: 'brand.new.permission', codes: ['brand.new.permission'] }]);
  });

  it('returns no groups for a role without permissions', () => {
    expect(capabilityGroups([])).toEqual([]);
  });
});

describe('KEY_TASKS', () => {
  it('requires every listed permission (grading needs review and assess)', () => {
    const grading = KEY_TASKS.find((task) => task.label === 'Grade and release grades');
    expect(grading && hasTask(['learning.work.review'], grading)).toBe(false);
    expect(grading && hasTask(['learning.work.review', 'learning.assessment.assess'], grading)).toBe(true);
  });
});
