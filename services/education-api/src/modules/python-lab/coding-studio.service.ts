import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { generatePythonFromBlockly } from "./blockly-program";
import { PlanError, validatePlan } from "./python-plan";
import { planSha256 } from "./execution-plan-hash";
import { NotificationEvents } from "../notifications/notification-events.service";

/**
 * Coding Studio requests: a Student's own program (Blockly or Python), simulated in MuJoCo, sent to an Instructor of a classroom the Student belongs to.
 * It is NOT an assignment: no Course, Lesson, Assignment, rubric, gradebook or progression row is created or read. The submitted revision is an immutable snapshot taken
 * from the SERVER-stored simulation job (never from client text); the review score has its own 0-100 scale and is never part of a Gradebook. Sending a program to a robot
 * is a separate Instructor decision (RobotExecutionService) and never follows from a score.
 */
export const REVIEW_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "CHANGES_REQUESTED", "REVIEWED", "REJECTED"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export type ReviewAction = "SAVE_ASSESSMENT" | "PUBLISH" | "REQUEST_CHANGES" | "REJECT";
export const MAX_BLOCKLY_WORKSPACE_BYTES = 256 * 1024;

/** The review state machine. Anything not listed is refused (a published or closed review is never reopened: the Student sends a new revision). */
export function nextReviewStatus(current: ReviewStatus, action: ReviewAction): ReviewStatus {
  const open = current === "SUBMITTED" || current === "UNDER_REVIEW";
  if (action === "SAVE_ASSESSMENT" && open) return "UNDER_REVIEW";
  if (action === "PUBLISH" && open) return "REVIEWED";
  if (action === "REQUEST_CHANGES" && open) return "CHANGES_REQUESTED";
  if (action === "REJECT" && open) return "REJECTED";
  throw new ConflictException({ code: "REVIEW_STATE_INVALID", message: `A review that is ${current.toLowerCase().replace("_", " ")} cannot take this action.` });
}

/** What a Student or Instructor is told about the robot run, in words, from the one execution state machine (never a second one). */
export type ExecutionLabel = "NOT_REQUESTED" | "APPROVED" | "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "EXPIRED" | "CANCELLED";
export function executionLabel(state: string | null | undefined, resultCode?: string | null): ExecutionLabel {
  if (!state) return "NOT_REQUESTED";
  if (state === "CANCELLED" && resultCode === "REJECTED_BY_INSTRUCTOR") return "NOT_REQUESTED";
  switch (state) {
    case "APPROVED": return "APPROVED";
    case "CLAIMED": return "QUEUED";
    case "RUNNING": return "RUNNING";
    case "COMPLETED": return "COMPLETED";
    case "TIMED_OUT": return "EXPIRED";
    case "CANCELLED": case "STOPPED": return "CANCELLED";
    default: return "FAILED";
  }
}

export interface RequestRow {
  id: string; organization_id: string; classroom_id: string; student_user_id: string; instructor_user_id: string | null; revision_group_id: string; revision_number: number;
  previous_request_id: string | null; title: string; description: string; language: "python" | "blockly"; source_code: string; source_sha256: string; blockly_workspace: unknown | null;
  generated_python: string | null; plan: unknown; plan_sha256: string; python_lab_job_id: string; simulation_summary: Record<string, unknown>; review_status: ReviewStatus;
  score: string | number | null; feedback: string | null; reviewed_by_user_id: string | null; reviewed_at: Date | null; feedback_published_at: Date | null; created_at: Date; updated_at: Date;
}

const REVIEW_PERMISSION = "learning.work.review";
const NO_INSTRUCTOR_TEXT = "No Instructor of this classroom can review programs yet. Ask your School Admin to add an Instructor to the classroom; you cannot grant access yourself.";

/** Fields every list row carries (no source, no plan). */
const LIST_COLUMNS = `r.id, r.classroom_id, r.student_user_id, r.instructor_user_id, r.revision_group_id, r.revision_number, r.title, r.language, r.review_status, r.score, r.created_at,
  r.feedback_published_at, r.simulation_summary, c.name AS classroom_name, su.full_name AS student_name, iu.full_name AS instructor_name, ru.full_name AS reviewer_name,
  e.state AS execution_state, e.result_code AS execution_result_code, e.physical AS execution_physical,
  EXISTS (SELECT 1 FROM public.coding_studio_requests n WHERE n.revision_group_id=r.revision_group_id AND n.revision_number>r.revision_number) AS superseded`;
const LIST_JOINS = `FROM public.coding_studio_requests r
  JOIN public.learning_classrooms c ON c.id=r.classroom_id
  JOIN public.users su ON su.id=r.student_user_id
  LEFT JOIN public.users iu ON iu.id=r.instructor_user_id
  LEFT JOIN public.users ru ON ru.id=r.reviewed_by_user_id
  LEFT JOIN LATERAL (SELECT x.state, x.result_code, x.physical FROM public.python_robot_executions x WHERE x.coding_studio_request_id=r.id ORDER BY x.created_at DESC LIMIT 1) e ON true`;

