import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { DEVICES_MANAGE_PERMISSION } from "../devices/device-provisioning.service";
import { cleanText, pageParams } from "./support.util";

export const SUPPORT_CATEGORIES = ["HARDWARE", "CONNECTIVITY", "SOFTWARE", "CALIBRATION", "OTHER"] as const;
export const SUPPORT_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_FOR_USER", "RESOLVED", "CLOSED"] as const;
export const WARRANTY_STATUSES = ["UNKNOWN", "ACTIVE", "EXPIRED", "NOT_COVERED"] as const;
type Status = (typeof SUPPORT_STATUSES)[number];
type Actor = "school_admin" | "support_operator";

/** Allowed transitions and who may perform them. Operator = System Administrator (`org.manage`); school admin = `education.devices.manage` in the device's organisation. */
const TRANSITIONS: Record<Status, Partial<Record<Status, Actor[]>>> = {
  OPEN: { IN_PROGRESS: ["support_operator"], CLOSED: ["school_admin", "support_operator"] },
  IN_PROGRESS: { WAITING_FOR_USER: ["support_operator"], RESOLVED: ["support_operator"] },
  WAITING_FOR_USER: { IN_PROGRESS: ["school_admin", "support_operator"], RESOLVED: ["support_operator"], CLOSED: ["school_admin", "support_operator"] },
  RESOLVED: { CLOSED: ["school_admin", "support_operator"], IN_PROGRESS: ["school_admin", "support_operator"] },
  CLOSED: {},
};
const MAX_REQUESTS_PER_USER_PER_HOUR = 10;

interface RequestRow {
  id: string; organization_id: string; device_id: string; device_name: string; reporter_user_id: string; category: string; title: string; description: string;
  status: Status; assigned_to_user_id: string | null; created_at: Date; updated_at: Date; closed_at: Date | null;
}
const view = (r: RequestRow) => ({
  id: r.id, organizationId: r.organization_id, deviceId: r.device_id, deviceName: r.device_name, category: r.category, title: r.title, description: r.description,
  status: r.status, assigned: r.assigned_to_user_id !== null, createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
});
const SELECT = `r.id, r.organization_id, r.device_id, d.name AS device_name, r.reporter_user_id, r.category, r.title, r.description, r.status, r.assigned_to_user_id, r.created_at, r.updated_at, r.closed_at`;

export interface CreateSupportDto { category: string; title: string; description: string }

@Injectable()
export class DeviceSupportService {
  constructor(private readonly prisma: PrismaService) {}

  private isOperator(user: AuthenticatedUser) { return user.systemPermissions.includes("org.manage"); }
  private actorFor(user: AuthenticatedUser, organizationId: string): Actor {
    if (this.isOperator(user)) return "support_operator";
    const m = user.memberships.find((x) => x.organizationId === organizationId && x.status === "active");
    if (m?.permissions.includes(DEVICES_MANAGE_PERMISSION)) return "school_admin";
    throw new NotFoundException("Support request was not found.");   // never reveal that the resource exists in another organisation
  }

