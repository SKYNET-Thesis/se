import { describe, expect, it } from 'vitest';
import { buildCriteria, describeCriteria, emptyCriteriaForm, formFromCriteria } from './simulationCriteria';

describe('simulation criteria form', () => {
  it('no criteria is valid and saves as null (runs are simply not evaluated)', () => {
    expect(buildCriteria(emptyCriteriaForm())).toEqual({ criteria: null, errors: {} });
  });
  it('builds the version-1 object the server evaluates', () => {
    const form = emptyCriteriaForm();
    form.pose.shoulder_pan = { enabled: true, target: '30', tolerance: '5' };
    form.gripper = 'closed'; form.endsAtHome = 'yes'; form.requiredOps = ['gripper', 'move_joint']; form.maxDurationS = '60';
    expect(buildCriteria(form)).toEqual({ errors: {}, criteria: { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, gripperFinal: 'closed', endsAtHome: true, requiredOps: ['move_joint', 'gripper'], maxDurationS: 60 } });
  });
  it('names the wrong field: out-of-range target, zero tolerance, text, too-long duration', () => {
    const form = emptyCriteriaForm();
    form.pose.shoulder_pan = { enabled: true, target: '120', tolerance: '5' };
    form.pose.wrist_roll = { enabled: true, target: '140', tolerance: '0' };
    form.pose.elbow_flex = { enabled: true, target: 'abc', tolerance: '5' };
    form.maxDurationS = '500';
    const { criteria, errors } = buildCriteria(form);
    expect(criteria).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(['maxDurationS', 'pose.elbow_flex.target', 'pose.shoulder_pan.target', 'pose.wrist_roll.tolerance']);
  });
  it('the wrist roll goes to 150, the other joints to 90 (same limits as the server)', () => {
    const form = emptyCriteriaForm(); form.pose.wrist_roll = { enabled: true, target: '150', tolerance: '5' }; form.pose.wrist_flex = { enabled: true, target: '91', tolerance: '5' };
    expect(Object.keys(buildCriteria(form).errors)).toEqual(['pose.wrist_flex.target']);
  });
  it('a disabled joint row is ignored whatever it holds', () => {
    const form = emptyCriteriaForm(); form.pose.shoulder_pan = { enabled: false, target: 'junk', tolerance: 'junk' };
    expect(buildCriteria(form)).toEqual({ criteria: null, errors: {} });
  });
  it('saved criteria read back into the same form and the same object', () => {
    const saved = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 }, wrist_roll: { target: -20, tolerance: 8 } }, gripperFinal: 'open', endsAtHome: false, requiredOps: ['home', 'wait'], maxDurationS: 45 };
    expect(buildCriteria(formFromCriteria(saved)).criteria).toEqual(saved);
  });
  it('unknown or malformed saved content is dropped instead of crashing', () => {
    expect(formFromCriteria(null)).toEqual(emptyCriteriaForm());
    expect(formFromCriteria('x')).toEqual(emptyCriteriaForm());
    expect(formFromCriteria({ finalPose: { not_a_joint: { target: 1, tolerance: 1 } }, gripperFinal: 'ajar' })).toEqual(emptyCriteriaForm());
  });
  it('describes the criteria in plain words', () => {
    expect(describeCriteria({ version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, endsAtHome: true, maxDurationS: 60 })).toEqual(['shoulder pan ends at 30° ± 5°', 'Returns to Home', 'Finishes within 60 s']);
    expect(describeCriteria(null)).toEqual([]);
  });
});
