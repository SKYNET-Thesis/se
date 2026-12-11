import { INestApplication, NotFoundException, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { AssessmentController } from "./assessment.controller";
import { AssessmentService } from "./assessment.service";

/** P2-1: GET submissions/:submissionId takes a UUID. A malformed id is a client error (400) before any query; a well-formed unknown id keeps today's 404 from the service. */
describe("AssessmentController GET submissions/:submissionId", () => {
  const user = { vistaUserId: "4a8c9793-67ec-4c70-9348-9a7e8924823f", memberships: [] };
  const id = "b4827187-d2dc-411f-b29f-24dc26795f48";
  const assessments = { instructorSubmission: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [AssessmentController], providers: [{ provide: AssessmentService, useValue: assessments }] })
      .overrideGuard(SupabaseAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = user; return true; } }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  });
  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.resetAllMocks());

  it("answers 400 for a malformed id and never reaches the service (so the database is never asked)", async () => {
    for (const bad of ["not-a-uuid", "123", "b4827187-d2dc-411f-b29f", "';select 1;--"]) {
      await request(app.getHttpServer()).get(`/submissions/${encodeURIComponent(bad)}`).expect(400);
    }
    expect(assessments.instructorSubmission).not.toHaveBeenCalled();
  });

  it("passes a valid id to the service unchanged for the authenticated user", async () => {
    assessments.instructorSubmission.mockResolvedValue({ id });
    const res = await request(app.getHttpServer()).get(`/submissions/${id}`).expect(200);
    expect(res.body).toEqual({ id });
    expect(assessments.instructorSubmission).toHaveBeenCalledWith(user, id);
  });

  it("keeps the existing non-disclosure answer for a valid id that does not exist or is out of scope (404 from the service)", async () => {
    assessments.instructorSubmission.mockRejectedValue(new NotFoundException({ code: "SUBMISSION_NOT_FOUND", message: "Submission was not found." }));
    const res = await request(app.getHttpServer()).get(`/submissions/${id}`).expect(404);
    expect(res.body.code).toBe("SUBMISSION_NOT_FOUND");
  });
});
