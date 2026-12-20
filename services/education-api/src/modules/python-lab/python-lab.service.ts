import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { NotificationEvents } from "../notifications/notification-events.service";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import type { AuthenticatedDevice } from "../devices/device-provisioning.service";
import { PlanError, validatePlan } from "./python-plan";
import { evaluatePythonRun } from "./python-evaluation";
import { ProgressionService } from "../learning/progression.service";
import { LessonPracticeService } from "../learning/lesson-practice.service";

export const LEASE_SECONDS = 30;
export const MAX_SOURCE_BYTES = 32 * 1024;
export const MAX_ACTIVE_JOBS_PER_LEARNER = 5;
/** The simulation worker reports in every 15 s (agent.py); four missed beats mean it is gone. */
export const EDGE_ONLINE_WINDOW_SECONDS = 60;
const STUDENT_PERMISSION = "learning.work.write";
const STAFF_ROLES = new Set(["instructor", "school_admin"]);
const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT"]);

type Tx = Prisma.TransactionClient;
export interface JobRow {
  id: string; organization_id: string; learner_user_id: string; classroom_id: string | null; lesson_ref: string | null; mode: string; state: string; source_code: string; source_sha256: string;
  plan: unknown; stdout: string | null; diagnostic: unknown; result: unknown; claimed_by_device_id: string | null; lease_expires_at: Date | null; attempts: number; max_attempts: number;
  cancel_requested_at: Date | null; created_at: Date; updated_at: Date; started_at: Date | null; finished_at: Date | null; expires_at: Date;
}
const COLS = `id, organization_id, learner_user_id, classroom_id, lesson_ref, mode, state, source_code, source_sha256, plan, stdout, diagnostic, result, claimed_by_device_id, lease_expires_at, attempts, max_attempts, cancel_requested_at, created_at, updated_at, started_at, finished_at, expires_at`;

export interface DeviceResultBody { status: "completed" | "failed" | "cancelled"; plan?: unknown; stdout?: unknown; diagnostic?: unknown; simulation?: unknown }

/** Public projection: never exposes the claiming device id, lease internals or other learners' data. */
export function project(row: JobRow) {
  const assignmentContext = (row.result as { assignmentContext?: unknown } | null)?.assignmentContext ?? null;
  const practiceContext = (row.result as { practiceContext?: unknown } | null)?.practiceContext ?? null;
  return {
    id: row.id, organizationId: row.organization_id, classroomId: row.classroom_id, lessonRef: row.lesson_ref, mode: row.mode, state: row.state,
    sourceSha256: row.source_sha256, source: row.source_code, plan: row.plan ?? null, stdout: row.stdout ?? "", diagnostic: row.diagnostic ?? null, result: row.result ?? null,
    assignmentContext, practiceContext, submission: (row.result as { submission?: unknown } | null)?.submission ?? null, attempts: row.attempts, cancelRequested: row.cancel_requested_at !== null, createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at, expiresAt: row.expires_at,
  };
}

@Injectable()
export class PythonLabService {
  constructor(private readonly prisma: PrismaService, private readonly progression: ProgressionService, @Optional() private readonly events?: NotificationEvents, @Optional() private readonly practice?: LessonPracticeService) {}

  private async event(tx: Tx, jobId: string, from: string | null, to: string, actorType: "student" | "device" | "system" | "instructor", actorId: string | null, detail: Record<string, unknown> = {}) {
    await tx.$executeRaw`INSERT INTO public.python_lab_job_events(job_id, from_state, to_state, actor_type, actor_id, detail) VALUES (${jobId}::uuid, ${from}, ${to}, ${actorType}, ${actorId}::uuid, ${JSON.stringify(detail)}::jsonb)`;
  }

