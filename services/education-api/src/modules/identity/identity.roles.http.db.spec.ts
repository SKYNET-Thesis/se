import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type KeyLike } from 'jose';
import request from 'supertest';
import { PrismaService } from '../../common/database/prisma.service';
import { CourseExportController } from '../learning/course-export.controller';
import { CourseExportService } from '../learning/course-export.service';
import { createDb, describeDb, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { SupabaseAuthGuard } from './auth/supabase-auth.guard';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';

/**
 * GET /me/roles is what the web uses to decide what to offer. Real guard + real PostgreSQL: the permissions it reports
 * must be exactly the ones the server enforces, per membership. Only the identity provider is local (throwaway JWKS).
 */
describeDb('real HTTP + PostgreSQL /me/roles permissions', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const ISSUER = 'http://127.0.0.1/roles-test-issuer/auth/v1';
  let app: INestApplication; let jwks: Server; let privateKey: KeyLike;
  const sub = randomUUID();
  const ids = {} as { orgA: string; orgB: string; orgSuspended: string; courseA: string; courseB: string };

  const token = () => new SignJWT({ role: 'authenticated', email: 'roles@example.invalid' }).setProtectedHeader({ alg: 'RS256', kid: 'roles-key' })
    .setSubject(sub).setIssuer(ISSUER).setAudience('authenticated').setIssuedAt().setExpirationTime('10m').sign(privateKey);
  const get = async (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${await token()}`);

  beforeAll(async () => {
    await db.$connect();
    const pair = await generateKeyPair('RS256'); privateKey = pair.privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'roles-key', alg: 'RS256', use: 'sig' };
    jwks = createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    const config = new ConfigService({ SUPABASE_JWT_ISSUER: ISSUER, SUPABASE_JWKS_URL: `http://127.0.0.1:${(jwks.address() as AddressInfo).port}/jwks.json` });

    const suffix = randomUUID().slice(0, 8);
    const roleWith = async (code: string, permission: string) => {
      const p = await db.permissions.upsert({ where: { code: permission }, create: { code: permission }, update: {} });
      const r = await db.roles.create({ data: { code: `${code}-${suffix}`, name: code, scope: 'organization' } });
      await db.role_permissions.create({ data: { role_id: r.id, permission_id: p.id } });
      return r;
    };
    const author = await roleWith('roles-author', 'learning.course.author');
    const assistant = await roleWith('roles-assistant', 'learning.classroom.manage');
    const user = await db.users.create({ data: { full_name: 'Two schools', email: `roles-${suffix}@example.invalid`, auth_user_id: sub, signup_method: 'admin_created', status: 'active' } });
    const school = async (name: string, role: { id: string }, status: string) => {
      const org = await db.organizations.create({ data: { name: `it ${name} ${suffix}`, type: 'institution', segment: 'education' } });
      await db.memberships.create({ data: { user_id: user.id, organization_id: org.id, role_id: role.id, status } });
      return org.id;
    };
    ids.orgA = await school('roles A', author, 'active');
    ids.orgB = await school('roles B', assistant, 'active');
    ids.orgSuspended = await school('roles C', author, 'suspended');
    const course = async (orgId: string) => (await db.learning_courses.create({ data: { title: `roles ${orgId}`, status: 'draft', organization_id: orgId } })).id;
    ids.courseA = await course(ids.orgA); ids.courseB = await course(ids.orgB);

    const module = await Test.createTestingModule({
      controllers: [IdentityController, CourseExportController],
      providers: [IdentityService, CourseExportService, LearningScopeService, SupabaseAuthGuard, { provide: PrismaService, useValue: db }, { provide: ConfigService, useValue: config }],
    }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api/v1'); await app.init();
  });
  afterAll(async () => { await app?.close(); await new Promise((r) => jwks?.close(r)); await db.$disconnect(); });

  it('reports each membership with its own permissions; a suspended one grants nothing', async () => {
    const res = await get('/me/roles');
    expect(res.status).toBe(200);
    const of = (orgId: string) => res.body.memberships.find((m: { organizationId: string }) => m.organizationId === orgId).permissionCodes;
    expect(of(ids.orgA)).toEqual(['learning.course.author']);
    expect(of(ids.orgB)).toEqual(['learning.classroom.manage']);
    expect(of(ids.orgSuspended)).toEqual([]);
  });

  it('agrees with what the server enforces: authoring in school A does not open a course of school B', async () => {
    expect((await get(`/admin/courses/${ids.courseA}/export`)).status).not.toBe(404);
    expect((await get(`/admin/courses/${ids.courseB}/export`)).status).toBe(404);
  });
});
