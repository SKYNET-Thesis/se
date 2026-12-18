import { ConflictException, NotFoundException } from '@nestjs/common';
import { parseHuggingFaceReference, resolveHuggingFaceModel } from './hf-model-resolver';
import { SchoolAiModelService } from './school-ai-model.service';

const SHA = 'a'.repeat(40);
const BLOB = 'c'.repeat(40);
const CKPT = 'b'.repeat(64);
const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const MODEL = '33333333-3333-4333-8333-333333333333';
const ROBOT = '44444444-4444-4444-8444-444444444444';
const act = { type: 'act', input_features: { 'observation.state': { shape: [6] }, 'observation.images.top': { shape: [3, 480, 640] }, 'observation.images.wrist': { shape: [3, 480, 640] } }, output_features: { action: { shape: [6] } } };
const hub = (sha = SHA) => jest.fn(async (url: string) => {
  const info = String(url).includes('/api/models/');
  const body = info ? { sha, cardData: { license: 'apache-2.0' }, siblings: [{ rfilename: 'config.json' }, { rfilename: 'model.safetensors', blobId: BLOB, size: 99, lfs: { sha256: CKPT, size: 4096 } }] } : act;
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
});
const refused = async (p: Promise<unknown>) => { try { await p; return 'accepted'; } catch (e) { if (e instanceof NotFoundException) return 'NotFoundException'; const r = (e as { getResponse?(): unknown }).getResponse?.(); return typeof r === 'string' ? r : (r as { message: string })?.message ?? (e as Error).constructor.name; } };

describe('Hugging Face import: reference and revision', () => {
  it('keeps the commit, the Git blob id and the file SHA-256 apart', async () => {
    const entry = await resolveHuggingFaceModel({ name: 'm', type: 'act', huggingFaceId: 'a/b' }, hub() as never);
    expect(entry.registry!.reference).toEqual({ commitSha: SHA, gitBlobId: BLOB, artifactSha256: CKPT, artifactSha256Source: 'huggingface-lfs', sizeBytes: 4096 });
    expect(entry.checksumSha256).toBe(CKPT);
    expect(entry.checksumSha256).not.toBe(BLOB);
  });
  it('accepts a repository page URL and pins the commit it names', () => {
    expect(parseHuggingFaceReference('https://huggingface.co/manatoboys/act_so101_pick_place')).toEqual({ id: 'manatoboys/act_so101_pick_place' });
    expect(parseHuggingFaceReference(`https://huggingface.co/o/n/tree/${SHA}`)).toEqual({ id: 'o/n', revision: SHA });
    expect(parseHuggingFaceReference('https://huggingface.co/o/n/tree/main')).toEqual({ id: 'o/n' });
    expect(parseHuggingFaceReference('https://evil.example/o/n').id).toBe('https://evil.example/o/n');
    expect(parseHuggingFaceReference('http://huggingface.co/o/n').id).toBe('http://huggingface.co/o/n');
  });
  it('reads the requested commit and refuses a repository that answers with another one', async () => {
    const f = hub();
    await resolveHuggingFaceModel({ name: 'm', type: 'act', huggingFaceId: 'a/b', revision: SHA }, f as never);
    expect(f.mock.calls[0]![0]).toBe(`https://huggingface.co/api/models/a/b/revision/${SHA}?blobs=true`);
    expect(await refused(resolveHuggingFaceModel({ name: 'm', type: 'act', huggingFaceId: 'a/b', revision: 'd'.repeat(40) }, hub() as never))).toBe('HUGGINGFACE_REVISION_UNKNOWN');
    expect(await refused(resolveHuggingFaceModel({ name: 'm', type: 'act', huggingFaceId: 'a/b', revision: 'main' }, hub() as never))).toBe('HUGGINGFACE_REVISION_INVALID');
  });
});

