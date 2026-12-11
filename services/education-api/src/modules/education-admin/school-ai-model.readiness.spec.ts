import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { SchoolAiModelService } from './school-ai-model.service';

/** Release scope AB readiness: before the database release the registry answers 503 AI_MODELS_NOT_AVAILABLE (never a raw SQL 500) and touches no AB object. */
const ORG = '11111111-1111-4111-8111-111111111111';
const admin = { authUserId: 'a', vistaUserId: 'u', email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
  memberships: [{ id: 'm', organizationId: ORG, roleCode: 'school_admin', status: 'active', permissions: ['education.ai_model.manage', 'education.ai_model.view'] }] } as never;
const stranger = { ...(admin as object), memberships: [] } as never;

function service(ready: boolean | Error) {
  const queryRaw = jest.fn(async () => { if (ready instanceof Error) throw ready; return [{ ready }]; });
  const queryRawUnsafe = jest.fn(async () => []);
  const prisma = { $queryRaw: queryRaw, $queryRawUnsafe: queryRawUnsafe, $executeRaw: jest.fn() };
  return { svc: new SchoolAiModelService(prisma as never), queryRaw, queryRawUnsafe };
}
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof ServiceUnavailableException ? (e.getResponse() as { code: string }).code : (e as Error).constructor.name; } };

describe('School AI models: schema readiness (scope AB)', () => {
  it('answers 503 AI_MODELS_NOT_AVAILABLE for every registry operation while the table or permissions are missing, without querying the registry', async () => {
    const { svc, queryRawUnsafe } = service(false);
    expect(await code(svc.list(admin, ORG))).toBe('AI_MODELS_NOT_AVAILABLE');
    expect(await code(svc.register(admin, ORG, { catalogKey: 'evo1-so101', version: 'final-40k' }))).toBe('AI_MODELS_NOT_AVAILABLE');
    expect(await code(svc.validate(admin, ORG, ORG, { artifactSha256: 'a'.repeat(64) } as never))).toBe('AI_MODELS_NOT_AVAILABLE');
    expect(await code(svc.activate(admin, ORG, ORG))).toBe('AI_MODELS_NOT_AVAILABLE');
    expect(await code(svc.disable(admin, ORG, ORG, {} as never))).toBe('AI_MODELS_NOT_AVAILABLE');
    expect(await code(svc.propose(admin, ORG, ORG, { prompt: 'x' }))).toBe('AI_MODELS_NOT_AVAILABLE');
    expect(queryRawUnsafe).not.toHaveBeenCalled();
  });

  it('treats a failing readiness query as not ready (fail closed) and reports it through the capability', async () => {
    const { svc } = service(new Error('connection lost'));
    expect(await svc.capability(admin)).toEqual({ available: false });
    expect(await code(svc.list(admin, ORG))).toBe('AI_MODELS_NOT_AVAILABLE');
  });

  it('reports available once ready, and does not reveal the state of the feature to a user outside the school (404 first)', async () => {
    const ready = service(true);
    expect(await ready.svc.capability(admin)).toEqual({ available: true });
    expect(await ready.svc.list(admin, ORG)).toEqual([]);
    const missing = service(false);
    expect(await code(missing.svc.activate(stranger, ORG, ORG))).toBe(NotFoundException.name);
  });

  it('re-checks a negative answer every time (a release applied while the API runs is picked up at once)', async () => {
    const { svc, queryRaw } = service(false);
    await svc.capability(admin); await svc.capability(admin);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });
});
