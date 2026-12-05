import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { LabSessionSchemaProbe } from "../learning/lab-session-schema";
import { LabSessionService, type RobotActivity } from "../learning/lab-session.service";
import { ownershipState, type OwnershipState } from "../learning/robot-ownership";
import { DisableSchoolRobotDto, RetireSchoolRobotDto } from "./dto/school-robot.dto";

/** The permission only the organization-scoped `school_admin` role holds for robot resources (migration O). */
const MANAGE = "education.classroom.resource.allocate";

const BUSY: Record<RobotActivity, string> = {
  execution: "A physical execution is waiting or running on this robot.",
  control_session: "A control session on this robot has not finished.",
  stop_unconfirmed: "The last run has not been confirmed stopped by the robot.",
  lab_session: "A Lab Session is open for this robot. Ask the Instructor to end it first.",
};

type Action = "disable" | "reactivate" | "retire";
const TRANSITIONS: Record<Action, { from: readonly string[]; to: string; audit: string }> = {
  disable: { from: ["available"], to: "maintenance", audit: "robot.disabled" },
  reactivate: { from: ["maintenance"], to: "available", audit: "robot.reactivated" },
  retire: { from: ["available", "maintenance"], to: "retired", audit: "robot.retired" },
};

interface RobotRow { id: string; serialNo: string; name: string; modelName: string; firmwareVersion: string | null; status: string; ownerOrganizationId: string | null; holderIds: string[] }

/**
 * School Administrator side of the Robot Resource lifecycle, strictly limited to the caller's own school (there is no System Administrator
 * bypass). Disable, reactivate and retire are administrative records: they never command, stop or power off a robot, and are refused while the
 * robot is in use rather than ending that use.
 */
@Injectable()
export class SchoolRobotService {
  constructor(private readonly prisma: PrismaService, private readonly labSessions: LabSessionService, private readonly labSchema?: LabSessionSchemaProbe) {}

  async list(user: AuthenticatedUser, organizationId: string) {
    const organization = await this.authorize(user, organizationId);
    const labReady = this.labSchema ? await this.labSchema.isReady() : true;
    const robots = await this.robots(this.prisma, organizationId);
    const [devices] = await this.prisma.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.robot_devices') IS NOT NULL AS ok`;
    return Promise.all(robots.map(async (robot) => {
      const [edgeDevices, allocations, sessions, activity] = await Promise.all([
        devices?.ok ? this.prisma.$queryRaw<Array<Record<string, unknown>>>`
          SELECT id,name,status,last_seen_at AS "lastSeenAt" FROM public.robot_devices WHERE robot_id=${robot.id}::uuid AND organization_id=${organizationId}::uuid AND status<>'revoked' ORDER BY name` : Promise.resolve([]),
        this.prisma.$queryRaw<Array<{ classroomId: string; classroomName: string }>>`
          SELECT c.id AS "classroomId",c.name AS "classroomName" FROM public.learning_classroom_robot_allocations a JOIN public.learning_classrooms c ON c.id=a.classroom_id
          WHERE a.robot_id=${robot.id}::uuid AND c.organization_id=${organizationId}::uuid ORDER BY c.name`,
        labReady ? this.prisma.$queryRaw<Array<{ id: string; classroomName: string; state: string; expiresAt: Date }>>`
          SELECT s.id,c.name AS "classroomName",s.state,s.expires_at AS "expiresAt" FROM public.classroom_lab_sessions s JOIN public.learning_classrooms c ON c.id=s.classroom_id
          WHERE s.robot_id=${robot.id}::uuid AND s.organization_id=${organizationId}::uuid AND s.state IN ('active','terminating','quarantined') LIMIT 1` : Promise.resolve([]),
        this.labSessions.robotActivity(this.prisma, robot.id, labReady),
      ]);
      const ownership = this.ownership(robot);
      const usage = activity === "execution" || activity === "control_session" || activity === "stop_unconfirmed" ? "executing"
        : sessions.length > 0 ? "in_lab_session" : allocations.length > 0 ? "allocated" : "idle";
      return {
        id: robot.id, serialNo: robot.serialNo, name: robot.name, modelName: robot.modelName, firmwareVersion: robot.firmwareVersion,
        school: { id: organization.id, name: organization.name }, ownership, manageable: ownership === "assigned",
        adminState: robot.status === "retired" ? "retired" : robot.status === "maintenance" ? "disabled" : "available",
        connectivity: await this.labSessions.connectivity(robot.id), usage, edgeDevices, allocations, labSession: sessions[0] ?? null,
      };
    }));
  }

