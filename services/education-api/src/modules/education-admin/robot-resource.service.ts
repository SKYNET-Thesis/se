import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { LabSessionSchemaProbe } from "../learning/lab-session-schema";
import { LearningScopeService } from "../learning/learning-scope.service";
import { ownershipState } from "../learning/robot-ownership";
import { CreateRobotResourceDto, GrantRobotEntitlementDto, UpdateRobotResourceDto } from "./dto/robot-resource.dto";

/**
 * System Administrator side of the Robot Resource lifecycle: register a physical resource and assign it to exactly one school, on the existing
 * `robots` and `org_entitlements` tables. Ownership is `robots.owner_organization_id`; there is no transfer or reassignment here. Disable,
 * reactivate and retire of an assigned robot belong to the owning school (SchoolRobotService).
 * Registering a resource creates no AWS infrastructure, certificate or credential, and never marks anything connected or ready.
 * Resources are never deleted; entitlements are ended (valid_to), never deleted, so allocations, experiments and evidence stay intact.
 */
@Injectable()
export class RobotResourceService {
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService, private readonly labSchema?: LabSessionSchemaProbe) {}

  private labReady() { return this.labSchema ? this.labSchema.isReady() : Promise.resolve(true); }

  private requireSystemAdministrator(user: AuthenticatedUser) {
    if (!this.scope.isSystemAdministrator(user)) throw new NotFoundException("Robot resource was not found.");
  }

  async list(user: AuthenticatedUser) {
    this.requireSystemAdministrator(user);
    const open = (await this.labReady())
      ? Prisma.sql`(SELECT COUNT(*)::int FROM public.classroom_lab_sessions s WHERE s.robot_id=r.id AND s.state IN ('active','terminating','quarantined'))`
      : Prisma.sql`0`;
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown> & { ownerOrganizationId: string | null; holderIds: string[] }>>`
      SELECT r.id,r.serial_no AS "serialNo",r.name,r.model_name AS "modelName",r.firmware_version AS "firmwareVersion",r.status,r.owner_organization_id AS "ownerOrganizationId",
        owner.name AS "ownerOrganizationName",r.notes,r.created_at AS "createdAt",
        (SELECT COUNT(*)::int FROM public.org_entitlements e WHERE e.robot_id=r.id AND e.resource_type='robot' AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now())) AS "activeEntitlements",
        ARRAY(SELECT DISTINCT e.organization_id::text FROM public.org_entitlements e WHERE e.robot_id=r.id AND e.resource_type='robot' AND (e.valid_to IS NULL OR e.valid_to>now())) AS "holderIds",
        (SELECT COUNT(*)::int FROM public.learning_classroom_robot_allocations a WHERE a.robot_id=r.id) AS "allocations",
        ${open} AS "openLabSessions",
        EXISTS (SELECT 1 FROM public.robots other WHERE other.id<>r.id AND lower(btrim(other.serial_no))=lower(btrim(r.serial_no))) AS "duplicateSerial",
        false AS "commissioned"
      FROM public.robots r LEFT JOIN public.organizations owner ON owner.id=r.owner_organization_id ORDER BY r.name,r.serial_no`;
    return rows.map(({ holderIds, ...row }) => ({ ...row, ownership: ownershipState(row.ownerOrganizationId, holderIds) }));
  }

  async detail(user: AuthenticatedUser, robotId: string) {
    this.requireSystemAdministrator(user);
    const robots = await this.prisma.$queryRaw<Array<Record<string, unknown> & { ownerOrganizationId: string | null }>>`
      SELECT r.id,r.serial_no AS "serialNo",r.name,r.model_name AS "modelName",r.firmware_version AS "firmwareVersion",r.status,r.owner_organization_id AS "ownerOrganizationId",
        owner.name AS "ownerOrganizationName",r.notes,r.created_at AS "createdAt",r.updated_at AS "updatedAt"
      FROM public.robots r LEFT JOIN public.organizations owner ON owner.id=r.owner_organization_id WHERE r.id=${robotId}::uuid`;
    if (!robots[0]) throw new NotFoundException("Robot resource was not found.");
    const [entitlements, allocations, sessions] = await Promise.all([
      this.prisma.$queryRaw`SELECT e.id,e.organization_id AS "organizationId",o.name AS "organizationName",e.valid_from AS "validFrom",e.valid_to AS "validTo",
          (e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now())) AS active
        FROM public.org_entitlements e JOIN public.organizations o ON o.id=e.organization_id WHERE e.robot_id=${robotId}::uuid AND e.resource_type='robot' ORDER BY e.valid_from DESC`,
      this.prisma.$queryRaw`SELECT a.id,a.classroom_id AS "classroomId",c.name AS "classroomName",c.organization_id AS "organizationId",o.name AS "organizationName",a.created_at AS "createdAt"
        FROM public.learning_classroom_robot_allocations a JOIN public.learning_classrooms c ON c.id=a.classroom_id JOIN public.organizations o ON o.id=c.organization_id WHERE a.robot_id=${robotId}::uuid ORDER BY a.created_at DESC`,
      (await this.labReady()) ? this.prisma.$queryRaw`SELECT s.id,s.classroom_id AS "classroomId",s.state,s.expires_at AS "expiresAt" FROM public.classroom_lab_sessions s WHERE s.robot_id=${robotId}::uuid AND s.state IN ('active','terminating','quarantined')` : Promise.resolve([]),
    ]);
    const holders = await this.holders(this.prisma, robotId);
    return { ...robots[0], ownership: ownershipState(robots[0].ownerOrganizationId, holders), commissioned: false, connectivity: "not_reported", entitlements, allocations, openLabSessions: sessions };
  }

  /** Registers one physical resource, optionally assigning it to its school in the same transaction. */
  async create(user: AuthenticatedUser, dto: CreateRobotResourceDto) {
    this.requireSystemAdministrator(user);
    const serialNo = dto.serialNo.trim();
    const duplicate = () => new ConflictException({ code: "ROBOT_SERIAL_EXISTS", message: "A robot resource with this serial number already exists." });
    if (dto.ownerOrganizationId) {
      const owner = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.organizations WHERE id=${dto.ownerOrganizationId}::uuid`;
      if (!owner[0]) throw new NotFoundException("Organization was not found.");
    }
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(lower(${serialNo}::text), 3))`;
        const existing = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.robots WHERE lower(btrim(serial_no))=lower(${serialNo}::text) LIMIT 1`;
        if (existing[0]) throw duplicate();
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.robots(serial_no,name,model_name,firmware_version,status,owner_organization_id,notes)
          VALUES(${serialNo},${dto.name.trim()},${dto.modelName?.trim() || "SO-101"},${dto.firmwareVersion?.trim() || null},'available',${dto.ownerOrganizationId ?? null}::uuid,${dto.notes?.trim() || null})
          RETURNING id`;
        if (dto.ownerOrganizationId) {
          await tx.$executeRaw`INSERT INTO public.org_entitlements(organization_id,resource_type,robot_id,valid_from,created_by) VALUES(${dto.ownerOrganizationId}::uuid,'robot',${rows[0]!.id}::uuid,now(),${user.vistaUserId}::uuid)`;
          await this.audit(tx, user, dto.ownerOrganizationId, "robot.ownership_assigned", rows[0]!.id, { serialNo });
        }
        return rows[0]!.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2010") && /23505|robots_serial_no_key/.test(`${error.message}${JSON.stringify(error.meta ?? {})}`)) throw duplicate();
      throw error;
    }
    return this.detail(user, id);
  }

  /** Metadata only. Operational status of an assigned robot belongs to its school. */
  async update(user: AuthenticatedUser, robotId: string, dto: UpdateRobotResourceDto) {
    this.requireSystemAdministrator(user);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${robotId}::text, 2))`;
      const current = await tx.$queryRaw<Array<{ status: string; owner_organization_id: string | null }>>`SELECT status,owner_organization_id FROM public.robots WHERE id=${robotId}::uuid FOR UPDATE`;
      if (!current[0]) throw new NotFoundException("Robot resource was not found.");
      if (dto.status && dto.status !== current[0].status) {
        if (current[0].owner_organization_id || (await this.holders(tx, robotId)).length > 0) {
          throw new ForbiddenException({ code: "ROBOT_STATUS_SCHOOL_MANAGED", message: "This robot belongs to a school. Only its School Administrator can disable, reactivate or retire it." });
        }
        if (current[0].status === "retired") throw new ConflictException({ code: "ROBOT_RETIRED", message: "A retired robot cannot be returned to service." });
      }
      await tx.$executeRaw`
        UPDATE public.robots SET name=COALESCE(${dto.name?.trim() ?? null},name),model_name=COALESCE(${dto.modelName?.trim() ?? null},model_name),
          firmware_version=COALESCE(${dto.firmwareVersion?.trim() ?? null},firmware_version),notes=COALESCE(${dto.notes?.trim() ?? null},notes),
          status=COALESCE(${dto.status ?? null},status),updated_at=now() WHERE id=${robotId}::uuid`;
    });
    return this.detail(user, robotId);
  }

  /**
   * Assigns a resource to its one owning school (and records the owner of a resource registered before the ownership policy). A resource that
   * belongs to, or is still entitled to, another school is refused and left untouched.
   */
  async grantEntitlement(user: AuthenticatedUser, robotId: string, dto: GrantRobotEntitlementDto) {
    this.requireSystemAdministrator(user);
    if (dto.validTo && !(Date.parse(dto.validTo) > Date.now())) throw new ConflictException({ code: "ENTITLEMENT_VALIDITY_INVALID", message: "validTo must be in the future." });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${robotId}::text, 2))`;
      const robot = await tx.$queryRaw<Array<{ id: string; status: string; owner_organization_id: string | null }>>`SELECT id,status,owner_organization_id FROM public.robots WHERE id=${robotId}::uuid FOR UPDATE`;
      const org = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.organizations WHERE id=${dto.organizationId}::uuid`;
      if (!robot[0] || !org[0]) throw new NotFoundException("Robot resource or organization was not found.");
      const owner = robot[0].owner_organization_id;
      if (robot[0].status === "retired") throw new ConflictException({ code: "ROBOT_RETIRED", message: "A retired robot cannot be assigned." });
      if (owner && owner !== dto.organizationId) throw new ConflictException({ code: "ROBOT_ALREADY_ASSIGNED", message: "This robot already belongs to another school. Ownership cannot be reassigned." });
      if ((await this.holders(tx, robotId)).some((id) => id !== dto.organizationId)) {
        throw new ConflictException({ code: "ROBOT_OWNERSHIP_CONFLICT", message: "Another school still holds an entitlement for this robot. Reconcile the ownership conflict first; nothing was changed." });
      }
      const active = await tx.$queryRaw<Array<{ id: string; valid_from: Date; valid_to: Date | null }>>`
        SELECT id,valid_from,valid_to FROM public.org_entitlements WHERE robot_id=${robotId}::uuid AND organization_id=${dto.organizationId}::uuid AND resource_type='robot'
          AND (valid_to IS NULL OR valid_to>now()) ORDER BY valid_from DESC LIMIT 1`;
      if (active[0] && owner) throw new ConflictException({ code: "ENTITLEMENT_EXISTS", message: "This robot is already assigned to this school." });
      if (!owner) {
        await tx.$executeRaw`UPDATE public.robots SET owner_organization_id=${dto.organizationId}::uuid,updated_at=now() WHERE id=${robotId}::uuid`;
        await this.audit(tx, user, dto.organizationId, "robot.ownership_assigned", robotId, { adoptedEntitlement: active[0]?.id ?? null });
      }
      const row = active[0] ?? (await tx.$queryRaw<Array<{ id: string; valid_from: Date; valid_to: Date | null }>>`
        INSERT INTO public.org_entitlements(organization_id,resource_type,robot_id,valid_from,valid_to,created_by)
        VALUES(${dto.organizationId}::uuid,'robot',${robotId}::uuid,now(),${dto.validTo ?? null}::timestamptz,${user.vistaUserId}::uuid) RETURNING id,valid_from,valid_to`)[0]!;
      return { id: row.id, organizationId: dto.organizationId, robotId, validFrom: row.valid_from, validTo: row.valid_to };
    });
  }

  /**
   * Reconciliation only: ends an entitlement that conflicts with the one-owner rule. The owning school's access can never be revoked here, and
   * an entitlement with an open Lab Session is not ended (nothing is terminated).
   */
  async revokeEntitlement(user: AuthenticatedUser, robotId: string, entitlementId: string) {
    this.requireSystemAdministrator(user);
    const labReady = await this.labReady();
    return this.prisma.$transaction(async (tx) => {
      // Same lock order as SchoolRobotService (reservation lock, then ownership lock) so the two cannot deadlock.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${robotId}::text, 0))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${robotId}::text, 2))`;
      const rows = await tx.$queryRaw<Array<{ organization_id: string; owner_organization_id: string | null }>>`
        SELECT e.organization_id,r.owner_organization_id FROM public.org_entitlements e JOIN public.robots r ON r.id=e.robot_id
        WHERE e.id=${entitlementId}::uuid AND e.robot_id=${robotId}::uuid AND e.resource_type='robot' AND (e.valid_to IS NULL OR e.valid_to>now()) FOR UPDATE OF e`;
      if (!rows[0]) throw new NotFoundException("Active entitlement was not found.");
      const { organization_id: organizationId, owner_organization_id: owner } = rows[0];
      const conflicting = owner ? organizationId !== owner : (await this.holders(tx, robotId)).length > 1;
      if (!conflicting) throw new ConflictException({ code: "ROBOT_OWNERSHIP_REVOKE_NOT_ALLOWED", message: "Robot ownership cannot be revoked or transferred. Only a conflicting entitlement can be ended." });
      if (labReady) {
        const open = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.classroom_lab_sessions WHERE robot_id=${robotId}::uuid AND organization_id=${organizationId}::uuid AND state IN ('active','terminating','quarantined') LIMIT 1`;
        if (open[0]) throw new ConflictException({ code: "ROBOT_IN_ACTIVE_USE", message: "This school has an open Lab Session for the robot. End it first; nothing was changed." });
      }
      if (await this.isRunning(tx, robotId, organizationId)) throw new ConflictException({ code: "ROBOT_IN_ACTIVE_USE", message: "This school has an unfinished robot run. Wait for it to finish or stop it first; nothing was changed." });
      await tx.$executeRaw`UPDATE public.org_entitlements SET valid_to=now() WHERE id=${entitlementId}::uuid`;
      await this.audit(tx, user, organizationId, "robot.conflicting_entitlement_revoked", robotId, { entitlementId, ownerOrganizationId: owner });
      return { revoked: true, entitlementId, organizationId };
    });
  }

  /** A school's access is not ended while it has an unfinished control session or an approved, claimed or running execution, with or without a Lab Session. */
  private async isRunning(db: Pick<Prisma.TransactionClient, "$queryRaw">, robotId: string, organizationId: string): Promise<boolean> {
    const control = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.control_sessions WHERE robot_id=${robotId}::uuid AND organization_id=${organizationId}::uuid AND ended_at IS NULL LIMIT 1`;
    if (control[0]) return true;
    const [python] = await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.python_robot_executions') IS NOT NULL AS ok`;
    if (!python?.ok) return false;
    const execution = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.python_robot_executions WHERE robot_id=${robotId}::uuid AND organization_id=${organizationId}::uuid AND (state IN ('CLAIMED','RUNNING') OR (state='APPROVED' AND start_before>now())) LIMIT 1`;
    return Boolean(execution[0]);
  }

  private async holders(db: Pick<Prisma.TransactionClient, "$queryRaw">, robotId: string): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ organization_id: string }>>`
      SELECT DISTINCT organization_id FROM public.org_entitlements WHERE robot_id=${robotId}::uuid AND resource_type='robot' AND (valid_to IS NULL OR valid_to>now())`;
    return rows.map((row) => row.organization_id);
  }

  private audit(db: Pick<Prisma.TransactionClient, "$executeRaw">, user: AuthenticatedUser, organizationId: string, action: string, robotId: string, details: Record<string, unknown>) {
    return db.$executeRaw`INSERT INTO public.audit_logs(actor_user_id,organization_id,action,target_type,target_id,details) VALUES(${user.vistaUserId}::uuid,${organizationId}::uuid,${action},'robot',${robotId}::uuid,${JSON.stringify(details)}::jsonb)`;
  }
}
