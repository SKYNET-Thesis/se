import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { resolveHuggingFaceModel } from './hf-model-resolver';
import { MODEL_CATALOG } from './ai-model-catalog';
import { SchoolAiModelService } from './school-ai-model.service';

const SHA = 'a'.repeat(40);
const CKPT = 'b'.repeat(64);
const act = { type: 'act', input_features: { 'observation.state': { shape: [6] }, 'observation.images.front': { shape: [3, 480, 640] }, 'observation.images.wrist': { shape: [3, 480, 640] } }, output_features: { action: { shape: [6] } } };
const hub = (over: { info?: object; config?: unknown; status?: number; configStatus?: number } = {}) => jest.fn(async (url: string) => {
  const info = String(url).includes('/api/models/');
  const status = info ? over.status ?? 200 : over.configStatus ?? 200;
  const body = info ? { sha: SHA, cardData: { license: 'apache-2.0' }, siblings: [{ rfilename: 'README.md' }, { rfilename: 'model.py', size: 10 }, { rfilename: 'config.json' }, { rfilename: 'model.safetensors', size: 99, lfs: { sha256: CKPT, size: 206_699_736 } }, { rfilename: 'policy_preprocessor.json' }], ...over.info } : over.config ?? act;
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) };
});
const input = { name: 'My ACT', type: 'act', huggingFaceId: 'someone/act-model' };
const refused = async (p: Promise<unknown>) => { try { await p; return 'accepted'; } catch (e) { const r = (e as { getResponse(): unknown }).getResponse(); return typeof r === 'string' ? r : (r as { message: string }).message; } };

