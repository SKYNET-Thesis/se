import { ExperimentEvidenceService } from './experiment-evidence.service';

/**
 * The evidence object and its metadata carry the execution provenance decided by the SERVER (classifyExecution over the persisted execution mode and the adapter mode the
 * runtime reported). The telemetry frame and the browser cannot choose it. `sourceMode` (the v1 frame mode) is unchanged.
 */
type Scope = { experiment_id: string; learner_user_id: string; classroom_id: string; organization_id: string; assignment_id: string; execution_mode: string; runtime_adapter_mode: string | null; physical_verified?: boolean };
const baseScope: Scope = { experiment_id: 'e', learner_user_id: 'u', classroom_id: 'c', organization_id: 'o', assignment_id: 'a', execution_mode: 'real_robot', runtime_adapter_mode: 'fake_follower' };

function harness(scope: Partial<Scope> | null, options: { existing?: Array<{ id: string }> } = {}) {
  const stored: { body?: Buffer; metadataJson?: string } = {};
  const txExecute = jest.fn(async () => 1);
  const txQuery = jest.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    const json = values.find((v) => typeof v === 'string' && v.startsWith('{"')) as string | undefined;
    if (json) { stored.metadataJson = json; return [{ id: 'artifact-1' }]; }
    return options.existing ?? [];
  });
  const answers: unknown[][] = [scope ? [{ ...baseScope, ...scope }] : [], options.existing ?? []];
  const prisma = { $queryRaw: jest.fn(async () => answers.shift() ?? []), $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn({ $executeRaw: txExecute, $queryRaw: txQuery })) };
  const storage = {
    newKey: () => 'learning-media/experiments/o/c/e/u/e.json',
    put: jest.fn(async (_key: string, body: Buffer) => { stored.body = body; return { sha256: 'abc', sizeBytes: body.byteLength }; }),
    verify: jest.fn(async () => true),
  };
  return { svc: new ExperimentEvidenceService(prisma as never, storage as never), storage, prisma, stored };
}
const frame = (extra: Record<string, unknown> = {}) => ({ source_mode: 'SIMULATION', robot_id: 'r', ...extra });
const objectOf = (stored: { body?: Buffer }) => JSON.parse((stored.body as Buffer).toString('utf8')) as Record<string, unknown>;

