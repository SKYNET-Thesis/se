/**
 * The server's verdict on the execution proof of a MuJoCo simulation run. R1 has already verified every step's signed proof (key shared only with the adapter);
 * this checks, independently and on the server, that what R1 reports is internally consistent, bound to THIS run and robot, produced by the model the operator pinned
 * (VISTA_SIMULATION_MODEL_SHA256) and by MuJoCo. A label or a declared mode never produces a verdict; only a proof does.
 */
export interface SimulationVerdict {
  verified: boolean;
  reason: string | null;
  engine?: string;
  engineVersion?: string;
  modelSha256?: string;
  timestep?: number;
  mjStepCount?: number;
  simTime?: number;
  stateDigest?: string;
  stepCount?: number;
}

const HEX64 = /^[0-9a-f]{64}$/;
const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && Number.isSafeInteger(value);
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const pinnedSimulationModel = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const value = (env.VISTA_SIMULATION_MODEL_SHA256 ?? '').trim().toLowerCase();
  return HEX64.test(value) ? value : null;
};

export function verifySimulationAttestation(value: unknown, context: { runId: string; robotId: string; pinnedModelSha256: string | null }): SimulationVerdict {
  const fail = (reason: string): SimulationVerdict => ({ verified: false, reason });
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('attestation_missing');
  const a = value as Record<string, unknown>;
  if (a.adapterVerified !== true) return fail('adapter_not_verified');
  if (a.engine !== 'MuJoCo' || typeof a.engineVersion !== 'string' || !a.engineVersion) return fail('engine_not_mujoco');
  if (a.runId !== context.runId || a.robotId !== context.robotId) return fail('binding_mismatch');
  if (!context.pinnedModelSha256 || typeof a.modelSha256 !== 'string' || a.modelSha256 !== context.pinnedModelSha256) return fail('model_not_pinned');
  if (!isInt(a.mjStepCount) || a.mjStepCount < 1 || !isNum(a.timestep) || a.timestep <= 0 || a.timestep > 0.1) return fail('counters_invalid');
  if (!isNum(a.simTime) || Math.abs(a.simTime - a.mjStepCount * a.timestep) > 1e-9 * Math.max(1, a.mjStepCount)) return fail('sim_time_inconsistent');
  if (typeof a.stateDigest !== 'string' || !HEX64.test(a.stateDigest) || !isInt(a.stepCount) || a.stepCount < 1) return fail('digest_invalid');
  return {
    verified: true, reason: null, engine: 'MuJoCo', engineVersion: a.engineVersion, modelSha256: a.modelSha256, timestep: a.timestep,
    mjStepCount: a.mjStepCount, simTime: a.simTime, stateDigest: a.stateDigest, stepCount: a.stepCount,
  };
}