  disable(user: AuthenticatedUser, organizationId: string, robotId: string, dto: DisableSchoolRobotDto) { return this.transition(user, organizationId, robotId, "disable", dto.reason); }
  reactivate(user: AuthenticatedUser, organizationId: string, robotId: string) { return this.transition(user, organizationId, robotId, "reactivate"); }
  retire(user: AuthenticatedUser, organizationId: string, robotId: string, dto: RetireSchoolRobotDto) { return this.transition(user, organizationId, robotId, "retire", dto.reason, dto.confirmSerialNo); }

  private async transition(user: AuthenticatedUser, organizationId: string, robotId: string, action: Action, reason?: string, confirmSerialNo?: string) {
    await this.authorize(user, organizationId);
    const rule = TRANSITIONS[action];
    return this.labSessions.withRobotActivity(robotId, async (tx, activity) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${robotId}::text, 2))`;
      await tx.$queryRaw`SELECT id FROM public.robots WHERE id=${robotId}::uuid FOR UPDATE`;
      const robot = (await this.robots(tx, organizationId)).find((item) => item.id === robotId);
      if (!robot) throw new NotFoundException("Robot resource was not found.");
      const ownership = this.ownership(robot);
      if (ownership === "conflict") throw new ConflictException({ code: "ROBOT_OWNERSHIP_CONFLICT", message: "More than one school is linked to this robot. A System Administrator must reconcile the ownership first." });
      if (ownership !== "assigned") throw new ConflictException({ code: "ROBOT_OWNERSHIP_UNCONFIRMED", message: "A System Administrator has not recorded your school as the owner of this robot yet." });
      if (action === "retire" && confirmSerialNo?.trim() !== robot.serialNo) throw new BadRequestException({ code: "ROBOT_RETIRE_CONFIRMATION_REQUIRED", message: "Type the robot's serial number to confirm retiring it." });
      if (!rule.from.includes(robot.status)) throw new ConflictException({ code: "ROBOT_STATUS_TRANSITION_INVALID", message: robot.status === "retired" ? "This robot is retired and cannot be returned to service." : `This robot cannot be ${action}d in its current state.` });
      if (action !== "reactivate" && activity) throw new ConflictException({ code: "ROBOT_IN_ACTIVE_USE", message: `${BUSY[activity]} Nothing was changed and no command was sent to the robot.` });
      await tx.$executeRaw`UPDATE public.robots SET status=${rule.to},updated_at=now() WHERE id=${robotId}::uuid`;
      await tx.$executeRaw`INSERT INTO public.audit_logs(actor_user_id,organization_id,action,target_type,target_id,details)
        VALUES(${user.vistaUserId}::uuid,${organizationId}::uuid,${rule.audit},'robot',${robotId}::uuid,${JSON.stringify({ from: robot.status, to: rule.to, reason: reason?.trim() || null })}::jsonb)`;
      return { id: robotId, adminState: rule.to === "retired" ? "retired" : rule.to === "maintenance" ? "disabled" : "available" };
    });
  }

  private ownership(robot: RobotRow): OwnershipState { return ownershipState(robot.ownerOrganizationId, robot.holderIds); }

  /** Robots this school owns or still holds an entitlement for. Other schools' identities are never returned to the caller. */
  private robots(db: Pick<Prisma.TransactionClient, "$queryRaw">, organizationId: string) {
    return db.$queryRaw<RobotRow[]>`
      SELECT r.id,r.serial_no AS "serialNo",r.name,r.model_name AS "modelName",r.firmware_version AS "firmwareVersion",r.status,r.owner_organization_id AS "ownerOrganizationId",
        ARRAY(SELECT DISTINCT e.organization_id::text FROM public.org_entitlements e WHERE e.robot_id=r.id AND e.resource_type='robot' AND (e.valid_to IS NULL OR e.valid_to>now())) AS "holderIds"
      FROM public.robots r
      WHERE r.owner_organization_id=${organizationId}::uuid
        OR EXISTS (SELECT 1 FROM public.org_entitlements mine WHERE mine.robot_id=r.id AND mine.organization_id=${organizationId}::uuid AND mine.resource_type='robot' AND (mine.valid_to IS NULL OR mine.valid_to>now()))
      ORDER BY r.name,r.serial_no`;
  }

  private async authorize(user: AuthenticatedUser, organizationId: string) {
    const membership = user.memberships.find((item) => item.organizationId === organizationId && item.status === "active");
    if (user.status !== "active" || !membership?.permissions.includes(MANAGE)) throw new NotFoundException("Organization was not found.");
    const rows = await this.prisma.$queryRaw<Array<{ id: string; name: string }>>`SELECT id,name FROM public.organizations WHERE id=${organizationId}::uuid AND status='active' LIMIT 1`;
    if (!rows[0]) throw new NotFoundException("Organization was not found.");
    return rows[0];
  }
}
