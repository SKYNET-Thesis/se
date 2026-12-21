import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import { NotificationsService, type NotificationSeverity } from "./notifications.service";

const stamp = (value: Date | string | null | undefined) => Math.floor(new Date(value ?? Date.now()).getTime() / 1000);
const when = (value: Date) => value.toISOString().slice(0, 16).replace("T", " ") + " UTC";

/**
 * The business events, composed from authoritative rows at the moment the domain transition has happened. Every method is observation only:
 * it reads, writes notifications and returns; it never throws (NotificationsService.emit absorbs failures) and callers never wait for it.
 * The same event always has the same deduplication key, so the sweeper can safely re-report what a request already reported.
 */
@Injectable()
export class NotificationEvents {
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  private run(work: () => Promise<void>): void { this.notifications.background(work); }

  // -------------------------------------------------------------------------------------------------------------- student: assignments
  assignmentPublished(classroomId: string, classroomAssignmentId: string): void {
    this.run(async () => {
      const [row] = await this.prisma.$queryRaw<Array<{ title: string; classroom: string; organization_id: string; due_at: Date | null }>>`
        SELECT a.title, c.name AS classroom, c.organization_id, COALESCE(ca.due_at, a.due_at) AS due_at FROM public.learning_classroom_assignments ca
          JOIN public.learning_assignments a ON a.id=ca.assignment_id JOIN public.learning_classrooms c ON c.id=ca.classroom_id WHERE ca.id=${classroomAssignmentId}::uuid AND c.id=${classroomId}::uuid`;
      if (!row) return;
      await this.notifications.emitTo(await this.notifications.studentsOfClassroom(classroomId), {
        organizationId: row.organization_id, eventType: "assignment.assigned", severity: "info", title: "New assignment available",
        message: `${row.title} was assigned in ${row.classroom}${row.due_at ? `, due ${when(row.due_at)}` : ""}.`, resourceType: "classroom_assignment", resourceId: classroomAssignmentId,
        actionUrl: `/my-learning/${classroomAssignmentId}`, metadata: { assignment: row.title, classroom: row.classroom, ...(row.due_at ? { dueAt: row.due_at.toISOString() } : {}) }, dedupKey: `assigned:${classroomAssignmentId}` });
    });
  }

  // -------------------------------------------------------------------------------------------------------------- submissions
  submissionReceived(attemptId: string): void {
    this.run(async () => {
      const [row] = await this.prisma.$queryRaw<Array<{ learner_id: string; learner: string | null; attempt_number: number; ca_id: string; classroom_id: string; classroom: string; organization_id: string; title: string; submitted_at: Date | null; submission_id: string | null; plan_kind: string | null }>>`
        SELECT att.learner_user_id AS learner_id, u.full_name AS learner, att.attempt_number, ca.id AS ca_id, c.id AS classroom_id, c.name AS classroom, c.organization_id, a.title,
               COALESCE(s.submitted_at,att.submitted_at) AS submitted_at, s.id AS submission_id, s.submitted_program->>'kind' AS plan_kind
          FROM public.learning_assignment_attempts att JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id JOIN public.learning_assignments a ON a.id=ca.assignment_id
          JOIN public.learning_classrooms c ON c.id=ca.classroom_id JOIN public.users u ON u.id=att.learner_user_id LEFT JOIN public.learning_submissions s ON s.attempt_id=att.id AND s.status<>'draft'
         WHERE att.id=${attemptId}::uuid`;
      if (!row) return;
      const again = row.attempt_number > 1;
      const mine = `/my-learning/${row.ca_id}`;
      const meta = { assignment: row.title, classroom: row.classroom, attempt: row.attempt_number, ...(row.submitted_at ? { submittedAt: row.submitted_at.toISOString() } : {}) };
      await this.notifications.emit({ recipientUserId: row.learner_id, organizationId: row.organization_id, eventType: "submission.received", severity: "success", title: "Submission received",
        message: `${row.title} was submitted${again ? ` (attempt ${row.attempt_number})` : ""}. Your instructor will review it.`, resourceType: "attempt", resourceId: attemptId, actionUrl: mine, metadata: meta, dedupKey: `submission_received:${attemptId}` });
      if (again) await this.notifications.emit({ recipientUserId: row.learner_id, organizationId: row.organization_id, eventType: "submission.resubmitted", severity: "info", title: "Submission resubmitted",
        message: `You resubmitted ${row.title} (attempt ${row.attempt_number}).`, resourceType: "attempt", resourceId: attemptId, actionUrl: mine, metadata: meta, dedupKey: `submission_resubmitted:${attemptId}` });
      const review = row.submission_id ? `/teacher/classes/${row.classroom_id}/submissions/${row.submission_id}` : `/teacher/submissions?classroomId=${row.classroom_id}`;
      const teachers = await this.notifications.teachersOfClassroom(row.classroom_id);
      const who = row.learner ?? "A student";
      await this.notifications.emitTo(teachers, { organizationId: row.organization_id, eventType: again ? "submission.resubmission" : "submission.new", severity: "info", title: again ? "Assignment resubmission" : "New assignment submission",
        message: `${who} · ${row.classroom}\n${row.title}${row.submitted_at ? `\nSubmitted ${when(row.submitted_at)}` : ""}.`, resourceType: "attempt", resourceId: attemptId, actionUrl: review, metadata: { ...meta, student: who, kind: "assignment_submission" }, dedupKey: `submission_new:${attemptId}` });
      if (row.plan_kind === "so101_plan") await this.notifications.emitTo(teachers, { organizationId: row.organization_id, eventType: "execution.approval_requested", severity: "warning", title: "Program awaiting your approval",
        message: `${who}'s program for ${row.title} can be sent to a robot once you approve it.`, resourceType: "attempt", resourceId: attemptId, actionUrl: review, metadata: { ...meta, student: who }, dedupKey: `approval_requested:${attemptId}` });
    });
  }

