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
import { buildCourseTemplate } from './course-template';
import { exampleBook, setCell, workbookOf } from './course-xlsx.test-support';
import { buildCoursePackage, type CoursePackage } from './course-package';
import { CourseExportService } from './course-export.service';
import { createDb, describeDb, type Db } from './db-test-support';
import { validateCoursePackage } from './course-package';
import { LearningScopeService } from './learning-scope.service';

/**
 * Real HTTP + real PostgreSQL checks for PR-COURSE-T1: GET /admin/courses/import/template and multipart POST /admin/courses/import/xlsx, then the unchanged W8 /preview and /import through the REAL SupabaseAuthGuard (signature, issuer, audience, expiry, account lookup,
 * role/permission resolution from the database) and the real service. Only the identity PROVIDER is local: a throwaway JWKS server on loopback serves a key generated
 * here, so no Supabase project, no real secret and no real account is involved. Runs only against the disposable loopback database; SKIPS everywhere else.
 */
describeDb('real HTTP + PostgreSQL course template import (COURSE-T1)', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const ISSUER = 'http://127.0.0.1/t1-test-issuer/auth/v1';
  let app: INestApplication; let jwks: Server; let privateKey: KeyLike; let strangerKey: KeyLike;
  const subs: Record<string, string> = {};
  const ids = {} as { orgA: string; orgB: string; suffix: string }; let pkg: CoursePackage;

  const token = (sub: string, opts: { key?: KeyLike; iss?: string; aud?: string; exp?: string } = {}) =>
    new SignJWT({ role: 'authenticated', email: `${sub.slice(0, 8)}@example.invalid` }).setProtectedHeader({ alg: 'RS256', kid: 't1-key' }).setSubject(sub).setIssuer(opts.iss ?? ISSUER).setAudience(opts.aud ?? 'authenticated')
      .setIssuedAt().setExpirationTime(opts.exp ?? '10m').sign(opts.key ?? privateKey);
  const post = (path: string, body: unknown, bearer?: string) => { const r = request(app.getHttpServer()).post(`/api/v1${path}`).send(body as object); return bearer ? r.set('Authorization', `Bearer ${bearer}`) : r; };

  beforeAll(async () => {
    await db.$connect();
    const pair = await generateKeyPair('RS256'); privateKey = pair.privateKey; strangerKey = (await generateKeyPair('RS256')).privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 't1-key', alg: 'RS256', use: 'sig' };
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

  const xlsx = (file: Buffer | null, name = 'course.xlsx', bearer?: string, fields: Record<string, string> = {}, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') => {
    let r = request(app.getHttpServer()).post('/api/v1/admin/courses/import/xlsx'); if (bearer) r = r.set('Authorization', `Bearer ${bearer}`);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return file ? r.attach('file', file, { filename: name, contentType: type }) : r;
  };
  const uniqueBook = (title: string) => { const b = exampleBook(); setCell(b, 'Course', 2, 'Title', title); return b; };

  it('serves the template to a course author: an .xlsx download with the documented filename', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/admin/courses/import/template').set('Authorization', `Bearer ${await token(subs.authorA!)}`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(res.headers['content-disposition']).toContain('vista-course-template-v1.xlsx'); expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect(res.body.equals(buildCourseTemplate())).toBe(true);
  });

  it('rejects a request without a valid identity (401) and a non-author (403) on template and upload, reading no file', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/courses/import/template').expect(401);
    await request(app.getHttpServer()).get('/api/v1/admin/courses/import/template').set('Authorization', `Bearer ${await token(subs.assistantA!)}`).expect(403);
    await xlsx(workbookOf(exampleBook())).expect(401);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', 'not-a-jwt').expect(401);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', await token(subs.authorA!, { key: strangerKey })).expect(401);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', await token(subs.assistantA!)).expect(403);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', await token(subs.disabledA!)).expect(403);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', await token(subs.unlinked!)).expect(403);
    await xlsx(Buffer.from('garbage'), 'c.xlsx', await token(subs.assistantA!)).expect(403);   // forbidden, not "invalid file"
  });

  it('refuses another school (cross-tenant) and a malformed organisation id', async () => {
    const t = await token(subs.authorA!);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', t, { organizationId: ids.orgB }).expect(403);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', await token(subs.authorB!), { organizationId: ids.orgA }).expect(403);
    await xlsx(workbookOf(exampleBook()), 'c.xlsx', t, { organizationId: 'nope' }).expect(400);
  });

  it('answers 400 for no file, the wrong type or extension; 413 for an oversized upload', async () => {
    const t = await token(subs.authorA!);
    await xlsx(null, 'x', t).expect(400);
    await xlsx(Buffer.from('a,b'), 'questions.csv', t, {}, 'text/csv').expect(400);
    await xlsx(workbookOf(exampleBook()), 'course.xlsx', t, {}, 'text/html').expect(400);
    await xlsx(Buffer.alloc(1024 * 1024 + 2048, 0x50), 'big.xlsx', t).expect(413);
  });

  it('an invalid workbook answers 200 with every problem located and no package; nothing is written', async () => {
    const before = await db.learning_courses.count(); const b = uniqueBook('Invalid'); setCell(b, 'Activities', 3, 'Type', 'hologram'); setCell(b, 'Practical', 2, 'Starter Workspace', '{bad');
    const res = await xlsx(workbookOf(b), 'c.xlsx', await token(subs.authorA!)).expect(200);
    expect(res.body).toMatchObject({ ok: false, package: null }); expect(res.body.issues.map((i: { at: string }) => i.at).sort()).toEqual(['Activities!E3', 'Practical!E2']);
    expect(await db.learning_courses.count()).toBe(before);
    const notExcel = await xlsx(Buffer.from('PK\u0003\u0004 not really'), 'c.xlsx', await token(subs.authorA!)).expect(200);
    expect(notExcel.body).toMatchObject({ ok: false, package: null });
    const shipped = await xlsx(buildCourseTemplate(), 'template.xlsx', await token(subs.authorA!)).expect(200);
    expect(shipped.body.ok).toBe(false);
  });

  it('success: upload → package → preview → import creates one DRAFT course in the caller\'s school; the same file again is 409 until confirmed', async () => {
    const t = await token(subs.authorA!); const title = `Template HTTP ${ids.suffix}`;
    const converted = await xlsx(workbookOf(uniqueBook(title)), 'c.xlsx', t).expect(200);
    expect(converted.body).toMatchObject({ ok: true, issues: [] }); const pkg2 = converted.body.package;
    const preview = await post('/admin/courses/import/preview', { package: pkg2 }, t).expect(200);
    expect(preview.body).toMatchObject({ valid: true, summary: { title, modules: 2, quizzes: 1, blocklyPracticals: 1, pythonPracticals: 1 }, contentSha256: pkg2.contentSha256 });
    expect(preview.body.warnings.map((w: { code: string }) => w.code)).toContain('MEDIA_NOT_IMPORTED');
    const done = await post('/admin/courses/import', { package: pkg2, expectedSha256: pkg2.contentSha256 }, t).expect(201);
    expect(await db.learning_courses.findUnique({ where: { id: done.body.courseId } })).toMatchObject({ status: 'draft', organization_id: ids.orgA, title });
    const again = await post('/admin/courses/import', { package: pkg2, expectedSha256: pkg2.contentSha256 }, t).expect(409); expect(again.body.code).toBe('DUPLICATE_CONTENT');
    const preview2 = await post('/admin/courses/import/preview', { package: pkg2 }, t).expect(200); expect(preview2.body.warnings.map((w: { code: string }) => w.code)).toContain('DUPLICATE_CONTENT');
    const copy = await post('/admin/courses/import', { package: pkg2, expectedSha256: pkg2.contentSha256, allowDuplicate: true }, t).expect(201); expect(copy.body.courseId).not.toBe(done.body.courseId);
  });

  it('a package edited after conversion is refused by the unchanged W8 endpoints (422), so the browser cannot skip validation', async () => {
    const t = await token(subs.authorA!); const converted = await xlsx(workbookOf(uniqueBook(`Edit ${ids.suffix}`)), 'c.xlsx', t).expect(200); const pkg2 = converted.body.package; const before = await db.learning_courses.count();
    pkg2.modules[0].assignments[0].passScore = 99;
    const res = await post('/admin/courses/import', { package: pkg2, expectedSha256: pkg2.contentSha256 }, t).expect(422); expect(res.body).toMatchObject({ code: 'COURSE_IMPORT_INVALID' });
    expect(await db.learning_courses.count()).toBe(before);
  });

  it('JSON import is unchanged: an exported package still previews and imports through the same endpoints (regression)', async () => {
    const res = await post('/admin/courses/import/preview', { package: pkg }, await token(subs.authorA!)).expect(200);
    expect(res.body).toMatchObject({ valid: true, contentSha256: pkg.contentSha256, summary: { modules: 2, questions: 2 } });
    const imp = await post('/admin/courses/import', { package: pkg, expectedSha256: pkg.contentSha256, allowDuplicate: true, title: `JSON regression ${ids.suffix}` }, await token(subs.authorA!)).expect(201);
    expect(imp.body).toMatchObject({ status: 'draft' });
  });

  it('a System Administrator converts and imports a global draft', async () => {
    const t = await token(subs.sysadmin!); const converted = await xlsx(workbookOf(uniqueBook(`Global T1 ${ids.suffix}`)), 'c.xlsx', t).expect(200); const p = converted.body.package;
    const res = await post('/admin/courses/import', { package: p, expectedSha256: p.contentSha256 }, t).expect(201);
    expect(await db.learning_courses.findUnique({ where: { id: res.body.courseId } })).toMatchObject({ status: 'draft', organization_id: null });
  });
});
