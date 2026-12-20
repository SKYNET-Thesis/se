import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { ProgressionService } from "../learning/progression.service";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { generatePythonFromBlockly } from "./blockly-program";
import { LearningService } from "../learning/learning.service";
import { ProgrammingService } from "../learning/programming.service";

/**
 * Python Lab -> the EXISTING Assignment / Attempt / Submission / Rubric / Gradebook flow.
 * A Python assignment is a normal classroom assignment whose `constraints.language = 'python'`. The student submits a COMPLETED simulation job; the program and plan
 * come from the server-stored job (never from the client), and every rule of the existing flow still applies because the existing services do the work
 * (enrolment, availability window, attempt limit, one final submission per attempt). When the assignment has simulation criteria only a run that PASSED them can
 * be handed in. An `automatic` assignment is then marked at once; every other one waits for the instructor, who uses the existing rubric and release flow.
 */
/** Upper bound for the Blockly workspace JSON stored beside a submission (256 KB). */
export const MAX_BLOCKLY_WORKSPACE_BYTES = 256 * 1024;

@Injectable()
export class PythonLabSubmissionService {
  constructor(private readonly prisma: PrismaService, private readonly learning: LearningService, private readonly programming: ProgrammingService, @Optional() private readonly progression?: ProgressionService) {}

