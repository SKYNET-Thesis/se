import { describe, expect, it } from 'vitest';
import { parseTrajectory, poseAt, replayFrame, simulationStatus, stepAt } from './simulationTrajectory';
import { evaluationOf, isPythonAssignment, pythonLabAssignmentPath, type PythonJob } from './pythonLabModel';
import { assignmentKind } from '../components/submission/submissionState';
import { parseTwinFrame } from '../components/digital-twin/twinTelemetry';
import { SO101_NAMES, toUrdfRadians } from '../components/digital-twin/so101Model';
import engine from './__fixtures__/mujoco-trajectory.v1.json';

const samples = [{ t: 0.002, jointsDeg: [0, 0, 0, 0, 0, 0] }, { t: 1.002, jointsDeg: [20, -10, 30, 0, 0, 100] }];
const job = (over: Partial<PythonJob>) => ({ state: 'COMPLETED', diagnostic: null, result: { simulation: { engine: 'mujoco', duration_s: 1.002, trajectory: samples, stepReports: [{ step: 0, op: 'move_joint', endT: 1.002 }] } }, ...over }) as PythonJob;

describe('programming mode', () => {
  it('comes from the assignment configuration only', () => {
    expect(isPythonAssignment({ language: 'python' })).toBe(true);
    expect(assignmentKind({ language: 'python' })).toBe('python');
    expect(assignmentKind({ language: 'python', kind: 'symbolic_program' })).toBe('python');
    expect(assignmentKind({ kind: 'symbolic_program' })).toBe('programming');
    expect(assignmentKind({ kind: 'knowledge_check' })).toBe('quiz');
    expect(assignmentKind(null)).toBe('other');
    expect(pythonLabAssignmentPath('a1', 't1')).toBe('/python-lab?assignment=a1&attempt=t1');
  });
});

describe('MuJoCo trajectory playback', () => {
  it('interpolates the reported samples and reports the current command', () => {
    const trajectory = parseTrajectory(job({}))!;
    expect(trajectory).toMatchObject({ partial: false, truncated: false, durationS: 1.002 });
    expect(poseAt(trajectory, 0.502)).toEqual([10, -5, 15, 0, 0, 50]);
    expect(poseAt(trajectory, 99)).toEqual(samples[1].jointsDeg);
    expect(stepAt(trajectory, 0.5)).toBe(0);
  });
  it('builds a REPLAY frame the shared viewer accepts, even at the model limits', () => {
    const frame = replayFrame(SO101_NAMES, [500, -500, 500, -500, 500, 100], 0);
    expect(frame.source_mode).toBe('REPLAY');
    for (const reading of frame.measured) expect(toUrdfRadians(reading.name, reading.position, reading.unit)).not.toBeNull();
    expect(parseTwinFrame(frame)).not.toBeNull();
  });
  it('shows a failed run only up to where it stopped, and nothing without data', () => {
    const failed = job({ state: 'FAILED', result: null, diagnostic: { kind: 'simulation', trajectory: samples } });
    expect(parseTrajectory(failed)?.partial).toBe(true);
    expect(parseTrajectory(job({ result: { simulation: { engine: 'mock' } } }))).toBeNull();
    expect(parseTrajectory(job({ result: { simulation: { trajectory: [{ t: 0, jointsDeg: [1] }] } } }))).toBeNull();
    expect(parseTrajectory(null)).toBeNull();
  });
  it('maps job states to IDLE/RUNNING/PASS/FAIL/NOT_EVALUATED/ERROR and never turns COMPLETED alone into PASS', () => {
    const evaluated = (verdict: string, engine = 'mujoco') => job({ result: { simulation: { engine, trajectory: samples }, evaluation: { verdict, reason: verdict === 'FAIL' ? 'CRITERIA_NOT_MET' : null, engine, criteriaVersion: 1, checks: [] } } as PythonJob['result'] });
    expect(simulationStatus(null)).toBe('IDLE');
    expect(simulationStatus(job({ state: 'CREATED' }))).toBe('RUNNING');
    expect(simulationStatus(job({ state: 'SIMULATING' }))).toBe('RUNNING');
    expect(simulationStatus(evaluated('PASS'))).toBe('PASS');
    expect(simulationStatus(evaluated('FAIL'))).toBe('FAIL');
    expect(simulationStatus(evaluated('NOT_EVALUATED'))).toBe('NOT_EVALUATED');
    // a run without a server verdict (made before evaluation existed, or practice) is not a pass
    expect(simulationStatus(job({}))).toBe('NOT_EVALUATED');
    // FAIL is reserved for a failed evaluation; a run that did not complete is an ERROR, whatever the failure kind
    for (const state of ['FAILED', 'TIMED_OUT', 'CANCELLED'] as const) expect(simulationStatus(job({ state, diagnostic: { kind: 'simulation' } }))).toBe('ERROR');
    expect(simulationStatus(job({ state: 'FAILED', diagnostic: { kind: 'syntax' } }))).toBe('ERROR');
  });
  it('never shows PASS for a mock engine, even if a verdict says PASS', () => {
    const forged = job({ result: { simulation: { engine: 'mock' }, evaluation: { verdict: 'PASS', reason: null, engine: 'mock', criteriaVersion: 1, checks: [] } } as PythonJob['result'] });
    expect(simulationStatus(forged)).toBe('NOT_EVALUATED');
    expect(evaluationOf(forged)).toMatchObject({ verdict: 'NOT_EVALUATED', reason: 'ENGINE_NOT_MUJOCO' });
  });
  it('evaluationOf: only a COMPLETED run has one, and a legacy run says so honestly', () => {
    expect(evaluationOf(null)).toBeNull();
    expect(evaluationOf(job({ state: 'FAILED' }))).toBeNull();
    expect(evaluationOf(job({}))).toMatchObject({ verdict: 'NOT_EVALUATED', reason: 'NO_EVALUATION', checks: [] });
  });
});

describe('contract with the Edge MuJoCo engine (recorded output of edge/ubuntu-agent)', () => {
  it('replays a passing run up to its reported final pose', () => {
    const trajectory = parseTrajectory(job({ result: { simulation: engine.passed } }))!;
    expect(trajectory.truncated).toBe(false);
    expect(poseAt(trajectory, trajectory.durationS)[0]).toBeCloseTo(engine.passed.finalPose.shoulder_pan, 2);
    expect(poseAt(trajectory, trajectory.durationS)[5]).toBeGreaterThan(90);
    expect(stepAt(trajectory, trajectory.durationS)).toBe(1);
  });
  it('replays a failed run only as far as the collision', () => {
    const trajectory = parseTrajectory(job({ state: 'FAILED', result: null, diagnostic: engine.failed }))!;
    expect(trajectory.partial).toBe(true);
    expect(trajectory.samples.length).toBeGreaterThan(5);
  });
});