@Injectable()
export class CodingStudioService {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly events?: NotificationEvents) {}

  /** Deploying the API before migration AD must never break the rest of the product: every Coding Studio call is refused until the tables exist. */
  private async ready(): Promise<void> {
    const [row] = await this.prisma.$queryRaw<Array<{ ok: boolean }>>`SELECT (to_regclass('public.coding_studio_requests') IS NOT NULL AND to_regclass('public.coding_studio_request_events') IS NOT NULL) AS ok`;
    if (!row?.ok) throw new ServiceUnavailableException({ code: "CODING_STUDIO_NOT_AVAILABLE", message: "Coding Studio requests are not enabled on this server yet." });
  }

  private studentOrgs(user: AuthenticatedUser): string[] {
    return user.memberships.filter((m) => m.status === "active" && m.permissions.includes("learning.work.write")).map((m) => m.organizationId);
  }

  // ------------------------------------------------------------------ Student
  /** Classrooms this Student may send a program to, with the Instructors who may review it. Empty `instructors` = tell the Student to contact the School Admin. */
  async eligibleClassrooms(user: AuthenticatedUser) {
    await this.ready();
    const orgs = this.studentOrgs(user);
    if (!orgs.length) return [];
    const rows = await this.prisma.$queryRaw<Array<{ id: string; name: string; organization_id: string; instructors: Array<{ userId: string; name: string }> }>>`
      SELECT c.id, c.name, c.organization_id,
        COALESCE((SELECT json_agg(json_build_object('userId',u.id,'name',u.full_name) ORDER BY u.full_name)
          FROM public.learning_classroom_members tm JOIN public.memberships tms ON tms.id=tm.membership_id JOIN public.users u ON u.id=tm.user_id
          WHERE tm.classroom_id=c.id AND tm.classroom_role IN ('teacher','teaching_assistant') AND tm.status='active' AND tms.status='active' AND tms.starts_at <= now()
            AND (tms.ends_at IS NULL OR tms.ends_at > now()) AND tms.organization_id=c.organization_id
            AND EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=tms.role_id AND p.code=${REVIEW_PERMISSION})),'[]'::json) AS instructors
      FROM public.learning_classrooms c
      JOIN public.learning_classroom_members cm ON cm.classroom_id=c.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.classroom_role='student' AND cm.status='active'
      JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=c.organization_id
      WHERE c.status='active' AND c.organization_id = ANY(${orgs}::uuid[]) ORDER BY c.name`;
    return rows.map((r) => ({ classroomId: r.id, name: r.name, organizationId: r.organization_id, instructors: r.instructors, contactSchoolAdmin: r.instructors.length === 0 ? NO_INSTRUCTOR_TEXT : null }));
  }

  async submit(user: AuthenticatedUser, dto: { jobId: string; sourceSha256: string; classroomId: string; instructorUserId?: string; title: string; description?: string; idempotencyKey: string; blocklyWorkspace?: Record<string, unknown>; previousRequestId?: string }) {
    await this.ready();
    const title = dto.title?.trim() ?? "";
    if (!title || title.length > 120) throw new BadRequestException({ code: "TITLE_INVALID", message: "Give the program a title of 1 to 120 characters." });
    const description = (dto.description ?? "").trim();
    if (description.length > 2000) throw new BadRequestException({ code: "DESCRIPTION_TOO_LONG", message: "The description is limited to 2000 characters." });
    if (dto.blocklyWorkspace !== undefined && Buffer.byteLength(JSON.stringify(dto.blocklyWorkspace), "utf8") > MAX_BLOCKLY_WORKSPACE_BYTES) {
      throw new ConflictException({ code: "WORKSPACE_TOO_LARGE", message: "The Blockly workspace is too large to submit." });
    }
    // Idempotent replay first: a double click or a retried request returns the request already created for this key.
    const [replay] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.coding_studio_requests WHERE student_user_id=${user.vistaUserId}::uuid AND idempotency_key=${dto.idempotencyKey}`;
    if (replay) return { ...(await this.projectStudent(replay.id, user)), alreadySubmitted: true };

    const [job] = await this.prisma.$queryRaw<Array<{ id: string; organization_id: string; classroom_id: string | null; state: string; source_code: string; source_sha256: string; plan: { steps?: unknown } | null; result: Record<string, any> | null }>>`
      SELECT id, organization_id, classroom_id, state, source_code, source_sha256, plan, result FROM public.python_lab_jobs WHERE id=${dto.jobId}::uuid AND learner_user_id=${user.vistaUserId}::uuid`;
    if (!job) throw new NotFoundException({ code: "PYTHON_JOB_NOT_FOUND", message: "That simulation run was not found." });
    if (!user.memberships.some((m) => m.organizationId === job.organization_id && m.status === "active" && m.permissions.includes("learning.work.write"))) {
      throw new ForbiddenException({ code: "CODING_STUDIO_FORBIDDEN", message: "You cannot send programs for review in this organization." });
    }
    if (job.state !== "COMPLETED" || !job.plan) throw new ConflictException({ code: "SIMULATION_NOT_COMPLETED", message: "Run the MuJoCo simulation until it completes successfully before sending the program." });
    const simulation = job.result?.simulation as { ok?: boolean; engine?: string } | undefined;
    if (simulation?.engine !== "mujoco") throw new ConflictException({ code: "SIMULATION_NOT_MUJOCO", message: "Only a program that was simulated with MuJoCo can be sent for review." });
    if (simulation.ok === false) throw new ConflictException({ code: "SIMULATION_FAILED", message: "The simulation did not pass. Fix the program and run it again." });
    if (job.result?.submission) throw new ConflictException({ code: "JOB_ALREADY_SUBMITTED", message: "This simulation run was already handed in to an assignment." });
    if (job.result?.assignmentContext) throw new ConflictException({ code: "JOB_BELONGS_TO_ASSIGNMENT", message: "This simulation run was made for an assignment; start a new run in Coding Studio." });
    if (dto.sourceSha256 !== job.source_sha256) throw new ConflictException({ code: "SOURCE_CHANGED_AFTER_SIMULATION", message: "The program changed after the simulation. Run the simulation again, then send it." });

    let blocklyWorkspace: Record<string, unknown> | null = null;
    let generatedPython: string | null = null;
    const language: "python" | "blockly" = dto.blocklyWorkspace !== undefined ? "blockly" : "python";
    if (language === "blockly") {
      const program = generatePythonFromBlockly(dto.blocklyWorkspace!);
      if (!program.ok) throw new ConflictException({ code: "WORKSPACE_INVALID", message: "The blocks cannot be turned into a valid robot program.", problems: program.problems });
      if (program.python !== job.source_code) throw new ConflictException({ code: "WORKSPACE_SOURCE_MISMATCH", message: "These blocks are not the program that was simulated. Run the simulation again, then send it." });
      blocklyWorkspace = dto.blocklyWorkspace!; generatedPython = program.python;
    }
    let plan: unknown;
    try { plan = validatePlan({ schema: "vista.so101-plan", schemaVersion: "1.0", steps: job.plan.steps }); }
    catch (error) { if (error instanceof PlanError) throw new ConflictException({ code: "PLAN_REJECTED", message: error.message }); throw error; }

    const [scope] = await this.prisma.$queryRaw<Array<{ organization_id: string }>>`
      SELECT c.organization_id FROM public.learning_classrooms c
      JOIN public.learning_classroom_members cm ON cm.classroom_id=c.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.classroom_role='student' AND cm.status='active'
      JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=c.organization_id
      WHERE c.id=${dto.classroomId}::uuid AND c.status='active'`;
    if (!scope || scope.organization_id !== job.organization_id) throw new ForbiddenException({ code: "CLASSROOM_NOT_ELIGIBLE", message: "You are not an active student of that classroom." });
    if (job.classroom_id && job.classroom_id !== dto.classroomId) throw new ForbiddenException({ code: "CLASSROOM_NOT_ELIGIBLE", message: "This simulation run belongs to another classroom." });
    const instructors = await this.reviewersOf(dto.classroomId);
    if (!instructors.length) throw new ConflictException({ code: "NO_INSTRUCTOR_AVAILABLE", message: NO_INSTRUCTOR_TEXT });
    if (dto.instructorUserId && !instructors.includes(dto.instructorUserId)) throw new ForbiddenException({ code: "INSTRUCTOR_NOT_ELIGIBLE", message: "That person cannot review programs of this classroom." });
    // The request always goes to ONE named Instructor of this classroom: the only one is chosen for the Student, several need an explicit choice.
    if (!dto.instructorUserId) {
      if (instructors.length > 1) throw new ConflictException({ code: "INSTRUCTOR_REQUIRED", message: "Choose which Instructor of this classroom should review the program." });
      dto = { ...dto, instructorUserId: instructors[0] };
    }

    // A new revision continues ONE revision group of this Student; an approval of an older revision is never reused (it is a different row with its own approval).
    let group: { revision_group_id: string; revision_number: number } | null = null;
    if (dto.previousRequestId) {
      const [prev] = await this.prisma.$queryRaw<Array<{ revision_group_id: string; revision_number: number; classroom_id: string; language: string }>>`
        SELECT revision_group_id, revision_number, classroom_id, language FROM public.coding_studio_requests WHERE id=${dto.previousRequestId}::uuid AND student_user_id=${user.vistaUserId}::uuid`;
      if (!prev) throw new NotFoundException({ code: "REQUEST_NOT_FOUND", message: "The earlier request was not found." });
      group = prev;
    }
    try {
      const rows = await this.prisma.$transaction(async (tx) => {
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO public.coding_studio_requests(organization_id,classroom_id,student_user_id,instructor_user_id,revision_group_id,revision_number,previous_request_id,title,description,language,
              source_code,source_sha256,blockly_workspace,generated_python,plan,plan_sha256,python_lab_job_id,simulation_summary,idempotency_key)
          SELECT ${job.organization_id}::uuid,${dto.classroomId}::uuid,${user.vistaUserId}::uuid,${dto.instructorUserId ?? null}::uuid,
                 COALESCE(${group?.revision_group_id ?? null}::uuid, gen_random_uuid()),
                 COALESCE((SELECT max(revision_number)+1 FROM public.coding_studio_requests WHERE revision_group_id=${group?.revision_group_id ?? null}::uuid),1),
                 ${dto.previousRequestId ?? null}::uuid,${title},${description},${language},${job.source_code},${job.source_sha256},${blocklyWorkspace ? JSON.stringify(blocklyWorkspace) : null}::jsonb,${generatedPython},
                 ${JSON.stringify(plan)}::jsonb,${planSha256(plan)},${job.id}::uuid,${JSON.stringify(this.simulationSummary(job.result))}::jsonb,${dto.idempotencyKey}
          RETURNING id`;
        await tx.$executeRaw`INSERT INTO public.coding_studio_request_events(request_id,actor_user_id,actor_role,action,to_status,detail)
          VALUES (${inserted[0]!.id}::uuid,${user.vistaUserId}::uuid,'student','SUBMITTED','SUBMITTED',${JSON.stringify({ jobId: job.id, language })}::jsonb)`;
        return inserted;
      });
      this.events?.codingSubmitted(rows[0]!.id);   // observation only: the request above is already committed
      return { ...(await this.projectStudent(rows[0]!.id, user)), alreadySubmitted: false };
    } catch (error) {
      const message = String((error as Error).message);
      if (/python_lab_job_id/.test(message)) throw new ConflictException({ code: "JOB_ALREADY_SUBMITTED", message: "This simulation run was already sent for review." });
      if (/idempotency_key|student_user_id/.test(message)) {
        const [again] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.coding_studio_requests WHERE student_user_id=${user.vistaUserId}::uuid AND idempotency_key=${dto.idempotencyKey}`;
        if (again) return { ...(await this.projectStudent(again.id, user)), alreadySubmitted: true };
      }
      throw error;
    }
  }

  private simulationSummary(result: Record<string, any> | null) {
    const s = (result?.simulation ?? {}) as Record<string, any>;
    return { ok: s.ok === true, engine: s.engine ?? null, steps: s.steps ?? null, durationS: s.duration_s ?? null, maxTrackingErrorDeg: s.maxTrackingErrorDeg ?? null,
      collisions: Array.isArray(s.collisions) ? s.collisions.length : null, verdict: result?.evaluation?.verdict ?? null };
  }

  /** Active Instructors/TAs of a classroom who hold the review permission. */
  private async reviewersOf(classroomId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ user_id: string }>>`
      SELECT DISTINCT tm.user_id FROM public.learning_classrooms c
      JOIN public.learning_classroom_members tm ON tm.classroom_id=c.id AND tm.classroom_role IN ('teacher','teaching_assistant') AND tm.status='active'
      JOIN public.memberships tms ON tms.id=tm.membership_id AND tms.status='active' AND tms.starts_at <= now() AND (tms.ends_at IS NULL OR tms.ends_at > now()) AND tms.organization_id=c.organization_id
      WHERE c.id=${classroomId}::uuid AND EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=tms.role_id AND p.code=${REVIEW_PERMISSION})`;
    return rows.map((r) => r.user_id);
  }

  async listMine(user: AuthenticatedUser, query: { limit?: number; offset?: number } = {}) {
    await this.ready();
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 25) || 25, 1), 100);
    const offset = Math.max(Math.trunc(query.offset ?? 0) || 0, 0);
    const rows = await this.prisma.$queryRawUnsafe<Array<Record<string, any>>>(
      `SELECT ${LIST_COLUMNS}, count(*) OVER()::int AS total ${LIST_JOINS} WHERE r.student_user_id=$1::uuid ORDER BY r.created_at DESC, r.id LIMIT ${limit} OFFSET ${offset}`, user.vistaUserId);
    return { total: rows[0]?.total ?? 0, requests: rows.map((r) => this.projectListRow(r, true)) };
  }

  async getMine(user: AuthenticatedUser, id: string) {
    await this.ready();
    return this.projectStudent(id, user);
  }

  private projectListRow(r: Record<string, any>, student: boolean) {
    const reviewVisible = !student || r.feedback_published_at !== null || r.review_status === "CHANGES_REQUESTED" || r.review_status === "REJECTED";
    return {
      id: r.id, title: r.title, language: r.language, classroomId: r.classroom_id, classroomName: r.classroom_name, studentName: student ? undefined : r.student_name,
      instructorName: r.instructor_name ?? null, reviewerName: reviewVisible ? (r.reviewer_name ?? null) : null, revisionGroupId: r.revision_group_id, revisionNumber: r.revision_number, superseded: r.superseded === true, submittedAt: r.created_at,
      simulation: { ok: (r.simulation_summary as Record<string, unknown>)?.ok === true, engine: (r.simulation_summary as Record<string, unknown>)?.engine ?? null },
      reviewStatus: r.review_status, score: reviewVisible && r.score !== null ? Number(r.score) : null, scoreMax: 100,
      execution: { status: executionLabel(r.execution_state, r.execution_result_code), state: r.execution_state ?? null, physical: r.execution_physical ?? null },
    };
  }

  /** A Student reads ONLY own requests. Feedback and score are shown once published (or when the Instructor asked for changes / rejected). */
  private async projectStudent(id: string, user: AuthenticatedUser) {
    const [row] = await this.prisma.$queryRaw<Array<RequestRow & Record<string, any>>>`
      SELECT r.*, c.name AS classroom_name, iu.full_name AS instructor_name, ru.full_name AS reviewer_name,
        EXISTS (SELECT 1 FROM public.coding_studio_requests n WHERE n.revision_group_id=r.revision_group_id AND n.revision_number>r.revision_number) AS superseded
      FROM public.coding_studio_requests r JOIN public.learning_classrooms c ON c.id=r.classroom_id LEFT JOIN public.users iu ON iu.id=r.instructor_user_id LEFT JOIN public.users ru ON ru.id=r.reviewed_by_user_id
      WHERE r.id=${id}::uuid AND r.student_user_id=${user.vistaUserId}::uuid`;
    if (!row) throw new NotFoundException({ code: "REQUEST_NOT_FOUND", message: "Request was not found." });
    const visible = row.feedback_published_at !== null || row.review_status === "CHANGES_REQUESTED" || row.review_status === "REJECTED";
    const executions = await this.executionsOf(id, true);
    // What the Student may follow: their own hand-ins and what the Instructor decided. A draft assessment that was only saved is private to the Instructor.
    const events = await this.prisma.$queryRaw<Array<{ at: Date; actor_role: string; action: string; actor_name: string | null }>>`
      SELECT e.at, e.actor_role, e.action, u.full_name AS actor_name FROM public.coding_studio_request_events e LEFT JOIN public.users u ON u.id=e.actor_user_id
      WHERE e.request_id=${id}::uuid AND e.action IN ('SUBMITTED','FEEDBACK_PUBLISHED','CHANGES_REQUESTED','REJECTED','ROBOT_APPROVED','ROBOT_REJECTED') ORDER BY e.at`;
    const revisions = await this.prisma.$queryRaw<Array<{ id: string; revision_number: number; created_at: Date; review_status: string; source_sha256: string; score: string | number | null; feedback_published_at: Date | null }>>`
      SELECT id, revision_number, created_at, review_status, source_sha256, score, feedback_published_at FROM public.coding_studio_requests
      WHERE revision_group_id=${row.revision_group_id}::uuid AND student_user_id=${user.vistaUserId}::uuid ORDER BY revision_number`;
    // The MuJoCo report of THE run behind this request (same student, same frozen program) for the Digital Twin replay.
    const [evidence] = await this.prisma.$queryRaw<Array<{ simulation: Record<string, unknown> | null; state: string; updated_at: Date }>>`
      SELECT j.result->'simulation' AS simulation, j.state, j.updated_at FROM public.python_lab_jobs j WHERE j.id=${row.python_lab_job_id}::uuid AND j.learner_user_id=${user.vistaUserId}::uuid AND j.source_sha256=${row.source_sha256}`;
    return {
      generatedPython: row.generated_python ?? null, reviewerName: visible ? (row.reviewer_name ?? null) : null,
      simulationEvidence: evidence?.simulation ? { jobId: row.python_lab_job_id, state: evidence.state, completedAt: evidence.updated_at, simulation: evidence.simulation } : null,
      history: events.map((e) => ({ at: e.at, actorRole: e.actor_role, actorName: e.actor_role === "student" ? null : e.actor_name, action: e.action })),
      revisions: revisions.map((v) => ({ id: v.id, revisionNumber: v.revision_number, submittedAt: v.created_at, reviewStatus: v.review_status, sourceSha256: v.source_sha256,
        score: v.feedback_published_at !== null && v.score !== null ? Number(v.score) : null, current: v.id === row.id })),
      id: row.id, title: row.title, description: row.description, language: row.language, classroomId: row.classroom_id, classroomName: row.classroom_name, instructorName: row.instructor_name ?? null,
      revisionGroupId: row.revision_group_id, revisionNumber: row.revision_number, previousRequestId: row.previous_request_id, superseded: row.superseded === true, submittedAt: row.created_at,
      sourceSha256: row.source_sha256, source: row.source_code, blocklyWorkspace: row.blockly_workspace, simulation: row.simulation_summary, simulationJobId: row.python_lab_job_id,
      reviewStatus: row.review_status, score: visible && row.score !== null ? Number(row.score) : null, scoreMax: 100, feedback: visible ? row.feedback : null, reviewedAt: visible ? row.reviewed_at : null,
      execution: { status: executions[0]?.status ?? "NOT_REQUESTED", history: executions },
    };
  }

  /** Executions of one request, newest first. A Student never sees robot, device, plan hash or raw station codes. */
  private async executionsOf(requestId: string, forStudent: boolean) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; state: string; physical: boolean; engine: string | null; result_code: string | null; steps_done: number | null; created_at: Date; finished_at: Date | null; robot_id: string; plan_sha256: string; start_before: Date | null }>>`
      SELECT id, state, physical, engine, result_code, steps_done, created_at, finished_at, robot_id, plan_sha256, start_before FROM public.python_robot_executions
      WHERE coding_studio_request_id=${requestId}::uuid ORDER BY created_at DESC LIMIT 20`;
    // An approval whose Lab Session window closed before anyone claimed it is expired, whether or not the sweeper has run yet.
    return rows.map((r) => ({ ...r, state: r.state === "APPROVED" && r.start_before && new Date(r.start_before).getTime() < Date.now() ? "TIMED_OUT" : r.state })).map((r) => forStudent
      ? { id: r.id, state: r.state, status: executionLabel(r.state, r.result_code), physical: r.physical, stepsDone: r.steps_done, createdAt: r.created_at, finishedAt: r.finished_at, resultCode: undefined as string | undefined }
      : { id: r.id, state: r.state, status: executionLabel(r.state, r.result_code), physical: r.physical, engine: r.engine, resultCode: r.result_code, stepsDone: r.steps_done, createdAt: r.created_at, finishedAt: r.finished_at, robotId: r.robot_id, planSha256: r.plan_sha256 });
  }

  // ------------------------------------------------------------------ Instructor
  /** The SQL that lists the classrooms this user may review for: an active teacher/TA with the review permission, or a School Admin of the organization. */
  private manageable(userId: string): { sql: string; params: unknown[] } {
    return {
      sql: `(SELECT c.id FROM public.learning_classrooms c WHERE EXISTS (
          SELECT 1 FROM public.learning_classroom_members tm JOIN public.memberships tms ON tms.id=tm.membership_id
          WHERE tm.classroom_id=c.id AND tm.user_id=$1::uuid AND tm.classroom_role IN ('teacher','teaching_assistant') AND tm.status='active' AND tms.status='active' AND tms.starts_at <= now()
            AND (tms.ends_at IS NULL OR tms.ends_at > now()) AND tms.organization_id=c.organization_id
            AND EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=tms.role_id AND p.code='${REVIEW_PERMISSION}'))
        OR EXISTS (SELECT 1 FROM public.memberships sa JOIN public.roles ro ON ro.id=sa.role_id AND ro.code='school_admin' JOIN public.role_permissions rp2 ON rp2.role_id=sa.role_id JOIN public.permissions p2 ON p2.id=rp2.permission_id
          WHERE sa.user_id=$1::uuid AND sa.organization_id=c.organization_id AND sa.status='active' AND sa.starts_at <= now() AND (sa.ends_at IS NULL OR sa.ends_at > now()) AND p2.code='${REVIEW_PERMISSION}'))`,
      params: [userId],
    };
  }

  private isSchoolAdmin(user: AuthenticatedUser, organizationId: string) {
    return user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && m.roleCode === "school_admin" && m.permissions.includes(REVIEW_PERMISSION));
  }

  /** Throws 404 (never 403: existence is not revealed) unless this user may review the request: classroom reviewer AND (unassigned, assigned to them, or School Admin). */
  private async loadReviewable(user: AuthenticatedUser, id: string): Promise<RequestRow & { classroom_name: string; student_name: string }> {
    const m = this.manageable(user.vistaUserId);
    const rows = await this.prisma.$queryRawUnsafe<Array<RequestRow & { classroom_name: string; student_name: string }>>(
      `SELECT r.*, c.name AS classroom_name, su.full_name AS student_name FROM public.coding_studio_requests r JOIN public.learning_classrooms c ON c.id=r.classroom_id JOIN public.users su ON su.id=r.student_user_id
       WHERE r.id=$2::uuid AND r.classroom_id IN ${m.sql}`, ...m.params, id);
    const row = rows[0];
    if (!row || (row.instructor_user_id && row.instructor_user_id !== user.vistaUserId && !this.isSchoolAdmin(user, row.organization_id))) throw new NotFoundException({ code: "REQUEST_NOT_FOUND", message: "Request was not found." });
    return row;
  }

  async listForInstructor(user: AuthenticatedUser, q: { classroomId?: string; status?: string; language?: string; q?: string; limit?: number; offset?: number } = {}) {
    await this.ready();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? 25) || 25, 1), 100);
    const offset = Math.max(Math.trunc(q.offset ?? 0) || 0, 0);
    const m = this.manageable(user.vistaUserId);
    const status = q.status && (REVIEW_STATUSES as readonly string[]).includes(q.status) ? q.status : null;
    const language = q.language === "python" || q.language === "blockly" ? q.language : null;
    const classroomId = q.classroomId && uuid.test(q.classroomId) ? q.classroomId : null;
    const text = (q.q ?? "").trim().slice(0, 80);
    const rows = await this.prisma.$queryRawUnsafe<Array<Record<string, any>>>(
      `SELECT ${LIST_COLUMNS}, count(*) OVER()::int AS total ${LIST_JOINS}
       WHERE r.classroom_id IN ${m.sql}
         AND (r.instructor_user_id IS NULL OR r.instructor_user_id=$1::uuid OR EXISTS (SELECT 1 FROM public.memberships sa JOIN public.roles ro ON ro.id=sa.role_id AND ro.code='school_admin' WHERE sa.user_id=$1::uuid AND sa.organization_id=r.organization_id AND sa.status='active'))
         AND ($2::uuid IS NULL OR r.classroom_id=$2::uuid) AND ($3::text IS NULL OR r.review_status=$3) AND ($4::text IS NULL OR r.language=$4)
         AND ($5::text = '' OR r.title ILIKE '%'||$5||'%' OR su.full_name ILIKE '%'||$5||'%')
       ORDER BY r.created_at DESC, r.id LIMIT ${limit} OFFSET ${offset}`, ...m.params, classroomId, status, language, text);
    return { total: rows[0]?.total ?? 0, requests: rows.map((r) => ({ ...this.projectListRow(r, false), studentName: r.student_name })) };
  }

  /** The badge on the Instructor menu: requests still waiting for a published decision (newest revision only, in classes this person may review). */
  async pendingReviewCount(user: AuthenticatedUser): Promise<{ pending: number }> {
    await this.ready();
    const m = this.manageable(user.vistaUserId);
    const rows = await this.prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM public.coding_studio_requests r
       WHERE r.classroom_id IN ${m.sql} AND r.review_status IN ('SUBMITTED','UNDER_REVIEW')
         AND (r.instructor_user_id IS NULL OR r.instructor_user_id=$1::uuid OR EXISTS (SELECT 1 FROM public.memberships sa JOIN public.roles ro ON ro.id=sa.role_id AND ro.code='school_admin' WHERE sa.user_id=$1::uuid AND sa.organization_id=r.organization_id AND sa.status='active'))
         AND NOT EXISTS (SELECT 1 FROM public.coding_studio_requests n WHERE n.revision_group_id=r.revision_group_id AND n.revision_number>r.revision_number)`, ...m.params);
    return { pending: rows[0]?.n ?? 0 };
  }

  async detailForInstructor(user: AuthenticatedUser, id: string) {
    await this.ready();
    const row = await this.loadReviewable(user, id);
    const events = await this.prisma.$queryRaw<Array<{ at: Date; actor_role: string; action: string; from_status: string | null; to_status: string | null; actor_name: string | null }>>`
      SELECT e.at, e.actor_role, e.action, e.from_status, e.to_status, u.full_name AS actor_name FROM public.coding_studio_request_events e LEFT JOIN public.users u ON u.id=e.actor_user_id
      WHERE e.request_id=${id}::uuid ORDER BY e.at`;
    const executions = await this.executionsOf(id, false);
    // The full MuJoCo report of THE run behind this request (same student, same frozen program), so the Instructor can replay it in the Digital Twin.
    const [evidence] = await this.prisma.$queryRaw<Array<{ simulation: Record<string, unknown> | null; state: string; updated_at: Date }>>`
      SELECT j.result->'simulation' AS simulation, j.state, j.updated_at FROM public.python_lab_jobs j WHERE j.id=${row.python_lab_job_id}::uuid AND j.learner_user_id=${row.student_user_id}::uuid AND j.source_sha256=${row.source_sha256}`;
    const [newer] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.coding_studio_requests WHERE revision_group_id=${row.revision_group_id}::uuid AND revision_number>${row.revision_number}::int LIMIT 1`;
    return {
      id: row.id, title: row.title, description: row.description, language: row.language, classroomId: row.classroom_id, classroomName: row.classroom_name,
      student: { id: row.student_user_id, name: row.student_name }, revisionGroupId: row.revision_group_id, revisionNumber: row.revision_number, superseded: Boolean(newer), submittedAt: row.created_at,
      source: row.source_code, sourceSha256: row.source_sha256, blocklyWorkspace: row.blockly_workspace, generatedPython: row.generated_python, plan: row.plan, planSha256: row.plan_sha256,
      simulationJobId: row.python_lab_job_id, simulation: row.simulation_summary, simulationEvidence: evidence?.simulation ? { jobId: row.python_lab_job_id, state: evidence.state, completedAt: evidence.updated_at, simulation: evidence.simulation } : null,
      reviewStatus: row.review_status, score: row.score === null ? null : Number(row.score), scoreMax: 100, feedback: row.feedback, reviewedAt: row.reviewed_at, feedbackPublishedAt: row.feedback_published_at,
      history: events.map((e) => ({ at: e.at, actorRole: e.actor_role, actorName: e.actor_name, action: e.action, fromStatus: e.from_status, toStatus: e.to_status })),
      execution: { status: executions[0]?.status ?? "NOT_REQUESTED", history: executions },
    };
  }

  /** Save the assessment (score and feedback) without telling the Student. The first save moves SUBMITTED to UNDER_REVIEW. */
  async saveAssessment(user: AuthenticatedUser, id: string, dto: { score?: number | null; feedback?: string | null }) {
    await this.ready();
    return this.review(user, id, "SAVE_ASSESSMENT", dto, "ASSESSMENT_SAVED");
  }
  async publish(user: AuthenticatedUser, id: string, dto: { score?: number | null; feedback?: string | null }) {
    await this.ready();
    return this.review(user, id, "PUBLISH", dto, "FEEDBACK_PUBLISHED");
  }
  async requestChanges(user: AuthenticatedUser, id: string, dto: { feedback?: string | null }) {
    await this.ready();
    return this.review(user, id, "REQUEST_CHANGES", { feedback: dto.feedback }, "CHANGES_REQUESTED");
  }
  async reject(user: AuthenticatedUser, id: string, dto: { feedback?: string | null }) {
    await this.ready();
    return this.review(user, id, "REJECT", { feedback: dto.feedback }, "REJECTED");
  }

  private async review(user: AuthenticatedUser, id: string, action: ReviewAction, dto: { score?: number | null; feedback?: string | null }, event: string) {
    const row = await this.loadReviewable(user, id);
    const next = nextReviewStatus(row.review_status, action);
    const feedback = dto.feedback === undefined ? row.feedback : (dto.feedback ?? "").trim() || null;
    if (feedback && feedback.length > 4000) throw new BadRequestException({ code: "FEEDBACK_TOO_LONG", message: "Feedback is limited to 4000 characters." });
    const hasScore = dto.score !== undefined && dto.score !== null;
    if (hasScore && !(Number.isFinite(dto.score) && (dto.score as number) >= 0 && (dto.score as number) <= 100)) throw new BadRequestException({ code: "SCORE_INVALID", message: "The score must be a number from 0 to 100." });
    const score = dto.score === undefined ? row.score : dto.score;
    if (action === "PUBLISH" && (score === null || score === undefined || !feedback)) throw new ConflictException({ code: "ASSESSMENT_INCOMPLETE", message: "A score and feedback are both required before publishing." });
    if ((action === "REQUEST_CHANGES" || action === "REJECT") && !feedback) throw new ConflictException({ code: "FEEDBACK_REQUIRED", message: "Tell the student why: feedback is required." });
    const publishes = action === "PUBLISH" || action === "REQUEST_CHANGES" || action === "REJECT";
    // The status guard in the WHERE makes a concurrent or repeated action a no-op instead of a second transition.
    const updated = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE public.coding_studio_requests SET review_status=${next}, score=${score ?? null}::numeric, feedback=${feedback}, reviewed_by_user_id=${user.vistaUserId}::uuid,
               reviewed_at=now(), feedback_published_at=CASE WHEN ${publishes}::boolean THEN now() ELSE feedback_published_at END, updated_at=now()
        WHERE id=${id}::uuid AND review_status=${row.review_status} AND feedback_published_at IS NULL RETURNING id`;
      if (!rows[0]) throw new ConflictException({ code: "REVIEW_STATE_INVALID", message: "This review was changed by someone else. Reload and try again." });
      await tx.$executeRaw`INSERT INTO public.coding_studio_request_events(request_id,actor_user_id,actor_role,action,from_status,to_status,detail)
        VALUES (${id}::uuid,${user.vistaUserId}::uuid,'instructor',${event},${row.review_status},${next},${JSON.stringify({ score: score ?? null })}::jsonb)`;
      return rows;
    });
    void updated;
    if (publishes) this.events?.codingReviewed(id);   // observation only; saving a draft assessment tells nobody
    return this.detailForInstructor(user, id);
  }

  /** Used by the execution pipeline: the facts of a request an approval may rely on (null when the caller may not act on it). */
  async approvalContext(user: AuthenticatedUser, id: string) {
    const row = await this.loadReviewable(user, id);
    const [newer] = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.coding_studio_requests WHERE revision_group_id=${row.revision_group_id}::uuid AND revision_number>${row.revision_number}::int LIMIT 1`;
    return { row, superseded: Boolean(newer) };
  }

  async recordApproval(userId: string, requestId: string, action: "ROBOT_APPROVED" | "ROBOT_REJECTED", detail: Record<string, unknown>) {
    await this.prisma.$executeRaw`INSERT INTO public.coding_studio_request_events(request_id,actor_user_id,actor_role,action,detail) VALUES (${requestId}::uuid,${userId}::uuid,'instructor',${action},${JSON.stringify(detail)}::jsonb)`;
  }
}