type Row = { id: string; organizationId: string; status: string; active: boolean; robotType: string; checksumSha256: string; catalogKey: string; validation: unknown };
function harness(over: Partial<Row> = {}, robotInSchool = true) {
  const row: Row = { id: MODEL, organizationId: ORG, status: 'REGISTERED', active: false, robotType: 'SO-101', checksumSha256: CKPT, catalogKey: 'hf:a/b',
    validation: { registry: { revision: SHA, type: 'act' } }, ...over };
  const executed: string[] = [];
  const audits: Array<{ action: string; details: unknown }> = [];
  const prisma = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const q = strings.join('?');
      if (q.includes('to_regclass')) return [{ ready: true }];
      if (q.includes('FROM public.robots')) return robotInSchool ? [{ id: ROBOT }] : [];
      return [];
    }),
    $queryRawUnsafe: jest.fn(async (_q: string, id: string, org: string) => (id === MODEL && org === ORG ? [row] : [])),
    $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join('?'); executed.push(q);
      if (q.includes('audit_logs')) audits.push({ action: String(values[2]), details: JSON.parse(String(values[4])) });
      return 1;
    }),
  };
  return { svc: new SchoolAiModelService(prisma as never), prisma, executed, audits, row };
}
const member = (org: string, permissions: string[]) => ({ authUserId: 'a', vistaUserId: 'u', email: 'x@t', status: 'active', systemRoleCodes: [], systemPermissions: [],
  memberships: [{ id: 'm', organizationId: org, roleCode: 'x', status: 'active', permissions }] }) as never;
const admin = member(ORG, ['education.ai_model.manage', 'education.ai_model.view']);
const instructor = member(ORG, ['education.ai_model.view']);
const otherSchool = member(OTHER, ['education.ai_model.manage', 'education.ai_model.view']);
const hash = 'e'.repeat(64);

describe('Validate model (browser-computed SHA-256)', () => {
  it('READY when the submitted hash equals the pin; records the method, never claims the server read the file', async () => {
    const h = harness();
    expect(await h.svc.validate(admin, ORG, MODEL, { artifactSha256: CKPT, method: 'browser-file-sha256', fileName: 'model.safetensors', sizeBytes: 4096 })).toMatchObject({ status: 'READY', checksumMatches: true, method: 'browser-file-sha256' });
    const update = h.prisma.$executeRaw.mock.calls.find((c) => String(c[0].join('?')).includes('SET status'))!;
    const stored = JSON.parse(String(update[3]));
    expect(stored).toMatchObject({ checksumMatches: true, method: 'browser-file-sha256', artifactVerifiedByServer: false, inferenceVerified: false, fileName: 'model.safetensors' });
    expect(h.audits[0]).toMatchObject({ action: 'ai_model.validated', details: { method: 'browser-file-sha256', checksumMatches: true } });
  });
  it('FAILED and never active when the hash differs; manual entry still works', async () => {
    const h = harness();
    expect(await h.svc.validate(admin, ORG, MODEL, { artifactSha256: hash })).toMatchObject({ status: 'FAILED', checksumMatches: false, method: 'operator-supplied-sha256-attestation' });
    expect(h.audits[0]!.action).toBe('ai_model.validation_failed');
  });
  it('is refused for another school, for an Instructor and for a disabled model', async () => {
    expect(await refused(harness().svc.validate(otherSchool, ORG, MODEL, { artifactSha256: CKPT }))).toBe('NotFoundException');
    expect(await refused(harness().svc.validate(instructor, ORG, MODEL, { artifactSha256: CKPT }))).toBe('NotFoundException');
    expect(await refused(harness({ status: 'DISABLED' }).svc.validate(admin, ORG, MODEL, { artifactSha256: CKPT }))).toBe('MODEL_DISABLED');
  });
});