  gradeReleased(attemptId: string, releasedAt: Date | string | null): void {
    this.run(async () => {
      const [row] = await this.prisma.$queryRaw<Array<{ learner_id: string; ca_id: string; organization_id: string; title: string; score: number | null; max: number | null; feedback: boolean }>>`
        SELECT att.learner_user_id AS learner_id, ca.id AS ca_id, c.organization_id, a.title,
               (SELECT SUM(sc.awarded_points)::float FROM public.learning_assessment_scores sc JOIN public.learning_assessments x ON x.id=sc.assessment_id JOIN public.learning_submissions s ON s.id=x.submission_id WHERE s.attempt_id=att.id) AS score,
               (SELECT SUM(rc.max_points)::float FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=ca.assignment_id) AS max,
               (EXISTS (SELECT 1 FROM public.learning_assessments x JOIN public.learning_submissions s ON s.id=x.submission_id WHERE s.attempt_id=att.id AND COALESCE(x.overall_feedback,'')<>'')
                OR EXISTS (SELECT 1 FROM public.learning_feedback f WHERE f.attempt_id=att.id OR f.submission_id IN (SELECT s.id FROM public.learning_submissions s WHERE s.attempt_id=att.id))) AS feedback
          FROM public.learning_assignment_attempts att JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id JOIN public.learning_assignments a ON a.id=ca.assignment_id
          JOIN public.learning_classrooms c ON c.id=ca.classroom_id WHERE att.id=${attemptId}::uuid AND att.grading_released_at IS NOT NULL`;
      if (!row) return;
      const key = `${attemptId}:${stamp(releasedAt)}`; const url = `/my-learning/${row.ca_id}`;
      await this.notifications.emit({ recipientUserId: row.learner_id, organizationId: row.organization_id, eventType: "grade.published", severity: "success", title: "Grade published",
        message: `${row.title}${row.score !== null ? `: ${row.score}${row.max ? ` / ${row.max}` : ""} points` : " was graded"}.`, resourceType: "attempt", resourceId: attemptId, actionUrl: url,
        metadata: { assignment: row.title, ...(row.score !== null ? { score: row.score } : {}), ...(row.max ? { maxScore: row.max } : {}) }, dedupKey: `grade:${key}` });
      if (row.feedback) await this.notifications.emit({ recipientUserId: row.learner_id, organizationId: row.organization_id, eventType: "feedback.available", severity: "info", title: "Instructor feedback available",
        message: `Your instructor left feedback on ${row.title}.`, resourceType: "attempt", resourceId: attemptId, actionUrl: url, metadata: { assignment: row.title }, dedupKey: `feedback:${key}` });
    });
  }

