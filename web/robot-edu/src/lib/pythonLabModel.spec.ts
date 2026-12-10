import { describe, expect, it } from 'vitest';
import { STARTER_CODE, isAdvancedLevel, lessonRefFromSearch, pythonLabLessonPath, canSubmit, describeFailure, isActive, isTerminal, newIdempotencyKey, pickOrganizationId, stateTone, starterCodeOf } from './pythonLabModel';

describe('pythonLabModel', () => {
  it('classifies states', () => {
    for (const s of ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'] as const) { expect(isTerminal(s)).toBe(true); expect(isActive(s)).toBe(false); }
    for (const s of ['CREATED', 'VALIDATING', 'SIMULATING'] as const) expect(isActive(s)).toBe(true);
    expect(stateTone('COMPLETED')).toBe('ok'); expect(stateTone('FAILED')).toBe('danger'); expect(stateTone('CANCELLED')).toBe('warn');
  });
  it('explains failures in plain language with a line number', () => {
    expect(describeFailure({ state: 'FAILED', diagnostic: { kind: 'syntax', line: 3, message: "'(' was never closed" } })).toMatch(/Syntax error \(line 3\)/);
    expect(describeFailure({ state: 'FAILED', diagnostic: { kind: 'runtime', line: 2, message: 'division by zero', code: undefined } })).toMatch(/Runtime error \(line 2\)/);
    expect(describeFailure({ state: 'FAILED', diagnostic: { kind: 'limit', sandboxStatus: 'timeout' } })).toMatch(/too long/);
    expect(describeFailure({ state: 'FAILED', diagnostic: { kind: 'server_validation', code: 'OUT_OF_RANGE', message: 'elbow_flex target 500', step: 0 } })).toMatch(/command 1/);
    expect(describeFailure({ state: 'CANCELLED', diagnostic: { code: 'MEMBERSHIP_INVALID' } })).toMatch(/membership/);
    expect(describeFailure({ state: 'COMPLETED', diagnostic: null })).toBeNull();
  });
  it('starter code only uses the supported API and states it is simulation', () => {
    expect(STARTER_CODE).toMatch(/SIMULATION only/);
    const used = [...STARTER_CODE.matchAll(/^robot\.(\w+)\(/gm)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(3);
    for (const name of used) expect(['home', 'move_joint', 'open_gripper', 'close_gripper', 'wait']).toContain(name);
  });
  it('idempotency keys satisfy the API (8-80 chars) and differ', () => {
    const a = newIdempotencyKey(), b = newIdempotencyKey();
    expect(a.length).toBeGreaterThanOrEqual(8); expect(a.length).toBeLessThanOrEqual(80); expect(a).not.toBe(b);
  });
  it('picks only an ACTIVE student membership', () => {
    expect(pickOrganizationId([{ organizationId: 'o1', status: 'suspended', roleCode: 'student' }, { organizationId: 'o2', status: 'active', roleCode: 'student' }])).toBe('o2');
    expect(pickOrganizationId([{ organizationId: 'o1', status: 'active', roleCode: 'instructor' }])).toBeNull();
  });
  it('only a COMPLETED run that has not been submitted can be submitted', () => {
    expect(canSubmit({ state: 'COMPLETED', submission: null })).toBe(true);
    expect(canSubmit({ state: 'COMPLETED', submission: { submissionId: 's1' } })).toBe(false);
    expect(canSubmit({ state: 'FAILED', submission: null })).toBe(false);
    expect(canSubmit({ state: 'SIMULATING', submission: null })).toBe(false);
    expect(canSubmit(null)).toBe(false);
  });
  it('lesson reference: built bounded, read back sanitised, empty when absent', () => {
    const path = pythonLabLessonPath('Advanced Robotics', 'x'.repeat(300));
    expect(decodeURIComponent(path.split('=')[1]).length).toBe(120);
    expect(lessonRefFromSearch('?lessonRef=' + encodeURIComponent('Adv / L1'))).toBe('Adv / L1');
    expect(lessonRefFromSearch('?lessonRef=' + encodeURIComponent('a\u0000b\nc'))).toBe('a b c');
    expect(lessonRefFromSearch('')).toBeUndefined();
    expect(lessonRefFromSearch('?lessonRef=%20')).toBeUndefined();
    expect(isAdvancedLevel('ADVANCED')).toBe(true);
    expect(isAdvancedLevel('advanced')).toBe(true);
    expect(isAdvancedLevel('BEGINNER')).toBe(false);
    expect(isAdvancedLevel(null)).toBe(false);
  });
});

describe('starterCodeOf (the assignment decides the starting program)', () => {
  it('reads constraints.starterCode when it is usable text', () => {
    expect(starterCodeOf({ language: 'python', starterCode: 'robot.home()\n' })).toBe('robot.home()\n');
  });
  it.each([[undefined], [null], ['robot.home()'], [[]], [{}], [{ starterCode: '' }], [{ starterCode: '   \n ' }], [{ starterCode: 42 }], [{ starterCode: 'a\u0000b' }], [{ starterCode: 'x'.repeat(40_000) }]])('ignores %j, so the generic starter is used', (constraints) => {
    expect(starterCodeOf(constraints)).toBeNull();
  });
});