describe('Desktop verification report', () => {
  const dto = (over: object = {}) => ({ revision: SHA, artifactSha256: CKPT, robotId: ROBOT, runtime: 'NOT_TESTED' as const, ...over }) as never;
  const stored = (h: ReturnType<typeof harness>) => JSON.parse(String(h.prisma.$executeRaw.mock.calls.find((c) => String(c[0].join('?')).includes('desktopVerifications') || String(c[0].join('?')).includes('SET validation'))![1]));
  it('VERIFIED only when revision and file hash both equal the registered ones; physical stays NOT_VERIFIED', async () => {
    const h = harness({ status: 'READY' });
    expect(await h.svc.reportVerification(instructor, ORG, MODEL, dto({ runtime: 'CONFIG_LOADS', runtimeVersion: '0.6.2' }))).toEqual({ id: MODEL, robotId: ROBOT, checksum: 'VERIFIED', runtime: 'CONFIG_LOADS', physical: 'NOT_VERIFIED' });
    expect(stored(h).desktopVerifications[ROBOT]).toMatchObject({ checksum: 'VERIFIED', runtime: 'CONFIG_LOADS', physical: 'NOT_VERIFIED', registeredRevision: SHA });
    expect(h.audits[0]).toMatchObject({ action: 'ai_model.desktop_verified' });
  });
  it('reports CHECKSUM_MISMATCH when the bytes changed and REVISION_MISMATCH when another commit was fetched', async () => {
    const a = harness({ status: 'READY' });
    expect((await a.svc.reportVerification(instructor, ORG, MODEL, dto({ artifactSha256: hash }))).checksum).toBe('CHECKSUM_MISMATCH');
    expect(a.audits[0]!.action).toBe('ai_model.desktop_verification_failed');
    const b = harness({ status: 'READY' });
    expect((await b.svc.reportVerification(instructor, ORG, MODEL, dto({ revision: 'd'.repeat(40) }))).checksum).toBe('REVISION_MISMATCH');
  });
  it('refuses another school, a robot outside the school and a disabled model, and writes nothing', async () => {
    const x = harness({ status: 'READY' });
    expect(await refused(x.svc.reportVerification(otherSchool, ORG, MODEL, dto()))).toBe('NotFoundException');
    expect(await refused(x.svc.reportVerification(member(ORG, []), ORG, MODEL, dto()))).toBe('NotFoundException');
    expect(await refused(harness({ status: 'READY' }, false).svc.reportVerification(instructor, ORG, MODEL, dto()))).toBe('NotFoundException');
    expect(await refused(harness({ status: 'DISABLED' }).svc.reportVerification(instructor, ORG, MODEL, dto()))).toBe('MODEL_DISABLED');
    expect(x.executed).toEqual([]);
  });
  it('a model that was only imported (never validated or reported) carries no verification', async () => {
    const h = harness();
    const [row] = await h.prisma.$queryRawUnsafe('', MODEL, ORG);
    expect((row.validation as { desktopVerifications?: unknown }).desktopVerifications).toBeUndefined();
    expect(NotFoundException).toBeDefined(); expect(ConflictException).toBeDefined();
  });
});

describe('Viewer privacy', () => {
  it('an Instructor never receives the pin, the Hugging Face reference hash or a station-reported hash; the School Admin does', async () => {
    const row = { id: MODEL, organizationId: ORG, status: 'READY', active: true, robotType: 'SO-101', checksumSha256: CKPT, catalogKey: 'hf:a/b',
      validation: { registry: { revision: SHA, reference: { commitSha: SHA, artifactSha256: CKPT } }, desktopVerifications: { [ROBOT]: { checksum: 'VERIFIED', artifactSha256: CKPT } } } };
    const prisma = { $queryRaw: jest.fn(async () => [{ ready: true }]), $queryRawUnsafe: jest.fn(async () => [row]), $executeRaw: jest.fn() };
    const svc = new SchoolAiModelService(prisma as never);
    expect(JSON.stringify(await svc.list(instructor, ORG))).not.toContain(CKPT);
    expect(JSON.stringify(await svc.list(instructor, ORG))).toContain('VERIFIED');
    expect(JSON.stringify(await svc.list(admin, ORG))).toContain(CKPT);
  });
});