describe('Hugging Face model resolver (read-only, pins everything itself)', () => {
  it('pins the commit and the checkpoint SHA-256, reads licence/cameras/sizes and lists only policy files (never code)', async () => {
    const entry = await resolveHuggingFaceModel(input, hub() as never);
    expect(entry).toMatchObject({ key: 'hf:someone/act-model', version: SHA.slice(0, 8), checksumSha256: CKPT, robotType: 'SO-101', runtime: 'lerobot>=0.6,act' });
    expect(entry.source).toBe(`huggingface:someone/act-model@${SHA}`);
    expect(entry.registry).toMatchObject({ type: 'act', revision: SHA, cameras: ['front', 'wrist'], stateDim: 6, actionDim: 6, physicalAcceptance: 'NOT_ACCEPTED', origin: 'huggingface' });
    expect(entry.registry?.files).toEqual(['config.json', 'model.safetensors', 'policy_preprocessor.json']);   // README.md and model.py are not fetched
  });
  it('reports what it could and could not check, and never claims the joint order was verified', async () => {
    const withNorm = { ...JSON.parse(JSON.stringify(act)), normalization_mapping: { VISUAL: 'MEAN_STD', STATE: 'MEAN_STD', ACTION: 'MEAN_STD' } };
    const checks = (await resolveHuggingFaceModel(input, hub({ config: withNorm }) as never)).registry!.compatibility!;
    expect(Object.fromEntries(checks.map((c) => [c.check, c.status]))).toEqual({ robotType: 'OK', cameras: 'OK', actionDimension: 'OK', normalization: 'OK', jointOrder: 'UNVERIFIED' });
    const bare = (await resolveHuggingFaceModel(input, hub() as never)).registry!.compatibility!;
    expect(bare.find((c) => c.check === 'normalization')!.status).toBe('UNVERIFIED');
    expect((await resolveHuggingFaceModel(input, hub() as never)).registry!.supportedTasks).toBeUndefined();   // importing declares nothing
  });
  it('fetches only huggingface.co at the pinned commit; the id cannot choose a host', async () => {
    const fetchImpl = hub();
    await resolveHuggingFaceModel(input, fetchImpl as never);
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual(['https://huggingface.co/api/models/someone/act-model?blobs=true', `https://huggingface.co/someone/act-model/resolve/${SHA}/config.json`]);
    for (const bad of ['evil.com/x/y', '../etc/passwd', 'a/b/c', 'https://evil/x', 'a b/c']) expect(await refused(resolveHuggingFaceModel({ ...input, huggingFaceId: bad }, hub() as never))).toBe('HUGGINGFACE_ID_INVALID');
  });
  it.each([
    ['a licence outside the allow-list', { info: { cardData: { license: 'cc-by-nc-4.0' } } }, 'LICENSE_NOT_ALLOWED'],
    ['no licence at all', { info: { cardData: {} } }, 'LICENSE_NOT_ALLOWED'],
    ['a gated repository', { info: { gated: 'manual' } }, 'HUGGINGFACE_MODEL_NOT_FOUND'],
    ['a private repository', { info: { private: true } }, 'HUGGINGFACE_MODEL_NOT_FOUND'],
    ['an unknown repository', { status: 404 }, 'HUGGINGFACE_MODEL_NOT_FOUND'],
    ['a pickle checkpoint without safetensors', { info: { siblings: [{ rfilename: 'pytorch_model.bin', size: 9 }] } }, 'CHECKPOINT_NOT_SAFETENSORS'],
    ['an oversized checkpoint', { info: { siblings: [{ rfilename: 'model.safetensors', lfs: { sha256: CKPT, size: 4 * 1024 ** 3 } }] } }, 'CHECKPOINT_TOO_LARGE'],
    ['a different policy type than declared', { config: { ...act, type: 'smolvla' } }, 'MODEL_TYPE_MISMATCH'],
    ['an incompatible arm (7 joints)', { config: { ...act, output_features: { action: { shape: [7] } } } }, 'ROBOT_NOT_COMPATIBLE'],
    ['a missing config.json', { configStatus: 404 }, 'POLICY_CONFIG_MISSING'],
    ['a revision that is not a commit hash', { info: { sha: 'main' } }, 'HUGGINGFACE_REVISION_UNKNOWN'],
  ])('refuses %s', async (_n, over, code) => { expect(await refused(resolveHuggingFaceModel(input, hub(over as never) as never))).toBe(code); });
  it('refuses YOLO (a .pt file is a pickle that can run code) and unknown types without any network call', async () => {
    const fetchImpl = hub();
    expect(await refused(resolveHuggingFaceModel({ ...input, type: 'yolo' }, fetchImpl as never))).toBe('YOLO_FORMAT_NOT_SUPPORTED');
    expect(await refused(resolveHuggingFaceModel({ ...input, type: 'pi0' }, fetchImpl as never))).toBe('MODEL_TYPE_NOT_SUPPORTED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('answers 503 HUGGINGFACE_UNAVAILABLE when the hub cannot be reached', async () => {
    const down = jest.fn(async () => { throw new Error('ECONNREFUSED'); });
    await expect(resolveHuggingFaceModel(input, down as never)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(resolveHuggingFaceModel(input, hub({ status: 500 }) as never)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(BadRequestException).toBeDefined();
  });
});

describe('catalogue entries for ACT and SmolVLA', () => {
  it('are pinned to a full commit, a 64-hex checkpoint SHA-256, a permissive licence and state that physical acceptance has NOT happened', () => {
    const entries = MODEL_CATALOG.filter((m) => m.registry);
    expect(entries.map((m) => m.key).sort()).toEqual(['act-so101-jenyao', 'act-so101-lichtphyz', 'smolvla-so101-elbarbary']);
    for (const m of entries) {
      expect(m.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.registry!.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(m.source).toContain(m.registry!.revision);
      expect(m.license).toMatch(/^Apache-2\.0/);
      expect(m.registry!.physicalAcceptance).toBe('NOT_ACCEPTED');
      expect(m.registry!.files.every((f) => /\.(json|safetensors)$/.test(f))).toBe(true);
    }
    expect(MODEL_CATALOG.find((m) => m.key === 'smolvla-so101-elbarbary')!.registry!.backbone!.revision).toMatch(/^[0-9a-f]{40}$/);
  });
});

const ORG = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const member = (organizationId: string, permissions: string[], over: object = {}) => ({ authUserId: 'a', vistaUserId: 'u', email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
  memberships: [{ id: 'm', organizationId, roleCode: 'x', status: 'active', permissions }], ...over }) as never;
function svc(rows: unknown[] = []) {
  const prisma = { $queryRaw: jest.fn(async () => [{ ready: true }]), $queryRawUnsafe: jest.fn(async () => rows), $executeRaw: jest.fn() };
  return { s: new SchoolAiModelService(prisma as never), prisma };
}
const row = { id: 'r1', organizationId: ORG, catalogKey: 'act-so101-lichtphyz', name: 'ACT', version: '4a34c2c7', source: 's', license: 'l', checksumSha256: 'c'.repeat(64), robotType: 'SO-101', runtime: 'x', status: 'READY', active: true, validation: {}, updatedAt: new Date('2026-12-17T00:00:00Z') };

describe('model sync for the Desktop (RBAC and tenant isolation on the server)', () => {
  it('lets an Instructor (VIEW only, no robot.control needed) and a School Admin sync their own school; registry comes from the catalogue when the row has none', async () => {
    const { s } = svc([row]);
    for (const perms of [['education.ai_model.view'], ['education.ai_model.manage']]) {
      const out = await s.sync(member(ORG, perms), ORG);
      expect(out.models).toHaveLength(1);
      expect(out.models[0]).toMatchObject({ catalogKey: 'act-so101-lichtphyz', checksumSha256: 'c'.repeat(64), physicalAcceptance: 'NOT_ACCEPTED' });
      expect(out.models[0]!.registry).toMatchObject({ huggingFaceId: 'lichtphyz/act_v3_aug_desktop', cameras: ['front', 'wrist'] });
    }
  });
  it('queries ONLY active READY models of the requested school', async () => {
    const { s, prisma } = svc([]);
    await s.sync(member(ORG, ['education.ai_model.view']), ORG);
    const [sql, org] = (prisma.$queryRawUnsafe.mock.calls[0] as unknown as [string, string]);
    expect(sql).toMatch(/organization_id=\$1::uuid AND active AND status='READY'/);
    expect(org).toBe(ORG);
  });
  it('answers 404 (not 403) to another school, a Student/robot.control-only account and an inactive account; the database is not touched', async () => {
    for (const user of [member(OTHER, ['education.ai_model.view']), member(ORG, ['robot.control']), member(ORG, [])]) {
      const { s, prisma } = svc([row]);
      await expect(s.sync(user, ORG)).rejects.toMatchObject({ status: 404 });
      expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
    }
    const { s } = svc([row]);
    await expect(s.sync(member(ORG, ['education.ai_model.view'], { status: 'suspended' }), ORG)).rejects.toMatchObject({ status: 403 });
  });
  it('lets only the School Administrator of the school declare tasks, validates them and stores them in the registry the Desktop syncs', async () => {
    const { s, prisma } = svc([row]);
    const tasks = [{ task: 'Pick a block into the tray', objects: ['red', 'blue', 'red'], destinations: ['tray'] }];
    await expect(s.declareTasks(member(ORG, ['education.ai_model.view']), ORG, 'r1', { tasks } as never)).rejects.toMatchObject({ status: 404 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(await s.declareTasks(member(ORG, ['education.ai_model.manage']), ORG, 'r1', { tasks } as never))
      .toEqual({ id: 'r1', supportedTasks: [{ task: 'Pick a block into the tray', objects: ['red', 'blue'], destinations: ['tray'] }] });
    const stored = prisma.$executeRaw.mock.calls.map((c) => JSON.stringify(c)).join('');
    expect(stored).toContain('supportedTasks');
    expect(stored).toContain('lichtphyz/act_v3_aug_desktop');      // the catalogue registry is kept and extended, not replaced
    for (const bad of [{ task: 'x', objects: ['red'], destinations: ['tray'] }, { task: 'Pick', objects: [], destinations: ['tray'] }, { task: 'Pick', objects: ['Red;'], destinations: ['tray'] },
      { task: 'Pick', objects: ['red'], destinations: ['sink'] }, { task: 'Pick', objects: ['red'], destinations: [] }]) {
      await expect(s.declareTasks(member(ORG, ['education.ai_model.manage']), ORG, 'r1', { tasks: [bad] } as never)).rejects.toMatchObject({ status: 400 });
    }
  });
  it('syncs a declaration to the station together with the registry (no JSON file to edit)', async () => {
    const declared = { ...row, validation: { registry: { ...MODEL_CATALOG.find((m) => m.key === 'act-so101-lichtphyz')!.registry, supportedTasks: [{ task: 'Pick', objects: [null], destinations: ['tray'] }] } } };
    const out = await svc([declared]).s.sync(member(ORG, ['education.ai_model.view']), ORG);
    expect((out.models[0]!.registry as { supportedTasks: unknown }).supportedTasks).toEqual([{ task: 'Pick', objects: [null], destinations: ['tray'] }]);
  });
  it('holds Hugging Face import to School Administrators of the school (VIEW alone cannot resolve or register)', async () => {
    const { s } = svc();
    const fake = hub(); s.fetchHf = fake as never;
    await expect(s.resolve(member(ORG, ['education.ai_model.view']), ORG, input)).rejects.toMatchObject({ status: 404 });
    await expect(s.registerFromHuggingFace(member(OTHER, ['education.ai_model.manage']), ORG, input)).rejects.toMatchObject({ status: 404 });
    expect(fake).not.toHaveBeenCalled();
    expect(await s.resolve(member(ORG, ['education.ai_model.manage']), ORG, input)).toMatchObject({ key: 'hf:someone/act-model' });
  });
});
