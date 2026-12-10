import { describe, expect, it } from 'vitest';
import { parseTrajectory, poseAt, replayFrame, simulationStatus, stepAt } from './simulationTrajectory';
import { isPythonAssignment, pythonLabAssignmentPath, type PythonJob } from './pythonLabModel';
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
  it('maps job states to IDLE/RUNNING/PASS/FAIL/ERROR', () => {
    expect(simulationStatus(null)).toBe('IDLE');
    expect(simulationStatus(job({ state: 'SIMULATING' }))).toBe('RUNNING');
    expect(simulationStatus(job({}))).toBe('PASS');
    expect(simulationStatus(job({ state: 'FAILED', diagnostic: { kind: 'simulation' } }))).toBe('FAIL');
    expect(simulationStatus(job({ state: 'FAILED', diagnostic: { kind: 'syntax' } }))).toBe('ERROR');
    expect(simulationStatus(job({ state: 'TIMED_OUT' }))).toBe('ERROR');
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
