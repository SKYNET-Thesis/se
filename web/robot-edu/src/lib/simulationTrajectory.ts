/**
 * Playback model for the MuJoCo trajectory an Edge device reports (`vista.so101.trajectory.v1`): samples of the six joint angles in degrees against
 * simulation time. Everything shown comes from those samples; nothing is derived from the student's commands. Pure: no React, no network.
 */
import { evaluationOf, isTerminal, type PythonJob } from './pythonLabModel';
import { SO101_JOINTS, SO101_NAMES, type So101JointName } from '../components/digital-twin/so101Model';
import type { JointState } from '../components/digital-twin/twinTelemetry';

export interface TrajectorySample { t: number; jointsDeg: number[] }
export interface Trajectory {
  samples: TrajectorySample[]; order: So101JointName[]; durationS: number;
  /** The run failed: these samples end where the simulation stopped. */
  partial: boolean;
  /** The report holds fewer samples than the run lasted (very long programs). */
  truncated: boolean;
  stepEnds: Array<{ step: number; op: string; endT: number }>;
}
/**
 * What the run badge shows. FAIL means "evaluated and the criteria were not met"; a run that did not complete is an ERROR; a run that completed
 * but cannot be judged is NOT_EVALUATED. COMPLETED alone is never PASS.
 */
export type SimulationStatus = 'IDLE' | 'RUNNING' | 'PASS' | 'FAIL' | 'NOT_EVALUATED' | 'ERROR';

export function simulationStatus(job: Pick<PythonJob, 'state' | 'result'> | null): SimulationStatus {
  if (!job) return 'IDLE';
  if (job.state === 'COMPLETED') return evaluationOf(job)?.verdict ?? 'NOT_EVALUATED';
  return isTerminal(job.state) ? 'ERROR' : 'RUNNING';
}

function parseOrder(raw: unknown): So101JointName[] | null {
  if (raw === undefined || raw === null) return SO101_NAMES; // agents before trajectory.v1 report this fixed order
  if (!Array.isArray(raw) || raw.length !== SO101_NAMES.length || new Set(raw).size !== raw.length) return null;
  return raw.every((n) => SO101_NAMES.includes(n as So101JointName)) ? (raw as So101JointName[]) : null;
}

export function parseTrajectory(job: Pick<PythonJob, 'state' | 'result' | 'diagnostic'> | null): Trajectory | null {
  if (!job) return null;
  const simulation = job.state === 'COMPLETED' ? job.result?.simulation : null;
  const source = simulation ?? (job.state === 'FAILED' ? job.diagnostic : null);
  const order = parseOrder(source?.jointOrder);
  if (!source || !order || !Array.isArray(source.trajectory)) return null;
  const samples: TrajectorySample[] = [];
  for (const item of source.trajectory as unknown[]) {
    const { t, jointsDeg } = (item ?? {}) as { t?: unknown; jointsDeg?: unknown };
    if (typeof t !== 'number' || !Number.isFinite(t) || (samples.length && t <= samples[samples.length - 1].t)) return null;
    if (!Array.isArray(jointsDeg) || jointsDeg.length !== order.length || !jointsDeg.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    samples.push({ t, jointsDeg: jointsDeg as number[] });
  }
  if (!samples.length) return null;
  const last = samples[samples.length - 1].t;
  const reported = typeof simulation?.duration_s === 'number' ? simulation.duration_s : last;
  const steps = Array.isArray(simulation?.stepReports) ? (simulation.stepReports as Array<{ step?: unknown; op?: unknown; endT?: unknown }>) : [];
  return {
    samples, order, durationS: last, partial: !simulation, truncated: reported - last > 0.5,
    stepEnds: steps.filter((s) => typeof s.step === 'number' && typeof s.endT === 'number').map((s) => ({ step: s.step as number, op: String(s.op ?? ''), endT: s.endT as number })),
  };
}

/** Joint angles at time `t`, linearly interpolated between the two reported samples around it. */
export function poseAt(trajectory: Trajectory, t: number): number[] {
  const { samples } = trajectory;
  if (t <= samples[0].t) return samples[0].jointsDeg;
  const index = samples.findIndex((s) => s.t >= t);
  if (index < 0) return samples[samples.length - 1].jointsDeg;
  const a = samples[index - 1]; const b = samples[index];
  const k = (t - a.t) / (b.t - a.t);
  return a.jointsDeg.map((v, i) => v + (b.jointsDeg[i] - v) * k);
}

/** Index of the program step being executed at `t` (from the engine's step reports), or null when the report has none. */
export function stepAt(trajectory: Trajectory, t: number): number | null {
  if (!trajectory.stepEnds.length) return null;
  return (trajectory.stepEnds.find((s) => t <= s.endT) ?? trajectory.stepEnds[trajectory.stepEnds.length - 1]).step;
}

/** A frame for the shared 3D viewer. Always labelled REPLAY: it is never presented as robot telemetry. Values are held inside the model's joint range. */
export function replayFrame(order: So101JointName[], jointsDeg: number[], sequence: number): JointState {
  return {
    schema_version: 1, robot_id: 'so101-simulation', source_mode: 'REPLAY', controller_id: 'mujoco', measured_at: new Date().toISOString(),
    sequence, connection: 'connected', calibration_status: 'NOT_APPLICABLE',
    measured: order.map((name, i) => {
      const limit = SO101_JOINTS[name];
      const degrees = Math.min(limit.upper - 1e-9, Math.max(limit.lower + 1e-9, (jointsDeg[i] * Math.PI) / 180)) * (180 / Math.PI);
      return { name, position: degrees, unit: 'deg' as const };
    }),
  };
}
