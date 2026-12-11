import { describe, expect, it } from 'vitest';
import { assignmentWarnings, rubricWarning, evaluationMode, hasAutomaticEvaluator, hasSimulationCriteria, isBlocklyActivity, labLanguage, studentGradingText } from './assignmentEvaluation';

// #345 x Release V2: warnings are advice only; the stored grading method and the grade are never touched.
const quiz = { kind: 'knowledge_check' };
const blocklyLab = { language: 'blockly', simulationCriteria: { version: 1, finalPose: {} } };
const pythonPractical = { language: 'python', simulationCriteria: { version: 1, endsAtHome: true } };
const pythonNoCriteria = { language: 'python' };
const symbolic = { kind: 'symbolic_program' };

describe('assignment evaluation recognition (#345 x V2)', () => {
  it('recognises a manual assignment and warns about nothing', () => {
    expect(evaluationMode({}, null, 'manual')).toBe('manual');
    expect(assignmentWarnings({ constraints: {}, assignmentType: 'manual_final', gradingMethod: 'manual', rubricCount: 3 })).toEqual([]);
  });
  it('recognises quiz and challenge assignments as auto-graded', () => {
    expect(evaluationMode(quiz, null, 'automatic')).toBe('auto');
    expect(evaluationMode(symbolic, 'ch-1', 'automatic')).toBe('auto');
    expect(hasAutomaticEvaluator(quiz, null)).toBe(true);
  });
  it('recognises a Blockly Lab (language blockly, no challenge) as a Blockly activity, not an auto-graded one', () => {
    expect(labLanguage(blocklyLab)).toBe('blockly'); expect(isBlocklyActivity(blocklyLab, null)).toBe(true);
    expect(hasAutomaticEvaluator(blocklyLab, null)).toBe(false);
    expect(assignmentWarnings({ constraints: blocklyLab, assignmentType: 'quiz', gradingMethod: 'manual', rubricCount: 2 })).toEqual(["This is a Blockly activity. Consider 'Blockly programming'."]);
  });
  it('recognises a Python Practical and keeps it out of the Blockly rule', () => {
    expect(labLanguage(pythonPractical)).toBe('python'); expect(isBlocklyActivity(pythonPractical, null)).toBe(false);
    expect(assignmentWarnings({ constraints: pythonPractical, assignmentType: 'blockly', gradingMethod: 'manual', rubricCount: 2 })).toEqual(['This is a Python Practical, not a Blockly activity.']);
  });
  it('treats simulationCriteria as simulation validation, never an official grade', () => {
    expect(hasSimulationCriteria(pythonPractical)).toBe(true); expect(hasSimulationCriteria(pythonNoCriteria)).toBe(false);
    expect(evaluationMode(pythonPractical, null, 'automatic')).toBe('simulation_validation');
    expect(evaluationMode(pythonPractical, null, 'automatic')).not.toBe('auto');
    expect(studentGradingText(pythonPractical, null, 'automatic')).toBe('simulation check, then your instructor');
  });
  it('a lab without criteria needs instructor review; a mixed assignment keeps its instructor part', () => {
    expect(evaluationMode(pythonNoCriteria, null, 'manual')).toBe('instructor_review');
    expect(evaluationMode(quiz, null, 'mixed')).toBe('mixed');
    expect(studentGradingText(quiz, null, 'mixed')).toBe('automatic + instructor');
  });
  it('warns, without blocking, when a practical lab has no rubric; no warning while the rubric is still loading', () => {
    expect(rubricWarning({ constraints: pythonPractical, rubricCount: 0 })).toBe('This practical has no rubric yet. Add criteria so you can grade it.');
    expect(rubricWarning({ constraints: pythonPractical, rubricCount: null })).toBeNull();
    expect(rubricWarning({ constraints: quiz, rubricCount: 0 })).toBeNull();
  });
  it('tells the Instructor that a lab set to Automatic is still graded by them', () => {
    expect(assignmentWarnings({ constraints: blocklyLab, gradingMethod: 'automatic', rubricCount: 2 })[0]).toMatch(/official grade is yours/);
  });
  it('gives no false warning for a correctly configured assignment', () => {
    expect(assignmentWarnings({ constraints: symbolic, challengeId: 'c', assignmentType: 'blockly', gradingMethod: 'automatic', rubricCount: 0 })).toEqual([]);
    expect(assignmentWarnings({ constraints: quiz, assignmentType: 'quiz', gradingMethod: 'automatic', rubricCount: 0 })).toEqual([]);
    expect(assignmentWarnings({ constraints: pythonPractical, assignmentType: 'simulation', gradingMethod: 'manual', rubricCount: 4 })).toEqual([]);
  });
  it('shows each warning once even when several rules overlap', () => {
    const list = assignmentWarnings({ constraints: pythonPractical, assignmentType: 'blockly', gradingMethod: 'automatic', rubricCount: 0 });
    expect(new Set(list).size).toBe(list.length);
  });
  it('is pure advice: it returns text only and leaves the stored grading method alone', () => {
    const facts = Object.freeze({ constraints: Object.freeze({ ...pythonPractical }), gradingMethod: 'automatic', rubricCount: 0 });
    expect(() => assignmentWarnings(facts)).not.toThrow(); expect(facts.gradingMethod).toBe('automatic');
  });
  it('never says "automatic" to a student for work only the instructor can grade', () => {
    expect(studentGradingText(pythonNoCriteria, null, 'automatic')).toBe('by your instructor');
    expect(studentGradingText({}, null, 'automatic')).toBeNull();
    expect(studentGradingText(pythonPractical, null, null)).toBeNull();
  });
});
