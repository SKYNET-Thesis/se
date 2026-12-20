import { pointsForLevel, summarizeRubric } from "./rubric-score";
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { ProgressionService } from "./progression.service";
import { NotificationEvents } from "../notifications/notification-events.service";
import { PrismaService } from "../../common/database/prisma.service";
import { classifyExecution } from "./execution-provenance";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { AssessSubmissionDto } from "./dto/assess-submission.dto";
import { CreateFeedbackDto } from "./dto/create-feedback.dto";
import { CreateReflectionDto } from "./dto/create-reflection.dto";
import { LearningScopeService } from "./learning-scope.service";
import { ExperimentEvidenceService } from "./experiment-evidence.service";

interface SubmissionScope { attempt_id:string; id:string; assignment_id:string; learner_user_id:string; program_id:string; program_version_id:string|null; classroom_id:string; }

@Injectable()
export class AssessmentService {
  constructor(private readonly prisma:PrismaService, private readonly scope:LearningScopeService, private readonly evidenceArtifacts?:ExperimentEvidenceService, @Optional() private readonly events?:NotificationEvents, @Optional() private readonly progression?:ProgressionService) {}

  async teacherEvidenceDownload(user:AuthenticatedUser,submissionId:string,experimentId:string,artifactId:string){
    const submission=await this.submissionScope(submissionId);
    await this.scope.assertTeacherClassroomPermission(user,submission.classroom_id,["learning.work.review"]);
    if(!this.evidenceArtifacts)throw new NotFoundException("Experiment evidence was not found.");
    return this.evidenceArtifacts.teacherDownload(submissionId,experimentId,artifactId);
  }

  async studentEvidenceDownload(user:AuthenticatedUser,experimentId:string,artifactId:string){
    const rows=await this.prisma.$queryRaw<Array<{classroom_id:string}>>`
      SELECT ca.classroom_id FROM public.learning_experiments e
      JOIN public.learning_submissions s ON s.id=e.submission_id AND s.learner_user_id=e.learner_user_id
      JOIN public.learning_assignment_attempts at ON at.id=s.attempt_id
      JOIN public.learning_classroom_assignments ca ON ca.id=at.classroom_assignment_id AND ca.assignment_id=s.assignment_id
      WHERE e.id=${experimentId}::uuid AND e.learner_user_id=${user.vistaUserId}::uuid`;
    if(!rows[0])throw new NotFoundException("Experiment evidence was not found.");
    await this.scope.assertStudentClassroomAccess(user,rows[0].classroom_id,{requireActiveEnrollment:true});
    if(!this.evidenceArtifacts)throw new NotFoundException("Experiment evidence was not found.");
    return this.evidenceArtifacts.studentDownloadFromClassroom(user,experimentId,artifactId);
  }

  async classroomSubmissions(user:AuthenticatedUser,classroomId:string) {
    await this.scope.assertTeacherClassroomPermission(user,classroomId,["learning.work.review"]);
    return this.prisma.$queryRaw`
      SELECT s.id,s.assignment_id,s.learner_user_id,s.program_id,s.program_version_id,s.status,s.submitted_at,
        at.id AS attempt_id,at.attempt_number,at.grading_released_at,s.origin,u.full_name,u.email,la.title AS assignment_title,ch.title AS challenge_title,
        CASE WHEN review.id IS NULL THEN 'unreviewed' ELSE 'assessed' END AS review_status
      FROM public.learning_submissions s
      JOIN public.learning_assignment_attempts at ON (at.id=s.attempt_id OR (s.attempt_id IS NULL AND at.program_id=s.program_id AND at.learner_user_id=s.learner_user_id))
      JOIN public.learning_classroom_assignments ca ON ca.id=at.classroom_assignment_id AND ca.assignment_id=s.assignment_id
      JOIN public.learning_assignments la ON la.id=s.assignment_id
      LEFT JOIN public.learning_challenges ch ON ch.id=la.challenge_id
      JOIN public.users u ON u.id=s.learner_user_id
      LEFT JOIN public.learning_assessments review ON review.submission_id=s.id
      WHERE ca.classroom_id=${classroomId}::uuid AND s.status<>'draft' ORDER BY s.submitted_at DESC NULLS LAST`;
  }

  async instructorSubmission(user:AuthenticatedUser,submissionId:string) {
    const submission=await this.submissionScope(submissionId); await this.scope.assertTeacherClassroomPermission(user,submission.classroom_id,["learning.work.review"]);
    const rows=await this.detail(submissionId);const detail=rows[0] as Record<string,any>|undefined;if(!detail)throw new NotFoundException("Submission was not found.");
    if(detail.symbolic_evaluation?.programVersionId!==detail.program_version?.id)detail.symbolic_evaluation=null;
    detail.experiments=await this.evidence(submission);
    detail.python_simulation=await this.pythonSimulation(submission.learner_user_id,detail.program_version);
    return detail;
  }

