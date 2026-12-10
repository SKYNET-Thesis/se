import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { PythonLabController } from "./python-lab.controller";
import { PythonLabService } from "./python-lab.service";
import { PythonLabSubmissionService } from "./python-lab-submission.service";

/** HTTP-level routing: `me/python-jobs/simulation-status` must not be swallowed by `me/python-jobs/:jobId` (ParseUUIDPipe). */
describe("PythonLabController routing", () => {
  const org = "a9d73992-6240-45c7-8bf7-14600a8d6637";
  const jobId = "b4827187-d2dc-411f-b29f-24dc26795f48";
  const user = { vistaUserId: "4a8c9793-67ec-4c70-9348-9a7e8924823f", memberships: [] };
  const jobs = { simulationStatus: jest.fn(), getMine: jest.fn(), create: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PythonLabController],
      providers: [{ provide: PythonLabService, useValue: jobs }, { provide: PythonLabSubmissionService, useValue: {} }],
    }).overrideGuard(SupabaseAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = user; return true; } }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  });
  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.clearAllMocks());

  it("serves GET me/python-jobs/simulation-status for the authenticated user and the requested organization", async () => {
    jobs.simulationStatus.mockResolvedValue({ edgeOnline: true, lastSeenAt: null, windowSeconds: 60 });
    const res = await request(app.getHttpServer()).get(`/me/python-jobs/simulation-status?organizationId=${org}`).expect(200);
    expect(res.body).toEqual({ edgeOnline: true, lastSeenAt: null, windowSeconds: 60 });
    expect(jobs.simulationStatus).toHaveBeenCalledWith(user, org);
    expect(jobs.getMine).not.toHaveBeenCalled();
  });

  it("rejects a missing or malformed organizationId before reaching the service", async () => {
    await request(app.getHttpServer()).get("/me/python-jobs/simulation-status").expect(400);
    await request(app.getHttpServer()).get("/me/python-jobs/simulation-status?organizationId=not-a-uuid").expect(400);
    expect(jobs.simulationStatus).not.toHaveBeenCalled();
  });

  it("still serves GET me/python-jobs/:jobId", async () => {
    jobs.getMine.mockResolvedValue({ id: jobId, state: "COMPLETED" });
    await request(app.getHttpServer()).get(`/me/python-jobs/${jobId}`).expect(200);
    expect(jobs.getMine).toHaveBeenCalledWith(user, jobId);
  });
});
