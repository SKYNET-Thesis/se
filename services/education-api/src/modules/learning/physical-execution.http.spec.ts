import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { PhysicalExecutionController } from "./physical-execution.controller";
import { PhysicalExecutionService } from "./physical-execution.service";

/** PR-S1 over HTTP: the real controller + the real service, with a database/runtime that fails the test if touched. */
describe("Student physical execution endpoints (HTTP)", () => {
  const FLAG = "VISTA_LEGACY_STUDENT_PHYSICAL_ENABLED";
  const attempt = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const experiment = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const student = { vistaUserId: "student-1", status: "active", memberships: [{ status: "active", roleCode: "student", permissions: ["learning.experiment.execute"], organizationId: "org" }] };
  const touched = jest.fn(() => { throw new Error("touched the database or the runtime"); });
  const saved = process.env[FLAG];
  let app: INestApplication;

  beforeAll(async () => {
    delete process.env[FLAG];
    const prisma = { $queryRaw: touched, $executeRaw: touched, $transaction: touched };
    const runtime = new Proxy({}, { get: () => touched });
    const moduleRef = await Test.createTestingModule({
      controllers: [PhysicalExecutionController],
      providers: [{ provide: PhysicalExecutionService, useValue: new PhysicalExecutionService(prisma as never, runtime as never) }],
    }).overrideGuard(SupabaseAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = student; return true; } }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  });
  afterAll(async () => { await app.close(); if (saved === undefined) delete process.env[FLAG]; else process.env[FLAG] = saved; });

  it("POST me/attempts/:id/physical-executions (prepare) -> 403 STUDENT_PHYSICAL_EXECUTION_DISABLED", async () => {
    const res = await request(app.getHttpServer()).post(`/me/attempts/${attempt}/physical-executions`).expect(403);
    expect(res.body).toMatchObject({ code: "STUDENT_PHYSICAL_EXECUTION_DISABLED" });
    expect(res.body.message).toMatch(/instructor/i);
  });

  it("POST me/attempts/:id/physical-executions/start -> 403, even with safetyConfirmed from the browser", async () => {
    const res = await request(app.getHttpServer()).post(`/me/attempts/${attempt}/physical-executions/start`).send({ safetyConfirmed: true }).expect(403);
    expect(res.body).toMatchObject({ code: "STUDENT_PHYSICAL_EXECUTION_DISABLED" });
  });

  it("neither call reached the database or the robot runtime", () => { expect(touched).not.toHaveBeenCalled(); });
});
