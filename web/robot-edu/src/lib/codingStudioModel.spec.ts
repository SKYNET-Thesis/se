import { describe, expect, it } from 'vitest';
import { reviewBlocker } from './codingStudioModel';
import type { PythonJob } from './pythonLabModel';

const job = (o: Partial<PythonJob> = {}): PythonJob => ({ id: 'j', organizationId: 'o', mode: 'simulation', state: 'COMPLETED', source: 'robot.home()\n', sourceSha256: 'a'.repeat(64), plan: { steps: [] }, stdout: '', diagnostic: null,
  result: { simulation: { engine: 'mujoco', ok: true } }, submission: null, attempts: 1, cancelRequested: false, createdAt: '2026-12-19T00:00:00Z', finishedAt: null, ...o } as unknown as PythonJob);

describe('reviewBlocker: when a Student cannot send a program for review', () => {
  it('lets a completed MuJoCo run of exactly this program through', () => expect(reviewBlocker(job(), 'robot.home()\n')).toBeNull());
  it('needs a run', () => expect(reviewBlocker(null, 'x')).toMatch(/Run & Evaluate/));
  it('waits for a running simulation', () => expect(reviewBlocker(job({ state: 'SIMULATING' }), 'robot.home()\n')).toMatch(/Wait/));
  it('refuses a failed run', () => expect(reviewBlocker(job({ state: 'FAILED' }), 'robot.home()\n')).toMatch(/did not finish/));
  it('refuses a simulation that reported failure', () => expect(reviewBlocker(job({ result: { simulation: { engine: 'mujoco', ok: false } } } as never), 'robot.home()\n')).toMatch(/failed/));
  it('refuses a run that is not MuJoCo', () => expect(reviewBlocker(job({ result: { simulation: { engine: 'mock', ok: true } } } as never), 'robot.home()\n')).toMatch(/MuJoCo/));
  it('refuses a run that belongs to an assignment', () => expect(reviewBlocker(job({ assignmentContext: { classroomAssignmentId: 'a' } }), 'robot.home()\n')).toMatch(/assignment/));
  it('refuses code edited after the simulation', () => expect(reviewBlocker(job(), 'robot.home()\nrobot.wait(3)\n')).toMatch(/changed after/));
});