  /** Published Python assignments the student can open now (active classroom, offering and enrolment, inside the availability window, student membership in force). */
  async availableAssignments(user: AuthenticatedUser) {
    const orgs = user.memberships.filter((m) => m.status === "active" && m.permissions.includes("learning.work.write")).map((m) => m.organizationId);
    if (!orgs.length) return [];
    return this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT ca.id AS "classroomAssignmentId", a.constraints->>'language' AS "language", a.title, a.instructions, ca.due_at AS "dueAt", c.id AS "classroomId", c.name AS "classroomName", c.organization_id AS "organizationId", ca.max_attempts AS "maxAttempts", a.constraints->>'language' AS "language",
              l.id AS "lessonId", l.title AS "lessonTitle", l.course_id AS "courseId", course.title AS "courseTitle",
              (SELECT aa.id FROM public.learning_assignment_attempts aa WHERE aa.classroom_assignment_id=ca.id AND aa.learner_user_id=$1::uuid AND aa.status='in_progress' ORDER BY aa.attempt_number DESC LIMIT 1) AS "attemptId"
       FROM public.learning_classroom_assignments ca
       JOIN public.learning_assignments a ON a.id=ca.assignment_id AND a.constraints->>'language' IN ('python','blockly')
       JOIN public.learning_lessons l ON l.id=a.lesson_id
       JOIN public.learning_courses course ON course.id=l.course_id
       JOIN public.learning_classrooms c ON c.id=ca.classroom_id AND c.status='active'
       JOIN public.learning_course_offerings o ON o.id=c.offering_id AND o.course_id=l.course_id AND o.status='active'
       JOIN public.learning_enrollments e ON e.course_id=l.course_id AND e.offering_id=o.id AND e.classroom_id=c.id AND e.learner_user_id=$1::uuid AND e.status='active'
       WHERE ca.status='published' AND (ca.available_from IS NULL OR ca.available_from<=now()) AND (ca.close_at IS NULL OR ca.close_at>now()) AND c.organization_id = ANY($2::uuid[])
       ORDER BY ca.due_at NULLS LAST, a.title LIMIT 50`, user.vistaUserId, orgs);
  }

  async submit(user: AuthenticatedUser, jobId: string, dto: { classroomAssignmentId: string; reflection?: string; blocklyWorkspace?: Record<string, unknown> }) {
    // A Blockly workspace is only a picture of how the program was built. Bound it before anything is claimed or written.
    if (dto.blocklyWorkspace !== undefined && Buffer.byteLength(JSON.stringify(dto.blocklyWorkspace), "utf8") > MAX_BLOCKLY_WORKSPACE_BYTES) {
      throw new ConflictException({ code: "WORKSPACE_TOO_LARGE", message: "The Blockly workspace is too large to submit." });
    }
    const jobs = await this.prisma.$queryRawUnsafe<Array<{ id: string; organization_id: string; classroom_id: string | null; state: string; source_code: string; source_sha256: string; plan: unknown; result: Record<string, unknown> | null }>>(
      `SELECT id, organization_id, classroom_id, state, source_code, source_sha256, plan, result FROM public.python_lab_jobs WHERE id=$1::uuid AND learner_user_id=$2::uuid`, jobId, user.vistaUserId);
    const job = jobs[0];
    if (dto.blocklyWorkspace !== undefined && Buffer.byteLength(JSON.stringify(dto.blocklyWorkspace)) > MAX_BLOCKLY_WORKSPACE_BYTES) {
      throw new ConflictException({ code: "WORKSPACE_TOO_LARGE", message: "The Blockly workspace is too large to submit." });
    }
    if (!job) throw new NotFoundException({ code: "PYTHON_JOB_NOT_FOUND", message: "Job not found." });
    // Fail closed BEFORE anything (including the idempotent replay): the learner needs an ACTIVE membership of the job's organization inside its validity window.
    if (!user.memberships.some((m) => m.organizationId === job.organization_id && m.status === "active" && m.permissions.includes("learning.work.write"))) {
      throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "You cannot submit Python programs in this organization." });
    }
    const assignedContext = (job.result as { assignmentContext?: { classroomAssignmentId?: string } } | null)?.assignmentContext;
    if (assignedContext?.classroomAssignmentId && assignedContext.classroomAssignmentId !== dto.classroomAssignmentId) {
      throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "This simulation was created for a different assignment." });
    }
    const existing = (job.result as { submission?: { submissionId?: string; attemptId?: string } } | null)?.submission;
    if (existing?.submissionId) return { ...existing, alreadySubmitted: true };
    if (job.state !== "COMPLETED" || !job.plan) throw new ConflictException({ code: "JOB_NOT_COMPLETED", message: "Only a completed simulation run can be submitted." });
    // The same program handed in again while the first hand-in still waits for the instructor is the SAME work (a second run of identical code, a stale page, a retry from another tab).
    // It is answered with the existing submission, so no extra attempt and no second notification appear. After it is assessed, or when the code differs, a new attempt is a deliberate new piece of work.
    const sameWork = await this.prisma.$queryRawUnsafe<Array<{ submission_id: string; attempt_id: string; submitted_at: Date; grading_release_origin?: string | null }>>(
      `SELECT s.id AS submission_id, at.id AS attempt_id, s.submitted_at, at.grading_release_origin FROM public.learning_assignment_attempts at
         JOIN public.learning_submissions s ON s.attempt_id=at.id AND s.status='submitted'
         JOIN public.learning_program_versions v ON v.id=s.program_version_id
        WHERE at.classroom_assignment_id=$1::uuid AND at.learner_user_id=$2::uuid AND ((at.status='submitted' AND at.grading_released_at IS NULL) OR (at.status='evaluated' AND at.grading_release_origin='system_auto')) AND v.workspace_json->>'sourceSha256'=$3
        ORDER BY s.submitted_at DESC LIMIT 1`, dto.classroomAssignmentId, user.vistaUserId, job.source_sha256);
    if (sameWork[0]) {
      const link = { state: "submitted", submissionId: sameWork[0].submission_id, attemptId: sameWork[0].attempt_id, classroomAssignmentId: dto.classroomAssignmentId, submittedAt: sameWork[0].submitted_at.toISOString(),
        ...(sameWork[0].grading_release_origin === "system_auto" ? { autoGraded: true } : {}) };
      // The student's page reads the JOB, so this run has to show the existing hand-in too. Only while it has no link: nothing is overwritten and nothing new is created.
      await this.prisma.$executeRawUnsafe(
        `UPDATE public.python_lab_jobs SET result = COALESCE(result,'{}'::jsonb) || $2::jsonb, updated_at=now() WHERE id=$1::uuid AND (result->'submission') IS NULL`, jobId, JSON.stringify({ submission: link }));
      return { ...link, alreadySubmitted: true };
    }
    const rows =await this.prisma.$queryRawUnsafe<Array<{ organization_id: string; classroom_id: string; language: string | null; title: string; criteria?: unknown }>>(
      `SELECT c.organization_id, ca.classroom_id, a.constraints->>'language' AS language, a.title, a.constraints->'simulationCriteria' AS criteria FROM public.learning_classroom_assignments ca
       JOIN public.learning_assignments a ON a.id=ca.assignment_id JOIN public.learning_classrooms c ON c.id=ca.classroom_id WHERE ca.id=$1::uuid`, dto.classroomAssignmentId);
    const target = rows[0];
    if (!target) throw new NotFoundException({ code: "ASSIGNMENT_NOT_FOUND", message: "Assignment was not found." });
    if (target.language !== "python" && target.language !== "blockly") throw new ConflictException({ code: "NOT_A_PYTHON_ASSIGNMENT", message: "This assignment does not take Python or Blockly programs." });
    if (dto.blocklyWorkspace !== undefined && target.language !== "blockly") throw new ConflictException({ code: "WORKSPACE_NOT_ALLOWED", message: "Only a Blockly assignment takes a Blockly workspace." });
    if (target.language === "blockly") {
      // A Blockly practical is answered with blocks: the blocks must be there, valid, and regenerate EXACTLY the Python this job ran (no hand-written Python, no other blocks).
      if (dto.blocklyWorkspace === undefined) throw new ConflictException({ code: "BLOCKLY_WORKSPACE_REQUIRED", message: "This is a Blockly assignment: submit the run together with the blocks that made it." });
      const program = generatePythonFromBlockly(dto.blocklyWorkspace);
      if (!program.ok) throw new ConflictException({ code: "WORKSPACE_INVALID", message: "The blocks cannot be turned into a valid robot program.", problems: program.problems });
      if (program.python !== job.source_code) throw new ConflictException({ code: "WORKSPACE_SOURCE_MISMATCH", message: "These blocks are not the program that was simulated. Run & Evaluate your blocks again, then submit." });
    }
    // The verdict was decided by the server from the MuJoCo report (never by the browser). Without criteria there is nothing to pass.
    if (target.criteria && (job.result as { evaluation?: { verdict?: string } } | null)?.evaluation?.verdict !== "PASS") {
      throw new ConflictException({ code: "SIMULATION_NOT_PASSED", message: "Your last run did not meet the assignment criteria. Fix the program and run it again before submitting." });
    }
    // The server-stored job source (and its hash) is the truth; the workspace is kept only so the instructor can see the blocks.
    const workspaceJson = { language: target.language, jobId: job.id, sourceSha256: job.source_sha256, source: job.source_code, ...(dto.blocklyWorkspace !== undefined ? { blocklyWorkspace: dto.blocklyWorkspace } : {}) };
    if (target.organization_id !== job.organization_id) throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "This run belongs to another organization." });
    if (job.classroom_id && target.classroom_id !== job.classroom_id) throw new ForbiddenException({ code: "PYTHON_LAB_FORBIDDEN", message: "This run belongs to another classroom." });
    // Claim the submission of this job exactly once (a double click or a retry cannot create a second attempt/submission).
    const claimed = await this.prisma.$executeRawUnsafe(
      `UPDATE public.python_lab_jobs SET result = COALESCE(result,'{}'::jsonb) || '{"submission":{"state":"pending"}}'::jsonb, updated_at=now() WHERE id=$1::uuid AND state='COMPLETED' AND (result->'submission') IS NULL`, jobId);
    if (claimed !== 1) throw new ConflictException({ code: "SUBMISSION_IN_PROGRESS", message: "This run is already being submitted." });
    try {
      const attempt = await this.learning.startAttempt(user, dto.classroomAssignmentId) as { id: string };
      const open = await this.prisma.$queryRawUnsafe<Array<{ program_id: string | null }>>(`SELECT program_id FROM public.learning_assignment_attempts WHERE id=$1::uuid`, attempt.id);
      let programId = open[0]?.program_id ?? null;
      if (!programId) {
        const program = await this.programming.createProgram(user, attempt.id, {
          title: `${target.language === "blockly" ? "Blockly" : "Python"} — ${target.title}`.slice(0, 200),
          workspaceJson,
          robotProgram: { schemaVersion: 1, kind: "so101_plan", planVersion: "1.0", steps: (job.plan as { steps: unknown[] }).steps },
        }) as { id: string };
        programId = program.id;
      } else {
        await this.programming.updateProgram(user, programId, {
          workspaceJson,
          robotProgram: { schemaVersion: 1, kind: "so101_plan", planVersion: "1.0", steps: (job.plan as { steps: unknown[] }).steps },
        });
      }
      const version = await this.programming.createVersion(user, programId, { changeSummary: `Python Lab run ${job.id.slice(0, 8)} (simulation completed)` }) as { id: string };
      const submission = await this.programming.submit(user, attempt.id, { programVersionId: version.id, reflection: dto.reflection }) as { id: string; attempt_id: string };
      const link = { state: "submitted", submissionId: submission.id, attemptId: attempt.id, classroomAssignmentId: dto.classroomAssignmentId, submittedAt: new Date().toISOString() };
      await this.prisma.$executeRawUnsafe(`UPDATE public.python_lab_jobs SET result = result || $2::jsonb, updated_at=now() WHERE id=$1::uuid`, jobId, JSON.stringify({ submission: link }));
      await this.prisma.$executeRawUnsafe(`INSERT INTO public.python_lab_job_events(job_id, from_state, to_state, actor_type, actor_id, detail) VALUES ($1::uuid,'COMPLETED','COMPLETED','student',$2::uuid,$3::jsonb)`, jobId, user.vistaUserId, JSON.stringify({ submitted: link.submissionId }));
      // After the hand-in is committed and linked to its run: a failure here must not undo it, and the course path catches up.
      let autoGraded = false;
      try {
        autoGraded = (await this.progression?.recordLabSubmission(user.vistaUserId, attempt.id))?.autoGraded ?? false;
        if (autoGraded) await this.prisma.$executeRawUnsafe(`UPDATE public.python_lab_jobs SET result = jsonb_set(result,'{submission,autoGraded}','true'::jsonb), updated_at=now() WHERE id=$1::uuid`, jobId);
      } catch (error) {
        new Logger(PythonLabSubmissionService.name).warn(`Completion after submitting attempt ${attempt.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      return { ...link, ...(autoGraded ? { autoGraded } : {}), alreadySubmitted: false };
    } catch (error) {
      await this.prisma.$executeRawUnsafe(`UPDATE public.python_lab_jobs SET result = result - 'submission', updated_at=now() WHERE id=$1::uuid AND result->'submission'->>'state'='pending'`, jobId); // release the claim so the learner can retry
      throw error;
    }
  }
}