  /** The simulation run behind a submitted Python or Blockly program. Neither has a learning_experiments row: its evidence is the Edge's report on the
   *  Python Lab job. The job must belong to this learner and hold exactly the submitted source and plan, so a workspace cannot borrow another run's result. */
  private async pythonSimulation(learnerUserId:string,version:{workspaceJson?:{language?:unknown;jobId?:unknown;source?:unknown}|null;robotProgram?:{steps?:unknown}|null}|null|undefined) {
    const workspace=version?.workspaceJson;
    if((workspace?.language!=="python"&&workspace?.language!=="blockly")||typeof workspace.jobId!=="string"||typeof workspace.source!=="string"||!Array.isArray(version?.robotProgram?.steps))return null;
    const rows=await this.prisma.$queryRaw<Array<{job_id:string;state:string;simulation:Record<string,unknown>|null;completed_at:Date|null}>>`
      SELECT j.id AS job_id,j.state,j.result->'simulation' AS simulation,j.updated_at AS completed_at FROM public.python_lab_jobs j
      WHERE j.id::text=${workspace.jobId} AND j.learner_user_id=${learnerUserId}::uuid AND j.source_code=${workspace.source}
        AND j.plan->'steps'=${JSON.stringify(version.robotProgram.steps)}::jsonb`;
    const job=rows[0];
    return job?.simulation?{jobId:job.job_id,state:job.state,completedAt:job.completed_at,simulation:job.simulation}:null;
  }

  async assessment(user:AuthenticatedUser,submissionId:string) {
    const submission=await this.submissionScope(submissionId); await this.scope.assertTeacherClassroomPermission(user,submission.classroom_id,["learning.work.review"]);
    const rows=await this.prisma.$queryRaw<Record<string, unknown>[]>`SELECT a.id,a.submission_id,a.reviewer_user_id,a.overall_feedback,a.reviewed_at,a.created_at,COALESCE(json_agg(json_build_object('criterionId',s.criterion_id,'awardedPoints',s.awarded_points,'comment',s.comment)) FILTER (WHERE s.criterion_id IS NOT NULL),'[]'::json) AS scores FROM public.learning_assessments a LEFT JOIN public.learning_assessment_scores s ON s.assessment_id=a.id WHERE a.submission_id=${submissionId}::uuid GROUP BY a.id`;
    if(!rows[0]) throw new NotFoundException("Assessment was not found."); return rows[0];
  }

  async instructorFeedback(user:AuthenticatedUser,submissionId:string) {
    const submission=await this.submissionScope(submissionId); await this.scope.assertTeacherClassroomPermission(user,submission.classroom_id,["learning.work.review"]);
    return this.prisma.$queryRaw`SELECT id,submission_id,author_user_id,feedback_type,content,metadata,created_at FROM public.learning_feedback WHERE submission_id=${submissionId}::uuid ORDER BY created_at ASC`;
  }

  async assess(user:AuthenticatedUser,submissionId:string,dto:AssessSubmissionDto) {
    const submission=await this.submissionScope(submissionId);
    await this.scope.assertTeacherClassroomPermission(user,submission.classroom_id,["learning.work.review","learning.assessment.assess"]);
    return this.prisma.$transaction(async tx=>{
      await this.assertNotReleased(tx,submission.attempt_id);
      const criteria=await tx.$queryRaw<{id:string;max_points:number}[]>`SELECT id,max_points FROM public.learning_rubric_criteria WHERE assignment_id=${submission.assignment_id}::uuid AND id=ANY(${dto.scores.map(s=>s.criterionId)}::uuid[])`;
      if(criteria.length!==dto.scores.length || new Set(dto.scores.map(s=>s.criterionId)).size!==dto.scores.length) throw new BadRequestException("Scores must reference distinct criteria from this assignment.");
      const resolved=dto.scores.map(score=>{const criterion=criteria.find(c=>c.id===score.criterionId)!;
        if(score.level!==undefined){const points=pointsForLevel(score.level,criterion.max_points);   // server-authoritative: level x (max/4)
          if(score.awardedPoints!==undefined && Math.abs(Number(score.awardedPoints)-points)>0.005) throw new BadRequestException("Awarded points do not match the selected achievement level.");
          return {...score,awardedPoints:points,level:score.level as number|null};}
        if(score.awardedPoints===undefined) throw new BadRequestException("Each score needs awarded points or an achievement level.");
        if(score.awardedPoints>Number(criterion.max_points)) throw new BadRequestException("Awarded points exceed the rubric maximum.");
        return {...score,level:null as number|null};});
      const assessments=await tx.$queryRaw<{id:string}[]>`INSERT INTO public.learning_assessments(submission_id,reviewer_user_id,overall_feedback,reviewed_at) VALUES(${submissionId}::uuid,${user.vistaUserId}::uuid,${dto.overallFeedback??null},now()) ON CONFLICT (submission_id) DO UPDATE SET reviewer_user_id=EXCLUDED.reviewer_user_id,overall_feedback=EXCLUDED.overall_feedback,reviewed_at=now() RETURNING id`;
      for(const score of resolved) await tx.$executeRaw`INSERT INTO public.learning_assessment_scores(assessment_id,criterion_id,awarded_points,level,comment) VALUES(${assessments[0].id}::uuid,${score.criterionId}::uuid,${score.awardedPoints},${score.level},${score.comment??null}) ON CONFLICT (assessment_id,criterion_id) DO UPDATE SET awarded_points=EXCLUDED.awarded_points,level=EXCLUDED.level,comment=EXCLUDED.comment`;
      return this.detail(submissionId,tx);
    });
  }

