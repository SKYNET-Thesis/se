import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type KeyLike } from 'jose';
import request from 'supertest';
import { PrismaService } from '../../common/database/prisma.service';
import { SupabaseAuthGuard } from '../identity/auth/supabase-auth.guard';
import { CourseExportController } from './course-export.controller';
import { CourseExportService } from './course-export.service';
import { createDb, describeDb, type Db } from './db-test-support';
import { validateCoursePackage } from './course-package';
import { LearningScopeService } from './learning-scope.service';

/**
 * Real HTTP + real PostgreSQL checks for PR-W7: GET /admin/courses/:id/export through the REAL SupabaseAuthGuard (signature, issuer, audience, expiry, account lookup,
 * role/permission resolution from the database) and the real service. Only the identity PROVIDER is local: a throwaway JWKS server on loopback serves a key generated
 * here, so no Supabase project, no real secret and no real account is involved. Runs only against the disposable loopback database; SKIPS everywhere else.
 */
describeDb('real HTTP + PostgreSQL course export (W7)', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const ISSUER = 'http://127.0.0.1/w7-test-issuer/auth/v1';
  let app: INestApplication; let jwks: Server; let privateKey: KeyLike; let strangerKey: KeyLike;
  const subs: Record<string, string> = {};
  const ids = {} as { orgA: string; orgB: string; courseA: string; courseGlobal: string; suffix: string };

  const token = (sub: string, opts: { key?: KeyLike; iss?: string; aud?: string; exp?: string } = {}) =>
    new SignJWT({ role: 'authenticated', email: `${sub.slice(0, 8)}@example.invalid` }).setProtectedHeader({ alg: 'RS256', kid: 'w7-key' }).setSubject(sub).setIssuer(opts.iss ?? ISSUER).setAudience(opts.aud ?? 'authenticated')
      .setIssuedAt().setExpirationTime(opts.exp ?? '10m').sign(opts.key ?? privateKey);
  const get = (path: string, bearer?: string) => { const r = request(app.getHttpServer()).get(`/api/v1${path}`); return bearer ? r.set('Authorization', `Bearer ${bearer}`) : r; };

  beforeAll(async () => {
    await db.$connect();
    const pair = await generateKeyPair('RS256'); privateKey = pair.privateKey; strangerKey = (await generateKeyPair('RS256')).privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'w7-key', alg: 'RS256', use: 'sig' };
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

    const courseA = await db.learning_courses.create({ data: { title: `Secret Course HTTP ${suffix}`, organization_id: orgA.id, status: 'draft' } });
    await db.learning_lessons.create({ data: { course_id: courseA.id, title: `Module HTTP ${suffix}`, ordinal: 1, content: { summary: 'x' } } });
    const global = await db.learning_courses.create({ data: { title: `Global HTTP ${suffix}`, status: 'draft' } });
    ids.courseA = courseA.id; ids.courseGlobal = global.id;

    const module = await Test.createTestingModule({ controllers: [CourseExportController], providers: [CourseExportService, LearningScopeService, SupabaseAuthGuard, { provide: PrismaService, useValue: db }, { provide: ConfigService, useValue: config }] }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api/v1'); await app.init();
  });
  afterAll(async () => { await app?.close(); await new Promise((r) => jwks?.close(r)); await db.$disconnect(); });

  it('exports to an authenticated course author: 200, JSON, attachment file name, no-store, a valid package', async () => {
    const res = await get(`/admin/courses/${ids.courseA}/export`, await token(subs.authorA!)).expect(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="vista-course-secret-course-http-[0-9a-f]{8}-\d{8}\.json"$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ format: 'vista-course-package', formatVersion: '1.0', schemaVersion: 1, course: { title: `Secret Course HTTP ${ids.suffix}` }, modules: [{ title: `Module HTTP ${ids.suffix}` }] });
    expect(validateCoursePackage(res.body)).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain(ids.courseA);
  });

  it('rejects a request without a valid identity: 401 for no token, a forged signature, an expired token, the wrong issuer or audience; 403 for an unknown or disabled account', async () => {
    const url = `/admin/courses/${ids.courseA}/export`;
    await get(url).expect(401);
    await get(url, 'not-a-jwt').expect(401);
    await get(url, await token(subs.authorA!, { key: strangerKey })).expect(401);
    await get(url, await token(subs.authorA!, { exp: '-1m' })).expect(401);
    await get(url, await token(subs.authorA!, { iss: 'http://evil.example/auth/v1' })).expect(401);
    await get(url, await token(subs.authorA!, { aud: 'someone-else' })).expect(401);
    await get(url, await token(subs.unlinked!)).expect(403);
    await get(url, await token(subs.disabledA!)).expect(403);
  });

  it('answers 404 (the same as a missing course, and without leaking it) to a member without author permission, another school\'s author and a malformed id gets 400', async () => {
    const missing = await get(`/admin/courses/${randomUUID()}/export`, await token(subs.authorA!)).expect(404);
    for (const who of ['assistantA', 'authorB']) {
      const res = await get(`/admin/courses/${ids.courseA}/export`, await token(subs[who]!)).expect(404);
      expect(res.body).toEqual(missing.body);
      expect(res.headers['content-disposition']).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain(`Secret Course HTTP ${ids.suffix}`);
    }
    await get('/admin/courses/not-a-uuid/export', await token(subs.authorA!)).expect(400);
  });

  it('a global course is exported by a System Administrator and refused (404) to a school author', async () => {
    await get(`/admin/courses/${ids.courseGlobal}/export`, await token(subs.authorA!)).expect(404);
    const res = await get(`/admin/courses/${ids.courseGlobal}/export`, await token(subs.sysadmin!)).expect(200);
    expect(res.body.course.title).toBe(`Global HTTP ${ids.suffix}`);
  });

  it('is a read-only GET: other verbs on the route are not served', async () => {
    const t = await token(subs.authorA!);
    for (const verb of ['post', 'put', 'patch', 'delete'] as const) await request(app.getHttpServer())[verb](`/api/v1/admin/courses/${ids.courseA}/export`).set('Authorization', `Bearer ${t}`).expect(404);
  });
});