  // -------------------------------------------------------------------------------------------------------------- simulations (Python Lab and Blockly share python_lab_jobs)
  simulationFinished(jobId: string): void { this.run(() => this.simulation(jobId)); }
  async simulation(jobId: string): Promise<void> {
    const [job] = await this.prisma.$queryRaw<Array<{ learner_id: string; organization_id: string; state: string; source: string | null; ca_id: string | null; diagnostic: unknown }>>`
      SELECT j.learner_user_id AS learner_id, j.organization_id, j.state,
             -- Blockly and Python share one job table: an assignment says which kind it is; a Coding Studio run is Blockly when its source is the generated Blockly program.
             COALESCE((SELECT a.constraints->>'language' FROM public.learning_classroom_assignments ca JOIN public.learning_assignments a ON a.id=ca.assignment_id
                        WHERE j.result->'assignmentContext'->>'classroomAssignmentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                          AND ca.id=(j.result->'assignmentContext'->>'classroomAssignmentId')::uuid),
                      CASE WHEN j.source_code LIKE '# Generated from your blocks.%' THEN 'blockly' ELSE 'python' END) AS source,
             j.result->'assignmentContext'->>'classroomAssignmentId' AS ca_id, j.diagnostic FROM public.python_lab_jobs j WHERE j.id=${jobId}::uuid`;
    if (!job) return;
    const map: Record<string, { type: string; severity: NotificationSeverity; title: string; message: string }> = {
      COMPLETED: { type: "simulation.completed", severity: "success", title: "Simulation completed", message: "Your program ran to the end in the simulator." },
      FAILED: { type: "simulation.failed", severity: "error", title: "Simulation failed", message: "Your program did not complete in the simulator. Open the result to see why." },
      TIMED_OUT: { type: "simulation.failed", severity: "error", title: "Simulation failed", message: "The simulation was not run in time. Try again." },
      CANCELLED: { type: "simulation.stopped", severity: "info", title: "Simulation stopped", message: "The simulation was cancelled before it finished." },
    };
    const m = map[job.state]; if (!m) return;
    const lab = job.source === "blockly" ? "/blockly-lab" : "/python-lab";
    await this.notifications.emit({ recipientUserId: job.learner_id, organizationId: job.organization_id, eventType: m.type, severity: m.severity, title: m.title, message: m.message, resourceType: "simulation", resourceId: jobId,
      actionUrl: job.ca_id ? `${lab}?assignment=${job.ca_id}` : lab, metadata: { state: job.state, source: job.source ?? "python" }, dedupKey: `simulation:${jobId}:${job.state}` });
  }