  async feedback(user:AuthenticatedUser,submissionId:string,dto:CreateFeedbackDto) {
    const submission=await this.submissionScope(submissionId); await this.scope.assertTeacherClassroomPermission(user,submission.classroom_id,["learning.work.review"]);
    return this.prisma.$transaction(async tx=>{
      await this.assertNotReleased(tx,submission.attempt_id);
      const rows=await tx.$queryRaw<{id:string;submission_id:string;author_user_id:string;feedback_type:string;content:string;created_at:Date}[]>`INSERT INTO public.learning_feedback(submission_id,attempt_id,author_user_id,feedback_type,content) VALUES(${submissionId}::uuid,${submission.attempt_id}::uuid,${user.vistaUserId}::uuid,${"comment"},${dto.content}) RETURNING id,submission_id,author_user_id,feedback_type,content,created_at`;
      return rows[0];
    });
  }

  /**
   * Released grades are immutable: once an attempt's grading is released the student can see it, so a later assessment or
   * feedback write would silently change what they were shown. The check locks the attempt row, which is the same row
   * `releaseAttemptGrading` locks, so a write can never interleave with a release. Correcting a released grade goes through
   * the explicit, audited `reopenGrading` step.
   */
  private async assertNotReleased(tx:Pick<PrismaService,"$queryRaw">,attemptId:string|null){
    if(!attemptId) return;
    const rows=await tx.$queryRaw<{grading_released_at:Date|null}[]>`SELECT grading_released_at FROM public.learning_assignment_attempts WHERE id=${attemptId}::uuid FOR UPDATE`;
    if(rows[0]?.grading_released_at) throw new ConflictException({code:"GRADE_RELEASED",message:"This grade has been released to the student and can no longer be changed."});
  }

  async mySubmissions(user:AuthenticatedUser) {
    return this.prisma.$queryRaw`
      SELECT s.id,a.id AS attempt_id,a.attempt_number,s.origin,s.assignment_id,s.program_id,s.program_version_id,s.status,s.submitted_at
      FROM public.learning_submissions s JOIN public.learning_assignment_attempts a ON (a.id=s.attempt_id OR (s.attempt_id IS NULL AND a.program_id=s.program_id AND a.learner_user_id=s.learner_user_id))
      JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id AND ca.assignment_id=s.assignment_id
      JOIN public.learning_classroom_members cm ON cm.classroom_id=ca.classroom_id AND cm.user_id=s.learner_user_id AND cm.classroom_role='student' AND cm.status='active'
      JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
      JOIN public.learning_classrooms c ON c.id=ca.classroom_id AND c.organization_id=m.organization_id
      WHERE s.learner_user_id=${user.vistaUserId}::uuid AND s.status<>'draft' ORDER BY s.submitted_at DESC NULLS LAST`;
  }

  /** Instructor feedback reaches the student only after the attempt's grading was released. */
  async myFeedback(user:AuthenticatedUser,submissionId:string) {
    const submission=await this.ownSubmission(user,submissionId);
    if(!await this.isReleased(submission.attempt_id)) return [];
    return this.prisma.$queryRaw`SELECT id,submission_id,attempt_id,author_user_id,feedback_type,content,metadata,created_at FROM public.learning_feedback WHERE submission_id=${submissionId}::uuid OR attempt_id=${submission.attempt_id}::uuid ORDER BY created_at ASC`;
  }

  private async isReleased(attemptId:string):Promise<boolean>{
    const rows=await this.prisma.$queryRaw<{released:boolean}[]>`SELECT (grading_released_at IS NOT NULL) AS released FROM public.learning_assignment_attempts WHERE id=${attemptId}::uuid`;
    return rows[0]?.released===true;
  }

