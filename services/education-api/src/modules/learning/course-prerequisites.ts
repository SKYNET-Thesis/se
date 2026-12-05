import { Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";

export interface UnmetCoursePrerequisite { id: string; title: string; }

/**
 * Course-prerequisite enforcement policy, from `COURSE_PREREQUISITES_ENFORCED_FROM`:
 *  - absent / empty / `disabled` / `off` / `false` / `0`: DISABLED. No course-level lock is applied (today's deployed behaviour), so
 *    nothing can lock existing students by accident. Self-enrolment from the catalog still checks prerequisites at enrolment time.
 *  - `always`: enforced for every active enrolment, old and new (use only after schools have adjusted, or in tests).
 *  - an ISO-8601 date-time WITH a time zone (`2026-12-01T00:00:00Z`): enforced only for learners with no active enrolment in the course
 *    that started before the cutoff (`learning_enrollments.enrolled_at`, set once at first enrolment and never rewritten). Every learner
 *    enrolled before the cutoff keeps today's access, including open quiz attempts. A cutoff in the future starts enforcement then.
 *  - anything else is INVALID: the production configuration check refuses to boot; elsewhere it behaves as DISABLED and is logged.
 */
export type PrerequisitePolicy =
  | { mode: "disabled"; invalid?: string }
  | { mode: "all" }
  | { mode: "from"; cutoff: Date };

const OFF = new Set(["", "disabled", "off", "false", "0", "none"]);
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parsePrerequisitePolicy(raw: string | undefined | null): PrerequisitePolicy {
  const value = (raw ?? "").trim();
  const lower = value.toLowerCase();
  if (OFF.has(lower)) return { mode: "disabled" };
  if (lower === "always") return { mode: "all" };
  if (ISO_WITH_ZONE.test(value)) {
    const cutoff = new Date(value);
    if (!Number.isNaN(cutoff.getTime())) return { mode: "from", cutoff };
  }
  return { mode: "disabled", invalid: `COURSE_PREREQUISITES_ENFORCED_FROM must be "always", "disabled" or an ISO-8601 date-time with a time zone (for example 2026-12-01T00:00:00Z); got "${value.slice(0, 40)}".` };
}

let warned = false;
export function prerequisitePolicyFromEnv(env: Record<string, string | undefined> = process.env): PrerequisitePolicy {
  const policy = parsePrerequisitePolicy(env.COURSE_PREREQUISITES_ENFORCED_FROM);
  if (policy.mode === "disabled" && policy.invalid && !warned) {
    warned = true;
    new Logger("CoursePrerequisites").error(`${policy.invalid} Enforcement is DISABLED until it is corrected.`);
  }
  return policy;
}

/** JSON projection lets the current release keep serving prerequisites before the staged columns are installed. */
export function publishedReplacementAssessmentSql(sourceCourseId: Prisma.Sql, allowDraft = false): Prisma.Sql {
  return Prisma.sql`
    SELECT replacement.id, replacement.title, quiz.id AS assignment_id
    FROM public.learning_courses replacement
    JOIN public.learning_assignments quiz ON quiz.id = (to_jsonb(replacement)->>'prerequisite_assessment_assignment_id')::uuid
    JOIN public.learning_lessons lesson ON lesson.id = quiz.lesson_id AND lesson.course_id = replacement.id
    WHERE to_jsonb(replacement)->>'prerequisite_assessment_for' = (${sourceCourseId})::text
      AND (replacement.status = 'published' OR (${allowDraft} AND replacement.status = 'draft'))
      AND cardinality(replacement.prerequisite_course_ids) = 0
      AND quiz.constraints->>'kind' = 'knowledge_check'
      AND EXISTS (
        SELECT 1 FROM public.learning_sections s JOIN public.learning_activities a ON a.section_id = s.id
        WHERE s.lesson_id = lesson.id AND s.status = 'published' AND a.status = 'published'
          AND a.type = 'knowledge_check' AND a.content_ref->>'id' = quiz.id::text
      )
      AND EXISTS (
        SELECT 1 FROM public.learning_assignment_question_versions aq
        JOIN public.learning_question_versions v ON v.id = aq.question_version_id AND v.status = 'published'
        WHERE aq.assignment_id = quiz.id
      )`;
}

function replacementAssessmentAvailableSql(courseId: Prisma.Sql, assignmentId: Prisma.Sql, schoolId: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM public.learning_course_offerings o
    JOIN public.organizations org ON org.id = o.organization_id AND org.status = 'active'
    JOIN public.learning_classrooms cl ON cl.offering_id = o.id AND cl.status = 'active' AND cl.self_enrollment_open
    JOIN public.learning_classroom_assignments ca ON ca.classroom_id = cl.id AND ca.assignment_id = ${assignmentId} AND ca.status = 'published'
    WHERE o.course_id = ${courseId} AND (${schoolId}::uuid IS NULL OR o.organization_id = ${schoolId}::uuid) AND o.status = 'active'
      AND cl.organization_id = o.organization_id
      AND (o.enrollment_open_at IS NULL OR o.enrollment_open_at <= now())
      AND (o.enrollment_close_at IS NULL OR o.enrollment_close_at > now())
      AND (ca.available_from IS NULL OR ca.available_from <= now()) AND (ca.close_at IS NULL OR ca.close_at > now())
  )`;
}

function passedReplacementAssessmentSql(learnerId: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM public.learning_assignment_attempts attempt
    JOIN public.learning_classroom_assignments delivery ON delivery.id = attempt.classroom_assignment_id
    WHERE delivery.assignment_id = assessment.assignment_id AND attempt.learner_user_id = ${learnerId}::uuid
      AND attempt.status = 'evaluated' AND attempt.result_snapshot->>'kind' = 'question_bank_quiz_result'
      AND attempt.result_snapshot->'passed' = 'true'::jsonb
  )`;
}

