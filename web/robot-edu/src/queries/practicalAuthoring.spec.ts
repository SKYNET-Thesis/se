import { describe, expect, it } from 'vitest';
import { draftFromConstraints, emptyPracticalDraft, kindFromConstraints, practicalBody, validatePractical, MAX_STARTER_BYTES } from './practicalAuthoring';

const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
const criteria = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, endsAtHome: false };

describe('practical authoring', () => {
  it('a blank Python or Blockly practical is valid and sends nothing on create', () => {
    for (const kind of ['python', 'blockly'] as const) { expect(validatePractical(kind, emptyPracticalDraft())).toEqual({}); expect(practicalBody(kind, emptyPracticalDraft(), 'create')).toEqual({}); }
    expect(practicalBody('classic', { ...emptyPracticalDraft(), starterCode: 'x' }, 'create')).toEqual({});
  });
  it('Python: starter code and criteria go to the server in its own format', () => {
    const draft = draftFromConstraints({ language: 'python', starterCode: 'robot.home()', simulationCriteria: criteria });
    expect(validatePractical('python', draft)).toEqual({});
    expect(practicalBody('python', draft, 'create')).toEqual({ starterCode: 'robot.home()', simulationCriteria: criteria });
  });
  it('Blockly: the starter workspace is sent, never source text', () => {
    const draft = { ...emptyPracticalDraft(), starterWorkspace: start({ type: 'so101_home' }), starterCode: 'ignored' };
    expect(validatePractical('blockly', draft)).toEqual({});
    expect(practicalBody('blockly', draft, 'create')).toEqual({ starterWorkspace: start({ type: 'so101_home' }) });
  });
  it('a blank start-block-only workspace is a valid starter; a missing start block, an unknown block or a too-long program is not', () => {
    expect(validatePractical('blockly', { ...emptyPracticalDraft(), starterWorkspace: start() })).toEqual({});
    expect(validatePractical('blockly', { ...emptyPracticalDraft(), starterWorkspace: { blocks: { languageVersion: 0, blocks: [{ type: 'so101_home' }] } } }).starterWorkspace).toContain('cannot be used');
    expect(validatePractical('blockly', { ...emptyPracticalDraft(), starterWorkspace: start({ type: 'text_print' }) }).starterWorkspace).toBeTruthy();
    const long = Array.from({ length: 3 }, () => ({ type: 'so101_wait', fields: { SECONDS: 30 } }));
    const chained = long.reduceRight<Record<string, unknown> | null>((next, b) => (next ? { ...b, next: { block: next } } : b), null);
    const tooLong = { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', next: { block: { type: 'so101_repeat', fields: { TIMES: 10 }, inputs: { DO: { block: chained } } } } }] } };
    expect(validatePractical('blockly', { ...emptyPracticalDraft(), starterWorkspace: tooLong as never }).starterWorkspace).toContain('limit');
  });
  it('rejects oversized starter code, a NUL byte and bad criteria', () => {
    const d = emptyPracticalDraft();
    expect(validatePractical('python', { ...d, starterCode: 'a'.repeat(MAX_STARTER_BYTES + 1) }).starterCode).toContain('32 KB');
    expect(validatePractical('python', { ...d, starterCode: 'a\u0000' }).starterCode).toBeTruthy();
    const bad = { ...d, criteria: { ...d.criteria, pose: { ...d.criteria.pose, shoulder_pan: { enabled: true, target: '999', tolerance: '5' } } } };
    expect(Object.keys(validatePractical('blockly', bad))).toEqual(['criteria.pose.shoulder_pan.target']);
  });
  it('updating a draft clears what was emptied (null), creating just omits it', () => {
    const d = emptyPracticalDraft();
    expect(practicalBody('python', d, 'update')).toEqual({ starterCode: null, simulationCriteria: null });
    expect(practicalBody('blockly', d, 'update')).toEqual({ starterWorkspace: null, simulationCriteria: null });
  });
  it('reads the saved language and content back; an old assignment is classic with nothing', () => {
    expect(kindFromConstraints({ language: 'blockly' })).toBe('blockly');
    expect(kindFromConstraints({ language: 'python' })).toBe('python');
    expect(kindFromConstraints({ kind: 'symbolic_program' })).toBe('classic');
    expect(kindFromConstraints(null)).toBe('classic');
    expect(draftFromConstraints({ kind: 'symbolic_program', starterCode: 7, starterWorkspace: [] })).toEqual(emptyPracticalDraft());
  });
});