  // ---------------------------------------------------------------- student
  /** A student may submit only inside an ACTIVE membership of the organisation (the auth guard already reports expired/future/revoked memberships as not active). */
  private assertStudent(user: AuthenticatedUser, organizationId: string) {
    const m = user.memberships.find((x) => x.organizationId === organizationId && x.status === "active" && x.permissions.includes(STUDENT_PERMISSION));
    if (!m) throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "You cannot run Python programs in this organization." });
  }

  async create(user: AuthenticatedUser, dto: { organizationId: string; source: string; idempotencyKey: string; classroomId?: string; classroomAssignmentId?: string; activityId?: string; lessonRef?: string; mode?: string }) {
    if (dto.mode !== undefined && dto.mode !== "simulation") throw new ForbiddenException({ code: "PHYSICAL_EXECUTION_BLOCKED", message: "Only simulation is available. Physical execution is not commissioned." });
    let organizationId = dto.organizationId;
    let classroomId = dto.classroomId;
    let lessonRef = dto.lessonRef;
    let assignmentContext: { classroomAssignmentId: string } | null = null;
    // A run opened from a Lesson (Guided Practice) is tied to the activity and its practical template, never to a delivery: no attempt, submission or grade results from it.
    let practiceContext: { activityId: string; assignmentId: string; lessonId: string } | null = null;
    if (dto.activityId) {
      if (dto.classroomAssignmentId) throw new BadRequestException({ code: "CONTEXT_CONFLICT", message: "Run either a classroom assignment or a lesson activity, not both." });
      if (!this.practice) throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "Lesson practice is not available." });
      const run = await this.practice.forRun(user, dto.activityId);
      if (run.organizationId !== dto.organizationId || (dto.classroomId && dto.classroomId !== run.classroomId)) {
        throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "You cannot run this activity in the selected classroom." });
      }
      organizationId = run.organizationId; classroomId = run.classroomId; lessonRef = run.lessonRef;
      practiceContext = { activityId: run.activityId, assignmentId: run.assignmentId, lessonId: run.lessonId };
    }
    if (dto.classroomAssignmentId) {
      const targets = await this.prisma.$queryRawUnsafe<Array<{ organization_id: string; classroom_id: string; lesson_id: string; lesson_ref: string }>>(
        `SELECT c.organization_id, c.id AS classroom_id, lesson.id AS lesson_id, left(concat_ws(' / ', course.title, lesson.title), 120) AS lesson_ref
         FROM public.learning_classroom_assignments ca
         JOIN public.learning_assignments a ON a.id=ca.assignment_id AND a.constraints->>'language' IN ('python','blockly')
         JOIN public.learning_lessons lesson ON lesson.id=a.lesson_id
         JOIN public.learning_courses course ON course.id=lesson.course_id
         JOIN public.learning_classrooms c ON c.id=ca.classroom_id AND c.status='active'
         JOIN public.learning_course_offerings o ON o.id=c.offering_id AND o.course_id=course.id AND o.status='active'
         JOIN public.learning_enrollments e ON e.course_id=course.id AND e.offering_id=o.id AND e.classroom_id=c.id AND e.learner_user_id=$2::uuid AND e.status='active'
         WHERE ca.id=$1::uuid AND ca.status='published' AND (ca.available_from IS NULL OR ca.available_from<=now()) AND (ca.close_at IS NULL OR ca.close_at>now())`,
        dto.classroomAssignmentId, user.vistaUserId);
      const target = targets[0];
      if (!target || target.organization_id !== dto.organizationId || (dto.classroomId && dto.classroomId !== target.classroom_id)) {
        throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "You cannot run this assignment in the selected classroom." });
      }
      // A locked module cannot be worked on through the Lab either (same rule as starting an attempt).
      await this.progression.assertPrerequisites(this.prisma, user.vistaUserId, target.lesson_id);
      organizationId = target.organization_id;
      classroomId = target.classroom_id;
      lessonRef = target.lesson_ref;
      assignmentContext = { classroomAssignmentId: dto.classroomAssignmentId };
    }
    this.assertStudent(user, organizationId);
    if (typeof dto.source !== "string" || dto.source.length === 0 || dto.source.includes("\u0000")) throw new BadRequestException({ code: "SOURCE_INVALID", message: "Program source must be non-empty text." });
    if (Buffer.byteLength(dto.source, "utf8") > MAX_SOURCE_BYTES) throw new BadRequestException({ code: "SOURCE_TOO_LARGE", message: `Program exceeds ${MAX_SOURCE_BYTES} bytes.` });
    if (typeof dto.idempotencyKey !== "string" || dto.idempotencyKey.length < 8 || dto.idempotencyKey.length > 80) throw new BadRequestException({ code: "IDEMPOTENCY_KEY_INVALID", message: "idempotencyKey must be 8-80 characters." });
    const sha = createHash("sha256").update(dto.source, "utf8").digest("hex");
    const contextKey = assignmentContext?.classroomAssignmentId ?? practiceContext?.activityId;
    const storedResult = assignmentContext ? JSON.stringify({ assignmentContext }) : practiceContext ? JSON.stringify({ practiceContext }) : null;
    const keyOf = (result: unknown) => (result as { assignmentContext?: { classroomAssignmentId?: string }; practiceContext?: { activityId?: string } } | null)?.assignmentContext?.classroomAssignmentId ?? (result as { practiceContext?: { activityId?: string } } | null)?.practiceContext?.activityId;
    return this.prisma.$transaction(async (tx) => {
      await this.expireQueued(tx, user.vistaUserId);
      const existing = await tx.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE learner_user_id=$1::uuid AND idempotency_key=$2 LIMIT 1`, user.vistaUserId, dto.idempotencyKey);
      if (existing[0]) {
        const priorAssignmentId = (existing[0].result as { assignmentContext?: { classroomAssignmentId?: string } } | null)?.assignmentContext?.classroomAssignmentId;
        if (existing[0].source_sha256 !== sha || existing[0].organization_id !== organizationId || existing[0].classroom_id !== (classroomId ?? null) || existing[0].lesson_ref !== (lessonRef ?? null) || priorAssignmentId !== contextKey) throw new ConflictException({ code: "IDEMPOTENCY_CONFLICT", message: "This idempotency key was used for a different program or assignment." });
        return { ...project(existing[0]), duplicate: true };
      }
      const [{ n }] = await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.python_lab_jobs WHERE learner_user_id=${user.vistaUserId}::uuid AND state NOT IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT')`;
      if (n >= MAX_ACTIVE_JOBS_PER_LEARNER) throw new HttpException({ code: "TOO_MANY_ACTIVE_JOBS", message: "Wait for your running programs to finish." }, 429);
      const rows = await tx.$queryRawUnsafe<JobRow[]>(
        `INSERT INTO public.python_lab_jobs(organization_id, learner_user_id, classroom_id, lesson_ref, source_code, source_sha256, idempotency_key, result)
         VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8::jsonb) ON CONFLICT (learner_user_id, idempotency_key) DO NOTHING RETURNING ${COLS}`,
        organizationId, user.vistaUserId, classroomId ?? null, lessonRef ?? null, dto.source, sha, dto.idempotencyKey, storedResult);
      if (!rows[0]) { // lost a race with an identical concurrent submit: return that row (same program) instead of failing
        const winner = await tx.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE learner_user_id=$1::uuid AND idempotency_key=$2 LIMIT 1`, user.vistaUserId, dto.idempotencyKey);
        const winnerAssignmentId = (winner[0]?.result as { assignmentContext?: { classroomAssignmentId?: string } } | null)?.assignmentContext?.classroomAssignmentId;
        if (!winner[0] || winner[0].source_sha256 !== sha || winner[0].organization_id !== organizationId || winner[0].classroom_id !== (classroomId ?? null) || winner[0].lesson_ref !== (lessonRef ?? null) || winnerAssignmentId !== contextKey) throw new ConflictException({ code: "IDEMPOTENCY_CONFLICT", message: "This idempotency key was used for a different program or assignment." });
        return { ...project(winner[0]), duplicate: true };
      }
      await this.event(tx, rows[0].id, null, "CREATED", "student", user.vistaUserId, { sourceSha256: sha });
      return { ...project(rows[0]), duplicate: false };
    });
  }

  /** A queued run past its lifetime is over even when no Edge ever polls (reap() only runs on a claim). Without this it stayed "queued" and held one of the learner's active-run slots. */
  private async expireQueued(db: Tx | PrismaService, learnerUserId: string): Promise<void> {
    await db.$executeRaw`
      WITH t AS (UPDATE public.python_lab_jobs SET state='TIMED_OUT', finished_at=now(), updated_at=now()
                 WHERE learner_user_id=${learnerUserId}::uuid AND state='CREATED' AND expires_at <= now() RETURNING id)
      INSERT INTO public.python_lab_job_events(job_id, from_state, to_state, actor_type, detail) SELECT id,'CREATED','TIMED_OUT','system','{"reason":"expired_before_claim"}'::jsonb FROM t`;
  }

  async listMine(user: AuthenticatedUser) {
    await this.expireQueued(this.prisma, user.vistaUserId);
    const rows = await this.prisma.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE learner_user_id=$1::uuid ORDER BY created_at DESC LIMIT 50`, user.vistaUserId);
    return rows.map(project);
  }

  async getMine(user: AuthenticatedUser, id: string) {
    await this.expireQueued(this.prisma, user.vistaUserId);
    const rows = await this.prisma.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE id=$1::uuid AND learner_user_id=$2::uuid LIMIT 1`, id, user.vistaUserId);
    if (!rows[0]) throw new NotFoundException({ code: "PYTHON_JOB_NOT_FOUND", message: "Job not found." });
    return project(rows[0]);
  }

  async cancel(user: AuthenticatedUser, id: string) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE id=$1::uuid AND learner_user_id=$2::uuid FOR UPDATE`, id, user.vistaUserId);
      const job = rows[0];
      if (!job) throw new NotFoundException({ code: "PYTHON_JOB_NOT_FOUND", message: "Job not found." });
      if (TERMINAL.has(job.state)) return project(job);
      if (job.state === "CREATED") {
        const done = await tx.$queryRawUnsafe<JobRow[]>(`UPDATE public.python_lab_jobs SET state='CANCELLED', finished_at=now(), updated_at=now(), cancel_requested_at=now() WHERE id=$1::uuid RETURNING ${COLS}`, id);
        await this.event(tx, id, "CREATED", "CANCELLED", "student", user.vistaUserId);
        return project(done[0]);
      }
      const marked = await tx.$queryRawUnsafe<JobRow[]>(`UPDATE public.python_lab_jobs SET cancel_requested_at=COALESCE(cancel_requested_at, now()), updated_at=now() WHERE id=$1::uuid RETURNING ${COLS}`, id);
      await this.event(tx, id, job.state, job.state, "student", user.vistaUserId, { cancelRequested: true });
      return project(marked[0]);
    });
    this.events?.simulationFinished(id);   // announces only once the job is really CANCELLED
    return cancelled;
  }

  /**
   * Is a Simulation Edge reachable for this organization? True when an active edge_runtime device reported in within EDGE_ONLINE_WINDOW_SECONDS (the database clock decides).
   * This is a liveness hint for the UI ("queued, but no Edge seen recently"), not a guarantee that the worker will claim the job. It exposes no device identity.
   */
  async simulationStatus(user: AuthenticatedUser, organizationId: string) {
    if (!user.memberships.some((m) => m.organizationId === organizationId && m.status === "active")) throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "You cannot view this organization's simulation status." });
    const rows = await this.prisma.$queryRawUnsafe<Array<{ last_seen_at: Date | null; online: boolean | null }>>(
      `SELECT max(last_seen_at) AS last_seen_at, bool_or(last_seen_at > now() - make_interval(secs => $2)) AS online
       FROM public.robot_devices WHERE organization_id=$1::uuid AND device_kind='edge_runtime' AND status='active'`, organizationId, EDGE_ONLINE_WINDOW_SECONDS);
    const row = rows[0];
    return { edgeOnline: row?.online === true, lastSeenAt: row?.last_seen_at ? new Date(row.last_seen_at).toISOString() : null, windowSeconds: EDGE_ONLINE_WINDOW_SECONDS };
  }

  // ------------------------------------------------------------- instructor
  async listForOrganization(user: AuthenticatedUser, organizationId: string) {
    const ok = user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && STAFF_ROLES.has(m.roleCode));
    if (!ok) throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "Instructor access to this organization is required." });
    const rows = await this.prisma.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE organization_id=$1::uuid ORDER BY created_at DESC LIMIT 200`, organizationId);
    return rows.map(project);
  }

  // ----------------------------------------------------------------- device
  /** Requeue jobs whose worker vanished, time out stale ones, and cancel jobs whose learner lost an active membership. Called on every claim (no separate scheduler needed). */
  async reap(tx: Tx, organizationId: string) {
    await tx.$executeRaw`
      WITH t AS (UPDATE public.python_lab_jobs SET state='TIMED_OUT', finished_at=now(), updated_at=now(), claimed_by_device_id=NULL, lease_expires_at=NULL
                 WHERE organization_id=${organizationId}::uuid AND state='CREATED' AND expires_at <= now() RETURNING id)
      INSERT INTO public.python_lab_job_events(job_id, from_state, to_state, actor_type, detail) SELECT id,'CREATED','TIMED_OUT','system','{"reason":"expired_before_claim"}'::jsonb FROM t`;
    await tx.$executeRaw`
      WITH l AS (UPDATE public.python_lab_jobs SET
                   state=CASE WHEN cancel_requested_at IS NOT NULL THEN 'CANCELLED' WHEN attempts >= max_attempts THEN 'FAILED' ELSE 'CREATED' END,
                   finished_at=CASE WHEN cancel_requested_at IS NOT NULL OR attempts >= max_attempts THEN now() ELSE NULL END,
                   diagnostic=CASE WHEN cancel_requested_at IS NULL AND attempts >= max_attempts THEN '{"kind":"worker","code":"WORKER_LOST","message":"The Edge worker stopped responding too many times."}'::jsonb ELSE diagnostic END,
                   claimed_by_device_id=NULL, lease_expires_at=NULL, updated_at=now()
                 WHERE organization_id=${organizationId}::uuid AND state IN ('VALIDATING','SIMULATING') AND lease_expires_at <= now() RETURNING id, state)
      INSERT INTO public.python_lab_job_events(job_id, from_state, to_state, actor_type, detail) SELECT id,'LEASED',state,'system','{"reason":"lease_expired"}'::jsonb FROM l`;
    await tx.$executeRaw`
      WITH c AS (UPDATE public.python_lab_jobs j SET state='CANCELLED', finished_at=now(), updated_at=now(), claimed_by_device_id=NULL, lease_expires_at=NULL,
                   diagnostic='{"kind":"authorization","code":"MEMBERSHIP_INVALID","message":"The learner no longer has an active membership."}'::jsonb
                 WHERE j.organization_id=${organizationId}::uuid AND j.state IN ('CREATED','VALIDATING','SIMULATING')
                   AND NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id=j.learner_user_id AND m.organization_id=j.organization_id AND m.status='active'
                                   AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) RETURNING id, state)
      INSERT INTO public.python_lab_job_events(job_id, from_state, to_state, actor_type, detail) SELECT id,'ACTIVE','CANCELLED','system','{"reason":"membership_invalid"}'::jsonb FROM c`;
  }

  private assertEdge(device: AuthenticatedDevice) {
    if (device.deviceKind !== "edge_runtime") throw new ForbiddenException({ code: "DEVICE_KIND_FORBIDDEN", message: "Only an edge runtime may execute Python jobs." });
  }

  /** Atomic claim: a job is handed to exactly one device (FOR UPDATE SKIP LOCKED), scoped to the device's own organization. */
  async claim(device: AuthenticatedDevice) {
    this.assertEdge(device);
    return this.prisma.$transaction(async (tx) => {
      await this.reap(tx, device.organizationId);
      const picked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.python_lab_jobs WHERE organization_id=${device.organizationId}::uuid AND state='CREATED' AND cancel_requested_at IS NULL AND expires_at > now() AND mode='simulation'
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
      if (!picked[0]) return null;
      const rows = await tx.$queryRawUnsafe<JobRow[]>(
        `UPDATE public.python_lab_jobs SET state='VALIDATING', claimed_by_device_id=$2::uuid, lease_expires_at=now() + make_interval(secs => $3), attempts=attempts+1, started_at=COALESCE(started_at, now()), updated_at=now()
         WHERE id=$1::uuid AND state='CREATED' RETURNING ${COLS}`, picked[0].id, device.id, LEASE_SECONDS);
      await this.event(tx, rows[0].id, "CREATED", "VALIDATING", "device", device.id, { attempt: rows[0].attempts });
      return { id: rows[0].id, source: rows[0].source_code, sourceSha256: rows[0].source_sha256, leaseSeconds: LEASE_SECONDS, attempt: rows[0].attempts, mode: rows[0].mode };
    });
  }

  private async owned(tx: Tx, device: AuthenticatedDevice, id: string): Promise<JobRow> {
    const rows = await tx.$queryRawUnsafe<JobRow[]>(`SELECT ${COLS} FROM public.python_lab_jobs WHERE id=$1::uuid AND organization_id=$2::uuid FOR UPDATE`, id, device.organizationId);
    const job = rows[0];
    if (!job || job.claimed_by_device_id !== device.id) throw new NotFoundException({ code: "PYTHON_JOB_NOT_FOUND", message: "Job not found." });
    return job;
  }

  /** Renews the lease. Tells the device whether the student asked to cancel. A lost lease is a hard 409: the device must stop and discard its work. */
  async heartbeat(device: AuthenticatedDevice, id: string) {
    this.assertEdge(device);
    return this.prisma.$transaction(async (tx) => {
      const job = await this.owned(tx, device, id);
      if (!["VALIDATING", "SIMULATING"].includes(job.state) || !job.lease_expires_at || job.lease_expires_at.getTime() <= Date.now()) throw new ConflictException({ code: "LEASE_LOST", message: "The job lease is no longer held." });
      await tx.$executeRawUnsafe(`UPDATE public.python_lab_jobs SET lease_expires_at=now() + make_interval(secs => $2), updated_at=now() WHERE id=$1::uuid`, id, LEASE_SECONDS);
      return { leaseSeconds: LEASE_SECONDS, cancelRequested: job.cancel_requested_at !== null };
    });
  }

  async progress(device: AuthenticatedDevice, id: string, state: string) {
    this.assertEdge(device);
    if (state !== "SIMULATING") throw new BadRequestException({ code: "STATE_INVALID", message: "Only SIMULATING can be reported as progress." });
    return this.prisma.$transaction(async (tx) => {
      const job = await this.owned(tx, device, id);
      if (job.state === "SIMULATING") return { state: "SIMULATING", cancelRequested: job.cancel_requested_at !== null };
      if (job.state !== "VALIDATING" || !job.lease_expires_at || job.lease_expires_at.getTime() <= Date.now()) throw new ConflictException({ code: "LEASE_LOST", message: "The job lease is no longer held." });
      await tx.$executeRawUnsafe(`UPDATE public.python_lab_jobs SET state='SIMULATING', lease_expires_at=now() + make_interval(secs => $2), updated_at=now() WHERE id=$1::uuid`, id, LEASE_SECONDS);
      await this.event(tx, id, "VALIDATING", "SIMULATING", "device", device.id);
      return { state: "SIMULATING", cancelRequested: job.cancel_requested_at !== null };
    });
  }

  /**
   * Final report. Idempotent for the claimant (same body -> same row, no mutation); a different body after a terminal state is a conflict (replay protection).
   * The plan is re-validated here: a device result is data, never trusted.
   */
  async result(device: AuthenticatedDevice, id: string, body: DeviceResultBody) {
    this.assertEdge(device);
    if (!body || !["completed", "failed", "cancelled"].includes(body.status)) throw new BadRequestException({ code: "RESULT_INVALID", message: "status must be completed, failed or cancelled." });
    const stdout = typeof body.stdout === "string" ? body.stdout.slice(0, 8192) : "";
    const digest = createHash("sha256").update(JSON.stringify({ s: body.status, p: body.plan ?? null, o: stdout, d: body.diagnostic ?? null, m: body.simulation ?? null })).digest("hex");
    const reported = await this.prisma.$transaction(async (tx) => {
      const job = await this.owned(tx, device, id);
      if (TERMINAL.has(job.state)) {
        const prior = (job.result as { reportSha256?: string } | null)?.reportSha256;
        if (prior && prior === digest) return project(job);
        throw new ConflictException({ code: "RESULT_CONFLICT", message: "The job already has a final result." });
      }
      if (!["VALIDATING", "SIMULATING"].includes(job.state) || !job.lease_expires_at || job.lease_expires_at.getTime() <= Date.now()) throw new ConflictException({ code: "LEASE_LOST", message: "The job lease is no longer held." });
      let state: "COMPLETED" | "FAILED" | "CANCELLED" = "FAILED";
      let plan: unknown = null; let diagnostic: unknown = body.diagnostic ?? null; let simulation: unknown = null;
      if (job.cancel_requested_at !== null || body.status === "cancelled") state = "CANCELLED";
      else if (body.status === "completed") {
        try {
          plan = validatePlan(body.plan);
          const sim = body.simulation as { engine?: unknown; ok?: unknown; modelSha256?: unknown; mjSteps?: unknown; simTime?: unknown; collisions?: unknown; stateDigest?: unknown } | undefined;
          if (!sim || typeof sim !== "object" || !["mock", "mujoco"].includes(String(sim.engine)) || sim.ok !== true) throw new PlanError("SIMULATION_MISSING", "A passing simulation report is required.");
          if (sim.engine === "mujoco") { // a "mujoco" label alone proves nothing: the report must carry the physical evidence a real run produces
            const hex64 = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
            if (!hex64(sim.modelSha256) || !hex64(sim.stateDigest) || !Number.isInteger(sim.mjSteps) || (sim.mjSteps as number) <= 0 || typeof sim.simTime !== "number" || !(sim.simTime > 0) || !Array.isArray(sim.collisions) || sim.collisions.length !== 0)
              throw new PlanError("SIMULATION_EVIDENCE_INVALID", "The MuJoCo report lacks the evidence of a real, collision-free run.");
          }
          simulation = sim; state = "COMPLETED";
        } catch (e) {
          if (!(e instanceof PlanError)) throw e;
          plan = null; diagnostic = { kind: "server_validation", ...e.toJSON() };
        }
      }
      // The verdict is decided here, from the validated plan and the MuJoCo report, never by the browser. A COMPLETED job is not a "pass".
      let criteria: unknown;
      const classroomAssignmentId = (job.result as { assignmentContext?: { classroomAssignmentId?: string } } | null)?.assignmentContext?.classroomAssignmentId;
      const practiceContext = (job.result as { practiceContext?: { assignmentId?: string; lessonId?: string; activityId?: string } } | null)?.practiceContext;
      if (state === "COMPLETED" && practiceContext?.assignmentId) {
        const found = await tx.$queryRawUnsafe<Array<{ criteria: unknown }>>(`SELECT a.constraints->'simulationCriteria' AS criteria FROM public.learning_assignments a WHERE a.id=$1::uuid`, practiceContext.assignmentId);
        criteria = found[0]?.criteria ?? undefined;
      } else if (state === "COMPLETED" && classroomAssignmentId) {
        const found = await tx.$queryRawUnsafe<Array<{ criteria: unknown }>>(
          `SELECT a.constraints->'simulationCriteria' AS criteria FROM public.learning_classroom_assignments ca JOIN public.learning_assignments a ON a.id=ca.assignment_id WHERE ca.id=$1::uuid`, classroomAssignmentId);
        criteria = found[0]?.criteria ?? undefined;
      }
      const evaluation = evaluatePythonRun({ state, plan, simulation, criteria });
      const result = { ...((job.result && typeof job.result === "object") ? job.result as Record<string, unknown> : {}), reportSha256: digest, simulation, deviceName: device.name, evaluation };
      const rows = await tx.$queryRawUnsafe<JobRow[]>(
        `UPDATE public.python_lab_jobs SET state=$2, plan=$3::jsonb, stdout=$4, diagnostic=$5::jsonb, result=$6::jsonb, finished_at=now(), updated_at=now(), lease_expires_at=NULL WHERE id=$1::uuid RETURNING ${COLS}`,
        id, state, plan === null ? null : JSON.stringify(plan), stdout, diagnostic === null ? null : JSON.stringify(diagnostic), JSON.stringify(result));
      await this.event(tx, id, job.state, state, "device", device.id, { reportSha256: digest });
      // A PASS in the Lesson is the evidence of a Guided Practice: the lesson completes when this was its last required activity. Nothing is graded or written to the Gradebook.
      if (practiceContext?.lessonId && practiceContext.activityId && evaluation.verdict === "PASS") {
        await this.progression.completeLessonWhenActivitiesDone(tx as never, job.learner_user_id, practiceContext.lessonId);
      }
      return project(rows[0]);
    });
    this.events?.simulationFinished(id);   // observation only; the same outcome is never announced twice
    return reported;
  }
}