describe('experiment evidence provenance', () => {
  const savedEnv = { ...process.env };
  afterEach(() => { process.env = { ...savedEnv }; });

  it('MOCK_RUNTIME: a fake follower run is stored as MOCK_RUNTIME in the object and in the metadata; the v1 frame mode is unchanged', async () => {
    const h = harness({ runtime_adapter_mode: 'fake_follower' });
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toMatchObject({ availability: 'available', artifactId: 'artifact-1' });
    expect(objectOf(h.stored)).toMatchObject({ schema: 'vista.experiment.telemetry.v1', sourceMode: 'SIMULATION', runtimeProvenance: 'MOCK_RUNTIME', experimentId: 'e' });
    expect(JSON.parse(h.stored.metadataJson as string)).toMatchObject({ sourceMode: 'SIMULATION', runtimeProvenance: 'MOCK_RUNTIME', availability: 'available', schema: 'vista.experiment.telemetry.v1' });
  });

  it('a mock can never be promoted: a mode that merely contains "mock" stays MOCK_RUNTIME even if an operator lists it as physical', async () => {
    process.env.VISTA_PHYSICAL_RUNTIME_MODES = 'fake_follower,so101_follower';
    const h = harness({ runtime_adapter_mode: 'fake_follower' });
    await h.svc.persistTelemetry('e', frame());
    expect(objectOf(h.stored).runtimeProvenance).toBe('MOCK_RUNTIME');
  });

  it('SIMULATION is the classification of a simulated execution mode (never of a real_robot runtime that merely says "simulation")', async () => {
    const simulated = harness({ execution_mode: 'simulation', runtime_adapter_mode: null });
    await simulated.svc.persistTelemetry('e', frame());
    expect(objectOf(simulated.stored).runtimeProvenance).toBe('SIMULATION');
    const claimsSimulation = harness({ execution_mode: 'real_robot', runtime_adapter_mode: 'mujoco_simulation' });
    await claimsSimulation.svc.persistTelemetry('e', frame());
    expect(objectOf(claimsSimulation.stored).runtimeProvenance).toBe('UNVERIFIED_RUNTIME');
  });

  it.each([[null], [''], ['   '], ['some_unknown_adapter']])('UNVERIFIED_RUNTIME: missing or undeclared runtime identity (%p) is stamped UNVERIFIED_RUNTIME', async (mode) => {
    const h = harness({ runtime_adapter_mode: mode });
    await h.svc.persistTelemetry('e', frame());
    expect(objectOf(h.stored).runtimeProvenance).toBe('UNVERIFIED_RUNTIME');
    expect(JSON.parse(h.stored.metadataJson as string).runtimeProvenance).toBe('UNVERIFIED_RUNTIME');
  });

  it('PHYSICAL_ROBOT: this simulation-only path stores nothing for an execution classified as physical', async () => {
    process.env.VISTA_PHYSICAL_RUNTIME_MODES = 'so101_follower';
    const h = harness({ runtime_adapter_mode: 'so101_follower', physical_verified: true });
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toEqual({ availability: 'unavailable' });
    expect(h.storage.put).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a label sent inside the telemetry frame cannot change the provenance (spoofed SIMULATION / PHYSICAL_ROBOT)', async () => {
    const h = harness({ runtime_adapter_mode: 'fake_follower' });
    await h.svc.persistTelemetry('e', frame({ runtimeProvenance: 'PHYSICAL_ROBOT', runtime_provenance: 'SIMULATION', runtimeKind: 'PHYSICAL_ROBOT', provenance: 'PHYSICAL_ROBOT' }));
    const stored = objectOf(h.stored);
    expect(stored.runtimeProvenance).toBe('MOCK_RUNTIME');
    expect(JSON.parse(h.stored.metadataJson as string).runtimeProvenance).toBe('MOCK_RUNTIME');
  });

  it('a live physical frame is refused before anything is read or stored', async () => {
    const h = harness({ runtime_adapter_mode: 'fake_follower' });
    await expect(h.svc.persistTelemetry('e', { source_mode: 'LIVE_PHYSICAL', robot_id: 'r' })).resolves.toEqual({ availability: 'unavailable' });
    expect(h.prisma.$queryRaw).not.toHaveBeenCalled();
    expect(h.storage.put).not.toHaveBeenCalled();
  });

  it('no matching succeeded experiment of this learner and robot: nothing is stored', async () => {
    const h = harness(null);
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toEqual({ availability: 'unavailable' });
    expect(h.storage.put).not.toHaveBeenCalled();
  });

  it('retrieval compatibility: an artifact stored before this field existed is returned as is and is never rewritten', async () => {
    const legacy = { id: 'old-1', storage_path: 'k', metadata: { schema: 'vista.experiment.telemetry.v1', sourceMode: 'SIMULATION', availability: 'available' }, experiment_id: 'e', learner_user_id: 'u', classroom_id: 'c', organization_id: 'o' };
    const h = harness({}, { existing: [legacy as never] });
    (h.svc as unknown as { isAvailable: () => Promise<boolean> }).isAvailable = async () => true;
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toEqual({ availability: 'available', artifactId: 'old-1' });
    expect(h.storage.put).not.toHaveBeenCalled();
  });

  it('an object-store failure still stores no artifact row, whatever the provenance', async () => {
    const h = harness({});
    h.storage.put.mockRejectedValueOnce(new Error('AccessDenied'));
    await expect(h.svc.persistTelemetry('e', frame())).resolves.toEqual({ availability: 'unavailable' });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });
});
