import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from "@nestjs/common";
import { NotificationEvents } from "../notifications/notification-events.service";
import { planSha256 } from "./execution-plan-hash";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import type { AuthenticatedDevice } from "../devices/device-provisioning.service";
import { LearningScopeService } from "../learning/learning-scope.service";
import { PlanError, validatePlan } from "./python-plan";
import { ownerPermits } from "../learning/robot-ownership";
import { CodingStudioService } from "./coding-studio.service";

/** Approvals no longer expire after a fixed window: an approval is valid until its Lab Session ends (start_before = session end). The per-run lease is the heartbeat (DEVICE_LOST_SECONDS). */
/** A claimed or running execution whose device has not been heard from for this long is closed, so the robot is not "busy" forever. */
export const DEVICE_LOST_SECONDS = 180;
const OPEN = ["APPROVED", "CLAIMED", "RUNNING"];
const FINAL = new Set(["COMPLETED", "FAILED", "STOPPED", "TIMED_OUT"]);
const ENDED = [...FINAL, "CANCELLED"];

export interface ExecutionRow {
  id: string; organization_id: string; classroom_id: string; submission_id: string | null; source_type?: string; coding_studio_request_id?: string | null; student_user_id: string; robot_id: string; lab_session_id: string;
  plan: unknown; plan_sha256: string; state: string; start_before: Date; device_id: string | null; stop_requested_at: Date | null; engine: string | null; physical: boolean;
  result_code: string | null; steps_done: number | null; created_at: Date; finished_at: Date | null;
  /** Migration AE. Undefined (not null) on a database that does not have it yet: the rerun feature is then off. */
  rerun_of?: string | null; rerun_granted_at?: Date | null; rerun_granted_by_user_id?: string | null; approved_by_user_id?: string;
}

/** What the server knows about a submission before an Instructor may send it to a robot. Grading is NOT part of it: approving never depends on a grade. */
export interface ApprovalEvidence { planKind: string | null; studentActive: boolean; jobFound: boolean; jobState: string | null; engine: string | null; verdict: string | null }
export type IneligibleCode = "NOT_A_PYTHON_PLAN" | "STUDENT_NOT_IN_CLASS" | "SIMULATION_MISSING" | "SIMULATION_NOT_COMPLETED" | "SIMULATION_NOT_MUJOCO";
const INELIGIBLE_TEXT: Record<IneligibleCode, string> = {
  NOT_A_PYTHON_PLAN: "Only a submitted Python or Blockly robot plan can be executed.",
  STUDENT_NOT_IN_CLASS: "The student is no longer an active member of this classroom.",
  SIMULATION_MISSING: "The simulation run behind this submission could not be found.",
  SIMULATION_NOT_COMPLETED: "The simulation run behind this submission did not complete.",
  SIMULATION_NOT_MUJOCO: "Only a program that was simulated with MuJoCo can be sent to a robot (this run used a different engine).",
};
export function approvalProblems(e: ApprovalEvidence): Array<{ code: IneligibleCode; message: string }> {
  const codes: IneligibleCode[] = [];
  if (e.planKind !== "so101_plan") codes.push("NOT_A_PYTHON_PLAN");
  if (!e.studentActive) codes.push("STUDENT_NOT_IN_CLASS");
  if (!e.jobFound) codes.push("SIMULATION_MISSING");
  else if (e.jobState !== "COMPLETED") codes.push("SIMULATION_NOT_COMPLETED");
  else if (e.engine !== "mujoco") codes.push("SIMULATION_NOT_MUJOCO");
  return codes.map((code) => ({ code, message: INELIGIBLE_TEXT[code] }));
}

/** Which kinds of execution a station asks for. A station that does not say gets ASSIGNMENT only: an older Desktop never receives a kind it cannot show or run. */
export const EXECUTION_SOURCES = ["ASSIGNMENT", "CODING_STUDIO"] as const;
export function requestedSources(value?: string): string[] {
  const asked = (value ?? "").split(",").map((v) => v.trim().toUpperCase().replace("-", "_")).filter((v) => (EXECUTION_SOURCES as readonly string[]).includes(v));
  return asked.length ? [...new Set(asked)] : ["ASSIGNMENT"];
}

const project = (r: ExecutionRow) => ({
  id: r.id, submissionId: r.submission_id, sourceType: r.source_type ?? "ASSIGNMENT", codingStudioRequestId: r.coding_studio_request_id ?? null, classroomId: r.classroom_id, robotId: r.robot_id, state: r.state, planSha256: r.plan_sha256, startBefore: r.start_before,
  stopRequested: r.stop_requested_at !== null, engine: r.engine, physical: r.physical, resultCode: r.result_code, stepsDone: r.steps_done, createdAt: r.created_at, finishedAt: r.finished_at,
  ...(r.rerun_of === undefined ? {} : { rerunOf: r.rerun_of, rerunGranted: r.rerun_of === null && r.rerun_granted_at != null }),
});

/** Result codes a Student may be told about, in words. Anything else (the Edge reports a free-form code) becomes a generic sentence: raw device codes never reach a Student. */
const STUDENT_NOTE: Record<string, string> = {
  NOT_STARTED_IN_TIME: "No operator started this demonstration before the approval expired.",
  DEVICE_LOST: "The robot station stopped reporting, so the demonstration was closed.",
  PLAN_REJECTED: "The robot station could not accept this program.",
};
const STUDENT_FAILED_NOTE = "The demonstration did not complete.";
/**
 * What a Student may see of an execution of their OWN submission: the state and its time, not which robot, device, classroom or plan hash was involved.
 * `physical:false` is a run on the fake follower (a rehearsal): the page must never present it as a real robot demonstration.
 */
export const projectForStudent = (r: ExecutionRow) => ({
  id: r.id, submissionId: r.submission_id, sourceType: r.source_type ?? "ASSIGNMENT", codingStudioRequestId: r.coding_studio_request_id ?? null, state: r.state, engine: r.engine, physical: r.physical, startBefore: r.start_before, stepsDone: r.steps_done, createdAt: r.created_at, finishedAt: r.finished_at,
  note: r.result_code ? (STUDENT_NOTE[r.result_code] ?? (r.state === "FAILED" || r.state === "TIMED_OUT" || r.state === "STOPPED" ? STUDENT_FAILED_NOTE : null)) : null,
});

export { planSha256 };

/**
 * WF-03: submitted Python plan -> Instructor approval -> Edge device. Submitting never starts anything: only an Instructor of the classroom can approve, and only
 * while that classroom holds an open Lab Session on an allocated and entitled robot. Disabled unless ROBOT_EXECUTION_ENABLED=true. Approvals are for the fake
 * follower unless the Instructor asks for the real robot AND ROBOT_PHYSICAL_EXECUTION_ENABLED=true; the Edge additionally needs a commissioning file.
 */