function completedPrerequisiteSql(rootId: Prisma.Sql, dependentCourseId: Prisma.Sql, learnerId: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM public.learning_courses completed
    WHERE COALESCE(completed.version_root_id, completed.id) = ${rootId}
      AND completed.id <> ${dependentCourseId}
      AND (completed.status = 'published' OR (completed.status = 'archived' AND completed.curriculum_locked))
      AND EXISTS (SELECT 1 FROM public.learning_lessons l WHERE l.course_id = completed.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.learning_lessons l WHERE l.course_id = completed.id AND NOT EXISTS (
          SELECT 1 FROM public.learning_lesson_progress p
          WHERE p.lesson_id = l.id AND p.learner_user_id = ${learnerId}::uuid AND p.status = 'completed'
        )
      )
  )`;
}

/** Reports course completion or a replacement quiz pass, independently of current enrollment. */
export async function prerequisiteCompletions(db: Db, dependentCourseIds: string[], learnerId: string) {
  if (!dependentCourseIds.length) return [];
  return (await db.$queryRaw(Prisma.sql`
    SELECT owner_course.id AS "courseId", req.id, COALESCE(CASE WHEN pre.status='archived' THEN assessment.title END, pre.title, 'Another course') AS title,
      COALESCE(pre.version_root_id, req.id) AS "versionRootId",
      ${completedPrerequisiteSql(Prisma.sql`COALESCE(pre.version_root_id, pre.id)`, Prisma.sql`owner_course.id`, learnerId)} OR ${passedReplacementAssessmentSql(learnerId)} AS completed,
      pre.status='archived' AND assessment.id IS NOT NULL AS "requiresAssessment",
      assessment.id AS "assessmentCourseId"
    FROM public.learning_courses owner_course
    CROSS JOIN LATERAL unnest(owner_course.prerequisite_course_ids) WITH ORDINALITY AS req(id, position)
    LEFT JOIN public.learning_courses pre ON pre.id = req.id
    LEFT JOIN LATERAL (${publishedReplacementAssessmentSql(Prisma.sql`pre.id`)}) assessment ON true
    WHERE owner_course.id = ANY(${dependentCourseIds}::uuid[])
    ORDER BY owner_course.id, req.position
  `)) as Array<{
    courseId: string; id: string; title: string; versionRootId: string; completed: boolean;
    requiresAssessment: boolean; assessmentCourseId: string | null;
  }>;
}

/**
 * SQL scalar sub-select: the course-level prerequisites of `courseId` that `learnerId` has not satisfied, as a jsonb array of {id,title}
 * in the instructor's order, under `policy`. Embed it as a column of an existing query. '[]' means "nothing locks this learner".
 *
 * A prerequisite is EFFECTIVE only if the learner can actually satisfy it; an unreachable one is ignored (fail open) so that no
 * configuration can lock a learner out forever: it must be published, have at least one lesson, and be reachable by the learner, that
 * is the learner is already enrolled in it, or the learner's school (through the classroom that enrols them in `courseId`) has an active
 * offering of it. Delivery can come from any published version, and completion can come from any released version.
 * An archived prerequisite with a replacement assessment still needs either course completion or a quiz pass.
 *
 * `lessonId` (optional) exempts work the learner already started: when the learner completed that lesson, is working on it, or has
 * any attempt on its assignments, the course lock does not apply to it (completed lessons, media, retakes and in-flight attempts).
 */
export function unmetCoursePrerequisitesSql(courseId: Prisma.Sql, learnerId: string, policy: PrerequisitePolicy, lessonId?: Prisma.Sql): Prisma.Sql {
  if (policy.mode === "disabled") return Prisma.sql`'[]'::jsonb`;
  const unmet = Prisma.sql`COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', pre.id, 'title', CASE WHEN pre.status='archived' THEN assessment.title ELSE pre.title END) ORDER BY req.position)
    FROM public.learning_courses owner_course
    CROSS JOIN LATERAL unnest(owner_course.prerequisite_course_ids) WITH ORDINALITY AS req(course_id, position)
    JOIN public.learning_courses pre ON pre.id = req.course_id
    LEFT JOIN LATERAL (${publishedReplacementAssessmentSql(Prisma.sql`pre.id`)}) assessment ON true
    WHERE owner_course.id = ${courseId}
      AND ((pre.status = 'archived' AND assessment.id IS NOT NULL) OR (pre.status = 'published' AND EXISTS (
        SELECT 1 FROM public.learning_courses delivered
        WHERE COALESCE(delivered.version_root_id, delivered.id) = COALESCE(pre.version_root_id, pre.id)
          AND delivered.status = 'published' AND delivered.id <> owner_course.id
          AND EXISTS (SELECT 1 FROM public.learning_lessons pl WHERE pl.course_id = delivered.id)
          AND (
            EXISTS (SELECT 1 FROM public.learning_enrollments pe WHERE pe.course_id = delivered.id AND pe.learner_user_id = ${learnerId}::uuid)
            OR EXISTS (
              SELECT 1 FROM public.learning_enrollments ce
              JOIN public.learning_classrooms ccl ON ccl.id = ce.classroom_id
              JOIN public.learning_course_offerings po ON po.course_id = delivered.id AND po.organization_id = ccl.organization_id AND po.status = 'active'
              WHERE ce.course_id = owner_course.id AND ce.learner_user_id = ${learnerId}::uuid AND ce.status = 'active'
            )
          )
      )))
      AND NOT ${completedPrerequisiteSql(Prisma.sql`COALESCE(pre.version_root_id, pre.id)`, Prisma.sql`owner_course.id`, learnerId)}
      AND NOT ${passedReplacementAssessmentSql(learnerId)}
  ), '[]'::jsonb)`;
  const exemptions: Prisma.Sql[] = [];
  if (policy.mode === "from") {
    exemptions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM public.learning_enrollments ge
      WHERE ge.course_id = ${courseId} AND ge.learner_user_id = ${learnerId}::uuid AND ge.status IN ('active', 'completed')
        AND (ge.enrolled_at IS NULL OR ge.enrolled_at < ${policy.cutoff}::timestamptz))`);
  }
  if (lessonId) {
    exemptions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM public.learning_lesson_progress started
      WHERE started.lesson_id = ${lessonId} AND started.learner_user_id = ${learnerId}::uuid AND started.status IN ('completed', 'in_progress'))`);
    exemptions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM public.learning_assignment_attempts prior
      JOIN public.learning_classroom_assignments pca ON pca.id = prior.classroom_assignment_id
      JOIN public.learning_assignments pla ON pla.id = pca.assignment_id
      WHERE pla.lesson_id = ${lessonId} AND prior.learner_user_id = ${learnerId}::uuid)`);
  }
  if (!exemptions.length) return unmet;
  return Prisma.sql`CASE WHEN ${Prisma.join(exemptions, " OR ")} THEN '[]'::jsonb ELSE ${unmet} END`;
}