  private async deviceInOrg(deviceId: string): Promise<{ id: string; organization_id: string; name: string }> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; organization_id: string; name: string }>>`SELECT id, organization_id, name FROM public.robot_devices WHERE id=${deviceId}::uuid`;
    if (!rows[0]) throw new NotFoundException("Device was not found.");
    return rows[0];
  }

  async create(user: AuthenticatedUser, deviceId: string, dto: CreateSupportDto) {
    const device = await this.deviceInOrg(deviceId);
    let actor: Actor;
    try { actor = this.actorFor(user, device.organization_id); } catch { throw new NotFoundException("Device was not found."); }
    if (!(SUPPORT_CATEGORIES as readonly string[]).includes(dto.category)) throw new BadRequestException("Invalid category.");
    const title = cleanText(dto.title, 160, "Title", 3), description = cleanText(dto.description, 4000, "Description");
    const recent = await this.prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.device_support_requests WHERE reporter_user_id=${user.vistaUserId}::uuid AND created_at > now() - interval '1 hour'`;
    if ((recent[0]?.n ?? 0) >= MAX_REQUESTS_PER_USER_PER_HOUR) throw new HttpException("Too many support requests. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
    const id = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO public.device_support_requests (organization_id, device_id, reporter_user_id, category, title, description)
        VALUES (${device.organization_id}::uuid, ${device.id}::uuid, ${user.vistaUserId}::uuid, ${dto.category}, ${title}, ${description}) RETURNING id`;
      await tx.$executeRaw`INSERT INTO public.device_support_events (request_id, actor_user_id, actor_role, kind, to_status, message) VALUES (${rows[0].id}::uuid, ${user.vistaUserId}::uuid, ${actor}, 'CREATED', 'OPEN', ${description})`;
      return rows[0].id;
    });
    return this.get(user, id);
  }

  async listForOrganization(user: AuthenticatedUser, organizationId: string, query: { status?: string; page?: unknown; pageSize?: unknown }) {
    this.actorFor(user, organizationId);
    return this.list(user, organizationId, query);
  }
  /** Operator inbox across organisations (System Administrator only). */
  async listAll(user: AuthenticatedUser, query: { status?: string; page?: unknown; pageSize?: unknown }) {
    if (!this.isOperator(user)) throw new ForbiddenException("Not permitted.");
    return this.list(user, null, query);
  }
  private async list(_user: AuthenticatedUser, organizationId: string | null, query: { status?: string; page?: unknown; pageSize?: unknown }) {
    const status = query.status && (SUPPORT_STATUSES as readonly string[]).includes(query.status) ? query.status : null;
    if (query.status && !status) throw new BadRequestException("Invalid status.");
    const { limit, offset, page } = pageParams(query.page, query.pageSize);
    const rows = await this.prisma.$queryRawUnsafe<RequestRow[]>(
      `SELECT ${SELECT} FROM public.device_support_requests r JOIN public.robot_devices d ON d.id=r.device_id
       WHERE ($1::uuid IS NULL OR r.organization_id=$1::uuid) AND ($2::text IS NULL OR r.status=$2::text)
       ORDER BY r.created_at DESC LIMIT $3 OFFSET $4`, organizationId, status, limit, offset);
    const total = await this.prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM public.device_support_requests r WHERE ($1::uuid IS NULL OR r.organization_id=$1::uuid) AND ($2::text IS NULL OR r.status=$2::text)`, organizationId, status);
    return { items: rows.map(view), page, pageSize: limit, total: total[0]?.n ?? 0 };
  }

  private async load(user: AuthenticatedUser, id: string): Promise<{ row: RequestRow; actor: Actor }> {
    const rows = await this.prisma.$queryRawUnsafe<RequestRow[]>(`SELECT ${SELECT} FROM public.device_support_requests r JOIN public.robot_devices d ON d.id=r.device_id WHERE r.id=$1::uuid`, id);
    if (!rows[0]) throw new NotFoundException("Support request was not found.");
    return { row: rows[0], actor: this.actorFor(user, rows[0].organization_id) };
  }

  async get(user: AuthenticatedUser, id: string) {
    const { row } = await this.load(user, id);
    const events = await this.prisma.$queryRaw<Array<{ at: Date; actor_role: string; kind: string; from_status: string | null; to_status: string | null; message: string | null }>>`
      SELECT at, actor_role, kind, from_status, to_status, message FROM public.device_support_events WHERE request_id=${id}::uuid ORDER BY at`;
    return { ...view(row), warranty: await this.warrantyOf(row.device_id), events: events.map((e) => ({ at: e.at, actorRole: e.actor_role, kind: e.kind, fromStatus: e.from_status, toStatus: e.to_status, message: e.message })) };
  }

  async comment(user: AuthenticatedUser, id: string, message: unknown) {
    const { row, actor } = await this.load(user, id);
    if (row.status === "CLOSED") throw new ConflictException("The request is closed.");
    const text = cleanText(message, 4000, "Message");
    await this.prisma.$executeRaw`INSERT INTO public.device_support_events (request_id, actor_user_id, actor_role, kind, message) VALUES (${id}::uuid, ${user.vistaUserId}::uuid, ${actor}, 'COMMENT', ${text})`;
    await this.prisma.$executeRaw`UPDATE public.device_support_requests SET updated_at=now() WHERE id=${id}::uuid`;
    return this.get(user, id);
  }

  async transition(user: AuthenticatedUser, id: string, to: string) {
    if (!(SUPPORT_STATUSES as readonly string[]).includes(to)) throw new BadRequestException("Invalid status.");
    const { row, actor } = await this.load(user, id);
    const allowed = TRANSITIONS[row.status][to as Status];
    if (!allowed) throw new ConflictException(`Cannot move from ${row.status} to ${to}.`);
    if (!allowed.includes(actor)) throw new ForbiddenException("Not permitted to make this status change.");
    const updated = await this.prisma.$executeRaw`UPDATE public.device_support_requests SET status=${to}, updated_at=now(), closed_at=CASE WHEN ${to}='CLOSED' THEN now() ELSE NULL END WHERE id=${id}::uuid AND status=${row.status}`;
    if (updated !== 1) throw new ConflictException("The request changed; reload and retry.");
    await this.prisma.$executeRaw`INSERT INTO public.device_support_events (request_id, actor_user_id, actor_role, kind, from_status, to_status) VALUES (${id}::uuid, ${user.vistaUserId}::uuid, ${actor}, 'STATUS', ${row.status}, ${to})`;
    return this.get(user, id);
  }

  async assignToMe(user: AuthenticatedUser, id: string) {
    const { row, actor } = await this.load(user, id);
    if (actor !== "support_operator") throw new ForbiddenException("Not permitted.");
    if (row.status === "CLOSED") throw new ConflictException("The request is closed.");
    await this.prisma.$executeRaw`UPDATE public.device_support_requests SET assigned_to_user_id=${user.vistaUserId}::uuid, updated_at=now() WHERE id=${id}::uuid`;
    await this.prisma.$executeRaw`INSERT INTO public.device_support_events (request_id, actor_user_id, actor_role, kind) VALUES (${id}::uuid, ${user.vistaUserId}::uuid, ${actor}, 'ASSIGNED')`;
    return this.get(user, id);
  }

  /** No row means UNKNOWN. Enrollment or creation dates are never used to infer coverage. */
  async warrantyOf(deviceId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ status: string; provider: string | null; reference: string | null; valid_from: Date | null; valid_until: Date | null; verified_at: Date | null; note: string | null }>>`
      SELECT status, provider, reference, valid_from, valid_until, verified_at, note FROM public.device_warranty_records WHERE device_id=${deviceId}::uuid`;
    const w = rows[0];
    if (!w) return { status: "UNKNOWN", verified: false };
    return { status: w.status, verified: w.status !== "UNKNOWN", provider: w.provider, reference: w.reference, validFrom: w.valid_from, validUntil: w.valid_until, verifiedAt: w.verified_at, note: w.note };
  }

  async warranty(user: AuthenticatedUser, deviceId: string) {
    const device = await this.deviceInOrg(deviceId);
    try { this.actorFor(user, device.organization_id); } catch { throw new NotFoundException("Device was not found."); }
    return this.warrantyOf(deviceId);
  }

  /** Operators record a warranty only after verifying it against the supplier/manufacturer paperwork; the DB requires verifier + timestamp for any non-UNKNOWN status. */
  async setWarranty(user: AuthenticatedUser, deviceId: string, dto: { status: string; provider?: string; reference?: string; validFrom?: string; validUntil?: string; note?: string }) {
    if (!this.isOperator(user)) throw new ForbiddenException("Not permitted.");
    const device = await this.deviceInOrg(deviceId);
    if (!(WARRANTY_STATUSES as readonly string[]).includes(dto.status)) throw new BadRequestException("Invalid warranty status.");
    const date = (v: string | undefined, label: string) => { if (v === undefined || v === "") return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new BadRequestException(`${label} must be YYYY-MM-DD.`); return v; };
    const from = date(dto.validFrom, "validFrom"), until = date(dto.validUntil, "validUntil");
    if (from && until && until < from) throw new BadRequestException("validUntil must not precede validFrom.");
    const opt = (v: string | undefined, max: number, label: string) => (v === undefined || v === "" ? null : cleanText(v, max, label));
    const verified = dto.status !== "UNKNOWN";
    await this.prisma.$executeRaw`INSERT INTO public.device_warranty_records (device_id, organization_id, status, provider, reference, valid_from, valid_until, verified_by_user_id, verified_at, note)
      VALUES (${device.id}::uuid, ${device.organization_id}::uuid, ${dto.status}, ${opt(dto.provider, 160, "provider")}, ${opt(dto.reference, 160, "reference")}, ${from}::date, ${until}::date,
        ${verified ? user.vistaUserId : null}::uuid, ${verified ? new Date() : null}::timestamptz, ${opt(dto.note, 1000, "note")})
      ON CONFLICT (device_id) DO UPDATE SET status=EXCLUDED.status, provider=EXCLUDED.provider, reference=EXCLUDED.reference, valid_from=EXCLUDED.valid_from, valid_until=EXCLUDED.valid_until,
        verified_by_user_id=EXCLUDED.verified_by_user_id, verified_at=EXCLUDED.verified_at, note=EXCLUDED.note, updated_at=now()`;
    return this.warrantyOf(deviceId);
  }
}