@Injectable()
export class RobotExecutionService {
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService, @Optional() private readonly events?: NotificationEvents, @Optional() private readonly codingStudio?: CodingStudioService) {}

  private async ready(): Promise<void> {
    const unavailable = () => new ServiceUnavailableException({ code: "ROBOT_EXECUTION_NOT_AVAILABLE", message: "Robot execution is not enabled on this server." });
    if (process.env.ROBOT_EXECUTION_ENABLED !== "true") throw unavailable();
    const [row] = await this.prisma.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.python_robot_executions') IS NOT NULL AS ok`;
    if (!row?.ok) throw unavailable();
  }

  /** The robot must be reserved by this classroom right now, still allocated to it and entitled to its school. */
  private async openSession(classroomId: string, robotId: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT s.id FROM public.classroom_lab_sessions s
      JOIN public.learning_classroom_robot_allocations al ON al.classroom_id=s.classroom_id AND al.robot_id=s.robot_id
      JOIN public.org_entitlements e ON e.robot_id=s.robot_id AND e.organization_id=s.organization_id AND e.resource_type='robot' AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now()) AND ${ownerPermits("e")}
      JOIN public.robots r ON r.id=s.robot_id AND r.status='available'
      WHERE s.classroom_id=${classroomId}::uuid AND s.robot_id=${robotId}::uuid AND s.state='active' AND s.expires_at>now() LIMIT 1`;
    return rows[0]?.id ?? null;
  }

  private async submissionContext(submissionId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ classroom_id: string; organization_id: string; student_user_id: string; robot_program: { kind?: string; steps?: unknown } | null }>>`
      SELECT ca.classroom_id, c.organization_id, s.learner_user_id AS student_user_id, s.submitted_program AS robot_program
      FROM public.learning_submissions s
      JOIN public.learning_assignment_attempts a ON a.id=s.attempt_id
      JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id
      JOIN public.learning_classrooms c ON c.id=ca.classroom_id
      WHERE s.id=${submissionId}::uuid AND s.status<>'draft'`;
    if (!rows[0]) throw new NotFoundException({ code: "SUBMISSION_NOT_FOUND", message: "Submission was not found." });
    return rows[0];
  }

  private instructorOf(user: AuthenticatedUser, classroomId: string) {
    return this.scope.assertTeacherClassroomPermission(user, classroomId, ["education.lab_session.manage"]);
  }

  /** Physical execution is a second, separate switch on top of ROBOT_EXECUTION_ENABLED. */
  private physicalEnabled() { return process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED === "true"; }
  private blockPhysical(): never { throw new ForbiddenException({ code: "PHYSICAL_EXECUTION_BLOCKED", message: "Physical execution is not enabled on this server." }); }

  async capabilities() { await this.ready(); return { physicalEnabled: this.physicalEnabled() }; }

  private async evidence(submissionId: string, context: { classroom_id: string; student_user_id: string; robot_program: { kind?: string } | null }): Promise<ApprovalEvidence> {
    const [row] = await this.prisma.$queryRaw<Array<{ student_active: boolean; job_id: string | null; job_state: string | null; engine: string | null; verdict: string | null }>>`
      SELECT EXISTS (
               SELECT 1 FROM public.learning_classroom_members cm JOIN public.memberships m ON m.id=cm.membership_id
               WHERE cm.classroom_id=${context.classroom_id}::uuid AND cm.user_id=${context.student_user_id}::uuid AND cm.classroom_role='student' AND cm.status='active'
                 AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS student_active,
             j.id::text AS job_id, j.state AS job_state, j.result->'simulation'->>'engine' AS engine, j.result->'evaluation'->>'verdict' AS verdict
      FROM public.learning_submissions s
      LEFT JOIN public.python_lab_jobs j ON j.id::text = s.submitted_workspace->>'jobId' AND j.learner_user_id = s.learner_user_id
      WHERE s.id=${submissionId}::uuid`;
    return { planKind: context.robot_program?.kind ?? null, studentActive: row?.student_active === true, jobFound: Boolean(row?.job_id), jobState: row?.job_state ?? null, engine: row?.engine ?? null, verdict: row?.verdict ?? null };
  }

  /** Instructor view: may this submission be approved for a robot, and if not, why. Read only; the same rules approve() enforces. */
  async eligibility(user: AuthenticatedUser, submissionId: string) {
    await this.ready();
    const context = await this.submissionContext(submissionId);
    await this.instructorOf(user, context.classroom_id);
    const evidence = await this.evidence(submissionId, context);
    const problems = approvalProblems(evidence);
    return { eligible: problems.length === 0, problems, simulation: { engine: evidence.engine, state: evidence.jobState, verdict: evidence.verdict } };
  }

  async approve(user: AuthenticatedUser, submissionId: string, dto: { robotId: string; physical?: boolean }) {
    await this.ready();
    const physical = dto.physical === true;
    if (physical && !this.physicalEnabled()) this.blockPhysical();
    const context = await this.submissionContext(submissionId);
    await this.instructorOf(user, context.classroom_id);
    const problems = approvalProblems(await this.evidence(submissionId, context));
    if (problems.length) throw new ConflictException({ code: problems[0]!.code, message: problems[0]!.message, problems });
    let plan: unknown;
    try { plan = validatePlan({ schema: "vista.so101-plan", schemaVersion: "1.0", steps: context.robot_program?.steps }); }
    catch (error) { if (error instanceof PlanError) throw new ConflictException({ code: "PLAN_REJECTED", message: error.message }); throw error; }
    const sessionId = await this.openSession(context.classroom_id, dto.robotId);
    if (!sessionId) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "Start a Lab Session for an allocated, entitled robot of this classroom first." });
    await this.expire();
    // One open approval per submission (several submissions may wait for the same robot). A finished or cancelled one never blocks a new approval.
    const [open] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.python_robot_executions WHERE submission_id=${submissionId}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING') LIMIT 1`;
    if (open) throw new ConflictException({ code: "ALREADY_APPROVED", message: "This submission already has an approval waiting or running." });
    try {
      // The approval is a durable decision for this Lab Session: it stays in the Operator queue until the session ends (start_before = session end), not for a few minutes.
      // The short, per-run lease is the one the device holds after the Operator confirmed (claim -> heartbeat; DEVICE_LOST_SECONDS).
      const rows = await this.prisma.$queryRaw<ExecutionRow[]>`
        INSERT INTO public.python_robot_executions(organization_id,classroom_id,submission_id,student_user_id,robot_id,lab_session_id,approved_by_user_id,plan,plan_sha256,start_before,physical)
        SELECT ${context.organization_id}::uuid,${context.classroom_id}::uuid,${submissionId}::uuid,${context.student_user_id}::uuid,${dto.robotId}::uuid,s.id,${user.vistaUserId}::uuid,
                ${JSON.stringify(plan)}::jsonb,${planSha256(plan)},s.expires_at,${physical}::boolean
        FROM public.classroom_lab_sessions s WHERE s.id=${sessionId}::uuid
        RETURNING *`;
      this.events?.executionApproved(rows[0]!.id);   // observation only: the approval above is already committed
      return project(rows[0]!);
    } catch (error) {
      if (/ux_python_robot_executions_one_open_per_robot|23505/.test(String((error as Error).message))) throw new ConflictException({ code: "ROBOT_BUSY", message: "This robot already has an execution waiting or running." });
      throw error;
    }
  }

  /**
   * The Instructor's other decision: REJECT PHYSICAL EXECUTION. Recorded (a CANCELLED row with result_code REJECTED_BY_INSTRUCTOR for this exact submission and robot), never
   * queued and never offered to the Operator. A grade is untouched. A waiting or running approval must be revoked (stop) first.
   */
  async reject(user: AuthenticatedUser, submissionId: string, dto: { robotId: string }) {
    await this.ready();
    const context = await this.submissionContext(submissionId);
    await this.instructorOf(user, context.classroom_id);
    const sessionId = await this.openSession(context.classroom_id, dto.robotId);
    if (!sessionId) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "Start a Lab Session for an allocated, entitled robot of this classroom first." });
    await this.expire();
    const [open] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.python_robot_executions WHERE submission_id=${submissionId}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING') LIMIT 1`;
    if (open) throw new ConflictException({ code: "ALREADY_APPROVED", message: "This submission has an approval waiting or running. Revoke it before rejecting." });
    const empty = {};
    const rows = await this.prisma.$queryRaw<ExecutionRow[]>`
      INSERT INTO public.python_robot_executions(organization_id,classroom_id,submission_id,student_user_id,robot_id,lab_session_id,approved_by_user_id,plan,plan_sha256,start_before,physical,state,result_code,finished_at)
      VALUES (${context.organization_id}::uuid,${context.classroom_id}::uuid,${submissionId}::uuid,${context.student_user_id}::uuid,${dto.robotId}::uuid,${sessionId}::uuid,${user.vistaUserId}::uuid,
              ${JSON.stringify(empty)}::jsonb,${planSha256(empty)},now(),false,'CANCELLED','REJECTED_BY_INSTRUCTOR',now())
      RETURNING *`;
    return project(rows[0]!);
  }

  // ---------------------------------------------------------------- Coding Studio source: the SAME pipeline (approval, Operator queue, claim, result), another kind of source
  private cs(): CodingStudioService {
    if (!this.codingStudio) throw new ServiceUnavailableException({ code: "CODING_STUDIO_NOT_AVAILABLE", message: "Coding Studio requests are not enabled on this server." });
    return this.codingStudio;
  }

  /** The facts an approval of a Coding Studio revision rests on: the live simulation job still belongs to the Student and matches the frozen snapshot, and the Student is still in the class. */
  private async codingEvidence(row: { classroom_id: string; student_user_id: string; python_lab_job_id: string; source_sha256: string; plan: unknown; plan_sha256: string }): Promise<ApprovalEvidence & { snapshotIntact: boolean }> {
    const [e] = await this.prisma.$queryRaw<Array<{ student_active: boolean; job_id: string | null; job_state: string | null; engine: string | null; verdict: string | null; job_sha: string | null }>>`
      SELECT EXISTS (
               SELECT 1 FROM public.learning_classroom_members cm JOIN public.memberships m ON m.id=cm.membership_id
               WHERE cm.classroom_id=${row.classroom_id}::uuid AND cm.user_id=${row.student_user_id}::uuid AND cm.classroom_role='student' AND cm.status='active'
                 AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())) AS student_active,
             j.id::text AS job_id, j.state AS job_state, j.result->'simulation'->>'engine' AS engine, j.result->'evaluation'->>'verdict' AS verdict, j.source_sha256 AS job_sha
      FROM (SELECT 1) x LEFT JOIN public.python_lab_jobs j ON j.id=${row.python_lab_job_id}::uuid AND j.learner_user_id=${row.student_user_id}::uuid`;
    let planOk = false;
    try { planOk = planSha256(validatePlan({ schema: "vista.so101-plan", schemaVersion: "1.0", steps: (row.plan as { steps?: unknown })?.steps })) === row.plan_sha256; } catch { planOk = false; }
    return { planKind: "so101_plan", studentActive: e?.student_active === true, jobFound: Boolean(e?.job_id), jobState: e?.job_state ?? null, engine: e?.engine ?? null, verdict: e?.verdict ?? null,
      snapshotIntact: planOk && e?.job_sha === row.source_sha256 };
  }

  async eligibilityCodingStudio(user: AuthenticatedUser, requestId: string) {
    await this.ready();
    const { row, superseded } = await this.cs().approvalContext(user, requestId);
    await this.instructorOf(user, row.classroom_id);
    const evidence = await this.codingEvidence(row);
    const problems: Array<{ code: string; message: string }> = [...approvalProblems(evidence)];
    if (!evidence.snapshotIntact) problems.push({ code: "SNAPSHOT_MISMATCH", message: "The submitted program no longer matches its simulation evidence." });
    if (superseded) problems.push({ code: "REVISION_SUPERSEDED", message: "The student sent a newer revision. Review that one instead." });
    if (row.review_status === "REJECTED" || row.review_status === "CHANGES_REQUESTED") problems.push({ code: "REVIEW_NOT_APPROVABLE", message: "This request was rejected or sent back for changes; it cannot be sent to a robot." });
    return { eligible: problems.length === 0, problems, simulation: { engine: evidence.engine, state: evidence.jobState, verdict: evidence.verdict } };
  }

  async forCodingStudio(user: AuthenticatedUser, requestId: string) {
    await this.ready();
    const { row } = await this.cs().approvalContext(user, requestId);
    await this.instructorOf(user, row.classroom_id);
    await this.expire();
    const rows = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE coding_studio_request_id=${requestId}::uuid ORDER BY created_at DESC LIMIT 20`;
    return rows.map(project);
  }

  async approveCodingStudio(user: AuthenticatedUser, requestId: string, dto: { robotId: string; physical?: boolean }) {
    await this.ready();
    const physical = dto.physical === true;
    if (physical && !this.physicalEnabled()) this.blockPhysical();
    const { row, superseded } = await this.cs().approvalContext(user, requestId);
    await this.instructorOf(user, row.classroom_id);
    if (superseded) throw new ConflictException({ code: "REVISION_SUPERSEDED", message: "The student sent a newer revision. Review that one instead." });
    if (row.review_status === "REJECTED" || row.review_status === "CHANGES_REQUESTED") throw new ConflictException({ code: "REVIEW_NOT_APPROVABLE", message: "This request was rejected or sent back for changes; it cannot be sent to a robot." });
    const evidence = await this.codingEvidence(row);
    const problems = approvalProblems(evidence);
    if (problems.length) throw new ConflictException({ code: problems[0]!.code, message: problems[0]!.message, problems });
    if (!evidence.snapshotIntact) throw new ConflictException({ code: "SNAPSHOT_MISMATCH", message: "The submitted program no longer matches its simulation evidence." });
    let plan: unknown;
    try { plan = validatePlan({ schema: "vista.so101-plan", schemaVersion: "1.0", steps: (row.plan as { steps?: unknown })?.steps }); }
    catch (error) { if (error instanceof PlanError) throw new ConflictException({ code: "PLAN_REJECTED", message: error.message }); throw error; }
    const sessionId = await this.openSession(row.classroom_id, dto.robotId);
    if (!sessionId) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "Start a Lab Session for an allocated, entitled robot of this classroom first." });
    await this.expire();
    const existing = async () => (await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE coding_studio_request_id=${requestId}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING') LIMIT 1`)[0];
    const sameAs = (open: ExecutionRow) => open.robot_id === dto.robotId && open.physical === physical;
    const open = await existing();
    // A retry or double click returns the approval already waiting (same robot and kind); a different robot or kind is refused, never silently queued twice.
    if (open) { if (sameAs(open)) return { ...project(open), alreadyApproved: true }; throw new ConflictException({ code: "ALREADY_APPROVED", message: "This program already has an approval waiting or running." }); }
    try {
      const rows = await this.prisma.$queryRaw<ExecutionRow[]>`
        INSERT INTO public.python_robot_executions(organization_id,classroom_id,source_type,coding_studio_request_id,student_user_id,robot_id,lab_session_id,approved_by_user_id,plan,plan_sha256,start_before,physical)
        SELECT ${row.organization_id}::uuid,${row.classroom_id}::uuid,'CODING_STUDIO',${requestId}::uuid,${row.student_user_id}::uuid,${dto.robotId}::uuid,s.id,${user.vistaUserId}::uuid,
               ${JSON.stringify(plan)}::jsonb,${row.plan_sha256},s.expires_at,${physical}::boolean
        FROM public.classroom_lab_sessions s WHERE s.id=${sessionId}::uuid
        RETURNING *`;
      await this.cs().recordApproval(user.vistaUserId, requestId, "ROBOT_APPROVED", { executionId: rows[0]!.id, robotId: dto.robotId, physical });
      this.events?.executionApproved(rows[0]!.id);
      return { ...project(rows[0]!), alreadyApproved: false };
    } catch (error) {
      const message = String((error as Error).message);
      if (/ux_python_robot_executions_one_open_per_coding_request/.test(message)) { const again = await existing(); if (again && sameAs(again)) return { ...project(again), alreadyApproved: true }; throw new ConflictException({ code: "ALREADY_APPROVED", message: "This program already has an approval waiting or running." }); }
      if (/ux_python_robot_executions_one_(open|active)_per_robot|23505/.test(message)) throw new ConflictException({ code: "ROBOT_BUSY", message: "This robot already has an execution running." });
      throw error;
    }
  }

  /** The Instructor's other decision for a Coding Studio revision: recorded, never queued, never offered to an Operator. */
  async rejectCodingStudio(user: AuthenticatedUser, requestId: string, dto: { robotId: string }) {
    await this.ready();
    const { row } = await this.cs().approvalContext(user, requestId);
    await this.instructorOf(user, row.classroom_id);
    const sessionId = await this.openSession(row.classroom_id, dto.robotId);
    if (!sessionId) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "Start a Lab Session for an allocated, entitled robot of this classroom first." });
    await this.expire();
    const [open] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.python_robot_executions WHERE coding_studio_request_id=${requestId}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING') LIMIT 1`;
    if (open) throw new ConflictException({ code: "ALREADY_APPROVED", message: "This program has an approval waiting or running. Revoke it before rejecting." });
    const empty = {};
    const rows = await this.prisma.$queryRaw<ExecutionRow[]>`
      INSERT INTO public.python_robot_executions(organization_id,classroom_id,source_type,coding_studio_request_id,student_user_id,robot_id,lab_session_id,approved_by_user_id,plan,plan_sha256,start_before,physical,state,result_code,finished_at)
      VALUES (${row.organization_id}::uuid,${row.classroom_id}::uuid,'CODING_STUDIO',${requestId}::uuid,${row.student_user_id}::uuid,${dto.robotId}::uuid,${sessionId}::uuid,${user.vistaUserId}::uuid,
              ${JSON.stringify(empty)}::jsonb,${planSha256(empty)},now(),false,'CANCELLED','REJECTED_BY_INSTRUCTOR',now())
      RETURNING *`;
    await this.cs().recordApproval(user.vistaUserId, requestId, "ROBOT_REJECTED", { robotId: dto.robotId });
    this.events?.codingRobotDeclined(requestId, rows[0]!.id);   // observation only
    return project(rows[0]!);
  }

  /** Approvals nobody started in time end as TIMED_OUT (evaluated on use; no scheduler). */
  private async expire() {
    await this.prisma.$executeRaw`UPDATE public.python_robot_executions SET state='TIMED_OUT', result_code='NOT_STARTED_IN_TIME', finished_at=now(), updated_at=now() WHERE state='APPROVED' AND start_before<=now()`;
    await this.prisma.$executeRaw`UPDATE public.python_robot_executions SET state='FAILED', result_code='DEVICE_LOST', finished_at=now(), updated_at=now()
      WHERE state IN ('CLAIMED','RUNNING') AND updated_at <= now() - (${DEVICE_LOST_SECONDS}::int * interval '1 second')`;
  }

  async forSubmission(user: AuthenticatedUser, submissionId: string) {
    await this.ready();
    const context = await this.submissionContext(submissionId);
    const owner = context.student_user_id === user.vistaUserId;
    if (!owner) await this.instructorOf(user, context.classroom_id);
    await this.expire();
    const rows = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE submission_id=${submissionId}::uuid ORDER BY created_at DESC LIMIT 20`;
    return owner ? rows.map(projectForStudent) : rows.map(project);
  }

  async mine(user: AuthenticatedUser) {
    await this.ready();
    await this.expire();
    const rows = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE student_user_id=${user.vistaUserId}::uuid AND source_type='ASSIGNMENT' ORDER BY created_at DESC LIMIT 50`;
    return rows.map(projectForStudent);
  }

  /** Stop is never gated on the Lab Session or on state transitions of anyone else. */
  async stop(user: AuthenticatedUser, executionId: string) {
    await this.ready();
    const [row] = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE id=${executionId}::uuid`;
    if (!row) throw new NotFoundException({ code: "EXECUTION_NOT_FOUND", message: "Execution was not found." });
    await this.instructorOf(user, row.classroom_id);
    const [updated] = await this.prisma.$queryRaw<ExecutionRow[]>`
      UPDATE public.python_robot_executions SET stop_requested_at=COALESCE(stop_requested_at,now()), updated_at=now(),
        state=CASE WHEN state='APPROVED' THEN 'CANCELLED' ELSE state END, finished_at=CASE WHEN state='APPROVED' THEN now() ELSE finished_at END
      WHERE id=${executionId}::uuid RETURNING *`;
    if (updated!.state === "CANCELLED") this.events?.executionFinished(executionId);   // a running execution is reported when the station sends its STOPPED result
    return project(updated!);
  }

  // ---------------------------------------------------------------- Edge device (its own organisation only)
  async pending(device: AuthenticatedDevice) { return (await this.queue(device)).executions; }

  /**
   * The Operator's approved-programs queue for the ONE robot this device is bound to: every APPROVED execution whose Lab Session is still active, oldest first,
   * paged with a keyset cursor (no row is skipped or repeated while the queue changes). Optional filters: classroomId, labSessionId, q (student, code, assignment, course).
   */
  async queue(device: AuthenticatedDevice, query: { limit?: number; cursor?: string; classroomId?: string; labSessionId?: string; q?: string; sources?: string } = {}) {
    await this.ready();
    await this.expire();
    // SEC-1 (F-B): a device only sees executions of the ONE robot it is bound to. An unbound device sees nothing: it is never a default for every robot of the school.
    if (!device.robotId) return { executions: [], nextCursor: null as string | null, total: 0 };
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 50) || 50, 1), 100);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const classroomId = query.classroomId && uuid.test(query.classroomId) ? query.classroomId : null;
    const labSessionId = query.labSessionId && uuid.test(query.labSessionId) ? query.labSessionId : null;
    const text = (query.q ?? "").trim().slice(0, 80);
    const sources = requestedSources(query.sources);
    let after: { at: string; id: string } | null = null;
    if (query.cursor) {
      try { const [at, id] = Buffer.from(query.cursor, "base64url").toString("utf8").split("|"); if (at && id && uuid.test(id) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:?\d{2})?$/.test(at)) after = { at, id }; }
      catch { /* an unreadable cursor starts from the beginning */ }
    }
    const filter = `e.organization_id=$1::uuid AND e.robot_id=$2::uuid AND e.state='APPROVED'
      AND EXISTS (SELECT 1 FROM public.classroom_lab_sessions s WHERE s.id=e.lab_session_id AND s.state='active' AND s.expires_at>now())
      AND NOT EXISTS (SELECT 1 FROM public.learning_submissions s0
          JOIN public.learning_assignment_attempts a0 ON a0.id=s0.attempt_id
          JOIN public.learning_submissions s1 ON s1.learner_user_id=s0.learner_user_id AND s1.assignment_id=s0.assignment_id AND s1.status<>'draft' AND s1.submitted_at > s0.submitted_at
          JOIN public.learning_assignment_attempts a1 ON a1.id=s1.attempt_id AND a1.classroom_assignment_id=a0.classroom_assignment_id
          WHERE s0.id=e.submission_id)
      AND e.source_type = ANY($6::text[])
      AND ($3::uuid IS NULL OR e.classroom_id=$3::uuid) AND ($4::uuid IS NULL OR e.lab_session_id=$4::uuid)
      AND ($5::text = '' OR EXISTS (SELECT 1 FROM public.users u WHERE u.id=e.student_user_id AND u.full_name ILIKE '%'||$5||'%')
          OR EXISTS (SELECT 1 FROM public.education_school_user_profiles sp WHERE sp.user_id=e.student_user_id AND sp.organization_id=e.organization_id AND sp.student_code ILIKE '%'||$5||'%')
          OR EXISTS (SELECT 1 FROM public.learning_submissions s2 JOIN public.learning_assignments a ON a.id=s2.assignment_id WHERE s2.id=e.submission_id AND a.title ILIKE '%'||$5||'%')
          OR EXISTS (SELECT 1 FROM public.coding_studio_requests cs0 WHERE cs0.id=e.coding_studio_request_id AND cs0.title ILIKE '%'||$5||'%'))`;
    const base = [device.organizationId, device.robotId, classroomId, labSessionId, text, sources];
    const [count] = await this.prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM public.python_robot_executions e WHERE ${filter}`, ...base);
    const rows = await this.prisma.$queryRawUnsafe<Array<ExecutionRow & { cursor_at: string }>>(
      `SELECT e.*, e.created_at::text AS cursor_at FROM public.python_robot_executions e WHERE ${filter} AND ($7::timestamptz IS NULL OR (e.created_at, e.id) > ($7::timestamptz, $8::uuid))
       ORDER BY e.created_at, e.id LIMIT ${limit + 1}`, ...base, after?.at ?? null, after?.id ?? null);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit && last ? Buffer.from(`${last.cursor_at}|${last.id}`, "utf8").toString("base64url") : null;
    const context = await this.describe(page.map((r) => r.id));
    return { executions: page.map((r) => ({ ...project(r), plan: r.plan, context: context.get(r.id) ?? null })), nextCursor, total: count?.n ?? 0 };
  }

  /**
   * The Lab Session view of the station: every execution an Instructor approved (waiting, running, finished, expired or cancelled) in the Lab Session(s) now
   * open on the robot this device is bound to. Read only apart from the same expiry every read applies. It never replaces the queue: only `queue` offers
   * something to run. When the Lab Session ends this list is empty; history stays where it was.
   */
  async labSession(device: AuthenticatedDevice, user: AuthenticatedUser, sourcesParam?: string) {
    await this.ready();
    this.assertOperator(device, user);
    const none = { sessions: [] as Array<{ id: string; classroomName: string; expiresAt: Date }>, executions: [] as unknown[], truncated: false };
    if (!device.robotId) return none;
    await this.expire();
    const sessions = await this.prisma.$queryRaw<Array<{ id: string; classroomName: string; expiresAt: Date }>>`
      SELECT s.id, c.name AS "classroomName", s.expires_at AS "expiresAt" FROM public.classroom_lab_sessions s JOIN public.learning_classrooms c ON c.id=s.classroom_id
      WHERE s.organization_id=${device.organizationId}::uuid AND s.robot_id=${device.robotId}::uuid AND s.state='active' AND s.expires_at>now()`;
    if (!sessions.length) return none;
    const limit = 200;
    // a rejected submission was never approved, so it is not part of this list
    const rows = await this.prisma.$queryRawUnsafe<Array<ExecutionRow & { source: string | null }>>(
      `SELECT e.*, COALESCE(s.submitted_workspace->>'source', cs.source_code) AS source FROM public.python_robot_executions e LEFT JOIN public.learning_submissions s ON s.id=e.submission_id
       LEFT JOIN public.coding_studio_requests cs ON cs.id=e.coding_studio_request_id
       WHERE e.organization_id=$1::uuid AND e.robot_id=$2::uuid AND e.lab_session_id = ANY($3::uuid[]) AND e.result_code IS DISTINCT FROM 'REJECTED_BY_INSTRUCTOR' AND e.source_type = ANY($4::text[])
       ORDER BY e.created_at DESC, e.id LIMIT ${limit + 1}`, device.organizationId, device.robotId, sessions.map((s) => s.id), requestedSources(sourcesParam));
    const page = rows.slice(0, limit);
    const context = await this.describe(page.map((r) => r.id));
    return { sessions, truncated: rows.length > limit,
      executions: await this.withRerun(page, page.map((r) => ({ ...project(r), plan: r.plan, source: typeof r.source === "string" ? r.source.slice(0, 20000) : null, context: context.get(r.id) ?? null }))) };
  }

  /**
   * Read only: ended executions of this device's robot, so the Operator can still look back after the Lab Session closed. Narrower than the open-session view:
   * only classrooms the Operator manages (their own as Instructor, the school's as School Admin). Nothing here can be claimed: every row is in a terminal state.
   * `started` separates a run that a station took from an approval that ended (expired, cancelled, stopped) before anything ran.
   */
  async history(device: AuthenticatedDevice, user: AuthenticatedUser, sourcesParam?: string) {
    await this.ready();
    this.assertOperator(device, user);
    const none = { executions: [] as unknown[], truncated: false };
    if (!device.robotId) return none;
    await this.expire();
    const classrooms = await this.prisma.$queryRaw<Array<{ classroomId: string }>>`
      SELECT DISTINCT e.classroom_id AS "classroomId" FROM public.python_robot_executions e WHERE e.organization_id=${device.organizationId}::uuid AND e.robot_id=${device.robotId}::uuid`;
    const allowed: string[] = [];
    for (const { classroomId } of classrooms) if (await this.scope.canManageClassroom(user, classroomId)) allowed.push(classroomId);
    if (!allowed.length) return none;
    const limit = 200;
    const rows = await this.prisma.$queryRawUnsafe<Array<ExecutionRow & { source: string | null }>>(
      `SELECT e.*, COALESCE(s.submitted_workspace->>'source', cs.source_code) AS source FROM public.python_robot_executions e LEFT JOIN public.learning_submissions s ON s.id=e.submission_id
       LEFT JOIN public.coding_studio_requests cs ON cs.id=e.coding_studio_request_id
       WHERE e.organization_id=$1::uuid AND e.robot_id=$2::uuid AND e.classroom_id = ANY($3::uuid[]) AND e.state = ANY($4::text[]) AND e.result_code IS DISTINCT FROM 'REJECTED_BY_INSTRUCTOR' AND e.source_type = ANY($5::text[])
       ORDER BY COALESCE(e.finished_at, e.created_at) DESC, e.id LIMIT ${limit + 1}`, device.organizationId, device.robotId, allowed, ENDED, requestedSources(sourcesParam));
    const page = rows.slice(0, limit);
    const context = await this.describe(page.map((r) => r.id));
    return { truncated: rows.length > limit,
      executions: await this.withRerun(page, page.map((r) => ({ ...project(r), started: r.device_id !== null, plan: r.plan, source: typeof r.source === "string" ? r.source.slice(0, 20000) : null, context: context.get(r.id) ?? null }))) };
  }

  // ---------------------------------------------------------------- Running an approved program again
  // An approval is for ONE run. Only an explicit, separate Instructor decision (rerun_granted_at on the original approval) lets the Operator run it again,
  // and only inside the Lab Session it was approved in. Every run is its own execution row; earlier rows are never changed.

  private async assertRerunSchema() {
    const [row] = await this.prisma.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.ux_python_robot_executions_one_open_rerun') IS NOT NULL AS ok`;
    if (!row?.ok) throw new ServiceUnavailableException({ code: "RERUN_NOT_AVAILABLE", message: "Running a program again is not enabled on this server yet." });
  }

  /** The original approval, only while the permission holds: granted, not withdrawn, and no Instructor stop on any run of it since the grant. */
  private async grantedRoot(rootId: string): Promise<ExecutionRow | null> {
    const [root] = await this.prisma.$queryRaw<ExecutionRow[]>`
      SELECT r.* FROM public.python_robot_executions r WHERE r.id=${rootId}::uuid AND r.rerun_of IS NULL AND r.rerun_granted_at IS NOT NULL AND r.state<>'CANCELLED'
        AND NOT EXISTS (SELECT 1 FROM public.python_robot_executions x WHERE (x.id=r.id OR x.rerun_of=r.id) AND x.stop_requested_at >= r.rerun_granted_at)`;
    return root ?? null;
  }

  /** Instructor only: allow (or withdraw) running this approval again during its Lab Session. */
  async setRerunGrant(user: AuthenticatedUser, executionId: string, allowed: boolean) {
    await this.ready();
    await this.assertRerunSchema();
    const [row] = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE id=${executionId}::uuid`;
    if (!row) throw new NotFoundException({ code: "EXECUTION_NOT_FOUND", message: "Execution was not found." });
    await this.instructorOf(user, row.classroom_id);
    const rootId = row.rerun_of ?? row.id;
    if (!allowed) {
      await this.prisma.$executeRaw`UPDATE public.python_robot_executions SET state='CANCELLED', result_code='RERUN_REVOKED', finished_at=now(), updated_at=now() WHERE rerun_of=${rootId}::uuid AND state='APPROVED'`;
      const [updated] = await this.prisma.$queryRaw<ExecutionRow[]>`UPDATE public.python_robot_executions SET rerun_granted_at=NULL, rerun_granted_by_user_id=NULL WHERE id=${rootId}::uuid RETURNING *`;
      return project(updated!);
    }
    await this.expire();
    const [root] = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE id=${rootId}::uuid`;
    if (root!.state === "CANCELLED" || root!.state === "TIMED_OUT") throw new ConflictException({ code: "NOT_RERUNNABLE", message: "A cancelled, rejected or expired approval cannot be run again. Approve the program again." });
    if ((await this.openSession(root!.classroom_id, root!.robot_id)) !== root!.lab_session_id) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "The Lab Session of this approval has ended." });
    if (root!.physical && !this.physicalEnabled()) this.blockPhysical();
    const [updated] = await this.prisma.$queryRaw<ExecutionRow[]>`UPDATE public.python_robot_executions SET rerun_granted_at=now(), rerun_granted_by_user_id=${user.vistaUserId}::uuid WHERE id=${rootId}::uuid RETURNING *`;
    return project(updated!);
  }

  /** The Operator at the station queues ONE more run of an approved program that has already run. Nothing moves: the run still needs claim, as any other. */
  async rerun(device: AuthenticatedDevice, user: AuthenticatedUser, executionId: string) {
    await this.ready();
    await this.assertRerunSchema();
    this.assertOperator(device, user);
    await this.expire();
    const source = await this.deviceRow(device, executionId);
    if (!source.device_id || !["COMPLETED", "FAILED", "STOPPED", "TIMED_OUT"].includes(source.state)) throw new ConflictException({ code: "NOT_RERUNNABLE", message: "Only a program that has already run at a station can be run again." });
    const root = await this.grantedRoot(source.rerun_of ?? source.id);
    if (!root) throw new ConflictException({ code: "RERUN_NOT_GRANTED", message: "The Instructor has not allowed this program to be run again." });
    if ((await this.openSession(root.classroom_id, root.robot_id)) !== root.lab_session_id) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "The Lab Session of this approval has ended." });
    if (root.physical && !this.physicalEnabled()) this.blockPhysical();
    await this.assertStillApproved(root);   // same submission, same frozen plan, not superseded, student still in the class
    const openRows = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE robot_id=${root.robot_id}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING')`;
    if (openRows.some((r) => r.state !== "APPROVED")) throw new ConflictException({ code: "ROBOT_BUSY", message: "This robot is running a program. Wait for it to finish." });
    const waiting = openRows.find((r) => r.rerun_of === root.id);
    if (waiting) return { ...project(waiting), alreadyQueued: true };
    const sameProgram = openRows.some((r) => (root.submission_id && r.submission_id === root.submission_id) || (root.coding_studio_request_id && r.coding_studio_request_id === root.coding_studio_request_id));
    if (sameProgram) throw new ConflictException({ code: "ALREADY_APPROVED", message: "This program already has an approval waiting." });
    try {
      // copied inside the database from the original row, so the plan and its hash are exactly what was approved
      const [created] = await this.prisma.$queryRaw<ExecutionRow[]>`
        INSERT INTO public.python_robot_executions(organization_id,classroom_id,source_type,submission_id,coding_studio_request_id,student_user_id,robot_id,lab_session_id,approved_by_user_id,plan,plan_sha256,start_before,physical,rerun_of)
        SELECT organization_id,classroom_id,source_type,submission_id,coding_studio_request_id,student_user_id,robot_id,lab_session_id,rerun_granted_by_user_id,plan,plan_sha256,start_before,physical,id
        FROM public.python_robot_executions WHERE id=${root.id}::uuid AND rerun_granted_at IS NOT NULL
        RETURNING *`;
      if (!created) throw new ConflictException({ code: "RERUN_NOT_GRANTED", message: "The permission to run this program again has been withdrawn." });
      return { ...project(created), alreadyQueued: false };
    } catch (error) {
      if (!/ux_python_robot_executions_one_open|23505/.test(String((error as Error).message))) throw error;
      const [again] = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE rerun_of=${root.id}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING') LIMIT 1`;
      if (again) return { ...project(again), alreadyQueued: true };
      throw new ConflictException({ code: "ALREADY_APPROVED", message: "This program already has an approval waiting." });
    }
  }

  /** What the station shows beside each run: may it run again (and why not), how often it ran and when last. Left out on a database without migration AE. */
  private async withRerun<T extends { id: string; state: string }>(rows: ExecutionRow[], views: T[]): Promise<Array<T & { rerunAllowed?: boolean; rerunBlockedReason?: string | null; runCount?: number; lastRunAt?: Date | null }>> {
    if (!rows.length || rows[0]!.rerun_of === undefined) return views;
    const roots = [...new Set(rows.map((r) => r.rerun_of ?? r.id))];
    const facts = await this.prisma.$queryRawUnsafe<Array<{ root: string; runs: number; last: Date | null; granted: boolean; open: boolean; session_open: boolean }>>(
      `SELECT r.id AS root,
              (SELECT count(*)::int FROM public.python_robot_executions x WHERE (x.id=r.id OR x.rerun_of=r.id) AND x.device_id IS NOT NULL) AS runs,
              (SELECT max(COALESCE(x.finished_at,x.updated_at)) FROM public.python_robot_executions x WHERE (x.id=r.id OR x.rerun_of=r.id) AND x.device_id IS NOT NULL) AS last,
              (r.rerun_granted_at IS NOT NULL AND r.state<>'CANCELLED' AND NOT EXISTS (SELECT 1 FROM public.python_robot_executions x WHERE (x.id=r.id OR x.rerun_of=r.id) AND x.stop_requested_at >= r.rerun_granted_at)) AS granted,
              EXISTS (SELECT 1 FROM public.python_robot_executions x WHERE (x.id=r.id OR x.rerun_of=r.id) AND x.state IN ('APPROVED','CLAIMED','RUNNING')) AS open,
              EXISTS (SELECT 1 FROM public.classroom_lab_sessions s WHERE s.id=r.lab_session_id AND s.state='active' AND s.expires_at>now()) AS session_open
         FROM public.python_robot_executions r WHERE r.id = ANY($1::uuid[])`, roots);
    const byRoot = new Map(facts.map((f) => [f.root, f]));
    return views.map((view, i) => {
      const f = byRoot.get(rows[i]!.rerun_of ?? rows[i]!.id);
      if (!f) return view;
      const reason = !rows[i]!.device_id ? "NOT_RERUNNABLE" : !f.session_open ? "LAB_SESSION_REQUIRED" : !f.granted ? "RERUN_NOT_GRANTED" : f.open ? "ALREADY_APPROVED" : null;
      return { ...view, rerunAllowed: reason === null, rerunBlockedReason: reason, runCount: f.runs, lastRunAt: f.last };
    });
  }

  private assertOperator(device: AuthenticatedDevice, user: AuthenticatedUser) {
    const operator = user.memberships.some((m) => m.organizationId === device.organizationId && m.status === "active"
      && (m.roleCode === "instructor" || m.roleCode === "school_admin") && m.permissions.includes("robot.control"));
    if (!operator) throw new ForbiddenException({ code: "OPERATOR_NOT_AUTHORIZED", message: "Operator access to this school's robot is required." });
  }

  /** What the Operator must see before confirming: whose program, which assignment and version, which robot, and the evidence it was simulated. */
  private async describe(ids: string[]) {
    if (!ids.length) return new Map<string, Record<string, unknown>>();
    const rows = await this.prisma.$queryRawUnsafe<Array<Record<string, any>>>(
      `SELECT e.id, e.source_type, u.full_name AS student_name, sp.student_code, c.name AS classroom_name, co.title AS course_title, a.title AS assignment_title,
              pv.version_number, COALESCE(s.submitted_at, cs.created_at) AS submitted_at, COALESCE(s.submitted_workspace->>'sourceSha256', cs.source_sha256) AS source_sha256,
              COALESCE(s.submitted_workspace->>'language', cs.language) AS language, cs.title AS program_title, cs.description AS program_description, cs.review_status, cs.score AS review_score, cs.revision_number,
              r.name AS robot_name, r.serial_no, r.model_name,
              approver.full_name AS approved_by, e.created_at AS approved_at, (SELECT sum(sc.awarded_points) FROM public.learning_assessments ass JOIN public.learning_assessment_scores sc ON sc.assessment_id=ass.id WHERE ass.submission_id=s.id) AS grade_score,
              (SELECT sum(c.max_points) FROM public.learning_rubric_criteria c WHERE c.assignment_id=s.assignment_id) AS grade_max, at.grading_released_at, at.attempt_number, j.state AS simulation_state, j.result->'simulation' AS simulation
       FROM public.python_robot_executions e
       JOIN public.users u ON u.id=e.student_user_id
       LEFT JOIN public.education_school_user_profiles sp ON sp.user_id=e.student_user_id AND sp.organization_id=e.organization_id
       JOIN public.learning_classrooms c ON c.id=e.classroom_id
       LEFT JOIN public.learning_submissions s ON s.id=e.submission_id
       LEFT JOIN public.coding_studio_requests cs ON cs.id=e.coding_studio_request_id
       LEFT JOIN public.learning_assignments a ON a.id=s.assignment_id
       LEFT JOIN public.learning_lessons l ON l.id=a.lesson_id
       LEFT JOIN public.learning_courses co ON co.id=l.course_id
       LEFT JOIN public.learning_program_versions pv ON pv.id=s.program_version_id
       LEFT JOIN public.learning_assignment_attempts at ON at.id=s.attempt_id
       JOIN public.robots r ON r.id=e.robot_id
       JOIN public.users approver ON approver.id=e.approved_by_user_id
       LEFT JOIN public.python_lab_jobs j ON j.id::text=COALESCE(s.submitted_workspace->>'jobId', cs.python_lab_job_id::text) AND j.learner_user_id=e.student_user_id
       WHERE e.id = ANY($1::uuid[])`, ids);
    return new Map<string, Record<string, unknown>>(rows.map((x) => [x.id as string, {
      sourceType: x.source_type ?? "ASSIGNMENT", programTitle: x.program_title ?? null, programDescription: x.program_description ?? null, language: x.language ?? null, instructorReview: x.source_type === "CODING_STUDIO" ? { status: x.review_status, score: x.review_score === null || x.review_score === undefined ? null : Number(x.review_score), scoreMax: 100, revisionNumber: x.revision_number } : null, studentName: x.student_name, studentCode: x.student_code, courseTitle: x.course_title, classroomName: x.classroom_name, assignmentTitle: x.assignment_title,
      versionNumber: x.version_number, attemptNumber: x.attempt_number ?? null, grade: { score: x.grade_score === null || x.grade_score === undefined ? null : Number(x.grade_score), maxScore: x.grade_max === null || x.grade_max === undefined ? null : Number(x.grade_max), released: x.grading_released_at !== null && x.grading_released_at !== undefined }, submittedAt: x.submitted_at, sourceSha256: x.source_sha256,
      robot: { name: x.robot_name, serialNo: x.serial_no, model: x.model_name },
      approvedBy: x.approved_by, approvedAt: x.approved_at,
      simulation: x.simulation ? { state: x.simulation_state, ok: x.simulation.ok === true, engine: x.simulation.engine ?? null, steps: x.simulation.steps ?? null, durationS: x.simulation.duration_s ?? null,
        maxTrackingErrorDeg: x.simulation.maxTrackingErrorDeg ?? null, collisions: Array.isArray(x.simulation.collisions) ? x.simulation.collisions.length : null } : null,
    }]));
  }

  /** Called after the person at the robot confirmed. One device wins; the reservation is re-checked at this moment. */
  async claim(device: AuthenticatedDevice, executionId: string) {
    await this.ready();
    await this.expire();
    const row = await this.deviceRow(device, executionId);
    if (row.state === "CLAIMED" && row.device_id === device.id) return { ...project(row), plan: row.plan };   // retry after a lost response: nothing has run yet
    if (row.physical && !this.physicalEnabled()) this.blockPhysical();
    if (row.state !== "APPROVED") throw new ConflictException({ code: "NOT_CLAIMABLE", message: "This execution is no longer waiting." });
    // a queued rerun is only as good as the permission behind it, checked again at the moment of running
    if (row.rerun_of && !(await this.grantedRoot(row.rerun_of))) {
      await this.prisma.$executeRaw`UPDATE public.python_robot_executions SET state='CANCELLED', result_code='RERUN_REVOKED', finished_at=now(), updated_at=now() WHERE id=${executionId}::uuid AND state='APPROVED'`;
      throw new ConflictException({ code: "RERUN_NOT_GRANTED", message: "The permission to run this program again has been withdrawn." });
    }
    if ((await this.openSession(row.classroom_id, row.robot_id)) !== row.lab_session_id) throw new ConflictException({ code: "LAB_SESSION_REQUIRED", message: "The Lab Session of this execution has ended." });
    await this.assertStillApproved(row);
    let rows: ExecutionRow[];
    try {
      rows = await this.prisma.$queryRaw<ExecutionRow[]>`UPDATE public.python_robot_executions SET state='CLAIMED', device_id=${device.id}::uuid, updated_at=now() WHERE id=${executionId}::uuid AND state='APPROVED' RETURNING *`;
    } catch (error) {
      // ux_python_robot_executions_one_active_per_robot: another program of this robot is claimed or running. The queue keeps this one; nothing is lost.
      if (/ux_python_robot_executions_one_active_per_robot|23505/.test(String((error as Error).message))) throw new ConflictException({ code: "ROBOT_BUSY", message: "This robot is already running another program. Wait for it to finish; this one stays in the queue." });
      throw error;
    }
    if (!rows[0]) throw new ConflictException({ code: "NOT_CLAIMABLE", message: "Another device took this execution." });
    this.events?.executionStarted(executionId);
    return { ...project(rows[0]), plan: rows[0].plan };
  }

  /**
   * The approval is bound to ONE submission: its program is immutable (database trigger), and the plan hash stored at approval time must still equal the hash of the
   * submitted program, and the student must still be an active member. Anything else cancels the waiting approval (never run, never silently re-queued).
   */
  private async assertStillApproved(row: ExecutionRow) {
    let reason: { code: string; message: string } | null = null;
    try {
      if (row.source_type === "CODING_STUDIO") reason = await this.codingStudioStillApproved(row);
      else if (await this.superseded(row.submission_id!)) reason = { code: "SUBMISSION_SUPERSEDED", message: "The student submitted a newer version of this assignment; the approved version no longer runs." };
      else {
        const context = await this.submissionContext(row.submission_id!);
        const plan = validatePlan({ schema: "vista.so101-plan", schemaVersion: "1.0", steps: context.robot_program?.steps });
        if (planSha256(plan) !== row.plan_sha256) reason = { code: "SUBMISSION_CHANGED", message: "The submitted program no longer matches what the Instructor approved." };
        else if (!(await this.evidence(row.submission_id!, context)).studentActive) reason = { code: "STUDENT_NOT_ACTIVE", message: "The student is no longer an active member of this classroom." };
      }
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof PlanError) reason = { code: "SUBMISSION_CHANGED", message: "The approved submission is no longer available or valid." };
      else throw error;
    }
    if (!reason) return;
    await this.prisma.$executeRaw`UPDATE public.python_robot_executions SET state='CANCELLED', result_code=${reason.code}, finished_at=now(), updated_at=now() WHERE id=${row.id}::uuid AND state='APPROVED'`;
    this.events?.executionFinished(row.id);
    throw new ConflictException({ code: reason.code, message: reason.message });
  }

  /** Claim-time re-check of a Coding Studio approval: still the approved revision (no newer one), still an approvable review, same frozen plan and simulation, Student still in class. */
  private async codingStudioStillApproved(row: ExecutionRow): Promise<{ code: string; message: string } | null> {
    const [r] = await this.prisma.$queryRaw<Array<{ id: string; classroom_id: string; student_user_id: string; python_lab_job_id: string; source_sha256: string; plan: unknown; plan_sha256: string; review_status: string; newer: boolean }>>`
      SELECT r.id, r.classroom_id, r.student_user_id, r.python_lab_job_id, r.source_sha256, r.plan, r.plan_sha256, r.review_status,
             EXISTS (SELECT 1 FROM public.coding_studio_requests n WHERE n.revision_group_id=r.revision_group_id AND n.revision_number>r.revision_number) AS newer
      FROM public.coding_studio_requests r WHERE r.id=${row.coding_studio_request_id!}::uuid`;
    if (!r) return { code: "SUBMISSION_CHANGED", message: "The approved request is no longer available." };
    if (r.newer) return { code: "SUBMISSION_SUPERSEDED", message: "The student sent a newer revision; the approved revision no longer runs." };
    if (r.review_status === "REJECTED" || r.review_status === "CHANGES_REQUESTED") return { code: "REVIEW_REVOKED", message: "The review of this program was changed after approval; it no longer runs." };
    if (r.plan_sha256 !== row.plan_sha256) return { code: "SUBMISSION_CHANGED", message: "The submitted program no longer matches what the Instructor approved." };
    const evidence = await this.codingEvidence(r);
    if (!evidence.snapshotIntact) return { code: "SUBMISSION_CHANGED", message: "The submitted program no longer matches its simulation evidence." };
    if (!evidence.studentActive) return { code: "STUDENT_NOT_ACTIVE", message: "The student is no longer an active member of this classroom." };
    return null;
  }

  /** A newer submitted version (a later attempt of the same assignment delivery by the same student) replaces this one: the older approval must never run. */
  private async superseded(submissionId: string) {
    const [row] = await this.prisma.$queryRaw<Array<{ newer: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM public.learning_submissions s0
        JOIN public.learning_assignment_attempts a0 ON a0.id=s0.attempt_id
        JOIN public.learning_submissions s1 ON s1.learner_user_id=s0.learner_user_id AND s1.assignment_id=s0.assignment_id AND s1.status<>'draft' AND s1.submitted_at > s0.submitted_at
        JOIN public.learning_assignment_attempts a1 ON a1.id=s1.attempt_id AND a1.classroom_assignment_id=a0.classroom_assignment_id
        WHERE s0.id=${submissionId}::uuid) AS newer`;
    return row?.newer === true;
  }

  /** The Edge asks while running; `stop` is true as soon as the Instructor asked or the reservation is gone. */
  async heartbeat(device: AuthenticatedDevice, executionId: string) {
    await this.ready();
    const row = await this.deviceRow(device, executionId, true, false);
    // The binding is re-read from the live device on every request: a device that was re-bound or unbound mid-run is told to stop, and no longer renews the execution.
    const bound = device.robotId === row.robot_id;
    if (bound) await this.prisma.$executeRaw`UPDATE public.python_robot_executions SET state='RUNNING', updated_at=now() WHERE id=${executionId}::uuid AND state IN ('CLAIMED','RUNNING')`;
    const reserved = (await this.openSession(row.classroom_id, row.robot_id)) === row.lab_session_id;
    return { stop: row.stop_requested_at !== null || !reserved || !bound || FINAL.has(row.state) };
  }

  async result(device: AuthenticatedDevice, executionId: string, body: { state?: string; code?: string | null; stepsDone?: number; engine?: string; physical?: boolean }) {
    await this.ready();
    await this.expire();   // REL-1: the DEVICE_LOST window is applied BEFORE the report is read, so the outcome never depends on which request arrives first
    const row = await this.deviceRow(device, executionId, true);
    // The report must describe what was approved: a fake-follower approval can never be answered with a real run, or the other way round.
    const engine = row.physical ? "so101-follower" : "fake-follower";
    if (body.physical !== row.physical || body.engine !== engine) throw new ForbiddenException({ code: "PHYSICAL_EXECUTION_BLOCKED", message: "The report does not match the approved kind of execution." });
    if (!body.state || !FINAL.has(body.state)) throw new ConflictException({ code: "RESULT_INVALID", message: "A final state is required." });
    if (!OPEN.includes(row.state)) return project(row);     // duplicate report: the first one stands
    const steps = Number.isInteger(body.stepsDone) && (body.stepsDone as number) >= 0 ? body.stepsDone as number : null;
    const [updated] = await this.prisma.$queryRaw<ExecutionRow[]>`
      UPDATE public.python_robot_executions SET state=${body.state}, result_code=${body.code ? String(body.code).slice(0, 80) : null}, steps_done=${steps}::int, engine=${engine}, finished_at=now(), updated_at=now()
      WHERE id=${executionId}::uuid AND state IN ('APPROVED','CLAIMED','RUNNING') RETURNING *`;   // REL-1: only an OPEN row is ever written; a terminal state is never overwritten
    if (!updated) return project(await this.deviceRow(device, executionId, true));                  // lost the race to a stop/sweep: the first final state stands
    this.events?.executionFinished(executionId);
    return project(updated);
  }

  /** `requireBinding`: the device must be bound to the robot of this execution (claim). The claimant may still REPORT (result) and be told to stop (heartbeat) after a re-binding. */
  private async deviceRow(device: AuthenticatedDevice, executionId: string, claimedByMe = false, requireBinding = true): Promise<ExecutionRow> {
    const [row] = await this.prisma.$queryRaw<ExecutionRow[]>`SELECT * FROM public.python_robot_executions WHERE id=${executionId}::uuid AND organization_id=${device.organizationId}::uuid`;
    if (!row || (claimedByMe && row.device_id !== device.id) || (requireBinding && !claimedByMe && device.robotId !== row.robot_id)) throw new NotFoundException({ code: "EXECUTION_NOT_FOUND", message: "Execution was not found." });
    return row;
  }
}
