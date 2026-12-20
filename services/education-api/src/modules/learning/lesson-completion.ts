import { Prisma } from "@prisma/client";

/**
 * The one definition of "this practice is done" and "this module is done", shared by the course path, the activity ticks and
 * every event that can finish a module. Read-only fragments plus one write (`gradePassedAutomaticLabs`).
 *
 * A classroom is given a COPY of a course template (`constraints.templateId`), while the module's activity keeps pointing at the
 * template; both count. The copy does not carry `grading_method` / `pass_score`, so those are read through to the template.
 *
 * Every `scope` argument is a condition on `sec.lesson_id` (the module of the activity).
 */

/** The activity's own assignment, or a classroom copy of it, in the same module. */
const answersActivity = Prisma.sql`la.lesson_id=sec.lesson_id AND (la.id::text=a.content_ref->>'id' OR la.constraints->>'templateId'=a.content_ref->>'id')`;

const publishedPractice = Prisma.sql`public.learning_activities a
  JOIN public.learning_sections sec ON sec.id=a.section_id AND sec.status='published'`;

const isPractice = Prisma.sql`a.status='published' AND a.type IN ('guided_practice','simulation','challenge') AND a.content_ref->>'kind'='assignment'`;

/** Practical attempts of one learner that answer a Blockly / Python Lab activity, with the grading settings that apply to them. */
const labAttempts = (learnerId: string, scope: Prisma.Sql) => Prisma.sql`
  SELECT a.id AS activity_id,att.id AS attempt_id,att.status,att.score,att.submitted_at,att.started_at,att.grading_released_at,att.grading_release_origin,
    COALESCE(la.grading_method,template.grading_method) AS grading_method,
    COALESCE(la.pass_score,template.pass_score) AS pass_score,
    EXISTS (SELECT 1 FROM public.python_lab_jobs j WHERE j.learner_user_id=att.learner_user_id
      AND j.result->'submission'->>'attemptId'=att.id::text AND j.result->'evaluation'->>'verdict'='PASS') AS run_passed
  FROM ${publishedPractice}
  JOIN public.learning_assignments la ON ${answersActivity} AND la.constraints->>'language' IN ('python','blockly')
  LEFT JOIN public.learning_assignments template ON template.id::text=la.constraints->>'templateId' AND template.lesson_id=la.lesson_id
  JOIN public.learning_classroom_assignments ca ON ca.assignment_id=la.id AND ca.status IN ('published','closed')
  JOIN public.learning_assignment_attempts att ON att.classroom_assignment_id=ca.id AND att.learner_user_id=${learnerId}::uuid
    AND att.status IN ('submitted','evaluated')
  WHERE ${isPractice} AND ${scope}`;

/** Rubric totals of one attempt's submission; `max` is NULL when the assignment has no rubric. */
export const rubricTotals = (attemptId: Prisma.Sql) => Prisma.sql`
  SELECT SUM(sc.awarded_points) AS awarded,SUM(c.max_points) AS max
  FROM public.learning_submissions s
  JOIN public.learning_rubric_criteria c ON c.assignment_id=s.assignment_id
  LEFT JOIN public.learning_assessments ass ON ass.submission_id=s.id
  LEFT JOIN public.learning_assessment_scores sc ON sc.assessment_id=ass.id AND sc.criterion_id=c.id
  WHERE s.attempt_id=${attemptId} AND s.status<>'draft'`;

/**
 * Practice activities the learner has finished, one row per (activity, piece of evidence):
 *  1. automatic Lab: a handed-in run whose simulation criteria PASSED;
 *  2. Lab released by the instructor with a score of at least the pass score (released is enough when no pass score is set).
 *     The pass score is in rubric points; one above the rubric maximum can only mean a percentage. Both sides are compared in %;
 *  3. the earlier schematic evidence (symbolic PASS), unchanged.
 */
