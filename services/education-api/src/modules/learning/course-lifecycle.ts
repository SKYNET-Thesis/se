import { ConflictException } from '@nestjs/common';

export interface LifecycleDb {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

export function courseVersionRequired(action: string): ConflictException {
  return new ConflictException({
    code: 'COURSE_VERSION_LOCKED',
    message: `${action} requires an editable draft. Create a new course version to preserve existing offerings.`,
  });
}

/** Shared course details and materials follow the version. Offering and classroom settings have their own lifecycle. */
export function assertCourseVersionWritable(course: { status: string; curriculum_locked: boolean }, action: string): void {
  if (course.status === 'archived') {
    throw new ConflictException(`${action} is not allowed because this course is archived.`);
  }
  if (course.curriculum_locked) throw courseVersionRequired(action);
}

export interface DeliveryEvidence {
  activeEnrollments: number;
  activeOfferings: number;
  activeClassrooms: number;
  progressRows: number;
  attemptRows: number;
}

/**
 * Delivery evidence is broader than enrollment count: progress, activity completion,
 * attempts and submissions can outlive an enrollment status change.
 */
export async function deliveryEvidence(db: LifecycleDb, courseId: string): Promise<DeliveryEvidence> {
  const rows = await db.$queryRaw<DeliveryEvidence[]>`
    SELECT
      (SELECT COUNT(*)::int FROM public.learning_enrollments e
        WHERE e.course_id=${courseId}::uuid AND e.status='active') AS "activeEnrollments",
      (SELECT COUNT(*)::int FROM public.learning_course_offerings o
        WHERE o.course_id=${courseId}::uuid AND o.status='active') AS "activeOfferings",
      (SELECT COUNT(*)::int FROM public.learning_classrooms c
        JOIN public.learning_course_offerings o ON o.id=c.offering_id
        WHERE o.course_id=${courseId}::uuid AND c.status='active') AS "activeClassrooms",
      (
        (SELECT COUNT(*)::int FROM public.learning_lesson_progress p
          JOIN public.learning_lessons l ON l.id=p.lesson_id
          WHERE l.course_id=${courseId}::uuid
            AND (p.status<>'not_started' OR p.progress_percent>0 OR p.started_at IS NOT NULL))
        +
        (SELECT COUNT(*)::int FROM public.learning_activity_progress ap
          JOIN public.learning_lessons l ON l.id=ap.lesson_id
          WHERE l.course_id=${courseId}::uuid)
      ) AS "progressRows",
      (
        (SELECT COUNT(*)::int FROM public.learning_assignment_attempts att
          JOIN public.learning_classroom_assignments ca ON ca.id=att.classroom_assignment_id
          JOIN public.learning_assignments a ON a.id=ca.assignment_id
          JOIN public.learning_lessons l ON l.id=a.lesson_id
          WHERE l.course_id=${courseId}::uuid)
        +
        (SELECT COUNT(*)::int FROM public.learning_submissions s
          JOIN public.learning_assignments a ON a.id=s.assignment_id
          JOIN public.learning_lessons l ON l.id=a.lesson_id
          WHERE l.course_id=${courseId}::uuid)
      ) AS "attemptRows"`;
  return rows[0] ?? { activeEnrollments: 0, activeOfferings: 0, activeClassrooms: 0, progressRows: 0, attemptRows: 0 };
}

export async function assertCourseMaterialWritable(db: LifecycleDb, courseId: string, action: string): Promise<string | undefined> {
  const [course] = await db.$queryRaw<{ status: string; curriculum_locked: boolean }[]>`
    SELECT status, curriculum_locked FROM public.learning_courses WHERE id=${courseId}::uuid`;
  if (course) assertCourseVersionWritable(course, action);
  return course?.status;
}

export async function assertCurriculumMutable(db: LifecycleDb, courseId: string, action: string): Promise<void> {
  const status = await assertCourseMaterialWritable(db, courseId, action);
  if (status !== 'published') return;
  const evidence = await deliveryEvidence(db, courseId);
  if (evidence.activeEnrollments + evidence.progressRows + evidence.attemptRows === 0) return;
  throw courseVersionRequired(action);
}

interface PublishLessonRow {
  id: string;
  publishedActivities: number;
  legacyCourse: boolean;
}

async function curriculumDeliverability(db: LifecycleDb, courseId: string): Promise<PublishLessonRow[]> {
  return db.$queryRaw<PublishLessonRow[]>`
    SELECT l.id,
      (SELECT COUNT(*)::int
        FROM public.learning_sections s
        JOIN public.learning_activities a ON a.section_id=s.id AND a.status='published'
        WHERE s.lesson_id=l.id AND s.status='published') AS "publishedActivities",
      EXISTS (
        SELECT 1 FROM public.learning_lessons first
        WHERE first.course_id=l.course_id AND first.ordinal=1
          AND first.content->'courseOverview'->>'label'='Course 1'
      ) AS "legacyCourse"
    FROM public.learning_lessons l
    WHERE l.course_id=${courseId}::uuid
    ORDER BY l.ordinal`;
}

/**
 * Lessons (Course Builder "modules") that learners could not receive: no published section with a published activity.
 * Legacy built-in courses deliver through the activity adapter and are never counted. This is the publish rule, shared with
 * offering activation so both use exactly the same definition of "deliverable".
 */
export function undeliverableLessons(lessons: PublishLessonRow[]): PublishLessonRow[] {
  return lessons.filter((lesson) => !lesson.legacyCourse && lesson.publishedActivities === 0);
}

export interface CourseReadiness { ready: boolean; modules: number; notReadyModules: number }

/** Whether a course's current content can be delivered (at least one module, every module deliverable). Read-only. */
export async function courseReadiness(db: LifecycleDb, courseId: string): Promise<CourseReadiness> {
  const lessons = await curriculumDeliverability(db, courseId);
  const notReady = undeliverableLessons(lessons).length;
  return { ready: lessons.length > 0 && notReady === 0, modules: lessons.length, notReadyModules: notReady };
}

export async function courseContentProblem(db: LifecycleDb, courseId: string): Promise<string | null> {
  const { modules, notReadyModules } = await courseReadiness(db, courseId);
  if (!modules) return 'A course needs at least one lesson.';
  return notReadyModules > 0
    ? `Every lesson needs at least one published section with a published activity (${notReadyModules} lesson(s) are not deliverable).`
    : null;
}

/**
 * Course 1 generates its learning items from the module order (see activityIdsForLesson), and is recognised by the module
 * with ordinal 1: reordering its modules would change or hide what learners already have.
 */
export async function assertLessonOrderMutable(db: LifecycleDb, courseId: string): Promise<void> {
  const rows = await db.$queryRaw<{ builtIn: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM public.learning_lessons l WHERE l.course_id=${courseId}::uuid
      AND l.ordinal=1 AND l.content->'courseOverview'->>'label'='Course 1') AS "builtIn"`;
  if (rows[0]?.builtIn) throw new ConflictException('The modules of the built-in course cannot be reordered.');
}