export function parseUnmet(value: unknown): UnmetCoursePrerequisite[] {
  return Array.isArray(value) ? value.filter((item): item is UnmetCoursePrerequisite => !!item && typeof (item as UnmetCoursePrerequisite).id === "string" && typeof (item as UnmetCoursePrerequisite).title === "string") : [];
}

export function coursePrerequisiteMessage(unmet: UnmetCoursePrerequisite[]): string {
  return `Complete ${unmet.map((item) => item.title).join(" and ")} first to unlock this course.`;
}

type Db = { $queryRaw: (query: Prisma.Sql) => Promise<unknown> };

export async function replacementAssessmentReady(db: Db, sourceCourseId: string): Promise<boolean> {
  const assessmentAvailable = (schoolId: Prisma.Sql) => replacementAssessmentAvailableSql(Prisma.sql`assessment.id`, Prisma.sql`assessment.assignment_id`, schoolId);
  const rows = await db.$queryRaw(Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM (${publishedReplacementAssessmentSql(Prisma.sql`${sourceCourseId}::uuid`)}) assessment
      WHERE ${assessmentAvailable(Prisma.sql`NULL`)} AND NOT EXISTS (
        SELECT 1 FROM public.learning_courses dependent
        JOIN public.learning_course_offerings o ON o.course_id = dependent.id AND o.status IN ('draft', 'active')
        WHERE dependent.status = 'published' AND ${sourceCourseId}::uuid = ANY(dependent.prerequisite_course_ids)
          AND NOT ${assessmentAvailable(Prisma.sql`o.organization_id`)}
      )
    ) AS ready
  `) as Array<{ ready: boolean }>;
  return rows[0]?.ready === true;
}

export async function lockCoursePrerequisites(db: Db, courseId: string) {
  await db.$queryRaw(Prisma.sql`
    SELECT source.id FROM public.learning_courses dependent
    JOIN public.learning_courses source ON source.id = ANY(dependent.prerequisite_course_ids)
    WHERE dependent.id = ${courseId}::uuid ORDER BY source.id FOR SHARE OF source
  `);
}

export async function prerequisiteAssessmentMissingForSchool(db: Db, courseId: string, schoolId: string): Promise<boolean> {
  // Check in a fresh statement after taking the same source-row lock used by archive.
  await lockCoursePrerequisites(db, courseId);
  const result = await db.$queryRaw(Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM public.learning_courses dependent
      JOIN public.learning_courses source ON source.id = ANY(dependent.prerequisite_course_ids) AND source.status = 'archived'
      JOIN LATERAL (${publishedReplacementAssessmentSql(Prisma.sql`source.id`)}) assessment ON true
      WHERE dependent.id = ${courseId}::uuid
        AND NOT ${replacementAssessmentAvailableSql(Prisma.sql`assessment.id`, Prisma.sql`assessment.assignment_id`, Prisma.sql`${schoolId}::uuid`)}
    ) AS missing
  `) as Array<{ missing: boolean }>;
  return result[0]?.missing === true;
}

