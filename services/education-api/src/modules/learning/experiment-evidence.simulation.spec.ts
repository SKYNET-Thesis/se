import { ExperimentEvidenceService } from './experiment-evidence.service';

/** Evidence of a real MuJoCo simulation: provenance and the replay summary come only from what the server verified and stored, never from the frame. */
const MODEL = 'a'.repeat(64);
const STORED = { verified: true, reason: null, engine: 'MuJoCo', engineVersion: '3.17.0', modelSha256: MODEL, timestep: 0.005, mjStepCount: 360, simTime: 1.8, stateDigest: 'c'.repeat(64), stepCount: 5, extra: 'must-not-be-copied' };
const scope = (patch: Record<string, unknown> = {}) => ({ experiment_id: 'e', learner_user_id: 'u', classroom_id: 'c', organization_id: 'o', assignment_id: 'a', execution_mode: 'real_robot', runtime_adapter_mode: 'mujoco_simulation', simulation_verified: true, simulation: STORED, ...patch });

function harness(row: Record<string, unknown>) {
  const stored: { body?: Buffer; metadataJson?: string } = {};
  const txQuery = jest.fn(async (_s: TemplateStringsArray, ...values: unknown[]) => {
    const json = values.find((v) => typeof v === 'string' && v.startsWith('{"')) as string | undefined;
    if (json) { stored.metadataJson = json; return [{ id: 'artifact-1' }]; }
    return [];
  });
  const answers: unknown[][] = [[row], []];
  const prisma = { $queryRaw: jest.fn(async () => answers.shift() ?? []), $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn({ $executeRaw: jest.fn(async () => 1), $queryRaw: txQuery })) };
  const storage = { newKey: () => 'k', put: jest.fn(async (_k: string, body: Buffer) => { stored.body = body; return { sha256: 'abc', sizeBytes: body.byteLength }; }), verify: jest.fn(async () => true) };
  return { svc: new ExperimentEvidenceService(prisma as never, storage as never), stored };
}
const frame = (extra: Record<string, unknown> = {}) => ({ source_mode: 'SIMULATION', robot_id: 'r', ...extra });
const objectOf = (s: { body?: Buffer }) => JSON.parse((s.body as Buffer).toString('utf8')) as Record<string, unknown>;

describe('evidence of a real simulation', () => {
  const saved = { ...process.env };
  beforeEach(() => { process.env.VISTA_SIMULATION_RUNTIME_MODES = 'mujoco_simulation'; });
  afterEach(() => { process.env = { ...saved }; });

  it('a verified MuJoCo run is stored as SIMULATION with the replay summary, and nothing else of the verdict', async () => {
    const h = harness(scope());
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toMatchObject({ availability: 'available' });
    const object = objectOf(h.stored);
    expect(object.runtimeProvenance).toBe('SIMULATION');
    expect(object.sourceMode).toBe('SIMULATION');
    expect(object.simulation).toEqual({ engine: 'MuJoCo', engineVersion: '3.17.0', modelSha256: MODEL, timestep: 0.005, mjStepCount: 360, simTime: 1.8, stateDigest: 'c'.repeat(64), stepCount: 5 });
    expect(JSON.parse(h.stored.metadataJson as string)).toMatchObject({ runtimeProvenance: 'SIMULATION', simulation: { mjStepCount: 360, stateDigest: 'c'.repeat(64) } });
  });

  it('a declared simulation runtime without a verified proof is stored as UNVERIFIED_RUNTIME, with no simulation block', async () => {
    for (const patch of [{ simulation_verified: false }, { simulation_verified: null, simulation: null }, { simulation: null }]) {
      const h = harness(scope(patch));
      await h.svc.persistTelemetry('e', frame());
      expect(objectOf(h.stored).runtimeProvenance).toBe('UNVERIFIED_RUNTIME');
      expect(objectOf(h.stored).simulation).toBeUndefined();
    }
  });

  it('a mock run never receives a simulation block, even if a verdict row is somehow present', async () => {
    const h = harness(scope({ runtime_adapter_mode: 'fake_follower' }));
    await h.svc.persistTelemetry('e', frame());
    expect(objectOf(h.stored).runtimeProvenance).toBe('MOCK_RUNTIME');
    expect(objectOf(h.stored).simulation).toBeUndefined();
  });

  it('a runtime that is not declared as a simulation is UNVERIFIED even with a verdict row', async () => {
    delete process.env.VISTA_SIMULATION_RUNTIME_MODES;
    const h = harness(scope());
    await h.svc.persistTelemetry('e', frame());
    expect(objectOf(h.stored).runtimeProvenance).toBe('UNVERIFIED_RUNTIME');
    expect(objectOf(h.stored).simulation).toBeUndefined();
  });

  it('a simulation block or provenance inside the telemetry frame is only data: the stored summary comes from the server verdict', async () => {
    const h = harness(scope({ simulation: { ...STORED, mjStepCount: 360 } }));
    await h.svc.persistTelemetry('e', frame({ simulation: { mjStepCount: 999999, stateDigest: 'f'.repeat(64) }, runtimeProvenance: 'PHYSICAL_ROBOT' }));
    const object = objectOf(h.stored);
    expect(object.runtimeProvenance).toBe('SIMULATION');
    expect((object.simulation as Record<string, unknown>).mjStepCount).toBe(360);
    expect((object.telemetry as Record<string, unknown>).simulation).toBeDefined(); // the frame is stored verbatim as data, under telemetry, never promoted
  });

  it('physical classification of the same run is never stored on this simulation-only path', async () => {
    process.env.VISTA_PHYSICAL_RUNTIME_MODES = 'so101_follower';
    const h = harness(scope({ runtime_adapter_mode: 'so101_follower', simulation_verified: true, physical_verified: true }));
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toEqual({ availability: 'unavailable' });
    expect(h.stored.body).toBeUndefined();
  });
});
