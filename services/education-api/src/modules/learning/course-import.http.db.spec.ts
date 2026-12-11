import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type KeyLike } from 'jose';
import request from 'supertest';
import { PrismaService } from '../../common/database/prisma.service';
import { SupabaseAuthGuard } from '../identity/auth/supabase-auth.guard';
import { CourseExportController } from './course-export.controller';
import { CourseImportController } from './course-import.controller';
import { CourseImportService } from './course-import.service';
import { createExportFixture } from './course-export.fixture';
import { buildCoursePackage, type CoursePackage } from './course-package';
import { CourseExportService } from './course-export.service';
import { createDb, describeDb, type Db } from './db-test-support';
import { validateCoursePackage } from './course-package';
import { LearningScopeService } from './learning-scope.service';

/**
 * Real HTTP + real PostgreSQL checks for PR-W8: POST /admin/courses/import[/preview] through the REAL SupabaseAuthGuard (signature, issuer, audience, expiry, account lookup,
 * role/permission resolution from the database) and the real service. Only the identity PROVIDER is local: a throwaway JWKS server on loopback serves a key generated
 * here, so no Supabase project, no real secret and no real account is involved. Runs only against the disposable loopback database; SKIPS everywhere else.
 */
describeDb('real HTTP + PostgreSQL course import (W8)', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const ISSUER = 'http://127.0.0.1/w8-test-issuer/auth/v1';
  let app: INestApplication; let jwks: Server; let privateKey: KeyLike; let strangerKey: KeyLike;
  const subs: Record<string, string> = {};
  const ids = {} as { orgA: string; orgB: string; suffix: string }; let pkg: CoursePackage;

  const token = (sub: string, opts: { key?: KeyLike; iss?: string; aud?: string; exp?: string } = {}) =>
    new SignJWT({ role: 'authenticated', email: `${sub.slice(0, 8)}@example.invalid` }).setProtectedHeader({ alg: 'RS256', kid: 'w8-key' }).setSubject(sub).setIssuer(opts.iss ?? ISSUER).setAudience(opts.aud ?? 'authenticated')
      .setIssuedAt().setExpirationTime(opts.exp ?? '10m').sign(opts.key ?? privateKey);
  const post = (path: string, body: unknown, bearer?: string) => { const r = request(app.getHttpServer()).post(`/api/v1${path}`).send(body as object); return bearer ? r.set('Authorization', `Bearer ${bearer}`) : r; };

  beforeAll(async () => {
    await db.$connect();
    const pair = await generateKeyPair('RS256'); privateKey = pair.privateKey; strangerKey = (await generateKeyPair('RS256')).privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'w8-key', alg: 'RS256', use: 'sig' };
    jwks = createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    const config = new ConfigService({ SUPABASE_JWT_ISSUER: ISSUER, SUPABASE_JWKS_URL: `http://127.0.0.1:${(jwks.address() as AddressInfo).port}/jwks.json` });

    const suffix = randomUUID().slice(0, 8); ids.suffix = suffix;
    const author = await db.permissions.upsert({ where: { code: 'learning.course.author' }, create: { code: 'learning.course.author' }, update: {} });
    const manage = await db.permissions.upsert({ where: { code: 'org.manage' }, create: { code: 'org.manage' }, update: {} });
    const classroom = await db.permissions.upsert({ where: { code: 'learning.classroom.manage' }, create: { code: 'learning.classroom.manage' }, update: {} });
    const roleWith = async (code: string, scope: string, permission: { id: string }) => { const r = await db.roles.create({ data: { code: `${code}-${suffix}`, name: code, scope } }); await db.role_permissions.create({ data: { role_id: r.id, permission_id: permission.id } }); return r; };
    const instructor = await roleWith('author-role', 'organization', author); const assistant = await roleWith('assistant-role', 'organization', classroom); const sysRole = await roleWith('sysadmin-role', 'system', manage);
    const orgA = await db.organizations.create({ data: { name: `it A ${suffix}`, type: 'institution', segment: 'education' } });
    const orgB = await db.organizations.create({ data: { name: `it B ${suffix}`, type: 'institution', segment: 'education' } });
    ids.orgA = orgA.id; ids.orgB = orgB.id;
    const person = async (key: string, status: string, orgId: string | null, role: { id: string } | null, system = false) => {
      const sub = randomUUID(); subs[key] = sub;
      const user = await db.users.create({ data: { full_name: key, email: `${key}-${suffix}@example.invalid`, auth_user_id: sub, signup_method: 'admin_created', status } });
      if (orgId && role) await db.memberships.create({ data: { user_id: user.id, organization_id: orgId, role_id: role.id, status: 'active' } });
      if (system && role) await db.user_system_roles.create({ data: { user_id: user.id, role_id: role.id } });
    };
    await person('authorA', 'active', orgA.id, instructor); await person('assistantA', 'active', orgA.id, assistant); await person('authorB', 'active', orgB.id, instructor);
    await person('disabledA', 'disabled', orgA.id, instructor); await person('sysadmin', 'active', null, sysRole, true); subs.unlinked = randomUUID();

    const fixture = await createExportFixture(db);
    void fixture;
    pkg = buildCoursePackage(await new CourseExportService(db as never, new LearningScopeService(db as never)).readRows(db as never, fixture.course.id));

    const module = await Test.createTestingModule({ controllers: [CourseImportController], providers: [CourseImportService, CourseExportService, LearningScopeService, SupabaseAuthGuard, { provide: PrismaService, useValue: db }, { provide: ConfigService, useValue: config }] }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api/v1'); app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); await app.init();
  });
  afterAll(async () => { await app?.close(); await new Promise((r) => jwks?.close(r)); await db.$disconnect(); });

  const body = (extra: object = {}) => ({ package: pkg, ...extra });
  const importBody = (extra: object = {}) => ({ package: pkg, expectedSha256: pkg.contentSha256, allowDuplicate: true, ...extra });

  it('previews for an authenticated course author: 200, valid, counts, nothing written', async () => {
    const before = await db.learning_courses.count();
    const res = await post('/admin/courses/import/preview', body(), await token(subs.authorA!)).expect(200);
    expect(res.body).toMatchObject({ valid: true, problems: [], contentSha256: pkg.contentSha256, summary: { modules: 2, questions: 2 } });
    expect(await db.learning_courses.count()).toBe(before);
  });

  it('imports as a new draft course owned by the caller\'s school: 201, new id, draft', async () => {
    const res = await post('/admin/courses/import', importBody({ title: `Imported HTTP ${ids.suffix}` }), await token(subs.authorA!)).expect(201);
    expect(res.body).toMatchObject({ status: 'draft', title: `Imported HTTP ${ids.suffix}` });
    const row = await db.learning_courses.findUnique({ where: { id: res.body.courseId } });
    expect(row).toMatchObject({ status: 'draft', organization_id: ids.orgA });
  });

  it('rejects a request without a valid identity: 401 (none, forged, expired, wrong issuer/audience); 403 unknown or disabled account', async () => {
    const url = '/admin/courses/import';
    for (const path of [url, `${url}/preview`]) {
      await post(path, importBody()).expect(401);
      await post(path, importBody(), 'not-a-jwt').expect(401);
      await post(path, importBody(), await token(subs.authorA!, { key: strangerKey })).expect(401);
      await post(path, importBody(), await token(subs.authorA!, { exp: '-1m' })).expect(401);
      await post(path, importBody(), await token(subs.authorA!, { iss: 'http://evil.example/auth/v1' })).expect(401);
      await post(path, importBody(), await token(subs.authorA!, { aud: 'someone-else' })).expect(401);
      await post(path, importBody(), await token(subs.unlinked!)).expect(403);
      await post(path, importBody(), await token(subs.disabledA!)).expect(403);
    }
  });

  it('refuses members without author permission and other schools: 403, and no course is created', async () => {
    const before = await db.learning_courses.count();
    await post('/admin/courses/import', importBody(), await token(subs.assistantA!)).expect(403);
    await post('/admin/courses/import', importBody({ organizationId: ids.orgB }), await token(subs.authorA!)).expect(403);
    await post('/admin/courses/import/preview', body({ organizationId: ids.orgB }), await token(subs.authorA!)).expect(403);
    expect(await db.learning_courses.count()).toBe(before);
  });

  it('validates the request body: 400 for a missing package, a bad checksum field or a bad organisation id', async () => {
    const t = await token(subs.authorA!);
    await post('/admin/courses/import/preview', {}, t).expect(400);
    await post('/admin/courses/import', { package: pkg }, t).expect(400);
    await post('/admin/courses/import', importBody({ expectedSha256: 'zz' }), t).expect(400);
    await post('/admin/courses/import/preview', body({ organizationId: 'nope' }), t).expect(400);
  });

  it('answers 422 with problems for an unsupported or tampered package and writes nothing', async () => {
    const before = await db.learning_courses.count(); const t = await token(subs.authorA!);
    const tampered = JSON.parse(JSON.stringify(pkg)); tampered.course.description = 'changed';
    const unsupported = JSON.parse(JSON.stringify(pkg)); unsupported.formatVersion = '9.0';
    for (const bad of [tampered, unsupported]) {
      const res = await post('/admin/courses/import', { package: bad, expectedSha256: pkg.contentSha256, allowDuplicate: true }, t).expect(422);
      expect(res.body).toMatchObject({ code: 'COURSE_IMPORT_INVALID' }); expect(res.body.problems.length).toBeGreaterThan(0);
      const prev = await post('/admin/courses/import/preview', { package: bad }, t).expect(200);
      expect(prev.body).toMatchObject({ valid: false, summary: null });
    }
    expect(await db.learning_courses.count()).toBe(before);
  });

  it('a changed package after preview is 409 PACKAGE_CHANGED; a System Administrator imports a global draft', async () => {
    await post('/admin/courses/import', importBody({ expectedSha256: 'f'.repeat(64) }), await token(subs.authorA!)).expect(409).then((r) => expect(r.body.code).toBe('PACKAGE_CHANGED'));
    const res = await post('/admin/courses/import', importBody({ title: `Global import ${ids.suffix}` }), await token(subs.sysadmin!)).expect(201);
    expect(await db.learning_courses.findUnique({ where: { id: res.body.courseId } })).toMatchObject({ status: 'draft', organization_id: null });
  });
});
