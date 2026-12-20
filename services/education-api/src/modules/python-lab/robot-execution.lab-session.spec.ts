import { ForbiddenException, INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DeviceAuthGuard } from "../devices/device-auth.guard";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { OperatorTokenGuard } from "./operator-token.guard";
import { RobotExecutionDeviceController } from "./robot-execution.controller";
import { RobotExecutionService } from "./robot-execution.service";

const device = { id: "d", organizationId: "org-1", name: "edge", deviceKind: "edge_runtime", robotId: "robot-1" };
const member = (patch: Record<string, unknown> = {}) => ({ memberships: [{ organizationId: "org-1", status: "active", roleCode: "instructor", permissions: ["robot.control"], ...patch }] }) as never;

describe("Lab Session view of the station: who may read it", () => {
  const prisma = { $queryRaw: jest.fn(), $executeRaw: jest.fn(), $queryRawUnsafe: jest.fn() };
  const service = new RobotExecutionService(prisma as never, {} as never);
  beforeAll(() => { process.env.ROBOT_EXECUTION_ENABLED = "true"; });
  afterAll(() => { delete process.env.ROBOT_EXECUTION_ENABLED; });
  beforeEach(() => { jest.resetAllMocks(); prisma.$queryRaw.mockResolvedValue([{ ok: true }]); });

  it.each([
    ["another school", { organizationId: "org-2" }],
    ["a student, even with robot.control", { roleCode: "student" }],
    ["no robot.control", { permissions: ["robot.manage"] }],
    ["an inactive membership", { status: "suspended" }],
  ])("refuses %s before reading anything", async (_label, patch) => {
    await expect(service.labSession(device, member(patch))).rejects.toThrow(ForbiddenException);
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it("an unbound device and a robot without an open Lab Session see nothing", async () => {
    await expect(service.labSession({ ...device, robotId: null } as never, member())).resolves.toMatchObject({ sessions: [], executions: [] });
    prisma.$queryRaw.mockResolvedValueOnce([{ ok: true }]).mockResolvedValueOnce([]);
    await expect(service.labSession(device, member())).resolves.toMatchObject({ sessions: [], executions: [] });
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});

describe("Lab Session view of the station: HTTP", () => {
  let app: INestApplication;
  const svc = { labSession: jest.fn().mockResolvedValue({ sessions: [], executions: [], truncated: false }), history: jest.fn().mockResolvedValue({ executions: [], truncated: false }) };
  let verify: jest.SpyInstance;
  beforeAll(() => { verify = jest.spyOn(SupabaseAuthGuard.prototype, "canActivate").mockImplementation(async (context) => {
    const req = context.switchToHttp().getRequest();
    if (req.headers.authorization !== "Bearer operator-jwt") return false;
    req.user = { vistaUserId: "teacher-1", memberships: [] };
    return true;
  }); });
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [RobotExecutionDeviceController], providers: [{ provide: RobotExecutionService, useValue: svc }] })
      .overrideGuard(DeviceAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().device = device; return true; } })
      .overrideGuard(OperatorTokenGuard).useValue(new OperatorTokenGuard({} as ConfigService, {} as never, new Reflector())).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => { verify.mockRestore(); await app.close(); });

  it("needs the Operator token besides the device", async () => {
    await request(app.getHttpServer()).get("/devices/me/robot-executions/lab-session").expect(401);
    expect(svc.labSession).not.toHaveBeenCalled();
  });
  it("guards the history the same way", async () => {
    await request(app.getHttpServer()).get("/devices/me/robot-executions/history").expect(401);
    expect(svc.history).not.toHaveBeenCalled();
    await request(app.getHttpServer()).get("/devices/me/robot-executions/history").set("X-Operator-Token", "operator-jwt").expect(200);
    expect(svc.history).toHaveBeenCalledWith(device, expect.objectContaining({ vistaUserId: "teacher-1" }), undefined);
  });
  it("passes the verified Operator and the authenticated device to the service", async () => {
    await request(app.getHttpServer()).get("/devices/me/robot-executions/lab-session").set("X-Operator-Token", "operator-jwt").expect(200);
    expect(svc.labSession).toHaveBeenCalledWith(device, expect.objectContaining({ vistaUserId: "teacher-1" }), undefined);   // no `sources` asked: the service defaults to ASSIGNMENT only
  });
});

describe("Execution history of the station", () => {
  const prisma = { $queryRaw: jest.fn(), $executeRaw: jest.fn(), $queryRawUnsafe: jest.fn() };
  const scope = { canManageClassroom: jest.fn() };
  const service = new RobotExecutionService(prisma as never, scope as never);
  beforeAll(() => { process.env.ROBOT_EXECUTION_ENABLED = "true"; });
  afterAll(() => { delete process.env.ROBOT_EXECUTION_ENABLED; });
  beforeEach(() => { jest.resetAllMocks(); prisma.$queryRaw.mockResolvedValueOnce([{ ok: true }]); });

  const row = (patch: Record<string, unknown>) => ({ id: "e1", classroom_id: "class-mine", state: "COMPLETED", device_id: "d", stop_requested_at: null, plan: {}, source: null, ...patch });

  it.each([["another school", { organizationId: "org-2" }], ["a student", { roleCode: "student" }], ["no robot.control", { permissions: [] }]])("refuses %s", async (_label, patch) => {
    await expect(service.history(device, member(patch))).rejects.toThrow(ForbiddenException);
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it("asks only for ended runs of the classrooms this Operator manages, and marks what never started", async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ classroomId: "class-mine" }, { classroomId: "class-other" }]);
    scope.canManageClassroom.mockImplementation(async (_user: unknown, id: string) => id === "class-mine");
    prisma.$queryRawUnsafe.mockResolvedValueOnce([row({}), row({ id: "e2", state: "TIMED_OUT", device_id: null })]).mockResolvedValueOnce([]);
    const result = await service.history(device, member());
    expect(result.executions).toEqual([expect.objectContaining({ id: "e1", started: true }), expect.objectContaining({ id: "e2", started: false })]);
    const [, organizationId, robotId, classrooms, states] = prisma.$queryRawUnsafe.mock.calls[0];
    expect([organizationId, robotId, classrooms]).toEqual(["org-1", "robot-1", ["class-mine"]]);
    expect(states).not.toEqual(expect.arrayContaining(["APPROVED"]));
    expect(states).not.toEqual(expect.arrayContaining(["CLAIMED"]));
    expect(states).not.toEqual(expect.arrayContaining(["RUNNING"]));
  });

  it("returns nothing when the Operator manages none of the classrooms", async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ classroomId: "class-other" }]);
    scope.canManageClassroom.mockResolvedValue(false);
    await expect(service.history(device, member())).resolves.toEqual({ executions: [], truncated: false });
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});