  // -------------------------------------------------------------------------------------------------------------- approved robot programs (python_robot_executions); observation only
  executionApproved(executionId: string): void { this.run(() => this.execution(executionId, "approved")); }
  executionStarted(executionId: string): void { this.run(() => this.execution(executionId, "started")); }
  executionFinished(executionId: string): void { this.run(() => this.execution(executionId, "finished")); }
  async execution(executionId: string, phase: "approved" | "started" | "finished"): Promise<void> {
    const [e] = await this.prisma.$queryRaw<Array<{ organization_id: string; classroom_id: string; submission_id: string | null; coding_studio_request_id: string | null; student_id: string | null; approved_by: string | null; state: string; result_code: string | null; physical: boolean; steps: number | null; robot: string | null; student: string | null; title: string | null; finished_at: Date | null; classroom_assignment_id: string | null }>>`
      SELECT e.organization_id, e.classroom_id, e.submission_id, e.coding_studio_request_id, e.student_user_id AS student_id, e.approved_by_user_id AS approved_by, e.state, e.result_code, e.physical, e.steps_done AS steps, r.name AS robot, u.full_name AS student, COALESCE(a.title, cs.title) AS title, e.finished_at, at.classroom_assignment_id
        FROM public.python_robot_executions e LEFT JOIN public.robots r ON r.id=e.robot_id LEFT JOIN public.users u ON u.id=e.student_user_id
        LEFT JOIN public.learning_submissions s ON s.id=e.submission_id LEFT JOIN public.learning_assignment_attempts at ON at.id=s.attempt_id LEFT JOIN public.learning_assignments a ON a.id=s.assignment_id LEFT JOIN public.coding_studio_requests cs ON cs.id=e.coding_studio_request_id WHERE e.id=${executionId}::uuid`;
    if (!e) return;
    const robot = e.robot ?? "the robot"; const what = e.title ?? "A program"; const mode = e.physical ? "robot" : "fake follower";
    const meta = { robot, program: what, mode, ...(e.student ? { student: e.student } : {}) };
    const review = e.coding_studio_request_id ? `/teacher/coding-studio/${e.coding_studio_request_id}` : `/teacher/classes/${e.classroom_id}/submissions/${e.submission_id}`;
    const instructors = new Set<string>([...(e.approved_by ? [e.approved_by] : []), ...await this.notifications.teachersOfClassroom(e.classroom_id)]);
    const operators = (await this.notifications.operators(e.organization_id)).filter((id) => !instructors.has(id));
    const base = { organizationId: e.organization_id, resourceType: "execution", resourceId: executionId };
    // The program belongs to its Student, whichever way it was handed in: they hear about the robot decision and the final result, and the link opens THEIR work
    // (their Coding Studio request, or the assignment page that shows the submission and the physical demonstration).
    const mine = e.student_id
      ? (e.coding_studio_request_id ? { to: e.student_id, url: `/coding-requests/${e.coding_studio_request_id}` }
        : e.classroom_assignment_id ? { to: e.student_id, url: `/my-learning/${e.classroom_assignment_id}` } : null)
      : null;
    if (phase === "approved") {
      if (mine) await this.notifications.emit({ ...base, recipientUserId: mine.to, eventType: "execution.approved", severity: "success", title: "Robot demonstration approved", message: `Your instructor approved ${what} for a ${mode} run on ${robot}. An operator will start it.`, actionUrl: mine.url, metadata: { robot, program: what, mode }, dedupKey: `exec:${executionId}:approved` });
      if (e.approved_by) await this.notifications.emit({ ...base, recipientUserId: e.approved_by, eventType: "execution.approved", severity: "success", title: "Program approved", message: `${what} was approved for ${robot} (${mode}).`, actionUrl: review, metadata: meta, dedupKey: `exec:${executionId}:approved` });
      await this.notifications.emitTo(await this.notifications.operators(e.organization_id), { ...base, eventType: "execution.ready", severity: "info", title: "Approved program ready", message: `${what} is approved and ready to run on ${robot} (${mode}).`, metadata: meta, dedupKey: `exec:${executionId}:ready` });
      return;
    }
    if (phase === "started") {
      await this.notifications.emitTo(instructors, { ...base, eventType: "execution.started", severity: "info", title: "Execution started", message: `${what} started on ${robot} (${mode}).`, actionUrl: review, metadata: meta, dedupKey: `exec:${executionId}:started` });
      await this.notifications.emitTo(operators, { ...base, eventType: "execution.started", severity: "info", title: "Execution started", message: `${what} started on ${robot} (${mode}).`, metadata: meta, dedupKey: `exec:${executionId}:started` });
      return;
    }
    const outcome: Record<string, { type: string; severity: NotificationSeverity; title: string; message: string }> = {
      COMPLETED: { type: "execution.completed", severity: "success", title: "Execution completed", message: `${what} finished on ${robot}${e.steps !== null ? ` (${e.steps} steps)` : ""}.` },
      FAILED: { type: "execution.failed", severity: "error", title: "Execution failed", message: `${what} did not finish on ${robot}${e.result_code === "DEVICE_LOST" ? ": the station stopped reporting" : ""}.` },
      STOPPED: { type: "execution.stopped", severity: "info", title: "Execution stopped", message: `${what} was stopped on ${robot}.` },
      CANCELLED: { type: "execution.stopped", severity: "info", title: "Execution stopped", message: `${what} was cancelled before it started on ${robot}.` },
      TIMED_OUT: { type: "execution.expired", severity: "warning", title: "Approval expired", message: `${what} was approved but no station started it in time.` },
    };
    const o = outcome[e.state]; if (!o) return;
    const key = `exec:${executionId}:final:${e.state}`;
    await this.notifications.emitTo(instructors, { ...base, eventType: o.type, severity: o.severity, title: o.title, message: o.message, actionUrl: review, metadata: { ...meta, state: e.state }, dedupKey: key });
    await this.notifications.emitTo(operators, { ...base, eventType: o.type, severity: o.severity, title: o.title, message: o.message, metadata: { ...meta, state: e.state }, dedupKey: key });
    if (mine) await this.notifications.emit({ ...base, recipientUserId: mine.to, eventType: o.type, severity: o.severity, title: o.title, message: o.message, actionUrl: mine.url, metadata: { robot, program: what, mode, state: e.state }, dedupKey: key });
  }