export const practiceEvidenceSql = (learnerId: string, scope: Prisma.Sql) => Prisma.sql`
  SELECT lab.activity_id,lab.attempt_id,COALESCE(lab.submitted_at,lab.started_at) AS completed_at
  FROM (${labAttempts(learnerId, scope)}) lab
  LEFT JOIN LATERAL (${rubricTotals(Prisma.sql`lab.attempt_id`)}) rubric ON true
  WHERE (lab.grading_method='automatic' AND lab.run_passed)
    OR (lab.grading_released_at IS NOT NULL AND (lab.pass_score IS NULL OR COALESCE(
      CASE WHEN rubric.max>0 THEN rubric.awarded*100/rubric.max ELSE lab.score END
      >= CASE WHEN rubric.max>0 AND lab.pass_score<=rubric.max THEN lab.pass_score*100/rubric.max ELSE lab.pass_score END, false)))
  UNION ALL
  SELECT a.id AS activity_id,att.id AS attempt_id,se.created_at AS completed_at
  FROM ${publishedPractice}
  JOIN public.learning_assignments la ON ${answersActivity}
  JOIN public.learning_submissions sub ON sub.assignment_id=la.id AND sub.learner_user_id=${learnerId}::uuid AND sub.status='submitted'
  JOIN public.learning_symbolic_evaluations se ON se.submission_id=sub.id
    AND se.program_version_id=sub.program_version_id AND se.requested_by_user_id=${learnerId}::uuid AND se.verdict='passed'
  JOIN public.learning_experiments e ON e.id=se.experiment_id AND e.learner_user_id=${learnerId}::uuid
    AND e.status='succeeded' AND e.execution_mode='schematic'
  JOIN public.learning_assignment_attempts att ON att.id::text=e.input_snapshot->>'attemptId'
    AND att.learner_user_id=${learnerId}::uuid AND att.status='evaluated'
    AND (sub.attempt_id=att.id OR (sub.attempt_id IS NULL AND att.program_id=sub.program_id))
  JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id
    AND ca.assignment_id=la.id AND ca.status IN ('published','closed') -- closing a delivery keeps an earned PASS
  WHERE ${isPractice} AND ${scope}`;

/**
 * Modules in `scope` that are not completed yet although EVERY required, published activity is. A module without a required
 * activity never completes by itself, and an activity type with no completion rule keeps its module open.
 */
export const readyLessonsSql = (learnerId: string, scope: Prisma.Sql) => Prisma.sql`
  WITH practice AS (${practiceEvidenceSql(learnerId, scope)}),
  required AS (
    SELECT sec.lesson_id,
      CASE
        WHEN a.type IN ('reading','video','demonstration') THEN EXISTS (
          SELECT 1 FROM public.learning_activity_progress p WHERE p.learner_user_id=${learnerId}::uuid
            AND p.activity_definition_id=a.id AND p.status='completed')
        WHEN a.type='knowledge_check' AND a.content_ref->>'kind'='assignment' THEN EXISTS (
          SELECT 1 FROM public.learning_assignment_attempts att
          JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id
          WHERE ca.assignment_id::text=a.content_ref->>'id' AND att.learner_user_id=${learnerId}::uuid
            AND att.status='evaluated' AND att.result_snapshot->>'passed'='true')
        ELSE EXISTS (SELECT 1 FROM practice WHERE practice.activity_id=a.id)
      END AS done
    FROM ${publishedPractice}
    WHERE a.status='published' AND a.required=true AND ${scope}
  )
  SELECT required.lesson_id FROM required
  JOIN public.learning_lessons l ON l.id=required.lesson_id
  WHERE NOT EXISTS (SELECT 1 FROM public.learning_lesson_progress lp
    WHERE lp.lesson_id=required.lesson_id AND lp.learner_user_id=${learnerId}::uuid AND lp.status='completed')
  GROUP BY required.lesson_id,l.ordinal HAVING bool_and(required.done)
  ORDER BY l.ordinal`;

/**
 * An automatic Lab hand-in whose run passed is marked at once, the way a quiz is: evaluated, 100, released by the system.
 * Work an instructor has already assessed or released is left to them. Returns the attempts it graded.
 */
export const gradePassedAutomaticLabs = (learnerId: string, scope: Prisma.Sql) => Prisma.sql`
  UPDATE public.learning_assignment_attempts
  SET status='evaluated',score=100,grading_released_at=now(),grading_release_origin='system_auto'
  WHERE learner_user_id=${learnerId}::uuid AND grading_released_at IS NULL AND id IN (
    SELECT lab.attempt_id FROM (${labAttempts(learnerId, scope)}) lab
    WHERE lab.grading_method='automatic' AND lab.run_passed
      AND NOT EXISTS (SELECT 1 FROM public.learning_submissions s JOIN public.learning_assessments ass ON ass.submission_id=s.id WHERE s.attempt_id=lab.attempt_id))
  RETURNING id`;

/**
 * `minimum_score` reads a percentage. Quizzes and automatic labs store it in `attempt.score`; an instructor-released rubric
 * stores none (the attempt may also stay `submitted`), so its percentage is read from the rubric. Both use the alias `attempt`.
 */
export const scoredAttemptSql = Prisma.sql`(attempt.status='evaluated' OR (attempt.status='submitted' AND attempt.grading_release_origin='instructor'))`;
export const attemptPercentSql = Prisma.sql`COALESCE(attempt.score, CASE WHEN attempt.grading_release_origin='instructor' THEN
  (SELECT ROUND(t.awarded*100/NULLIF(t.max,0),2) FROM (${rubricTotals(Prisma.sql`attempt.id`)}) t) END)`;