  /**
   * What a student may see of an attempt's instructor grading: nothing but `{released:false}` until an instructor
   * releases it. Released data is limited to the rubric scores, overall feedback and visible comments of THIS attempt.
   */
  async myGrading(user:AuthenticatedUser,attemptId:string) {
    const attempts=await this.prisma.$queryRaw<{id:string;classroom_id:string;grading_released_at:Date|null;score:number|null}[]>`
      SELECT a.id,ca.classroom_id,a.grading_released_at,a.score FROM public.learning_assignment_attempts a
      JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id
      WHERE a.id=${attemptId}::uuid AND a.learner_user_id=${user.vistaUserId}::uuid`;
    if(!attempts[0]) throw new NotFoundException("Attempt was not found.");
    await this.scope.assertStudentClassroomAccess(user,attempts[0].classroom_id);
    if(!attempts[0].grading_released_at) return { attemptId, released:false };
    const assessment=await this.prisma.$queryRaw<Record<string,unknown>[]>`
      SELECT ass.overall_feedback AS "overallFeedback",ass.reviewed_at AS "reviewedAt",
        COALESCE((SELECT json_agg(json_build_object('criterionId',c.id,'title',c.title,'maxPoints',c.max_points,'awardedPoints',sc.awarded_points,'level',sc.level,'descriptors',c.descriptors,'comment',sc.comment) ORDER BY c.ordinal)
          FROM public.learning_assessment_scores sc JOIN public.learning_rubric_criteria c ON c.id=sc.criterion_id WHERE sc.assessment_id=ass.id),'[]'::json) AS scores
      FROM public.learning_submissions s
      JOIN public.learning_assessments ass ON ass.submission_id=s.id
      WHERE s.attempt_id=${attemptId}::uuid AND s.learner_user_id=${user.vistaUserId}::uuid`;
    const feedback=await this.prisma.$queryRaw`
      SELECT f.id,f.feedback_type AS "feedbackType",f.content,f.created_at AS "createdAt"
      FROM public.learning_feedback f
      WHERE f.author_user_id<>${user.vistaUserId}::uuid AND (f.attempt_id=${attemptId}::uuid
        OR f.submission_id IN (SELECT s.id FROM public.learning_submissions s WHERE s.attempt_id=${attemptId}::uuid AND s.learner_user_id=${user.vistaUserId}::uuid))
      ORDER BY f.created_at ASC`;
    // Canonical rubric summary (additive): computed from EVERY criterion of the assignment, an ungraded criterion counts in the maximum.
    const rubric=await this.prisma.$queryRaw<{max_points:string|number;awarded_points:string|number|null}[]>`
      SELECT c.max_points,sc.awarded_points
      FROM public.learning_submissions s
      JOIN public.learning_rubric_criteria c ON c.assignment_id=s.assignment_id
      LEFT JOIN public.learning_assessments ass ON ass.submission_id=s.id
      LEFT JOIN public.learning_assessment_scores sc ON sc.assessment_id=ass.id AND sc.criterion_id=c.id
      WHERE s.attempt_id=${attemptId}::uuid AND s.learner_user_id=${user.vistaUserId}::uuid ORDER BY c.ordinal`;
    const summary=rubric.length>0 && assessment[0] ? summarizeRubric(rubric.map(r=>({maxPoints:r.max_points,awardedPoints:r.awarded_points}))) : null;
    return { attemptId, released:true, releasedAt:attempts[0].grading_released_at, score:attempts[0].score===null?null:Number(attempts[0].score), assessment:assessment[0]??null, summary, feedback };
  }

  /** Instructor release of one attempt's grading and feedback (idempotent; the release is attempt-level for every assignment type). */
  async releaseSubmission(user:AuthenticatedUser,submissionId:string) {
    const submission=await this.submissionScope(submissionId);
    return this.releaseAttemptGrading(user,submission.attempt_id,submission.classroom_id);
  }

  async releaseAttempt(user:AuthenticatedUser,attemptId:string) {
    const rows=await this.prisma.$queryRaw<{classroom_id:string}[]>`
      SELECT ca.classroom_id FROM public.learning_assignment_attempts a JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id WHERE a.id=${attemptId}::uuid`;
    if(!rows[0]) throw new NotFoundException("Attempt was not found.");
    return this.releaseAttemptGrading(user,attemptId,rows[0].classroom_id);
  }

  private async releaseAttemptGrading(user:AuthenticatedUser,attemptId:string,classroomId:string) {
    await this.scope.assertTeacherClassroomPermission(user,classroomId,["learning.work.review","learning.assessment.assess"]);
    const outcome=await this.prisma.$transaction(async tx=>{
      const rows=await tx.$queryRaw<{id:string;status:string;grading_released_at:Date|null;graded:boolean;rubric_total:number;rubric_scored:number}[]>`
        SELECT a.id,a.status,a.grading_released_at,
          (EXISTS(SELECT 1 FROM public.learning_submissions s JOIN public.learning_assessments x ON x.submission_id=s.id WHERE s.attempt_id=a.id)
           OR EXISTS(SELECT 1 FROM public.learning_feedback f WHERE f.attempt_id=a.id OR f.submission_id IN (SELECT s.id FROM public.learning_submissions s WHERE s.attempt_id=a.id))) AS graded,
          (SELECT count(*)::int FROM public.learning_rubric_criteria c WHERE c.assignment_id IN (SELECT s.assignment_id FROM public.learning_submissions s WHERE s.attempt_id=a.id)) AS rubric_total,
          (SELECT count(DISTINCT sc.criterion_id)::int FROM public.learning_assessment_scores sc JOIN public.learning_assessments x ON x.id=sc.assessment_id JOIN public.learning_submissions s ON s.id=x.submission_id WHERE s.attempt_id=a.id) AS rubric_scored
        FROM public.learning_assignment_attempts a WHERE a.id=${attemptId}::uuid FOR UPDATE`;
      const attempt=rows[0];
      if(!attempt) throw new NotFoundException("Attempt was not found.");
      if(attempt.grading_released_at) return { attemptId, released:true, releasedAt:attempt.grading_released_at };
      if(!["submitted","evaluated"].includes(attempt.status)) throw new ConflictException({code:"ATTEMPT_NOT_SUBMITTED",message:"Only a submitted attempt can be released."});
      if(!attempt.graded) throw new ConflictException({code:"NOTHING_TO_RELEASE",message:"Assess the attempt or add feedback before releasing it."});
      // D-06 (owner-approved policy only): an assignment configured with rubric criteria needs every criterion scored; non-rubric grading is unchanged.
      if(attempt.rubric_total>0 && attempt.rubric_scored<attempt.rubric_total) throw new ConflictException({code:"RUBRIC_INCOMPLETE",message:`Score every rubric criterion before releasing (${attempt.rubric_scored} of ${attempt.rubric_total} scored).`});
      const released=await tx.$queryRaw<{grading_released_at:Date}[]>`
        UPDATE public.learning_assignment_attempts SET grading_released_at=now(),grading_released_by=${user.vistaUserId}::uuid,grading_release_origin='instructor'
        WHERE id=${attemptId}::uuid AND grading_released_at IS NULL RETURNING grading_released_at`;
      return { attemptId, released:true, releasedAt:released[0].grading_released_at };
    });
    this.events?.gradeReleased(attemptId,outcome.releasedAt);   // observation only; the same release is never announced twice
    await this.completeReleasedModule(attemptId,classroomId);
    return outcome;
  }