  // -------------------------------------------------------------------------------------------------------------- Coding Studio requests (independent submissions reviewed by an Instructor)
  /** A Student sent a program for review: the requested Instructor, or every reviewer of the class when none was named. */
  codingSubmitted(requestId: string): void {
    this.run(async () => {
      const [r] = await this.prisma.$queryRaw<Array<{ organization_id: string; classroom_id: string; instructor_user_id: string | null; title: string; language: string; revision_number: number; student: string | null; classroom: string; submitted_at: Date }>>`
        SELECT r.organization_id, r.classroom_id, r.instructor_user_id, r.title, r.language, r.revision_number, r.created_at AS submitted_at, su.full_name AS student, c.name AS classroom
          FROM public.coding_studio_requests r JOIN public.learning_classrooms c ON c.id=r.classroom_id LEFT JOIN public.users su ON su.id=r.student_user_id WHERE r.id=${requestId}::uuid`;
      if (!r) return;
      const scopedTeachers = await this.notifications.teachersOfClassroom(r.classroom_id);
      const reviewers = r.instructor_user_id ? scopedTeachers.filter((id) => id === r.instructor_user_id) : scopedTeachers;
      if (!reviewers.length) return;
      const who = r.student ?? "A student"; const again = r.revision_number > 1;
      await this.notifications.emitTo(reviewers, { organizationId: r.organization_id, eventType: "coding.submitted", severity: "info", title: again ? "Coding Studio request resubmitted" : "New Coding Studio request",
        message: `${who} · ${r.classroom}\n${r.title} (${r.language === "blockly" ? "Blockly" : "Python"})\nSubmitted ${when(r.submitted_at)}.`, resourceType: "coding_studio_request", resourceId: requestId,
        actionUrl: `/teacher/coding-studio/${requestId}`, metadata: { program: r.title, student: who, classroom: r.classroom, language: r.language, submittedAt: r.submitted_at.toISOString(), kind: "coding_studio_request" }, dedupKey: `coding:${requestId}:submitted` });
    });
  }

  /** The Instructor published feedback, asked for changes or rejected the request: the Student is told once per decision. */
  codingReviewed(requestId: string): void {
    this.run(async () => {
      const [r] = await this.prisma.$queryRaw<Array<{ organization_id: string; student_user_id: string; title: string; review_status: string; score: number | null; published_at: Date | null; classroom: string }>>`
        SELECT r.organization_id, r.student_user_id, r.title, r.review_status, r.score::float AS score, r.feedback_published_at AS published_at, c.name AS classroom
          FROM public.coding_studio_requests r JOIN public.learning_classrooms c ON c.id=r.classroom_id WHERE r.id=${requestId}::uuid AND r.feedback_published_at IS NOT NULL`;
      if (!r) return;
      const spec: Record<string, { type: string; severity: NotificationSeverity; title: string; message: string }> = {
        REVIEWED: { type: "coding.reviewed", severity: "success", title: "Feedback published", message: `${r.title}${r.score !== null ? `: ${r.score} / 100` : ""}. Your instructor left feedback.` },
        CHANGES_REQUESTED: { type: "coding.changes_requested", severity: "warning", title: "Changes requested", message: `Your instructor asked for changes to ${r.title}. Edit it and send a new revision.` },
        REJECTED: { type: "coding.rejected", severity: "error", title: "Request rejected", message: `Your instructor did not accept ${r.title}. Read the feedback for why.` },
      };
      const m = spec[r.review_status]; if (!m) return;
      await this.notifications.emit({ recipientUserId: r.student_user_id, organizationId: r.organization_id, eventType: m.type, severity: m.severity, title: m.title, message: m.message, resourceType: "coding_studio_request", resourceId: requestId,
        actionUrl: `/coding-requests/${requestId}`, metadata: { program: r.title, classroom: r.classroom, ...(r.score !== null ? { score: r.score, maxScore: 100 } : {}) }, dedupKey: `coding:${requestId}:${r.review_status}:${stamp(r.published_at)}` });
    });
  }

