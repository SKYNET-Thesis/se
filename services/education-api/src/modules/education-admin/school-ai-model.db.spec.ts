import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { createDb, createSystemAdmin, createWorld, describeDb, type Db } from '../learning/db-test-support';
import { findCatalogModel } from './ai-model-catalog';
import { SchoolAiModelService } from './school-ai-model.service';

const PIN = findCatalogModel('evo1-so101')!.checksumSha256;

/** Real PostgreSQL (needs staged migration AB): School Administrator registry of catalogue VLA models, per school. Registry only: nothing is executed. */
describeDb('real PostgreSQL school AI model registry', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let svc: SchoolAiModelService;
  beforeAll(async () => { await db.$connect(); svc = new SchoolAiModelService(db as never); });
  afterAll(async () => { await db.$disconnect(); });

  async function member(organizationId: string, roleCode: string, permissions: string[], status = 'active') {
    const row = await db.users.create({ data: { full_name: roleCode, signup_method: 'admin_created', status: 'active' } });
    return { authUserId: 'a', vistaUserId: row.id, email: 'x@test', status, systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: 'm', organizationId, roleCode, status: 'active', permissions }] } as never;
  }
  const admin = (o: string, status = 'active') => member(o, 'school_admin', ['education.ai_model.manage', 'education.ai_model.view'], status);
  async function school(withRobot = true) {
    const w = await createWorld(db);
    if (withRobot) await db.robots.create({ data: { serial_no: `AI-${w.org.id.slice(0, 8)}`, name: 'Rig', owner_organization_id: w.org.id } });
    return w;
  }
  const reg = (u: never, o: string, version = 'final-40k', catalogKey = 'evo1-so101') => svc.register(u, o, { catalogKey, version });

  it('walks REGISTERED → READY → active → DISABLED for the own school, and a disabled model is no longer usable', async () => {
    const w = await school(); const a = await admin(w.org.id);
    const m = await reg(a, w.org.id);
    expect(m).toMatchObject({ status: 'REGISTERED', active: false });
    await expect(svc.activate(a, w.org.id, m.id)).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_READY' }) });
    await expect(svc.assertUsable(a, w.org.id, m.id)).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_ACTIVE' }) });
    expect(await svc.validate(a, w.org.id, m.id, { artifactSha256: PIN })).toMatchObject({ status: 'READY' });
    expect(await svc.activate(a, w.org.id, m.id)).toMatchObject({ active: true });
    await expect(svc.assertUsable(a, w.org.id, m.id)).resolves.toBeTruthy();
    expect(await svc.disable(a, w.org.id, m.id, { reason: 'test' })).toMatchObject({ status: 'DISABLED', active: false });
    await expect(svc.assertUsable(a, w.org.id, m.id)).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_ACTIVE' }) });
    await expect(svc.validate(a, w.org.id, m.id, { artifactSha256: PIN })).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_DISABLED' }) });
    const audits = await db.$queryRaw<Array<{ action: string }>>`SELECT action FROM public.audit_logs WHERE target_id=${m.id}::uuid ORDER BY created_at`;
    expect(audits.map((x) => x.action)).toEqual(['ai_model.registered', 'ai_model.validated', 'ai_model.activated', 'ai_model.disabled']);
  });

  it('refuses a wrong checksum (FAILED, never active), an unknown model, a wrong version and a school without a compatible robot', async () => {
    const w = await school(); const a = await admin(w.org.id);
    const m = await reg(a, w.org.id);
    expect(await svc.validate(a, w.org.id, m.id, { artifactSha256: 'a'.repeat(64) })).toMatchObject({ status: 'FAILED' });
    await expect(svc.activate(a, w.org.id, m.id)).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_READY' }) });
    await expect(reg(a, w.org.id, 'final-40k', 'arbitrary-url')).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_SUPPORTED' }) });
    await expect(reg(a, w.org.id, 'v9')).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_VERSION_MISMATCH' }) });
    const bare = await school(false); const b = await admin(bare.org.id);
    await expect(reg(b, bare.org.id)).rejects.toMatchObject({ response: expect.objectContaining({ message: 'NO_COMPATIBLE_ROBOT' }) });
  });

  it('handles a duplicate registration consistently and refuses a database-level active-without-READY row', async () => {
    const w = await school(); const a = await admin(w.org.id);
    const m = await reg(a, w.org.id);
    await expect(reg(a, w.org.id)).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_ALREADY_REGISTERED' }) });
    await expect(db.$executeRaw`UPDATE public.school_ai_models SET active=true WHERE id=${m.id}::uuid`).rejects.toBeTruthy();
  });

  it('keeps schools apart; instructors, students, unauthenticated-equivalents and inactive accounts cannot manage', async () => {
    const x = await school(); const y = await school();
    const ax = await admin(x.org.id); const ay = await admin(y.org.id);
    const m = await reg(ax, x.org.id);
    for (const call of [
      () => svc.register(ay, x.org.id, { catalogKey: 'evo1-so101', version: 'final-40k' }),
      () => svc.validate(ay, x.org.id, m.id, { artifactSha256: PIN }),
      () => svc.activate(ay, x.org.id, m.id),
      () => svc.disable(ay, x.org.id, m.id, {}),
      () => svc.list(ay, x.org.id),
      () => svc.validate(ay, y.org.id, m.id, { artifactSha256: PIN }),       // right school, other school's model id
    ]) await expect(call()).rejects.toBeInstanceOf(NotFoundException);
    const instructor = await member(x.org.id, 'instructor', ['education.ai_model.view']);
    const student = await member(x.org.id, 'student', []);
    for (const u of [instructor, student]) {
      await expect(svc.register(u, x.org.id, { catalogKey: 'evo1-so101', version: 'final-40k' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.activate(u, x.org.id, m.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.disable(u, x.org.id, m.id, {})).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(svc.list(student, x.org.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.register(await admin(x.org.id, 'inactive'), x.org.id, { catalogKey: 'evo1-so101', version: 'final-40k' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('shows an instructor only the active models of their own school, without the checksum pin; the system administrator can read any school', async () => {
    const w = await school(); const a = await admin(w.org.id);
    const m = await reg(a, w.org.id);
    const instructor = await member(w.org.id, 'instructor', ['education.ai_model.view']);
    expect(await svc.list(instructor, w.org.id)).toEqual([]);
    await svc.validate(a, w.org.id, m.id, { artifactSha256: PIN }); await svc.activate(a, w.org.id, m.id);
    const seen = await svc.list(instructor, w.org.id);
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain(PIN);
    await expect(svc.assertUsable(instructor, w.org.id, m.id)).resolves.toBeTruthy();
    const other = await school(); const instructorElsewhere = await member(other.org.id, 'instructor', ['education.ai_model.view']);
    await expect(svc.assertUsable(instructorElsewhere, w.org.id, m.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await svc.list(await createSystemAdmin(db), w.org.id)).toHaveLength(1);
    expect(JSON.stringify(svc.catalog(a))).not.toContain(PIN);
  });

  it('answers a prompt for an active model with UNAVAILABLE (no action), and refuses a disabled model, a student and an empty prompt', async () => {
    const w = await school(); const a = await admin(w.org.id);
    const m = await reg(a, w.org.id);
    const instructor = await member(w.org.id, 'instructor', ['education.ai_model.view']);
    await expect(svc.propose(instructor, w.org.id, m.id, { prompt: 'pick up the cube' })).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_ACTIVE' }) });
    await svc.validate(a, w.org.id, m.id, { artifactSha256: PIN }); await svc.activate(a, w.org.id, m.id);
    await expect(svc.propose(instructor, w.org.id, m.id, { prompt: 'pick up the cube' })).resolves.toMatchObject({ state: 'UNAVAILABLE', actionDecoding: 'BLOCKED', proposal: null });
    await expect(svc.propose(instructor, w.org.id, m.id, { prompt: '  ' })).rejects.toMatchObject({ response: expect.objectContaining({ message: 'PROMPT_REQUIRED' }) });
    await expect(svc.propose(await member(w.org.id, 'student', []), w.org.id, m.id, { prompt: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    await svc.disable(a, w.org.id, m.id, {});
    await expect(svc.propose(instructor, w.org.id, m.id, { prompt: 'pick up the cube' })).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_NOT_ACTIVE' }) });
  });

  it('registers a catalogue ACT model and a Hugging Face model, keeps the registry metadata through validation, and syncs ONLY active READY models of the own school', async () => {
    const w = await school(); const a = await admin(w.org.id);
    const act = findCatalogModel('act-so101-lichtphyz')!;
    const m = await svc.register(a, w.org.id, { catalogKey: act.key, version: act.version });
    const sha = 'c'.repeat(40), ckpt = 'd'.repeat(64);
    svc.fetchHf = (async (url: string) => {
      const info = url.includes('/api/models/');
      const body = info ? { sha, cardData: { license: 'mit' }, siblings: [{ rfilename: 'config.json' }, { rfilename: 'model.safetensors', lfs: { sha256: ckpt, size: 1000 } }] }
        : { type: 'act', input_features: { 'observation.state': { shape: [6] }, 'observation.images.front': { shape: [3, 4, 4] } }, output_features: { action: { shape: [6] } } };
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
    }) as never;
    const hf = await svc.registerFromHuggingFace(a, w.org.id, { name: 'My ACT', type: 'act', huggingFaceId: 'team/my-act' });
    await expect(svc.registerFromHuggingFace(a, w.org.id, { name: 'My ACT', type: 'act', huggingFaceId: 'team/my-act' })).rejects.toMatchObject({ response: expect.objectContaining({ message: 'MODEL_ALREADY_REGISTERED' }) });
    const instructor = await member(w.org.id, 'instructor', ['education.ai_model.view']);
    expect((await svc.sync(instructor, w.org.id)).models).toEqual([]);           // registered but not READY/active
    await svc.validate(a, w.org.id, m.id, { artifactSha256: act.checksumSha256 }); await svc.activate(a, w.org.id, m.id);
    await svc.validate(a, w.org.id, hf.id, { artifactSha256: ckpt }); await svc.activate(a, w.org.id, hf.id);
    const synced = await svc.sync(instructor, w.org.id);
    expect(synced.models.map((x) => x.catalogKey).sort()).toEqual(['act-so101-lichtphyz', 'hf:team/my-act']);
    const mine = synced.models.find((x) => x.catalogKey === 'hf:team/my-act')!;
    expect(mine).toMatchObject({ checksumSha256: ckpt, physicalAcceptance: 'NOT_ACCEPTED' });
    expect(mine.registry).toMatchObject({ revision: sha, origin: 'huggingface', cameras: ['front'] });
    const other = await school(); const elsewhere = await member(other.org.id, 'instructor', ['education.ai_model.view']);
    await expect(svc.sync(elsewhere, w.org.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await svc.sync(await member(other.org.id, 'instructor', ['education.ai_model.view']), other.org.id)).models).toEqual([]);
    await svc.disable(a, w.org.id, hf.id, {});
    expect((await svc.sync(instructor, w.org.id)).models.map((x) => x.catalogKey)).toEqual(['act-so101-lichtphyz']);
  });
});