  /** A released grade can finish its module. The release is already committed, so a failure here is only logged: the course path catches up. */
  private async completeReleasedModule(attemptId:string,classroomId:string){
    if(!this.progression) return;
    try {
      const rows=await this.prisma.$queryRaw<{learner_user_id:string;lesson_id:string}[]>`
        SELECT att.learner_user_id,la.lesson_id FROM public.learning_assignment_attempts att
        JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id
        JOIN public.learning_assignments la ON la.id=ca.assignment_id WHERE att.id=${attemptId}::uuid`;
      if(rows[0]) await this.progression.completeIfReady(rows[0].learner_user_id,rows[0].lesson_id,classroomId);
    } catch(error) {
      new Logger(AssessmentService.name).warn(`Module completion after releasing attempt ${attemptId} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Audited correction path for a released grade: an instructor with review+assess rights withdraws the release with a
   * recorded reason. The withdrawn grade (scores, overall feedback, attempt score, who/when released) is preserved in
   * audit_logs (write-only for the runtime role, which has no SELECT on it), the student immediately stops seeing it, and the instructor may then assess again and re-release.
   * System auto-released results (machine-graded quizzes) are objective and cannot be reopened.
   */
  async reopenGrading(user:AuthenticatedUser,attemptId:string,reason:string) {
    const rows=await this.prisma.$queryRaw<{classroom_id:string;organization_id:string}[]>`
      SELECT ca.classroom_id,c.organization_id FROM public.learning_assignment_attempts a JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id JOIN public.learning_classrooms c ON c.id=ca.classroom_id WHERE a.id=${attemptId}::uuid`;
    if(!rows[0]) throw new NotFoundException("Attempt was not found.");
    await this.scope.assertTeacherClassroomPermission(user,rows[0].classroom_id,["learning.work.review","learning.assessment.assess"]);
    const text=reason?.trim(); if(!text||text.length<5) throw new BadRequestException("A reason of at least 5 characters is required.");
    return this.prisma.$transaction(async tx=>{
      const attempts=await tx.$queryRaw<{grading_released_at:Date|null;grading_released_by:string|null;grading_release_origin:string|null;score:number|null}[]>`
        SELECT grading_released_at,grading_released_by,grading_release_origin,score::float AS score FROM public.learning_assignment_attempts WHERE id=${attemptId}::uuid FOR UPDATE`;
      const attempt=attempts[0];
      if(!attempt.grading_released_at) throw new ConflictException({code:"GRADE_NOT_RELEASED",message:"This grade has not been released."});
      if(attempt.grading_release_origin==="system_auto") throw new ConflictException({code:"AUTO_GRADE_NOT_REOPENABLE",message:"Automatically graded results cannot be reopened."});
      const previous=await tx.$queryRaw<Record<string,unknown>[]>`
        SELECT ass.id AS "assessmentId",ass.overall_feedback AS "overallFeedback",ass.reviewed_at AS "reviewedAt",
          COALESCE((SELECT json_agg(json_build_object('criterionId',sc.criterion_id,'awardedPoints',sc.awarded_points,'comment',sc.comment)) FROM public.learning_assessment_scores sc WHERE sc.assessment_id=ass.id),'[]'::json) AS scores
        FROM public.learning_submissions s JOIN public.learning_assessments ass ON ass.submission_id=s.id WHERE s.attempt_id=${attemptId}::uuid`;
      const details={reason:text,withdrawn:{releasedAt:attempt.grading_released_at,releasedBy:attempt.grading_released_by,origin:attempt.grading_release_origin,attemptScore:attempt.score,assessment:previous[0]??null}};
      await tx.$executeRaw`INSERT INTO public.audit_logs(actor_user_id,organization_id,action,target_type,target_id,details) VALUES(${user.vistaUserId}::uuid,${rows[0].organization_id}::uuid,'grading.release_withdrawn','learning_assignment_attempt',${attemptId}::uuid,${JSON.stringify(details)}::jsonb)`;
      await tx.$executeRaw`UPDATE public.learning_assignment_attempts SET grading_released_at=NULL,grading_released_by=NULL,grading_release_origin=NULL WHERE id=${attemptId}::uuid`;
      return {attemptId,released:false,reopened:true};
    });
  }

  async mySubmission(user: AuthenticatedUser, submissionId: string) {
    const submission = await this.ownSubmission(user, submissionId);
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT s.id,s.assignment_id,s.program_id,s.program_version_id,s.submitted_workspace,s.submitted_program,
        s.reflection,s.status,s.submitted_at,
        COALESCE((SELECT json_agg(json_build_object('id',r.id,'promptKey',r.prompt_key,'promptText',r.prompt_text,'responseText',r.response_text,'createdAt',r.created_at) ORDER BY r.created_at)
          FROM public.learning_reflections r WHERE r.submission_id=s.id AND r.learner_user_id=${user.vistaUserId}::uuid),'[]'::json) AS reflections
      FROM public.learning_submissions s WHERE s.id=${submission.id}::uuid`;
    if (!rows[0]) throw new NotFoundException("Submission was not found.");
    return rows[0];
  }

  async myReflections(user: AuthenticatedUser, submissionId: string) {
    await this.ownSubmission(user, submissionId);
    return this.prisma.$queryRaw`
      SELECT id,submission_id,learner_user_id,prompt_key,prompt_text,response_text,created_at
      FROM public.learning_reflections
      WHERE submission_id=${submissionId}::uuid AND learner_user_id=${user.vistaUserId}::uuid
      ORDER BY created_at ASC`;
  }

  async createReflection(user:AuthenticatedUser,submissionId:string,dto:CreateReflectionDto) {
    await this.ownSubmission(user,submissionId,true);
    // SRS WF-04 (3.5.2): a reflection is written about the instructor's assessment; one on an unassessed submission is rejected.
    const assessed=await this.prisma.$queryRaw<{n:number}[]>`SELECT 1 AS n FROM public.learning_assessments WHERE submission_id=${submissionId}::uuid LIMIT 1`;
    if(!assessed[0]) throw new ConflictException({code:"REFLECTION_NOT_UNLOCKED",message:"You can write a reflection once your instructor has assessed this submission."});
    const rows=await this.prisma.$queryRaw<{id:string;submission_id:string;learner_user_id:string;prompt_key:string;prompt_text:string;response_text:string|null;created_at:Date}[]>`INSERT INTO public.learning_reflections(submission_id,learner_user_id,prompt_key,prompt_text,response_text) VALUES(${submissionId}::uuid,${user.vistaUserId}::uuid,${dto.promptKey},${dto.promptText},${dto.responseText??null}) RETURNING id,submission_id,learner_user_id,prompt_key,prompt_text,response_text,created_at`;
    return rows[0];
  }

  private async ownSubmission(user:AuthenticatedUser,id:string,requireActiveEnrollment=false) {const submission=await this.submissionScope(id);if(submission.learner_user_id!==user.vistaUserId) throw new NotFoundException("Submission was not found.");await this.scope.assertStudentClassroomAccess(user,submission.classroom_id,{requireActiveEnrollment});return submission;}
  private async submissionScope(id:string):Promise<SubmissionScope>{const rows=await this.prisma.$queryRaw<SubmissionScope[]>`SELECT s.id,a.id AS attempt_id,s.assignment_id,s.learner_user_id,s.program_id,s.program_version_id,ca.classroom_id FROM public.learning_submissions s JOIN public.learning_assignment_attempts a ON (a.id=s.attempt_id OR (s.attempt_id IS NULL AND a.program_id=s.program_id AND a.learner_user_id=s.learner_user_id)) JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id AND ca.assignment_id=s.assignment_id WHERE s.id=${id}::uuid AND s.status<>'draft'`;if(rows.length!==1)throw new NotFoundException("Submission was not found.");return rows[0];}
  private async evidence(submission:SubmissionScope) {
    const rows=await this.prisma.$queryRaw<Record<string,unknown>[]>`
      SELECT e.id,e.execution_mode AS "executionMode",e.method,e.status,e.started_at AS "startedAt",
        e.ended_at AS "endedAt",e.created_at AS "createdAt",
        jsonb_build_object('programVersionId',e.input_snapshot->>'programVersionId','runtimeAdapterMode',e.input_snapshot->>'runtimeAdapterMode','simulationVerified',((e.output_snapshot->'simulation'->>'verified')='true')) AS provenance,
        CASE WHEN e.execution_mode='real_robot' THEN jsonb_build_object(
          'state',e.output_snapshot->>'state','errorCode',e.output_snapshot->>'errorCode',
          'startedAtMs',e.output_snapshot->'startedAtMs','endedAtMs',e.output_snapshot->'endedAtMs'
        ) ELSE e.output_snapshot END AS result,
        e.metrics,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'index',ev.event_index,'type',ev.event_type,'occurredAt',ev.occurred_at,
          'state',ev.event_data->>'state','errorCode',ev.event_data->>'errorCode'
        ) ORDER BY ev.event_index) FROM public.learning_experiment_events ev WHERE ev.experiment_id=e.id),'[]'::jsonb) AS events,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id',a.id,'type',a.artifact_type,'mimeType',a.mime_type,'createdAt',a.created_at,
          'availability',CASE WHEN a.metadata->>'schema'='vista.experiment.telemetry.v1' AND a.storage_path IS NOT NULL THEN 'available'
            WHEN a.storage_path IS NULL AND a.external_uri IS NULL THEN 'unavailable'
            WHEN COALESCE(a.external_uri,'') LIKE 'local://%' THEN 'local_only' ELSE 'access_unverified' END,
          'downloadPath',CASE WHEN a.metadata->>'schema'='vista.experiment.telemetry.v1' AND a.storage_path IS NOT NULL THEN '/api/v1/submissions/'||s.id||'/experiments/'||e.id||'/artifacts/'||a.id||'/download' ELSE NULL END
        ) ORDER BY a.created_at) FROM public.learning_experiment_artifacts a WHERE a.experiment_id=e.id),'[]'::jsonb) AS artifacts,
        CASE WHEN cs.id IS NULL THEN NULL ELSE jsonb_build_object(
          'id',cs.id,'state',cs.state,'startedAt',cs.started_at,'endedAt',cs.ended_at,
          'robot',jsonb_build_object('id',r.id,'name',r.name,'model',r.model_name,'serial',r.serial_no)
        ) END AS "controlSession",
        CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object(
          'id',d.id,'status',d.outcome,'startedAt',d.started_at,'endedAt',d.ended_at,
          'frameCount',d.frame_count,'checksum',d.checksum,
          'durationS',d.metrics->'durationS',
          'artifactAvailability',CASE WHEN d.storage_uri IS NULL THEN 'unavailable'
            WHEN d.storage_uri LIKE 'local://%' THEN 'local_only' ELSE 'access_unverified' END,
          'segments',COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'index',seg.segment_index,'startMs',seg.start_ms,'endMs',seg.end_ms,
            'action',seg.semantic_action,'arm',seg.arm_side,'object',seg.object_label
          ) ORDER BY seg.segment_index) FROM public.learning_demonstration_segments seg WHERE seg.demonstration_episode_id=d.id),'[]'::jsonb),
          'reflection',(SELECT jsonb_build_object('prompt',ref.prompt_text,'response',ref.response_text,'createdAt',ref.created_at)
            FROM public.learning_reflections ref WHERE ref.experiment_id=e.id AND ref.learner_user_id=e.learner_user_id ORDER BY ref.created_at DESC LIMIT 1),
          'datasets',COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id',dv.id,'name',dv.name,'version',dv.version,'split',de.split,'frozen',dv.is_frozen,
            'huggingFaceRepo',dv.huggingface_repo,'huggingFaceRevision',dv.huggingface_revision
          ) ORDER BY dv.created_at DESC) FROM public.dataset_episodes de JOIN public.dataset_versions dv ON dv.id=de.dataset_version_id
            WHERE de.demonstration_episode_id=d.id AND dv.organization_id=c.organization_id),'[]'::jsonb)
        ) END AS demonstration,
        CASE WHEN er.id IS NULL OR mc.id IS NULL OR model.id IS NULL THEN NULL ELSE jsonb_build_object(
          'evaluationRunId',er.id,'status',er.status,'outcome',er.outcome,'createdAt',er.created_at,
          'checkpoint',jsonb_build_object('id',mc.id,'version',mc.version,'step',mc.step),
          'model',jsonb_build_object('id',model.id,'name',model.name,'status',model.status)
        ) END AS "modelMetadata"
      FROM public.learning_experiments e
      JOIN public.learning_submissions s ON s.id=e.submission_id AND s.learner_user_id=e.learner_user_id
      JOIN public.learning_assignment_attempts at ON (at.id=s.attempt_id OR (s.attempt_id IS NULL AND at.program_id=s.program_id AND at.learner_user_id=s.learner_user_id))
      JOIN public.learning_classroom_assignments ca ON ca.id=at.classroom_assignment_id AND ca.assignment_id=s.assignment_id
      JOIN public.learning_classrooms c ON c.id=ca.classroom_id
      LEFT JOIN public.control_sessions cs ON cs.id=e.control_session_id AND cs.organization_id=c.organization_id
      LEFT JOIN public.robots r ON r.id=cs.robot_id
      LEFT JOIN public.demonstration_episodes d ON d.id=e.demonstration_episode_id AND d.organization_id=c.organization_id
      LEFT JOIN public.evaluation_runs er ON er.id=e.evaluation_run_id
      LEFT JOIN public.model_checkpoints mc ON mc.id=er.model_checkpoint_id
      LEFT JOIN public.ai_models model ON model.id=mc.ai_model_id AND (model.visibility='public' OR model.owner_organization_id=c.organization_id OR model.owner_user_id=e.learner_user_id)
      WHERE e.submission_id=${submission.id}::uuid AND e.learner_user_id=${submission.learner_user_id}::uuid
        AND ca.classroom_id=${submission.classroom_id}::uuid
      ORDER BY e.created_at DESC`;
    // The execution source is derived here, on the server, from what was persisted at run time (see execution-provenance.ts); the web only displays it.
    return (rows??[]).map((row)=>{const stored=row.provenance as {runtimeAdapterMode?:string|null;simulationVerified?:boolean|null}|null;return {...row,executionProvenance:classifyExecution({executionMode:String(row.executionMode),runtimeMode:stored?.runtimeAdapterMode??null,simulationVerified:stored?.simulationVerified??null})};});
  }
  private detail(submissionId:string, db:Pick<PrismaService,"$queryRaw">=this.prisma){return db.$queryRaw<Record<string,unknown>[]>`
    SELECT s.id,s.assignment_id,s.learner_user_id,s.program_id,s.program_version_id,s.status,s.submitted_at,s.origin,s.reflection AS "submittedReflection",
      COALESCE((SELECT json_agg(json_build_object('id',lr.id,'experimentId',lr.experiment_id,'promptText',lr.prompt_text,'responseText',lr.response_text,'createdAt',lr.created_at) ORDER BY lr.created_at,lr.id)
        FROM public.learning_reflections lr WHERE lr.submission_id=s.id AND lr.learner_user_id=s.learner_user_id),'[]'::json) AS "submissionReflections",
      (SELECT json_build_object('id',att.id,'attemptNumber',att.attempt_number,'gradingReleasedAt',att.grading_released_at) FROM public.learning_assignment_attempts att WHERE att.id=s.attempt_id) AS attempt,
      u.full_name,u.email,la.title AS assignment_title,(SELECT ch.title FROM public.learning_challenges ch WHERE ch.id=la.challenge_id) AS challenge_title,
      CASE WHEN pv.id IS NULL THEN NULL ELSE json_build_object('id',pv.id,'versionNumber',pv.version_number,'workspaceJson',COALESCE(s.submitted_workspace,pv.workspace_json),'robotProgram',COALESCE(s.submitted_program,pv.robot_program),'snapshotSource',CASE WHEN s.submitted_program IS NOT NULL AND s.submitted_workspace IS NOT NULL THEN 'submission' ELSE 'version' END,'validationResult',pv.validation_result,'changeSummary',pv.change_summary,'createdAt',pv.created_at) END AS program_version,
      CASE WHEN se.id IS NULL THEN NULL ELSE json_build_object('id',se.id,'experimentId',se.experiment_id,'programVersionId',se.program_version_id,'evaluatorVersion',se.evaluator_version,'ruleSetSchemaVersion',se.rule_set_schema_version,'ruleSetHash',se.rule_set_hash,'verdict',se.verdict,'ruleResults',se.rule_results,'metrics',se.metrics,'createdAt',se.created_at) END AS symbolic_evaluation,
      CASE WHEN ex.id IS NULL THEN NULL ELSE json_build_object('id',ex.id,'status',ex.status,'executionMode',ex.execution_mode,'createdAt',ex.created_at,'endedAt',ex.ended_at) END AS experiment,
      CASE WHEN a.id IS NULL THEN NULL ELSE json_build_object('id',a.id,'reviewerUserId',a.reviewer_user_id,'overallFeedback',a.overall_feedback,'reviewedAt',a.reviewed_at,'scores',COALESCE((SELECT json_agg(json_build_object('criterionId',sc.criterion_id,'awardedPoints',sc.awarded_points,'level',sc.level,'comment',sc.comment)) FROM public.learning_assessment_scores sc WHERE sc.assessment_id=a.id),'[]'::json)) END AS assessment,
      COALESCE((SELECT json_agg(json_build_object('id',f.id,'submissionId',f.submission_id,'authorUserId',f.author_user_id,'feedbackType',f.feedback_type,'content',f.content,'createdAt',f.created_at) ORDER BY f.created_at) FROM public.learning_feedback f WHERE f.submission_id=s.id OR (s.attempt_id IS NOT NULL AND f.attempt_id=s.attempt_id)),'[]'::json) AS feedback,
      COALESCE((SELECT json_agg(json_build_object('id',rc.id,'title',rc.title,'description',rc.description,'maxPoints',rc.max_points,'ordinal',rc.ordinal,'descriptors',rc.descriptors) ORDER BY rc.ordinal) FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=s.assignment_id),'[]'::json) AS rubric_criteria
    FROM public.learning_submissions s JOIN public.users u ON u.id=s.learner_user_id JOIN public.learning_assignments la ON la.id=s.assignment_id
    LEFT JOIN public.learning_program_versions pv ON pv.id=s.program_version_id AND pv.program_id=s.program_id
    LEFT JOIN LATERAL (SELECT e.* FROM public.learning_experiments e WHERE e.submission_id=s.id AND e.learner_user_id=s.learner_user_id AND e.input_snapshot->>'programVersionId'=s.program_version_id::text ORDER BY e.created_at DESC LIMIT 1) ex ON true
    LEFT JOIN LATERAL (SELECT evidence.* FROM public.learning_symbolic_evaluations evidence WHERE evidence.submission_id=s.id AND evidence.program_version_id=s.program_version_id ORDER BY evidence.created_at DESC LIMIT 1) se ON true
    LEFT JOIN public.learning_assessments a ON a.submission_id=s.id WHERE s.id=${submissionId}::uuid`;}
}
