import { pinnedSimulationModel, verifySimulationAttestation } from './simulation-attestation';

const MODEL = 'a'.repeat(64);
const DIGEST = 'c'.repeat(64);
const context = { runId: 'wf03-run-1', robotId: 'robot-1', pinnedModelSha256: MODEL };
const good = () => ({
  engine: 'MuJoCo', engineVersion: '3.17.0', modelSha256: MODEL, timestep: 0.005, mjStepCount: 360, simTime: 1.8, stateDigest: DIGEST, stepCount: 5,
  runId: 'wf03-run-1', robotId: 'robot-1', adapterVerified: true,
});
const reason = (patch: Record<string, unknown>, ctx: { runId: string; robotId: string; pinnedModelSha256: string | null } = context) => verifySimulationAttestation({ ...good(), ...patch }, ctx).reason;

describe('server-side verdict on a simulation execution proof', () => {
  it('accepts a consistent proof bound to this run and robot and returns what a verifier needs to replay it', () => {
    expect(verifySimulationAttestation(good(), context)).toEqual({
      verified: true, reason: null, engine: 'MuJoCo', engineVersion: '3.17.0', modelSha256: MODEL, timestep: 0.005, mjStepCount: 360, simTime: 1.8, stateDigest: DIGEST, stepCount: 5,
    });
  });

  it.each([[null], [undefined], ['x'], [[]], [42]])('rejects a missing or malformed attestation (%p)', (value) => {
    expect(verifySimulationAttestation(value, context)).toEqual({ verified: false, reason: 'attestation_missing' });
  });

  it('requires the runtime to have verified the adapter signatures', () => {
    expect(reason({ adapterVerified: false })).toBe('adapter_not_verified');
    expect(reason({ adapterVerified: undefined })).toBe('adapter_not_verified');
  });

  it('requires MuJoCo and an engine version', () => {
    expect(reason({ engine: 'FakePhysics' })).toBe('engine_not_mujoco');
    expect(reason({ engineVersion: '' })).toBe('engine_not_mujoco');
  });

  it('is bound to this run and robot (a proof of another run or robot is refused)', () => {
    expect(reason({ runId: 'other' })).toBe('binding_mismatch');
    expect(reason({ robotId: 'robot-2' })).toBe('binding_mismatch');
  });

  it('requires the operator-pinned model: unpinned, malformed pin or another model all refuse', () => {
    expect(reason({}, { ...context, pinnedModelSha256: null })).toBe('model_not_pinned');
    expect(reason({ modelSha256: 'b'.repeat(64) })).toBe('model_not_pinned');
    expect(reason({ modelSha256: 'short' })).toBe('model_not_pinned');
  });

  it('rejects impossible counters and inconsistent simulated time', () => {
    expect(reason({ mjStepCount: 0, simTime: 0 })).toBe('counters_invalid');
    expect(reason({ mjStepCount: 1.5 })).toBe('counters_invalid');
    expect(reason({ timestep: 0 })).toBe('counters_invalid');
    expect(reason({ timestep: 1 })).toBe('counters_invalid');
    expect(reason({ simTime: 9 })).toBe('sim_time_inconsistent');
    expect(reason({ simTime: Number.NaN })).toBe('sim_time_inconsistent');
  });

  it('rejects an invalid state digest or step count', () => {
    expect(reason({ stateDigest: 'nothex' })).toBe('digest_invalid');
    expect(reason({ stepCount: 0 })).toBe('digest_invalid');
  });

  it('reads the pinned model only from a well-formed environment value', () => {
    expect(pinnedSimulationModel({ VISTA_SIMULATION_MODEL_SHA256: MODEL.toUpperCase() } as NodeJS.ProcessEnv)).toBe(MODEL);
    expect(pinnedSimulationModel({ VISTA_SIMULATION_MODEL_SHA256: 'nope' } as NodeJS.ProcessEnv)).toBeNull();
    expect(pinnedSimulationModel({} as NodeJS.ProcessEnv)).toBeNull();
  });
});