  /** The Instructor declined a robot demonstration for a request: the Student is told once per declined execution record. */
  codingRobotDeclined(requestId: string, executionId: string): void {
    this.run(async () => {
      const [r] = await this.prisma.$queryRaw<Array<{ organization_id: string; student_user_id: string; title: string }>>`SELECT organization_id, student_user_id, title FROM public.coding_studio_requests WHERE id=${requestId}::uuid`;
      if (!r) return;
      await this.notifications.emit({ recipientUserId: r.student_user_id, organizationId: r.organization_id, eventType: "execution.declined", severity: "warning", title: "Robot demonstration declined", message: `Your instructor did not approve ${r.title} for a robot run. Your review is not affected.`,
        resourceType: "coding_studio_request", resourceId: requestId, actionUrl: `/coding-requests/${requestId}`, metadata: { program: r.title }, dedupKey: `exec:${executionId}:declined` });
    });
  }

  // -------------------------------------------------------------------------------------------------------------- school administration
  deviceRegistered(deviceId: string): void {
    this.run(async () => {
      const [d] = await this.prisma.$queryRaw<Array<{ organization_id: string; name: string; device_kind: string }>>`SELECT organization_id, name, device_kind FROM public.robot_devices WHERE id=${deviceId}::uuid`;
      if (!d) return;
      await this.notifications.emitTo(await this.notifications.schoolAdmins(d.organization_id), { organizationId: d.organization_id, eventType: "device.registered", severity: "info", title: "New Edge device registered",
        message: `${d.name} (${d.device_kind.replace("_", " ")}) was registered and is waiting to be enrolled.`, resourceType: "device", resourceId: deviceId, actionUrl: "/school/devices", metadata: { device: d.name, kind: d.device_kind }, dedupKey: `device_reg:${deviceId}` });
    });
  }
  aiModel(modelId: string, event: "registered" | "activated" | "activation_failed"): void {
    this.run(async () => {
      const [m] = await this.prisma.$queryRaw<Array<{ organization_id: string; name: string; version: string; status: string; updated_at: Date }>>`SELECT organization_id, name, version, status, updated_at FROM public.school_ai_models WHERE id=${modelId}::uuid`;
      if (!m) return;
      const label = `${m.name} ${m.version}`;
      const spec = {
        registered: { severity: "info" as const, title: "New AI model registered", message: `${label} was added to the school's model registry. It is not active yet.`, key: `ai_model:${modelId}:registered` },
        activated: { severity: "success" as const, title: "AI model activated", message: `${label} is now the active model.`, key: `ai_model:${modelId}:activated:${stamp(m.updated_at)}` },
        activation_failed: { severity: "error" as const, title: "AI model activation failed", message: `${label} could not be validated, so it cannot be activated.`, key: `ai_model:${modelId}:failed:${stamp(m.updated_at)}` },
      }[event];
      await this.notifications.emitTo(await this.notifications.schoolAdmins(m.organization_id), { organizationId: m.organization_id, eventType: `ai_model.${event}`, severity: spec.severity, title: spec.title, message: spec.message,
        resourceType: "ai_model", resourceId: modelId, actionUrl: "/school/ai-models", metadata: { model: m.name, version: m.version, status: m.status }, dedupKey: spec.key });
    });
  }
}
