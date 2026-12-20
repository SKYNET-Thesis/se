import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";

export type NotificationSeverity = "success" | "error" | "warning" | "info";
export interface NotificationInput {
  recipientUserId: string;
  organizationId: string;
  /** `<area>.<event>`, e.g. `execution.failed`. */
  eventType: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  resourceType?: string | null;
  resourceId?: string | null;
  /** An internal web path. Anything else is dropped (the notification is still created, without an action). */
  actionUrl?: string | null;
  /** Small, non-sensitive facts shown in the detail view. Never plans, tokens, keys or raw payloads. */
  metadata?: Record<string, string | number | boolean | null>;
  /** One event for one recipient is stored once, however many times it is emitted. */
  dedupKey: string;
}

/** Internal destinations a notification may point at. Each is a real web route; the database CHECK is the second line of defence. */
const ACTION_PREFIXES = ["/my-learning/", "/teacher/", "/school/", "/python-lab", "/blockly-lab", "/coding-studio", "/coding-requests"] as const;
const SAFE_PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?#-]*$/;
export function safeActionUrl(value: string | null | undefined): string | null {
  if (!value || value.length > 500 || value.startsWith("//") || !SAFE_PATH.test(value)) return null;
  return ACTION_PREFIXES.some((prefix) => value === prefix || value.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`) || value.startsWith(`${prefix}?`)) ? value : null;
}
const SECRETY = /token|secret|password|private|credential|authorization|apikey|api_key|plan|payload/i;
function safeMetadata(meta: NotificationInput["metadata"]): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(meta ?? {})) {
    if (SECRETY.test(key)) continue;
    out[key.slice(0, 40)] = typeof value === "string" ? value.slice(0, 300) : value;
  }
  return out;
}

export interface NotificationView {
  id: string; organizationId: string; eventType: string; severity: NotificationSeverity; title: string; message: string;
  resourceType: string | null; resourceId: string | null; actionUrl: string | null; metadata: Record<string, unknown>; createdAt: string; readAt: string | null;
}
interface Row {
  id: string; organization_id: string; event_type: string; severity: NotificationSeverity; title: string; message: string; resource_type: string | null; resource_id: string | null;
  action_url: string | null; metadata: Record<string, unknown>; created_at: Date; read_at: Date | null; cursor_at?: string;
}
const view = (row: Row): NotificationView => ({
  id: row.id, organizationId: row.organization_id, eventType: row.event_type, severity: row.severity, title: row.title, message: row.message, resourceType: row.resource_type, resourceId: row.resource_id,
  actionUrl: row.action_url, metadata: row.metadata ?? {}, createdAt: row.created_at.toISOString(), readAt: row.read_at ? row.read_at.toISOString() : null,
});

const MAX_LIMIT = 50;
const CURSOR_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
/** Active membership in the notification's own organisation: a person who left a school no longer sees that school's notifications. */
const STILL_MEMBER = `EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id=n.recipient_user_id AND m.organization_id=n.organization_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()))`;

/**
 * In-app notifications. Emitting is OBSERVATION ONLY: `emit` never throws and never waits on anything but its own insert, so a domain transition
 * (an approval, a robot execution result, a submission) behaves exactly as it did before and cannot fail or slow down because of a notification.
 */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);
  private readyUntil = 0;
  constructor(private readonly prisma: PrismaService) {}

  async schemaReady(): Promise<boolean> {
    if (Date.now() < this.readyUntil) return true;
    try {
      const [row] = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`SELECT to_regclass('public.notifications') IS NOT NULL AS ready`;
      if (row?.ready) this.readyUntil = Date.now() + 30_000;
      return Boolean(row?.ready);
    } catch { return false; }
  }
  private async requireSchema() {
    if (!(await this.schemaReady())) throw new ServiceUnavailableException({ code: "NOTIFICATIONS_NOT_AVAILABLE", message: "Notifications are not available on this server yet (database release pending)." });
  }

  /** Stores one notification. Returns true when a new row was created, false when it already existed or could not be written. */
  async emit(input: NotificationInput): Promise<boolean> {
    try {
      if (!(await this.schemaReady())) return false;
      const meta = safeMetadata(input.metadata);
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
        INSERT INTO public.notifications(recipient_user_id, organization_id, event_type, severity, title, message, resource_type, resource_id, action_url, metadata, dedup_key)
        VALUES (${input.recipientUserId}::uuid, ${input.organizationId}::uuid, ${input.eventType}, ${input.severity}, ${input.title.slice(0, 200)}, ${input.message.slice(0, 1000)},
                ${input.resourceType ?? null}, ${input.resourceId ?? null}::uuid, ${safeActionUrl(input.actionUrl)}, ${JSON.stringify(meta)}::jsonb, ${input.dedupKey.slice(0, 200)})
        ON CONFLICT (recipient_user_id, dedup_key) DO NOTHING RETURNING id`;
      return rows.length > 0;
    } catch (error) {
      this.log.warn(`notification ${input.eventType} was not stored: ${(error as Error).message}`);
      return false;
    }
  }
  /** Same, for several recipients of one event: `dedupKey` is made per recipient by the database constraint. */
  async emitTo(recipients: Iterable<string>, base: Omit<NotificationInput, "recipientUserId">): Promise<number> {
    let created = 0;
    for (const recipientUserId of new Set(recipients)) if (await this.emit({ ...base, recipientUserId })) created += 1;
    return created;
  }
  /** Fire and forget, for hot paths: the caller is never delayed and never sees a failure. */
  background(work: () => Promise<unknown>): void {
    void Promise.resolve().then(work).catch((error: unknown) => this.log.warn(`notification work failed: ${(error as Error).message}`));
  }

  // ------------------------------------------------------------------ recipients (authoritative membership and permission data)
  private async ids(rows: Promise<Array<{ user_id: string }>>): Promise<string[]> { return (await rows).map((row) => row.user_id); }
  studentsOfClassroom(classroomId: string) {
    return this.ids(this.prisma.$queryRaw`SELECT cm.user_id FROM public.learning_classroom_members cm WHERE cm.classroom_id=${classroomId}::uuid AND cm.classroom_role='student' AND cm.status='active'`);
  }
  teachersOfClassroom(classroomId: string) {
    return this.ids(this.prisma.$queryRaw`SELECT cm.user_id FROM public.learning_classroom_members cm WHERE cm.classroom_id=${classroomId}::uuid AND cm.classroom_role IN ('teacher','teaching_assistant') AND cm.status='active'`);
  }
  schoolAdmins(organizationId: string) {
    return this.ids(this.prisma.$queryRaw`SELECT DISTINCT m.user_id FROM public.memberships m JOIN public.roles r ON r.id=m.role_id
      WHERE m.organization_id=${organizationId}::uuid AND r.code='school_admin' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())`);
  }
  /** Members who run approved programs on the Desktop: `robot.control` holders other than students, who hold that permission for their own lessons. */
  operators(organizationId: string) {
    return this.ids(this.prisma.$queryRaw`SELECT DISTINCT m.user_id FROM public.memberships m JOIN public.roles r ON r.id=m.role_id JOIN public.role_permissions rp ON rp.role_id=m.role_id JOIN public.permissions p ON p.id=rp.permission_id
      WHERE m.organization_id=${organizationId}::uuid AND r.code<>'student' AND p.code='robot.control' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())`);
  }

  // ------------------------------------------------------------------ what the signed-in person may read: their own, inside schools they still belong to
  async list(user: AuthenticatedUser, query: { limit?: number; cursor?: string; unread?: boolean }) {
    await this.requireSchema();
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 20) || 20, 1), MAX_LIMIT);
    let before: { at: string; id: string } | null = null;
    if (query.cursor) {
      try { const [at, id] = Buffer.from(query.cursor, "base64url").toString("utf8").split("|"); if (at && id && CURSOR_AT.test(at) && /^[0-9a-f-]{36}$/.test(id)) before = { at, id }; } catch { /* ignore a bad cursor: first page */ }
    }
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(
      `SELECT n.id, n.organization_id, n.event_type, n.severity, n.title, n.message, n.resource_type, n.resource_id, n.action_url, n.metadata, n.created_at, n.read_at,
              to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
         FROM public.notifications n
        WHERE n.recipient_user_id=$1::uuid AND ${STILL_MEMBER} AND ($2::boolean IS NOT TRUE OR n.read_at IS NULL)
          AND ($3::timestamptz IS NULL OR (n.created_at, n.id) < ($3::timestamptz, $4::uuid))
        ORDER BY n.created_at DESC, n.id DESC LIMIT ${limit + 1}`, user.vistaUserId, query.unread === true, before?.at ?? null, before?.id ?? null);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(view),
      nextCursor: rows.length > limit && last?.cursor_at ? Buffer.from(`${last.cursor_at}|${last.id}`).toString("base64url") : null,
      unreadCount: await this.countUnread(user.vistaUserId),
    };
  }
  private async countUnread(userId: string): Promise<number> {
    const [row] = await this.prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM public.notifications n WHERE n.recipient_user_id=$1::uuid AND n.read_at IS NULL AND ${STILL_MEMBER}`, userId);
    return row?.n ?? 0;
  }
  async unreadCount(user: AuthenticatedUser) { await this.requireSchema(); return { unreadCount: await this.countUnread(user.vistaUserId) }; }
  async markRead(user: AuthenticatedUser, id: string) {
    await this.requireSchema();
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(
      `UPDATE public.notifications n SET read_at=COALESCE(n.read_at, now()) WHERE n.id=$1::uuid AND n.recipient_user_id=$2::uuid AND ${STILL_MEMBER}
       RETURNING n.id, n.organization_id, n.event_type, n.severity, n.title, n.message, n.resource_type, n.resource_id, n.action_url, n.metadata, n.created_at, n.read_at`, id, user.vistaUserId);
    if (!rows[0]) throw new NotFoundException({ code: "NOTIFICATION_NOT_FOUND", message: "Notification was not found." });   // someone else's looks exactly like a missing one
    return { notification: view(rows[0]), unreadCount: await this.countUnread(user.vistaUserId) };
  }
  async markAllRead(user: AuthenticatedUser) {
    await this.requireSchema();
    const updated = await this.prisma.$executeRawUnsafe(`UPDATE public.notifications n SET read_at=now() WHERE n.recipient_user_id=$1::uuid AND n.read_at IS NULL AND ${STILL_MEMBER}`, user.vistaUserId);
    return { updated, unreadCount: await this.countUnread(user.vistaUserId) };
  }
}
