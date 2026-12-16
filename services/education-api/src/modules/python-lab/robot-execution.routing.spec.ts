import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { DeviceAuthGuard } from "../devices/device-auth.guard";
import { RobotExecutionController, RobotExecutionDeviceController } from "./robot-execution.controller";
import { OperatorTokenGuard } from "./operator-token.guard";
import { RobotExecutionService } from "./robot-execution.service";

/**
 * PR-S1 regression: the official route to the real robot is untouched. Instructor approval (submission -> python_robot_executions) and the Operator/Edge pull
 * (devices/me/robot-executions) are still routed to their services with the authenticated identity; the lock of the Student path does not sit on them.
 */
describe("Instructor approval and Operator pull still route (HTTP)", () => {
  const submission = "cc20258a-13c8-4f52-a09a-8be2eae83d83";
  const robot = "a3ae8946-a10e-4296-a425-ce47fa509e96";
  const execution = "7058bc9a-f3f0-417a-bdb1-98bf51ec6960";
  const instructor = { vistaUserId: "teacher-1", memberships: [] };
  const device = { id: "2dada88f-f2ae-4ae5-88bf-2ef2b2d26d0e", organizationId: "org" };
  const svc = { approve: jest.fn(), forSubmission: jest.fn(), stop: jest.fn(), pending: jest.fn(), queue: jest.fn(), reject: jest.fn(), claim: jest.fn(), heartbeat: jest.fn(), result: jest.fn(), capabilities: jest.fn(), mine: jest.fn(), eligibility: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [RobotExecutionController, RobotExecutionDeviceController], providers: [{ provide: RobotExecutionService, useValue: svc }] })
      .overrideGuard(SupabaseAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = instructor; return true; } })
      .overrideGuard(OperatorTokenGuard).useValue({ canActivate: () => true })
      .overrideGuard(DeviceAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().device = device; return true; } }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  });
  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.clearAllMocks());

  it("the Instructor approves a submitted plan for a robot", async () => {
    svc.approve.mockResolvedValue({ id: execution, state: "APPROVED" });
    await request(app.getHttpServer()).post(`/submissions/${submission}/robot-executions`).send({ robotId: robot }).expect(201);
    expect(svc.approve).toHaveBeenCalledWith(instructor, submission, { robotId: robot });
  });

  it("the Instructor asks whether a submission may go to a robot (read only, authenticated identity)", async () => {
    svc.eligibility.mockResolvedValue({ eligible: false, problems: [{ code: "SIMULATION_NOT_MUJOCO" }] });
    const res = await request(app.getHttpServer()).get(`/submissions/${submission}/robot-executions/eligibility`).expect(200);
    expect(res.body.eligible).toBe(false);
    expect(svc.eligibility).toHaveBeenCalledWith(instructor, submission);
    expect(svc.approve).not.toHaveBeenCalled();
  });

  it("the Operator's Edge reads the approved programs of its own device and reports back", async () => {
    svc.queue.mockResolvedValue({ executions: [], nextCursor: null, total: 0 }); svc.claim.mockResolvedValue({ id: execution }); svc.result.mockResolvedValue({ ok: true });
    await request(app.getHttpServer()).get("/devices/me/robot-executions").expect(200);
    expect(svc.queue).toHaveBeenCalledWith(device, expect.objectContaining({}));
    await request(app.getHttpServer()).post(`/devices/me/robot-executions/${execution}/claim`).expect(200);
    expect(svc.claim).toHaveBeenCalledWith(device, execution);
    await request(app.getHttpServer()).post(`/devices/me/robot-executions/${execution}/result`).send({ state: "COMPLETED", engine: "so101", physical: false }).expect(200);
    expect(svc.result).toHaveBeenCalled();
  });

  it("STOP of an approved execution is still reachable", async () => {
    svc.stop.mockResolvedValue({ id: execution, state: "STOPPED" });
    await request(app.getHttpServer()).post(`/robot-executions/${execution}/stop`).expect(200);
    expect(svc.stop).toHaveBeenCalledWith(instructor, execution);
  });
});