/**
 * Reasons a course's prerequisite list would trap learners (empty list = fine). `requirePublished` is true for a published course, and
 * while publishing one: every prerequisite must then exist, be unarchived, belong to the same school or be global, be published and have lessons.
 */
export async function prerequisiteProblems(db: Db, ids: string[], organizationId: string | null, requirePublished: boolean): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await db.$queryRaw(
    Prisma.sql`SELECT c.id, c.title, c.status, c.organization_id, EXISTS (SELECT 1 FROM public.learning_lessons l WHERE l.course_id = c.id) AS has_lessons,
                 EXISTS (${publishedReplacementAssessmentSql(Prisma.sql`c.id`)}) AS has_assessment
               FROM public.learning_courses c WHERE c.id = ANY(${ids}::uuid[])`) as Array<{ id: string; title: string; status: string; organization_id: string | null; has_lessons: boolean; has_assessment: boolean }>;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const problems: string[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) { problems.push("A prerequisite course no longer exists."); continue; }
    if (row.organization_id !== null && row.organization_id !== organizationId) problems.push("A prerequisite belongs to another school. Select a global course or a course owned by the same school.");
    else if (row.status === "archived" && !row.has_assessment) problems.push(`"${row.title}" is archived and cannot be a prerequisite.`);
    else if (row.status === "archived") continue;
    else if (requirePublished && row.status !== "published") problems.push(`Publish the prerequisite "${row.title}" first.`);
    else if (requirePublished && !row.has_lessons) problems.push(`The prerequisite "${row.title}" has no lessons.`);
  }
  return problems;
}

/** Published courses that list `courseId` as a prerequisite (withdrawing it would strand their learners). */
export async function publishedDependents(db: Db, courseId: string): Promise<UnmetCoursePrerequisite[]> {
  return (await db.$queryRaw(
    Prisma.sql`SELECT id, title FROM public.learning_courses WHERE status = 'published' AND ${courseId}::uuid = ANY(prerequisite_course_ids) ORDER BY title`)) as UnmetCoursePrerequisite[] | undefined ?? [];
}
