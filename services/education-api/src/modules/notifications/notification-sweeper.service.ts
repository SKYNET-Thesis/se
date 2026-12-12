import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import { NotificationEvents } from "./notification-events.service";
import { NotificationsService } from "./notifications.service";

/** A station that has not been heard from for this long is reported as disconnected. */
export const DEVICE_SILENT_SECONDS = 300;
/** Back within this long counts as reconnected. */
export const DEVICE_BACK_SECONDS = 120;
export const DEADLINE_SOON_HOURS = 72;
/** A submission nobody has assessed for this long is flagged to the classroom's instructors. */
export const PENDING_GRADING_HOURS = 48;
const STAFF_ROLES = ["instructor", "teaching_assistant", "school_admin"];

const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Notifications for conditions that have no single request behind them: time passing (deadlines, ungraded work) and a station going quiet. Each reads
 * authoritative rows and emits with a deduplication key, so running it twice, or on two API instances, creates each notification once.
 */
@Injectable()
export class NotificationSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotificationSweeper.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService, private readonly events: NotificationEvents) {}

  onModuleInit() {
    const seconds = Number(process.env.NOTIFICATIONS_SWEEP_SECONDS ?? 120);
    if (!Number.isFinite(seconds) || seconds <= 0 || process.env.JEST_WORKER_ID) return;
    this.timer = setInterval(() => { void this.runOnce(); }, seconds * 1000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async runOnce(): Promise<void> {
    if (this.running || !(await this.notifications.schemaReady())) return;
    this.running = true;
    try {
      for (const [name, sweep] of [["deadlines", () => this.deadlines()], ["pending grading", () => this.pendingGrading()], ["devices", () => this.devices()], ["recent outcomes", () => this.recentOutcomes()], ["members", () => this.members()]] as const) {
        try { await sweep(); } catch (error) { this.log.warn(`notification sweep "${name}" failed: ${(error as Error).message}`); }
      }
    } finally { this.running = false; }
  }

  /**
   * Outcomes that no request reported: a simulation that timed out in the queue, an approval nobody started, a station lost mid-run. The state is read from
   * the authoritative rows; the events use the same keys as the request path, so what was already reported is not reported twice.
   */
  async recentOutcomes() {
    const sims = await this.prisma.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM public.python_lab_jobs WHERE state IN ('COMPLETED','FAILED','TIMED_OUT','CANCELLED') AND finished_at > now() - interval '15 minutes' LIMIT 200`);
    for (const row of sims) await this.events.simulation(row.id);
    const runs = await this.prisma.$queryRawUnsafe<Array<{ id: string; state: string }>>(`SELECT id, state FROM public.python_robot_executions WHERE (finished_at > now() - interval '15 minutes' OR (state IN ('CLAIMED','RUNNING') AND updated_at > now() - interval '15 minutes')) LIMIT 200`);
    for (const row of runs) await this.events.execution(row.id, ["CLAIMED", "RUNNING"].includes(row.state) ? "started" : "finished");
  }

  async deadlines() {
    type Row = { ca_id: string; title: string; classroom_id: string; classroom_name: string; organization_id: string; user_id: string; due_at: Date };
    const base = `SELECT ca.id AS ca_id, a.title, c.id AS classroom_id, c.name AS classroom_name, c.organization_id, cm.user_id, COALESCE(ca.due_at, a.due_at) AS due_at
      FROM public.learning_classroom_assignments ca JOIN public.learning_assignments a ON a.id=ca.assignment_id JOIN public.learning_classrooms c ON c.id=ca.classroom_id
      JOIN public.learning_classroom_members cm ON cm.classroom_id=c.id AND cm.classroom_role='student' AND cm.status='active'
      WHERE ca.status='published' AND (ca.available_from IS NULL OR ca.available_from <= now())
        AND NOT EXISTS (SELECT 1 FROM public.learning_assignment_attempts att WHERE att.classroom_assignment_id=ca.id AND att.learner_user_id=cm.user_id AND att.submitted_at IS NOT NULL)`;
    const soon = await this.prisma.$queryRawUnsafe<Row[]>(`${base} AND (ca.close_at IS NULL OR ca.close_at > now()) AND COALESCE(ca.due_at, a.due_at) BETWEEN now() AND now() + make_interval(hours => ${DEADLINE_SOON_HOURS}) LIMIT 500`);
    for (const row of soon) {
      await this.notifications.emit({ recipientUserId: row.user_id, organizationId: row.organization_id, eventType: "assignment.deadline_soon", severity: "warning", title: "Assignment deadline approaching",
        message: `${row.title} is due ${row.due_at.toISOString().slice(0, 16).replace("T", " ")} UTC.`, resourceType: "classroom_assignment", resourceId: row.ca_id, actionUrl: `/my-learning/${row.ca_id}`,
        metadata: { assignment: row.title, classroom: row.classroom_name, dueAt: row.due_at.toISOString() }, dedupKey: `deadline_soon:${row.ca_id}` });
    }
    const late = await this.prisma.$queryRawUnsafe<Row[]>(`${base} AND COALESCE(ca.due_at, a.due_at) < now() AND COALESCE(ca.due_at, a.due_at) > now() - interval '14 days' LIMIT 500`);
    for (const row of late) {
      await this.notifications.emit({ recipientUserId: row.user_id, organizationId: row.organization_id, eventType: "assignment.overdue", severity: "warning", title: "Assignment overdue",
        message: `${row.title} was due ${row.due_at.toISOString().slice(0, 16).replace("T", " ")} UTC and has not been submitted.`, resourceType: "classroom_assignment", resourceId: row.ca_id, actionUrl: `/my-learning/${row.ca_id}`,
        metadata: { assignment: row.title, classroom: row.classroom_name, dueAt: row.due_at.toISOString() }, dedupKey: `overdue:${row.ca_id}` });
    }
  }

  async pendingGrading() {
    const rows = await this.prisma.$queryRawUnsafe<Array<{ classroom_id: string; classroom_name: string; organization_id: string; n: number }>>(
      `SELECT c.id AS classroom_id, c.name AS classroom_name, c.organization_id, count(*)::int AS n
         FROM public.learning_assignment_attempts att JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id JOIN public.learning_classrooms c ON c.id=ca.classroom_id
        WHERE att.status='submitted' AND att.grading_released_at IS NULL AND att.submitted_at < now() - make_interval(hours => ${PENDING_GRADING_HOURS}) AND att.submitted_at > now() - interval '30 days'
        GROUP BY c.id, c.name, c.organization_id LIMIT 200`);
    for (const row of rows) {
      await this.notifications.emitTo(await this.notifications.teachersOfClassroom(row.classroom_id), {
        organizationId: row.organization_id, eventType: "submission.pending_grading", severity: "warning", title: "Submissions waiting for grading",
        message: `${row.n} submission${row.n === 1 ? " has" : "s have"} waited more than ${PENDING_GRADING_HOURS} hours in ${row.classroom_name}.`, resourceType: "classroom", resourceId: row.classroom_id,
        actionUrl: `/teacher/submissions?classroomId=${row.classroom_id}`, metadata: { classroom: row.classroom_name, waiting: row.n }, dedupKey: `pending_grading:${row.classroom_id}:${day(new Date())}` });
    }
  }

  /** Stations: `robot_devices.last_seen_at` is written by the device's own authenticated calls, so silence is real, not a browser guess. */
  async devices() {
    const lost = await this.prisma.$queryRawUnsafe<Array<{ id: string; organization_id: string; name: string; device_kind: string; last_seen_at: Date }>>(
      `SELECT d.id, d.organization_id, d.name, d.device_kind, d.last_seen_at FROM public.robot_devices d
        WHERE d.status='active' AND d.last_seen_at IS NOT NULL AND d.last_seen_at < now() - make_interval(secs => ${DEVICE_SILENT_SECONDS}) AND d.last_seen_at > now() - interval '7 days' LIMIT 200`);
    for (const d of lost) {
      const recipients = [...await this.notifications.schoolAdmins(d.organization_id), ...await this.notifications.operators(d.organization_id)];
      await this.notifications.emitTo(recipients, { organizationId: d.organization_id, eventType: "device.disconnected", severity: "warning", title: "Edge device disconnected",
        message: `${d.name} has not reported since ${d.last_seen_at.toISOString().slice(0, 16).replace("T", " ")} UTC.`, resourceType: "device", resourceId: d.id,
        actionUrl: "/school/devices", metadata: { device: d.name, kind: d.device_kind, lastSeenAt: d.last_seen_at.toISOString() }, dedupKey: `device_lost:${d.id}:${Math.floor(d.last_seen_at.getTime() / 1000)}` });
    }
    const back = await this.prisma.$queryRawUnsafe<Array<{ id: string; organization_id: string; name: string; device_kind: string; lost_at: Date }>>(
      `SELECT d.id, d.organization_id, d.name, d.device_kind,
              (SELECT max(n.created_at) FROM public.notifications n WHERE n.resource_id=d.id AND n.event_type='device.disconnected') AS lost_at
         FROM public.robot_devices d
        WHERE d.status='active' AND d.last_seen_at > now() - make_interval(secs => ${DEVICE_BACK_SECONDS})
          AND EXISTS (SELECT 1 FROM public.notifications n WHERE n.resource_id=d.id AND n.event_type='device.disconnected'
                       AND n.created_at > COALESCE((SELECT max(r.created_at) FROM public.notifications r WHERE r.resource_id=d.id AND r.event_type='device.reconnected'), '-infinity'::timestamptz)) LIMIT 200`);
    for (const d of back) {
      const recipients = [...await this.notifications.schoolAdmins(d.organization_id), ...await this.notifications.operators(d.organization_id)];
      await this.notifications.emitTo(recipients, { organizationId: d.organization_id, eventType: "device.reconnected", severity: "success", title: "Edge device reconnected",
        message: `${d.name} is reporting again.`, resourceType: "device", resourceId: d.id, actionUrl: "/school/devices", metadata: { device: d.name, kind: d.device_kind }, dedupKey: `device_back:${d.id}:${Math.floor(d.lost_at.getTime() / 1000)}` });
    }
  }

  /**
   * New staff members and REAL changes to a staff member's access, for the administrators of that school only. Students are not announced one by one (imports add hundreds).
   * A change is a difference between what this sweeper last saw (notification_membership_state: role, effective status, fingerprint of the role's permissions) and what is true now.
   * Touching a row (updated_at, unrelated columns) changes none of those, so it notifies nobody. Each change has its own version in the dedup key: two API instances, or two sweeps,
   * announce it once; suspend -> reactivate -> suspend again are three distinct events.
   */
  async members() {
    type Row = { id: string; organization_id: string; user_id: string; full_name: string | null; role: string; status: string; perms: string; created_at: Date;
                 s_role: string | null; s_status: string | null; s_perms: string | null; s_version: number | null };
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(
      `SELECT m.id, m.organization_id, m.user_id, u.full_name, r.code AS role, m.created_at,
              CASE WHEN m.status='active' AND m.ends_at IS NOT NULL AND m.ends_at <= now() THEN 'expired'
                   WHEN m.status='active' AND m.starts_at IS NOT NULL AND m.starts_at > now() THEN 'scheduled' ELSE m.status END AS status,
              COALESCE((SELECT md5(string_agg(p.code, ',' ORDER BY p.code)) FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=r.id), '') AS perms,
              s.role_code AS s_role, s.status AS s_status, s.permissions_hash AS s_perms, s.version AS s_version
         FROM public.memberships m JOIN public.users u ON u.id=m.user_id JOIN public.roles r ON r.id=m.role_id
         LEFT JOIN public.notification_membership_state s ON s.membership_id=m.id
        WHERE r.code = ANY($1::text[]) OR s.role_code = ANY($1::text[]) LIMIT 2000`, STAFF_ROLES);
    for (const m of rows) {
      const admins = (await this.notifications.schoolAdmins(m.organization_id)).filter((id) => id !== m.user_id);
      const name = m.full_name ?? "A member"; const base = { organizationId: m.organization_id, resourceType: "membership", resourceId: m.id, actionUrl: "/school/users" };
      if (m.s_version === null) {                                                       // first sight: remember it; a brand-new membership is also announced
        const stored = await this.prisma.$executeRaw`INSERT INTO public.notification_membership_state(membership_id, role_code, status, permissions_hash) VALUES(${m.id}::uuid, ${m.role}, ${m.status}, ${m.perms}) ON CONFLICT (membership_id) DO NOTHING`;
        if (stored > 0 && m.status === "active" && Date.now() - m.created_at.getTime() < 24 * 3600_000 && STAFF_ROLES.includes(m.role))
          await this.notifications.emitTo(admins, { ...base, eventType: "member.registered", severity: "info", title: "New member registered", message: `${name} joined as ${m.role.replace("_", " ")}.`, metadata: { member: name, role: m.role }, dedupKey: `member_new:${m.id}` });
        continue;
      }
      const roleChanged = m.s_role !== m.role; const statusChanged = m.s_status !== m.status; const permsChanged = !roleChanged && m.s_perms !== m.perms;
      if (!roleChanged && !statusChanged && !permsChanged) continue;                   // nothing meaningful differs: no notification, whatever else was updated
      const next = m.s_version + 1; const parts: string[] = [];
      if (roleChanged) parts.push(`role changed from ${m.s_role!.replace("_", " ")} to ${m.role.replace("_", " ")}`);
      if (statusChanged) parts.push(m.status === "active" ? "access was reactivated" : `access is now ${m.status}`);
      if (permsChanged) parts.push("the permissions of the role changed");
      await this.notifications.emitTo(admins, { ...base, eventType: "member.access_changed", severity: "warning", title: "Account access changed", message: `${name}: ${parts.join("; ")}.`,
        metadata: { member: name, role: m.role, status: m.status, ...(roleChanged ? { previousRole: m.s_role! } : {}) }, dedupKey: `member_changed:${m.id}:${next}` });
      await this.prisma.$executeRaw`UPDATE public.notification_membership_state SET role_code=${m.role}, status=${m.status}, permissions_hash=${m.perms}, version=${next}, updated_at=now() WHERE membership_id=${m.id}::uuid AND version=${m.s_version}`;
    }
  }
}
