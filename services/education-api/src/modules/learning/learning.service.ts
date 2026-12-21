import { evaluationReadinessIssue } from './assignment-evaluation';
import { visibleConstraints } from "./assignment-hints";
import { lessonAssignments, type DeliveryRow } from "./lesson-assignments";
import { applyPatch, practicalConstraintPatch } from "./practical-content";
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { NotificationEvents } from "../notifications/notification-events.service";
import { lockCoursePrerequisites, prerequisiteCompletions, prerequisiteProblems, publishedDependents, publishedReplacementAssessmentSql, replacementAssessmentReady } from './course-prerequisites';
import { assertLevel, LEVEL_LABELS, MAX_PREREQUISITES, normalizeTags, SUGGESTED_TAGS, type AcademicLevel } from './course-academic';
import { PrismaService } from "../../common/database/prisma.service";
import { Prisma } from "@prisma/client";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { PaginationDto } from "./dto/pagination.dto";
import { CreateAssignmentDto } from "./dto/create-assignment.dto";
import { UpdateAssignmentDto } from "./dto/update-assignment.dto";
import { CreateQuizDeliveryDto } from './dto/create-quiz-delivery.dto';
import { LearningScopeService } from "./learning-scope.service";
import { ProgressionService, QualifiedProgramVersionHandoff } from "./progression.service";
import { normalizeLessonContent } from "./lesson-content.schema";
import { EnrollmentDeliveryService } from "./enrollment-delivery.service";
import { runCourseSyncTransaction } from "./course-sync-transaction";
import { assertLessonOrderMutable, assertCurriculumMutable, assertCourseVersionWritable, courseContentProblem, deliveryEvidence } from "./course-lifecycle";
import { lockCourseVersion, noNewerCourseRelease } from './course-versions';
import { planPrerequisiteRetirement, type PrerequisiteRetirement } from './course-retirement';

const requiredTitle = (value: string, label: string): string => {
  const title = value.trim();
  if (!title) throw new BadRequestException(`${label} cannot be empty.`);
  return title;
};

/** Deterministic JSON (sorted keys) used to compare lesson content. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** Shallow merge of a lesson-content PATCH into the stored content: unsent keys are preserved, `null` deletes a key. */
export function mergeLessonContent(current: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const base = current && typeof current === 'object' && !Array.isArray(current) ? { ...(current as Record<string, unknown>) } : {};
  for (const [key, value] of Object.entries(patch)) { if (value === null) delete base[key]; else base[key] = value; }
  return base;
}

/** VISTA Desktop has a workspace for Python Lab and Blockly programming assignments only. */
const cleanHints = (raw: unknown): string[] => (Array.isArray(raw) ? raw : []).filter((h): h is string => typeof h === 'string').map((h) => h.trim()).filter(Boolean).slice(0, 3);
const supportsDesktop = (constraints: unknown): boolean => {
  const c = (constraints ?? {}) as { kind?: unknown; language?: unknown };
  return c.language === 'python' || c.kind === 'symbolic_program';
};
const DESKTOP_NOT_SUPPORTED = { code: 'DESKTOP_NOT_SUPPORTED', message: 'Only a Python Lab or Blockly programming assignment can require VISTA Desktop.' };

@Injectable()
export class LearningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: LearningScopeService,
    private readonly progression?: ProgressionService,
    private readonly enrollmentDelivery?: EnrollmentDeliveryService,
    @Optional() private readonly events?: NotificationEvents,
  ) {}

  /**
   * Creates a draft course. A System Administrator without an organization creates global content (legacy behaviour).
   * Everyone else creates content for their own school: the organization is derived from the caller's memberships
   * that carry `learning.course.author`; a client-supplied organizationId is only accepted when it is one of those.
   */
  /** Validates and maps level / tags / prerequisites. Prerequisites must be unarchived, global or from the same school, never the course itself, and acyclic. */
  private async courseAcademicData(courseId: string | null, organizationId: string | null, input: { level?: string; tags?: string[]; prerequisiteCourseIds?: string[] }, requirePublished = false) {
    const data: { level_id?: string; tags?: string[]; prerequisite_course_ids?: string[] } = {};
    if (input.level !== undefined) {
      const code = assertLevel(input.level);
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM public.learning_levels WHERE code=${code}`;
      if (!rows[0]) throw new ConflictException('Course levels are not configured; the LMS academic metadata migration has not been applied.');
      data.level_id = rows[0].id;
    }
    if (input.tags !== undefined) data.tags = normalizeTags(input.tags);
    if (input.prerequisiteCourseIds !== undefined) {
      const ids = [...new Set(input.prerequisiteCourseIds)];
      if (ids.length > MAX_PREREQUISITES) throw new BadRequestException(`A course can have at most ${MAX_PREREQUISITES} prerequisites.`);
      if (courseId && ids.includes(courseId)) throw new BadRequestException('A course cannot be its own prerequisite.');
      if (ids.length) {
        const problems = await prerequisiteProblems(this.prisma, ids, organizationId, requirePublished);
        if (problems.length) throw new BadRequestException(problems.join(' '));
        if (courseId) {
          const found = await this.prisma.$queryRaw<{ id: string; prerequisite_course_ids: string[] }[]>`
            SELECT id, prerequisite_course_ids FROM public.learning_courses WHERE id = ANY(${ids}::uuid[])`;
          const graph = new Map(found.map((row) => [row.id, row.prerequisite_course_ids]));
          const stack = [...ids]; const visited = new Set<string>();
          while (stack.length) {
            const current = stack.pop()!;
            if (visited.has(current)) continue;
            visited.add(current);
            if (!graph.has(current)) {
              const more = await this.prisma.$queryRaw<{ prerequisite_course_ids: string[] }[]>`SELECT prerequisite_course_ids FROM public.learning_courses WHERE id=${current}::uuid`;
              graph.set(current, more[0]?.prerequisite_course_ids ?? []);
            }
            for (const next of graph.get(current)!) {
              if (next === courseId) throw new ConflictException('These prerequisites would create a circular dependency.');
              stack.push(next);
            }
          }
        }
      }
      data.prerequisite_course_ids = ids;
    }
    return data;
  }

  async createGlobalCourse(user: AuthenticatedUser, input: { title: string; description?: string; organizationId?: string; level?: string; tags?: string[]; prerequisiteCourseIds?: string[] }) {
    const organizationId = this.resolveAuthoringOrganization(user, input.organizationId);
    const academic = await this.courseAcademicData(null, organizationId, input);
    return this.prisma.learning_courses.create({ data: {
      ...academic,
      title: requiredTitle(input.title, 'Course title'), description: input.description?.trim(), status: 'draft', created_by: user.vistaUserId,
      ...(organizationId ? { organization_id: organizationId } : {}),
    } });
  }

  private resolveAuthoringOrganization(user: AuthenticatedUser, requested?: string): string | null {
    const allowed = this.scope.authoringOrganizationIds(user);
    if (requested !== undefined) {
      if (!allowed.includes(requested)) throw new NotFoundException('Course was not found.');
      return requested;
    }
    if (allowed.length === 1) return allowed[0];
    if (allowed.length > 1) throw new BadRequestException('organizationId is required because you can author for more than one school.');
    if (this.scope.isSystemAdministrator(user) && user.status === 'active') return null;
    throw new NotFoundException('Course was not found.');
  }

  async updateGlobalCourse(user: AuthenticatedUser, courseId: string, input: { title?: string; description?: string; level?: string; tags?: string[]; prerequisiteCourseIds?: string[] }) {
    const existing = await this.authorCourse(user, courseId);
    const descriptionOnly = input.description !== undefined && input.title === undefined
      && input.level === undefined && input.tags === undefined && input.prerequisiteCourseIds === undefined;
    if (!descriptionOnly || existing.status === 'archived') {
      assertCourseVersionWritable(existing, 'Changing course details');
    }
    const academic = await this.courseAcademicData(courseId, existing.organization_id, input, existing.status === 'published');
    return this.prisma.learning_courses.update({ where: { id: courseId, status: { not: 'archived' } }, data: {
      ...academic,
      ...(input.title === undefined ? {} : { title: requiredTitle(input.title, 'Course title') }),
      ...(input.description === undefined ? {} : { description: input.description.trim() }),
    } });
  }

  async createCourseVersion(user: AuthenticatedUser, courseId: string) {
    return this.prisma.$transaction(async (tx) => {
      const requested = await lockCourseVersion(tx, courseId);
      if (!requested || !this.scope.canAuthorOrganization(user, requested.organization_id)) {
        throw new NotFoundException('Course was not found.');
      }
      if (requested.status !== 'published') throw new ConflictException('Start a new version from a published course.');
      if (requested.assessment_source_id) throw new ConflictException('A replacement assessment must keep its published quiz version.');
      const rootId = requested.version_root_id ?? requested.id;
      const latest = await tx.learning_courses.findFirstOrThrow({
        where: { OR: [{ id: rootId }, { version_root_id: rootId }] },
        orderBy: { version_number: 'desc' },
      });
      if (latest.status === 'draft') return latest;
      const source = await tx.learning_courses.findFirstOrThrow({
        where: { OR: [{ id: rootId }, { version_root_id: rootId }], status: 'published' },
        orderBy: { version_number: 'desc' },
      });
      await tx.learning_courses.update({ where: { id: source.id }, data: { curriculum_locked: true } });
      const draft = await tx.learning_courses.create({ data: {
        version_root_id: rootId, version_number: latest.version_number + 1, created_by: user.vistaUserId,
        organization_id: source.organization_id, level_id: source.level_id, tags: source.tags,
        prerequisite_course_ids: source.prerequisite_course_ids, title: source.title, description: source.description,
      } });
      await tx.$queryRaw`SELECT public.copy_course_curriculum(${source.id}::uuid, ${draft.id}::uuid) AS copied`;
      return draft;
    }, { timeout: 30_000 });
  }

  /**
   * Publishing and enrolling the existing classroom members are one all-or-nothing transaction: the course row is
   * locked (FOR NO KEY UPDATE: a FOR UPDATE lock would block the foreign-key checks of concurrent single-classroom
   * enrollments, which wait for classroom locks this transaction also needs), deliverability is re-checked under the lock, the status changes and every active classroom of an active
   * offering is synchronized (ascending id, see EnrollmentDeliveryService). If any step fails the course stays in its
   * previous state and the caller gets the error, so learner access can never be half-synchronized. Publishing again
   * is idempotent and is the safe retry.
   */
  async publishCourse(user: AuthenticatedUser, courseId: string) {
    return runCourseSyncTransaction(this.prisma, async (tx) => {
      const course = await lockCourseVersion(tx, courseId);
      // Publishing is narrower than authoring: only holders of learning.course.publish (Instructors) for that school, or a System Administrator for global courses.
      if (!course || !this.scope.canPublishOrganization(user, course.organization_id)) throw new NotFoundException('Course was not found.');
      if (course.status === 'archived') throw new ConflictException('An archived course cannot be published.');
      const contentProblem = await courseContentProblem(tx, courseId);
      if (contentProblem) throw new ConflictException(`This course cannot be published yet. ${contentProblem}`);
      const own = await tx.$queryRaw<Array<{ prerequisite_course_ids: string[] }>>`SELECT prerequisite_course_ids FROM public.learning_courses WHERE id=${courseId}::uuid`;
      if (course.assessment_source_id) {
        if (own[0]?.prerequisite_course_ids.length) throw new ConflictException('A replacement assessment must be available without course prerequisites.');
        const assessments = await tx.$queryRaw<Array<{ id: string }>>(publishedReplacementAssessmentSql(Prisma.sql`${course.assessment_source_id}::uuid`, true));
        if (!assessments.some((assessment) => assessment.id === courseId)) throw new ConflictException('Publish the replacement quiz activity and its questions before publishing the course.');
      }
      const prerequisiteIds = own[0]?.prerequisite_course_ids ?? [];
      if (prerequisiteIds.length) await lockCoursePrerequisites(tx, courseId);
      const prerequisiteIssues = await prerequisiteProblems(tx, prerequisiteIds, course.organization_id, true);
      if (prerequisiteIssues.length) throw new ConflictException(`This course cannot be published yet: ${prerequisiteIssues.join(' ')}`);
      const published = await tx.learning_courses.update({ where: { id: courseId }, data: {
        status: 'published', ...(course.version_root_id || course.has_offering || course.assessment_source_id ? { curriculum_locked: true } : {}),
      } });
      if (!this.enrollmentDelivery) throw new ConflictException('Enrollment synchronization is not configured.');
      const enrollmentSync = await this.enrollmentDelivery.synchronizeCourseIn(tx, courseId);
      return { ...published, enrollmentSync };
    });
  }

  /** Idempotent, all-or-nothing re-synchronization of a published course's classroom enrollments. */
  async syncCourseEnrollments(user: AuthenticatedUser, courseId: string) {
    const course = await this.authorCourse(user, courseId);
    if (course.status !== 'published') throw new ConflictException('Only a published course can synchronize classroom enrollments.');
    if (!this.enrollmentDelivery) throw new ConflictException('Enrollment synchronization is not configured.');
    return this.enrollmentDelivery.synchronizeCourse(courseId);
  }

  async courseArchiveOptions(user: AuthenticatedUser, courseId: string) {
    await this.authorCourse(user, courseId);
    const [options] = await this.prisma.$queryRaw<Array<{ hasReferences: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM public.learning_courses
        WHERE status <> 'archived' AND ${courseId}::uuid = ANY(prerequisite_course_ids)) AS "hasReferences"`;
    return options;
  }

  async archiveCourse(user: AuthenticatedUser, courseId: string, prerequisites?: PrerequisiteRetirement) {
    await this.authorCourse(user, courseId);
    return this.prisma.$transaction(async (tx) => {
      const version = await lockCourseVersion(tx, courseId);
      const evidence = await deliveryEvidence(tx, courseId);
      if (evidence.activeEnrollments > 0 || evidence.activeOfferings > 0 || evidence.activeClassrooms > 0) {
        throw new ConflictException(
          'This course still has active delivery. Archive classrooms and deactivate offerings before archiving it.',
        );
      }
      if (version?.assessment_source_id && (await publishedDependents(tx, version.assessment_source_id)).length) {
        throw new ConflictException('Published courses still rely on this replacement assessment. Update their prerequisites before archiving it.');
      }
      const dependents = await publishedDependents(tx, courseId);
      if (!prerequisites && dependents.length && !(await replacementAssessmentReady(tx, courseId))) throw new ConflictException({
        code: 'COURSE_ARCHIVE_PREREQUISITE',
        message: `This course is a prerequisite of ${dependents.map((item) => `"${item.title}"`).join(', ')}. Choose how to handle these prerequisites before archiving.`,
      });
      const updates = prerequisites ? await planPrerequisiteRetirement(tx, courseId, prerequisites,
        (organizationId) => this.scope.canAuthorOrganization(user, organizationId)) : [];
      const archived = await tx.learning_courses.update({ where: { id: courseId }, data: {
        status: 'archived', ...(dependents.length || updates.length ? { curriculum_locked: true } : {}),
      } });
      for (const update of updates) {
        await tx.learning_courses.update({ where: { id: update.id }, data: { prerequisite_course_ids: update.prerequisiteCourseIds } });
      }
      return archived;
    });
  }

  async preparePrerequisiteAssessment(user: AuthenticatedUser, courseId: string) {
    const source = await this.authorCourse(user, courseId);
    return this.prisma.$transaction(async (tx) => {
      const version = await lockCourseVersion(tx, courseId);
      if (!version || !this.scope.canAuthorOrganization(user, version.organization_id)) throw new NotFoundException('Course was not found.');
      if (version.status !== 'published' || !(await publishedDependents(tx, courseId)).length) {
        throw new ConflictException('This course has no published courses that need a replacement prerequisite.');
      }
      const [schema] = await tx.$queryRaw<Array<{ installed: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM pg_attribute WHERE attrelid = 'public.learning_courses'::regclass
            AND attname = 'prerequisite_assessment_for' AND NOT attisdropped
        ) AS installed`;
      if (!schema?.installed) throw new ConflictException('Replacement assessments are unavailable until the database migration is applied.');

      const [existing] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.learning_courses WHERE prerequisite_assessment_for = ${courseId}::uuid`;
      if (existing) return existing;

      const prefix = 'Replacement assessment: ';
      const assessment = await tx.learning_courses.create({ data: {
        title: prefix + source.title.slice(0, 200 - prefix.length), organization_id: version.organization_id,
        created_by: user.vistaUserId, status: 'draft',
      } });
      const title = 'Prerequisite assessment';
      const lesson = await tx.learning_lessons.create({ data: { course_id: assessment.id, title, ordinal: 1 } });
      const section = await tx.learning_sections.create({ data: { lesson_id: lesson.id, title, ordinal: 1, status: 'draft' } });
      const quiz = await tx.learning_assignments.create({ data: {
        lesson_id: lesson.id, title, constraints: { kind: 'knowledge_check', passPercent: 80 },
      } });
      await tx.learning_activities.create({ data: {
        section_id: section.id, title, ordinal: 1, type: 'knowledge_check', status: 'draft', required: true,
        content_ref: { kind: 'assignment', id: quiz.id },
      } });
      await tx.$executeRaw`UPDATE public.learning_courses SET prerequisite_assessment_for = ${courseId}::uuid,
        prerequisite_assessment_assignment_id = ${quiz.id}::uuid WHERE id = ${assessment.id}::uuid`;
      return { id: assessment.id };
    });
  }

  async createCourseLesson(user: AuthenticatedUser, courseId: string, input: { title: string; content?: Record<string, unknown> }) {
    const course = await this.authorCourse(user, courseId);
    await assertCurriculumMutable(this.prisma, courseId, 'Adding lessons');
    const ordinal = (await this.prisma.learning_lessons.aggregate({ where: { course_id: courseId }, _max: { ordinal: true } }))._max.ordinal ?? 0;
    return this.prisma.learning_lessons.create({ data: { course_id: courseId, title: requiredTitle(input.title, 'Lesson title')!, content: (input.content ?? {}) as Prisma.InputJsonValue, ordinal: ordinal + 1 } });
  }

  async updateCourseLesson(user: AuthenticatedUser, lessonId: string, input: { title?: string; content?: Record<string, unknown>; expectedContent?: Record<string, unknown> }) {
    const lesson = await this.prisma.learning_lessons.findUnique({ where: { id: lessonId } }); if (!lesson) throw new NotFoundException('Lesson was not found.'); const course = await this.authorCourse(user, lesson.course_id);
    assertCourseVersionWritable(course, 'Changing lesson details');
    if (input.content !== undefined) await assertCurriculumMutable(this.prisma, lesson.course_id, 'Changing lesson content');
    if (input.content !== undefined && (input.content === null || typeof input.content !== 'object' || Array.isArray(input.content))) throw new BadRequestException('Lesson content must be an object.');
    if (input.expectedContent !== undefined && (input.expectedContent === null || typeof input.expectedContent !== 'object' || Array.isArray(input.expectedContent))) throw new BadRequestException('expectedContent must be an object.');
    const title = input.title === undefined ? undefined : requiredTitle(input.title, 'Lesson title');
    // A title-only rename touches no body content: no merge and no precondition are needed, so it keeps the plain single-statement update.
    if (input.content === undefined && input.expectedContent === undefined) return this.prisma.learning_lessons.update({ where: { id: lessonId }, data: { ...(title === undefined ? {} : { title }) } });
    return this.prisma.$transaction(async (tx) => {
      // Lock the row so two saves cannot interleave between the precondition check and the write.
      const rows = await tx.$queryRaw<Array<{ content: unknown }>>`SELECT content FROM public.learning_lessons WHERE id=${lessonId}::uuid FOR UPDATE`;
      if (!rows[0]) throw new NotFoundException('Lesson was not found.');
      // Optimistic concurrency without a schema change: the client states the content it edited from; a different current content means someone else saved first.
      if (input.expectedContent !== undefined && stableJson(rows[0].content) !== stableJson(input.expectedContent)) {
        throw new ConflictException({ code: 'LESSON_CHANGED', message: 'This lesson was changed by someone else since you opened it. Reload it and apply your change again.' });
      }
      // Integrity: a PATCH changes only the fields it names. Top-level keys that are not sent are kept (courseOverview.label identifies the built-in course); null removes a key.
      const content = input.content === undefined ? undefined : mergeLessonContent(rows[0].content, input.content);
      return tx.learning_lessons.update({ where: { id: lessonId }, data: { ...(title === undefined ? {} : { title }), ...(content === undefined ? {} : { content: content as Prisma.InputJsonValue }) } });
    });
  }

  async reorderCourseLessons(user: AuthenticatedUser, courseId: string, orderedIds: string[]) {
    const course = await this.authorCourse(user, courseId);
    if (course.status === 'archived') throw new ConflictException('An archived course cannot change curriculum.');
    await assertCurriculumMutable(this.prisma, courseId, 'Reordering lessons');
    await assertLessonOrderMutable(this.prisma, courseId);
    const current = await this.prisma.learning_lessons.findMany({ where: { course_id: courseId }, select: { id: true } });
    if (current.length !== orderedIds.length || !current.every(l => orderedIds.includes(l.id))) throw new BadRequestException('Reorder must include every lesson exactly once.');
    return this.prisma.$transaction(async tx => {
      // Prisma creates @@unique as a unique index, not a deferrable constraint.
      // Lock the course to serialize competing reorders, then move every ordinal
      // out of the target range before assigning the requested positions.
      await tx.$queryRaw`SELECT id FROM public.learning_courses WHERE id=${courseId}::uuid FOR UPDATE`;
      const lessons = await tx.learning_lessons.findMany({ where: { course_id: courseId }, select: { id: true } });
      if (lessons.length !== orderedIds.length || !lessons.every((lesson) => orderedIds.includes(lesson.id))) {
        throw new BadRequestException('Reorder must include every lesson exactly once.');
      }
      await tx.$executeRaw`UPDATE public.learning_lessons SET ordinal=ordinal+${lessons.length} WHERE course_id=${courseId}::uuid`;
      for (let i = 0; i < orderedIds.length; i += 1) {
        await tx.learning_lessons.update({ where: { id: orderedIds[i] }, data: { ordinal: i + 1 } });
      }
      return { courseId, orderedIds };
    });
  }

  async setLessonPrerequisites(user: AuthenticatedUser, lessonId: string, prerequisiteLessonIds: string[]) {
    const lesson = await this.prisma.learning_lessons.findUnique({ where: { id: lessonId } }); if (!lesson) throw new NotFoundException('Lesson was not found.'); const course = await this.authorCourse(user, lesson.course_id);
    if (course.status === 'archived') throw new ConflictException('An archived course cannot change curriculum.');
    if (prerequisiteLessonIds.includes(lessonId)) throw new BadRequestException('A lesson cannot require itself.'); const count = await this.prisma.learning_lessons.count({ where: { id: { in: prerequisiteLessonIds }, course_id: lesson.course_id } }); if (count !== prerequisiteLessonIds.length) throw new BadRequestException('Prerequisites must belong to the course.');
    if (prerequisiteLessonIds.length) {
      const cycles = await this.prisma.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE dependencies(id) AS (
          SELECT prerequisite_lesson_id FROM public.learning_lesson_prerequisites WHERE lesson_id=ANY(${prerequisiteLessonIds}::uuid[])
          UNION SELECT p.prerequisite_lesson_id FROM public.learning_lesson_prerequisites p JOIN dependencies d ON p.lesson_id=d.id
        ) SELECT id FROM dependencies WHERE id=${lessonId}::uuid LIMIT 1`;
      if (cycles.length) throw new BadRequestException('Prerequisites cannot create a circular dependency.');
    }
    await assertCurriculumMutable(this.prisma, lesson.course_id, 'Changing lesson prerequisites');
    return this.prisma.$transaction(async tx => { await tx.learning_lesson_prerequisites.deleteMany({ where: { lesson_id: lessonId } }); if (prerequisiteLessonIds.length) await tx.learning_lesson_prerequisites.createMany({ data: prerequisiteLessonIds.map(prerequisite_lesson_id => ({ lesson_id: lessonId, prerequisite_lesson_id, required: true })) }); return { lessonId, prerequisiteLessonIds }; });
  }

  /** Authorizes authoring on one course: school courses need `learning.course.author` in that school; global courses need System Administrator. */
  private async authorCourse(user: AuthenticatedUser, courseId: string) {
    const course = await this.prisma.learning_courses.findUnique({ where: { id: courseId } });
    if (!course || !this.scope.canAuthorOrganization(user, course.organization_id)) throw new NotFoundException('Course was not found.');
    return course;
  }

  async coursePrerequisiteOptions(user: AuthenticatedUser, courseId?: string, requestedOrganizationId?: string) {
    const course = courseId ? await this.authorCourse(user, courseId) : undefined;
    const organizationId = course ? course.organization_id : this.resolveAuthoringOrganization(user, requestedOrganizationId);
    const requirePublished = course?.status === 'published';
    const canAuthorGlobal = this.scope.canAuthorOrganization(user, null);
    return this.prisma.$queryRaw<Array<{ id: string; title: string; version_number: number }>>`
      SELECT c.id, COALESCE(CASE WHEN c.status='archived' THEN assessment.title END, c.title) AS title, c.version_number
      FROM public.learning_courses c
      LEFT JOIN LATERAL (${publishedReplacementAssessmentSql(Prisma.sql`c.id`)}) assessment ON true
      WHERE c.id IS DISTINCT FROM ${courseId ?? null}::uuid AND (c.status <> 'archived' OR assessment.id IS NOT NULL)
        AND (c.organization_id = ${organizationId}::uuid
          OR (c.organization_id IS NULL AND (c.status='published' OR assessment.id IS NOT NULL OR ${canAuthorGlobal})))
        AND (${noNewerCourseRelease} OR c.id = ANY(${course?.prerequisite_course_ids ?? []}::uuid[]))
        AND (NOT ${requirePublished} OR assessment.id IS NOT NULL OR (c.status='published' AND EXISTS (
          SELECT 1 FROM public.learning_lessons l WHERE l.course_id=c.id
        )))
      ORDER BY c.title, c.version_number DESC, c.id`;
  }

  async courses(user: AuthenticatedUser, page: PaginationDto & { level?: string; tag?: string; q?: string }) {
    const unrestricted = this.scope.isSystemAdministrator(user);
    const authoredOrgs = this.scope.authoringOrganizationIds(user);
    const level = page.level ? assertLevel(page.level) : null;
    const tag = page.tag?.trim() || null;
    const search = page.q?.trim() || null;
    const rows = await this.prisma.$queryRaw<CourseRow[]>`
      SELECT DISTINCT c.id,c.title,c.description,c.status,c.created_at,c.updated_at,c.organization_id AS "organizationId",
        c.version_number, c.curriculum_locked, (${noNewerCourseRelease}) AS "latestRelease",
        lv.code AS level,lv.title AS "levelLabel",c.tags,c.prerequisite_course_ids AS "prerequisiteCourseIds"
      FROM public.learning_courses c
      LEFT JOIN public.learning_levels lv ON lv.id=c.level_id
      WHERE (${level}::text IS NULL OR lv.code=${level})
        AND (${tag}::text IS NULL OR EXISTS (SELECT 1 FROM unnest(c.tags) AS t WHERE lower(t)=lower(${tag})))
        AND (${search}::text IS NULL OR c.title ILIKE '%'||${search}||'%' OR COALESCE(c.description,'') ILIKE '%'||${search}||'%')
        AND (${unrestricted} OR (c.organization_id = ANY(${authoredOrgs}::uuid[]) AND ${noNewerCourseRelease}) OR (c.status='published' AND EXISTS (
        SELECT 1 FROM public.learning_enrollments e
        JOIN public.learning_course_offerings o ON o.id=e.offering_id AND o.course_id=c.id AND o.status='active'
        JOIN public.learning_classrooms cl ON cl.id=e.classroom_id AND cl.offering_id=o.id AND cl.status='active'
        JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=e.learner_user_id
          AND cm.classroom_role='student' AND cm.status='active'
        JOIN public.memberships m ON m.id=cm.membership_id AND m.user_id=e.learner_user_id
          AND m.organization_id=cl.organization_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
        WHERE e.course_id=c.id AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active'
      )))
      ORDER BY c.created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}
    `;
    return { items: rows, page: page.page, pageSize: page.pageSize };
  }

  /** Existing tag vocabulary visible to the caller (their schools and global courses) merged with the suggested SO-101 vocabulary. */
  async courseTags(user: AuthenticatedUser) {
    const unrestricted = this.scope.isSystemAdministrator(user);
    const orgs = this.scope.authoringOrganizationIds(user);
    const rows = await this.prisma.$queryRaw<{ tag: string; courses: bigint }[]>`
      SELECT min(t) AS tag, count(*) AS courses FROM public.learning_courses c, unnest(c.tags) AS t
      WHERE ${unrestricted} OR c.organization_id IS NULL OR c.organization_id = ANY(${orgs}::uuid[]) GROUP BY lower(t) ORDER BY count(*) DESC, min(t) LIMIT 200`;
    const used = rows.map((row) => ({ tag: row.tag, courses: Number(row.courses) }));
    const known = new Set(used.map((row) => row.tag.toLocaleLowerCase()));
    return { used, suggested: SUGGESTED_TAGS.filter((tag) => !known.has(tag.toLocaleLowerCase())), levels: Object.entries(LEVEL_LABELS).map(([code, label]) => ({ code, label })) };
  }

  /**
   * Student learning path across the courses the student is actively enrolled in: BEGINNER → INTERMEDIATE → ADVANCED, completion
   * from lesson progress, prerequisite status and a recommended next course. Prerequisites are guidance here (they never block access to
   * an enrolled course), so a student is never locked out of delivered content by a configuration mistake.
   */
  async learningPath(user: AuthenticatedUser) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; version_root_id: string | null; title: string; description: string | null; level: string | null; levelLabel: string | null; ordinal: number | null; tags: string[]; prerequisiteCourseIds: string[]; totalLessons: bigint; completedLessons: bigint; completedEarlierVersion: boolean }>>`
      SELECT c.id,c.version_root_id,c.title,c.description,lv.code AS level,lv.title AS "levelLabel",lv.ordinal,c.tags,c.prerequisite_course_ids AS "prerequisiteCourseIds",
        (SELECT count(*) FROM public.learning_lessons l WHERE l.course_id=c.id) AS "totalLessons",
        (SELECT count(*) FROM public.learning_lessons l JOIN public.learning_lesson_progress p ON p.lesson_id=l.id AND p.learner_user_id=${user.vistaUserId}::uuid AND p.status='completed' WHERE l.course_id=c.id) AS "completedLessons",
        EXISTS (
          SELECT 1 FROM public.learning_courses previous
          WHERE COALESCE(previous.version_root_id, previous.id) = c.version_root_id
            AND previous.version_number < c.version_number
            AND (previous.status='published' OR (previous.status='archived' AND previous.curriculum_locked))
            AND EXISTS (SELECT 1 FROM public.learning_lessons l WHERE l.course_id=previous.id)
            AND NOT EXISTS (
              SELECT 1 FROM public.learning_lessons l WHERE l.course_id=previous.id AND NOT EXISTS (
                SELECT 1 FROM public.learning_lesson_progress p
                WHERE p.lesson_id=l.id AND p.learner_user_id=${user.vistaUserId}::uuid AND p.status='completed'
              )
            )
        ) AS "completedEarlierVersion"
      FROM public.learning_courses c LEFT JOIN public.learning_levels lv ON lv.id=c.level_id
      WHERE c.status='published' AND EXISTS (
        SELECT 1 FROM public.learning_enrollments e
        JOIN public.learning_course_offerings o ON o.id=e.offering_id AND o.course_id=c.id AND o.status='active'
        JOIN public.learning_classrooms cl ON cl.id=e.classroom_id AND cl.offering_id=o.id AND cl.status='active'
        JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=e.learner_user_id AND cm.classroom_role='student' AND cm.status='active'
        JOIN public.memberships m ON m.id=cm.membership_id AND m.user_id=e.learner_user_id AND m.organization_id=cl.organization_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
        WHERE e.course_id=c.id AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active')
      ORDER BY COALESCE(lv.ordinal, 99), c.created_at`;
    const dependentIds = rows.filter((row) => row.prerequisiteCourseIds.length > 0).map((row) => row.id);
    const prerequisites = await prerequisiteCompletions(this.prisma, dependentIds, user.vistaUserId);
    const courses = rows.map((row) => {
      const total = Number(row.totalLessons); const completed = Number(row.completedLessons);
      const unmet = prerequisites.filter((item) => item.courseId === row.id && !item.completed)
        .map(({ id, title, versionRootId, assessmentCourseId }) => ({
          id, title, enrolled: rows.some((item) => item.id !== row.id && (item.id === assessmentCourseId || (item.version_root_id ?? item.id) === versionRootId)),
        }));
      const complete = total > 0 && completed >= total;
      const state = complete ? 'completed' : unmet.length ? 'locked' : completed > 0 ? 'in_progress' : 'available';
      return { id: row.id, title: row.title, description: row.description, level: row.level, levelLabel: row.levelLabel, tags: row.tags, totalLessons: total, completedLessons: completed,
        progressPercent: total ? Math.round((completed / total) * 100) : 0, state, unmetPrerequisites: unmet,
        lockedReason: unmet.length ? `Complete ${unmet.map((item) => item.title).join(' and ')} first${unmet.some((item) => !item.enrolled) ? ' (ask your school to enroll you if it is not in your list)' : ''}.` : null };
    });
    const recommended = courses.find((course) => course.state === 'in_progress' && course.totalLessons > 0)
      ?? courses.find((course, index) => course.state === 'available' && course.totalLessons > 0 && !rows[index].completedEarlierVersion)
      ?? null;
    return { courses, recommendedNext: recommended ? { id: recommended.id, title: recommended.title, level: recommended.level, reason: recommended.state === 'in_progress' ? 'Continue where you left off.' : 'Next course on your path.' } : null,
      levels: (['BEGINNER', 'INTERMEDIATE', 'ADVANCED'] as AcademicLevel[]).map((code) => ({ code, label: LEVEL_LABELS[code], total: courses.filter((c) => c.level === code).length, completed: courses.filter((c) => c.level === code && c.state === 'completed').length })) };
  }

  async course(user: AuthenticatedUser, courseId: string) {
    const unrestricted=this.scope.isSystemAdministrator(user);
    const authoredOrgs=this.scope.authoringOrganizationIds(user);
    const rows=await this.prisma.$queryRaw<CourseRow[]>`
      SELECT c.id,c.title,c.description,c.status,c.created_at,c.updated_at,c.organization_id AS "organizationId",
        c.version_number, c.curriculum_locked, (${noNewerCourseRelease}) AS "latestRelease",
        lv.code AS level,lv.title AS "levelLabel",c.tags,c.prerequisite_course_ids AS "prerequisiteCourseIds"
      FROM public.learning_courses c
      LEFT JOIN public.learning_levels lv ON lv.id=c.level_id
      WHERE c.id=${courseId}::uuid AND (${unrestricted} OR c.organization_id = ANY(${authoredOrgs}::uuid[]) OR (c.status='published' AND EXISTS (
        SELECT 1 FROM public.learning_enrollments e
        JOIN public.learning_course_offerings o ON o.id=e.offering_id AND o.course_id=c.id AND o.status='active'
        JOIN public.learning_classrooms cl ON cl.id=e.classroom_id AND cl.offering_id=o.id AND cl.status='active'
        JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=e.learner_user_id
          AND cm.classroom_role='student' AND cm.status='active'
        JOIN public.memberships m ON m.id=cm.membership_id AND m.user_id=e.learner_user_id
          AND m.organization_id=cl.organization_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
        WHERE e.course_id=c.id AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active'
      )))`;
    if(!rows[0]) throw new NotFoundException("Course was not found.");
    return rows[0];
  }

  async lessonsForCourse(user: AuthenticatedUser, courseId: string) {
    await this.course(user, courseId);
    return this.prisma.$queryRaw`SELECT l.id,l.course_id,l.title,l.content,l.ordinal,l.created_at,
      COALESCE((SELECT jsonb_agg(p.prerequisite_lesson_id ORDER BY prerequisite_lesson_id)
        FROM public.learning_lesson_prerequisites p WHERE p.lesson_id=l.id),'[]'::jsonb) AS "prerequisiteLessonIds"
      FROM public.learning_lessons l WHERE l.course_id=${courseId}::uuid ORDER BY l.ordinal`;
  }

  async lesson(user: AuthenticatedUser, lessonId: string) {
    const rows = await this.prisma.$queryRaw<{ id:string; course_id:string; title:string; content:unknown; ordinal:number; created_at:Date }[]>`
      SELECT id,course_id,title,content,ordinal,created_at FROM public.learning_lessons WHERE id=${lessonId}::uuid`;
    const lesson = rows[0]; if (!lesson) throw new NotFoundException("Lesson was not found.");
    const course = await this.course(user, lesson.course_id);

    const isAuthor = this.scope.isSystemAdministrator(user) || this.scope.authoringOrganizationIds(user).some((id) => id === (course as { organizationId?: string }).organizationId);
    const path = this.progression && !isAuthor
      ? await this.progression.coursePath(user, lesson.course_id)
      : null;
    const progressionLesson = path?.lessons.find((l) => l.id === lesson.id) ?? null;
    if (path && !progressionLesson) throw new NotFoundException("Lesson was not found in the authoritative course path.");
    if (progressionLesson?.status === "locked") {
      throw new ConflictException(progressionLesson.lockReason ?? "Lesson prerequisites are not satisfied.");
    }

    const objectives = await this.prisma.$queryRaw<Array<{ code: string; description: string; competency_code: string | null; competency_title: string | null }>>`
      SELECT o.code, o.description, c.code AS competency_code, c.title AS competency_title
      FROM public.learning_objectives o
      LEFT JOIN public.learning_objective_competencies oc ON oc.objective_id=o.id
      LEFT JOIN public.learning_competencies c ON c.id=oc.competency_id
      WHERE o.lesson_id=${lesson.id}::uuid
      ORDER BY o.ordinal`;

    const assignments = await this.prisma.$queryRaw<DeliveryRow[]>`
      SELECT ca.max_attempts, a.id AS assignment_id, ca.id AS classroom_assignment_id, a.title, a.instructions, a.allowed_blocks, ${visibleConstraints(false)},
             ch.title AS challenge_title, ch.description AS challenge_description
      FROM public.learning_assignments a
      JOIN public.learning_classroom_assignments ca ON ca.assignment_id=a.id
      JOIN public.learning_classrooms cl ON cl.id=ca.classroom_id
      JOIN public.learning_course_offerings offering ON offering.id=cl.offering_id
        AND offering.course_id=${lesson.course_id}::uuid AND offering.status='active'
      JOIN public.learning_enrollments enrollment ON enrollment.course_id=${lesson.course_id}::uuid
        AND enrollment.offering_id=offering.id AND enrollment.classroom_id=cl.id
        AND enrollment.learner_user_id=${user.vistaUserId}::uuid AND enrollment.status='active'
      JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.status='active'
      LEFT JOIN public.learning_challenges ch ON ch.id=a.challenge_id
      WHERE a.lesson_id=${lesson.id}::uuid AND ca.status='published'
      ORDER BY CASE WHEN EXISTS (
        SELECT 1 FROM public.learning_activities quiz_activity
        JOIN public.learning_sections quiz_section ON quiz_section.id=quiz_activity.section_id
        WHERE quiz_section.lesson_id=a.lesson_id AND quiz_section.status='published'
          AND quiz_activity.status='published' AND quiz_activity.type='knowledge_check'
          AND quiz_activity.content_ref->>'kind'='assignment' AND quiz_activity.content_ref->>'id'=a.id::text
      ) THEN 0 ELSE 1 END,ca.created_at DESC`;

    // `assignment` stays the module's single headline delivery; `assignments` lets each activity find its own.
    const assignment = assignments[0] ?? null;

    let activeAttempt: { id: string; status: string; score: number | null } | null = null;
    let priorAttempt: { id: string; status: string; score: number | null; submitted_at: Date | null } | null = null;

    if (assignment) {
      const attempts = await this.prisma.$queryRaw<Array<{ id: string; status: string; score: number | null; submitted_at: Date | null }>>`
        SELECT id, status, score, submitted_at
        FROM public.learning_assignment_attempts
        WHERE classroom_assignment_id=${assignment.classroom_assignment_id}::uuid AND learner_user_id=${user.vistaUserId}::uuid
        ORDER BY attempt_number DESC`;
      const inProgress = attempts.find((att) => att.status === "in_progress");
      activeAttempt = inProgress ? { id: inProgress.id, status: inProgress.status, score: inProgress.score } : null;
      const evaluated = attempts.find((att) => att.status === "evaluated" || att.status === "submitted");
      priorAttempt = evaluated ? { id: evaluated.id, status: evaluated.status, score: evaluated.score, submitted_at: evaluated.submitted_at } : null;
    }

    const deliveries = await lessonAssignments(this.prisma, user.vistaUserId, lesson.id, assignments);

    const validatedContent = normalizeLessonContent(lesson.content, lesson.title, lesson.ordinal);

    let qualification: QualifiedProgramVersionHandoff | null = null;
    if (lesson.ordinal === 5 && this.progression) {
      qualification = await this.progression.resolveQualifiedL4ProgramVersion(user, lesson.course_id).catch(() => null);
    }

    return {
      id: lesson.id,
      course_id: lesson.course_id,
      course_title: (course as { title?: string }).title ?? "Course",
      title: lesson.title,
      ordinal: lesson.ordinal,
      content: validatedContent,
      objectives: objectives.map((obj) => ({
        code: obj.code,
        description: obj.description,
        competencyCode: obj.competency_code,
        competencyTitle: obj.competency_title,
      })),
      status: progressionLesson?.status ?? "available",
      progressPercent: progressionLesson?.progressPercent ?? 0,
      lockReason: progressionLesson?.lockReason ?? null,
      prerequisites: progressionLesson?.prerequisite ?? [],
      qualification,
      assignment: assignment ? {
        id: assignment.assignment_id,
        classroomAssignmentId: assignment.classroom_assignment_id,
        title: assignment.title,
        instructions: assignment.instructions,
        allowedBlocks: assignment.allowed_blocks ?? [],
        constraints: assignment.constraints,
        challengeTitle: assignment.challenge_title,
        challengeDescription: assignment.challenge_description,
      } : null,
      activeAttempt,
      priorAttempt,
      assignments: deliveries,
      created_at: lesson.created_at,
    };
  }

  async enrollments(user: AuthenticatedUser, page: PaginationDto) {
    return this.prisma.$queryRaw`SELECT id,course_id,offering_id,classroom_id,status,enrolled_at,completed_at FROM public.learning_enrollments WHERE learner_user_id=${user.vistaUserId}::uuid ORDER BY enrolled_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page-1)*page.pageSize}`;
  }

  async classrooms(user: AuthenticatedUser, page: PaginationDto) {
    const ids = await this.scope.classroomIds(user);
    if (this.scope.isSystemAdministrator(user)) return this.prisma.$queryRaw`SELECT id,organization_id,offering_id,name,code,description,capacity,status,created_at,updated_at FROM public.learning_classrooms ORDER BY created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page-1)*page.pageSize}`;
    if (!ids.length) return { items: [], page: page.page, pageSize: page.pageSize };
    const rows = await this.prisma.$queryRaw`SELECT id,organization_id,offering_id,name,code,description,capacity,status,created_at,updated_at FROM public.learning_classrooms WHERE id = ANY(${ids}::uuid[]) ORDER BY created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page-1)*page.pageSize}`;
    return { items: rows, page: page.page, pageSize: page.pageSize };
  }

  /** The signed-in student's active classroom placements and their active course offering. */
  async classroomContext(user: AuthenticatedUser) {
    return this.prisma.$queryRaw<Array<{ classroomId: string; school: string; classroom: string; instructor: string | null; course: string | null }>>`
      SELECT DISTINCT c.id AS "classroomId", o.name AS school, c.name AS classroom,
        (SELECT string_agg(DISTINCT tu.full_name, ', ' ORDER BY tu.full_name)
           FROM public.learning_classroom_members tm
           JOIN public.memberships tmem ON tmem.id=tm.membership_id AND tmem.user_id=tm.user_id
             AND tmem.organization_id=c.organization_id AND tmem.status='active' AND tmem.starts_at<=now() AND (tmem.ends_at IS NULL OR tmem.ends_at>now())
           JOIN public.users tu ON tu.id=tm.user_id
          WHERE tm.classroom_id=c.id AND tm.classroom_role IN ('teacher','teaching_assistant') AND tm.status='active') AS instructor,
        co.title AS course
      FROM public.learning_classroom_members mine
      JOIN public.memberships m ON m.id=mine.membership_id AND m.user_id=mine.user_id AND m.organization_id=(SELECT organization_id FROM public.learning_classrooms WHERE id=mine.classroom_id)
        AND m.status='active' AND m.starts_at<=now() AND (m.ends_at IS NULL OR m.ends_at>now())
      JOIN public.learning_classrooms c ON c.id=mine.classroom_id AND c.organization_id=m.organization_id AND c.status='active'
      JOIN public.organizations o ON o.id=c.organization_id
      LEFT JOIN public.learning_course_offerings offering ON offering.id=c.offering_id AND offering.status='active'
      LEFT JOIN public.learning_courses co ON co.id=offering.course_id
      WHERE mine.user_id=${user.vistaUserId}::uuid AND mine.classroom_role='student' AND mine.status='active'
      ORDER BY o.name,c.name`;
  }

  /** Classroom teaching scope; unlike /me/classrooms this never includes a learner membership. */
  async teachingClassrooms(user: AuthenticatedUser) {
    if (this.scope.isSystemAdministrator(user)) {
      return this.prisma.$queryRaw`SELECT c.id,c.organization_id,c.name,c.code,c.status,o.name AS organization_name,COUNT(DISTINCT cm.id) FILTER (WHERE cm.status='active' AND cm.classroom_role='student')::int AS student_count,COUNT(DISTINCT ca.id)::int AS assignment_count,(SELECT COUNT(*) FROM public.learning_enrollments en JOIN public.learning_classroom_members sm ON sm.classroom_id=en.classroom_id AND sm.user_id=en.learner_user_id AND sm.classroom_role='student' AND sm.status='active' WHERE en.classroom_id=c.id AND en.status='active')::int AS enrolled_student_count FROM public.learning_classrooms c JOIN public.organizations o ON o.id=c.organization_id LEFT JOIN public.learning_classroom_members cm ON cm.classroom_id=c.id LEFT JOIN public.learning_classroom_assignments ca ON ca.classroom_id=c.id GROUP BY c.id,o.name ORDER BY c.name`;
    }
    return this.prisma.$queryRaw`
      SELECT c.id,c.organization_id,c.name,c.code,c.status,o.name AS organization_name,
        COUNT(DISTINCT students.id) FILTER (WHERE students.status='active' AND students.classroom_role='student')::int AS student_count,
        COUNT(DISTINCT ca.id)::int AS assignment_count,
        (SELECT COUNT(*) FROM public.learning_enrollments en JOIN public.learning_classroom_members sm ON sm.classroom_id=en.classroom_id AND sm.user_id=en.learner_user_id AND sm.classroom_role='student' AND sm.status='active' WHERE en.classroom_id=c.id AND en.status='active')::int AS enrolled_student_count
      FROM public.learning_classroom_members mine
      JOIN public.memberships m ON m.id=mine.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
      JOIN public.learning_classrooms c ON c.id=mine.classroom_id AND c.organization_id=m.organization_id
      JOIN public.organizations o ON o.id=c.organization_id
      LEFT JOIN public.learning_classroom_members students ON students.classroom_id=c.id
      LEFT JOIN public.learning_classroom_assignments ca ON ca.classroom_id=c.id
      WHERE mine.user_id=${user.vistaUserId}::uuid AND mine.status='active'
        AND mine.classroom_role IN ('teacher','teaching_assistant')
        AND EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=m.role_id AND p.code='learning.delivery.manage')
      GROUP BY c.id,o.name ORDER BY c.name`;
  }

  async myLearning(user: AuthenticatedUser) {
    return this.prisma.$queryRaw`
      SELECT ca.id AS classroom_assignment_id,a.title,a.instructions,${visibleConstraints(false)},a.assignment_type,l.id AS lesson_id,l.title AS lesson_title,
        a.challenge_id,ch.title AS challenge_title,
        c.id AS classroom_id,c.name AS classroom_name,co.title AS course_title,
        COALESCE(ca.due_at, a.due_at) AS due_at,
        latest.id AS attempt_id,latest.status AS attempt_status,latest.started_at,latest.submitted_at,
        -- D1 v2: results come from evaluated quiz attempts and released rubric grades, never from the open retake.
        COALESCE(quiz.latest_score, official.assessment_score) AS score,
        -- Denominator of score: an automatic attempt score is a percentage; a released rubric total is out of the persisted rubric maximum.
        CASE WHEN quiz.latest_score IS NOT NULL THEN 100::float ELSE official.assessment_max END AS score_max,
        quiz.best_score,quiz.latest_score,quiz.passed,
        COALESCE(latest.status IN ('submitted','evaluated') AND latest.grading_released_at IS NULL, false) AS awaiting_grade,
        COALESCE(sub.overall_feedback, tf.feedback_content) AS teacher_feedback,
        CASE
          WHEN latest.status = 'evaluated' OR sub.overall_feedback IS NOT NULL OR sub.released_score_count > 0 THEN 'evaluated'
          WHEN latest.status = 'submitted' OR latest.submitted_at IS NOT NULL OR sub.submission_id IS NOT NULL THEN 'submitted'
          WHEN latest.id IS NOT NULL THEN 'in_progress'
          ELSE 'assigned'
        END AS status,
        CASE
          WHEN latest.status = 'evaluated' THEN 'evaluated'
          WHEN latest.submitted_at IS NOT NULL THEN 'completed'
          WHEN latest.id IS NOT NULL THEN 'started'
          ELSE 'assigned'
        END AS learning_status
      FROM public.learning_classroom_assignments ca
      JOIN public.learning_assignments a ON a.id=ca.assignment_id
      JOIN public.learning_lessons l ON l.id=a.lesson_id
      LEFT JOIN public.learning_challenges ch ON ch.id=a.challenge_id
      JOIN public.learning_classrooms c ON c.id=ca.classroom_id
      JOIN public.learning_course_offerings o ON o.id=c.offering_id
      JOIN public.learning_courses co ON co.id=o.course_id
      JOIN public.learning_enrollments e ON e.course_id=co.id AND e.offering_id=o.id AND e.classroom_id=c.id
        AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active'
      JOIN public.learning_classroom_members cm ON cm.classroom_id=c.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.classroom_role='student' AND cm.status='active'
      JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=c.organization_id
      LEFT JOIN LATERAL (
        SELECT id,status,program_id,started_at,submitted_at,grading_released_at
        FROM public.learning_assignment_attempts
        WHERE classroom_assignment_id=ca.id AND learner_user_id=${user.vistaUserId}::uuid
        ORDER BY started_at DESC LIMIT 1
      ) latest ON true
      LEFT JOIN LATERAL (
        SELECT s.id AS submission_id,
          -- Instructor grading is visible only after the attempt's grading was released.
          CASE WHEN latest.grading_released_at IS NOT NULL THEN ass.overall_feedback END AS overall_feedback,
          CASE WHEN latest.grading_released_at IS NOT NULL
            THEN (SELECT COUNT(*)::int FROM public.learning_assessment_scores sc WHERE sc.assessment_id=ass.id) END AS released_score_count
        FROM public.learning_submissions s
        LEFT JOIN public.learning_assessments ass ON ass.submission_id=s.id
        WHERE s.assignment_id=ca.assignment_id AND s.learner_user_id=${user.vistaUserId}::uuid AND s.status<>'draft'
          AND (s.attempt_id=latest.id OR (s.attempt_id IS NULL AND (latest.program_id IS NULL OR s.program_id=latest.program_id)))
        ORDER BY s.submitted_at DESC NULLS LAST LIMIT 1
      ) sub ON true
      LEFT JOIN LATERAL (
        SELECT MAX(att.score)::float AS best_score,
          ((array_agg(att.score ORDER BY att.attempt_number DESC))[1])::float AS latest_score,
          bool_or(COALESCE(att.result_snapshot->>'passed'='true', false)) AS passed
        FROM public.learning_assignment_attempts att
        WHERE att.classroom_assignment_id=ca.id AND att.learner_user_id=${user.vistaUserId}::uuid AND att.status='evaluated'
          AND a.constraints->>'kind'='knowledge_check'
      ) quiz ON true
      LEFT JOIN LATERAL (
        SELECT (SELECT SUM(sc.awarded_points)::float FROM public.learning_assessment_scores sc WHERE sc.assessment_id=ass.id) AS assessment_score,
          (SELECT SUM(rc.max_points)::float FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=ca.assignment_id) AS assessment_max   -- canonical denominator: EVERY criterion (D-15), same rule as rubric-score.ts
        FROM public.learning_assignment_attempts att
        JOIN public.learning_submissions s ON s.assignment_id=ca.assignment_id AND s.learner_user_id=att.learner_user_id AND s.status<>'draft'
          AND (s.attempt_id=att.id OR (s.attempt_id IS NULL AND (att.program_id IS NULL OR s.program_id=att.program_id)))
        JOIN public.learning_assessments ass ON ass.submission_id=s.id
        WHERE att.classroom_assignment_id=ca.id AND att.learner_user_id=${user.vistaUserId}::uuid AND att.grading_released_at IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.learning_assessment_scores sc WHERE sc.assessment_id=ass.id)
        ORDER BY att.attempt_number DESC LIMIT 1
      ) official ON true
      LEFT JOIN LATERAL (
        SELECT fb.content AS feedback_content
        FROM public.learning_feedback fb
        WHERE latest.grading_released_at IS NOT NULL
          AND (fb.attempt_id=latest.id OR (sub.submission_id IS NOT NULL AND fb.submission_id=sub.submission_id))
          AND fb.author_user_id != ${user.vistaUserId}::uuid
        ORDER BY fb.created_at DESC LIMIT 1
      ) tf ON true
      WHERE ca.status='published' AND (ca.available_from IS NULL OR ca.available_from<=now()) AND (ca.close_at IS NULL OR ca.close_at>now())
      ORDER BY ca.created_at DESC`;
  }

  async classroom(user: AuthenticatedUser, classroomId: string) { await this.scope.assertClassroomAccess(user, classroomId); const rows=await this.prisma.$queryRaw<ClassroomRow[]>`SELECT c.id,c.organization_id,c.offering_id,c.name,c.code,c.description,c.capacity,c.status,c.created_at,c.updated_at,CASE WHEN r.id IS NULL OR r.status<>'available' OR NOT EXISTS (SELECT 1 FROM public.org_entitlements e WHERE e.robot_id=r.id AND e.organization_id=c.organization_id AND e.resource_type='robot' AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now())) THEN NULL ELSE jsonb_build_object('id',r.id,'name',r.name,'serialNo',r.serial_no,'modelName',r.model_name) END AS allocated_robot,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r2.id,'name',r2.name,'serialNo',r2.serial_no,'modelName',r2.model_name) ORDER BY al2.created_at) FROM public.learning_classroom_robot_allocations al2 JOIN public.robots r2 ON r2.id=al2.robot_id WHERE al2.classroom_id=c.id AND r2.status='available' AND EXISTS (SELECT 1 FROM public.org_entitlements e2 WHERE e2.robot_id=r2.id AND e2.organization_id=c.organization_id AND e2.resource_type='robot' AND e2.valid_from<=now() AND (e2.valid_to IS NULL OR e2.valid_to>now()))),'[]'::jsonb) AS allocated_robots FROM public.learning_classrooms c LEFT JOIN public.learning_classroom_robot_allocations ar ON ar.classroom_id=c.id LEFT JOIN public.robots r ON r.id=ar.robot_id WHERE c.id=${classroomId}::uuid ORDER BY ar.created_at ASC NULLS LAST LIMIT 1`; if (!rows[0]) throw new NotFoundException("Classroom was not found."); return rows[0]; }
  async assignments(user: AuthenticatedUser, classroomId: string) {
    await this.classroom(user,classroomId);
    const canManage = await this.scope.canManageClassroom(user, classroomId);
    return this.prisma.$queryRaw`SELECT ca.id,ca.classroom_id,ca.assignment_id,ca.available_from,ca.due_at,ca.close_at,ca.max_attempts,ca.status,ca.published_by,ca.created_at,a.lesson_id,l.title AS lesson_title,a.challenge_id,ch.title AS challenge_title,a.title,a.instructions,a.allowed_blocks,${visibleConstraints(canManage)},a.difficulty,a.assignment_type,a.pass_score::float AS pass_score,a.grading_method,a.learning_objectives,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',rc.id,'title',rc.title,'description',rc.description,'maxPoints',rc.max_points,'descriptors',rc.descriptors) ORDER BY rc.ordinal) FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=a.id),'[]'::jsonb) AS rubric FROM public.learning_classroom_assignments ca JOIN public.learning_assignments a ON a.id=ca.assignment_id JOIN public.learning_lessons l ON l.id=a.lesson_id LEFT JOIN public.learning_challenges ch ON ch.id=a.challenge_id WHERE ca.classroom_id=${classroomId}::uuid AND (${canManage} OR ca.status='published') ORDER BY ca.created_at DESC`;
  }
  async assignment(user: AuthenticatedUser, classroomAssignmentId: string) {
    const rows = await this.prisma.$queryRaw<{ classroom_id: string }[]>`SELECT classroom_id FROM public.learning_classroom_assignments WHERE id=${classroomAssignmentId}::uuid`;
    if (!rows[0]) throw new NotFoundException("Assignment was not found.");
    const classroomId = rows[0].classroom_id;
    await this.classroom(user, classroomId);
    const canManage = await this.scope.canManageClassroom(user, classroomId);
    const assignment = await this.prisma.$queryRaw<Record<string, unknown>[]>`SELECT ca.id,ca.classroom_id,ca.assignment_id,ca.available_from,ca.due_at,ca.close_at,ca.max_attempts,ca.status,a.lesson_id,l.title AS lesson_title,a.challenge_id,ch.title AS challenge_title,a.title,a.instructions,a.allowed_blocks,${visibleConstraints(canManage)},a.difficulty,a.assignment_type,a.pass_score::float AS pass_score,a.grading_method,a.learning_objectives,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',rc.id,'title',rc.title,'description',rc.description,'maxPoints',rc.max_points,'descriptors',rc.descriptors) ORDER BY rc.ordinal) FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=a.id),'[]'::jsonb) AS rubric FROM public.learning_classroom_assignments ca JOIN public.learning_assignments a ON a.id=ca.assignment_id JOIN public.learning_lessons l ON l.id=a.lesson_id LEFT JOIN public.learning_challenges ch ON ch.id=a.challenge_id WHERE ca.id=${classroomAssignmentId}::uuid AND (${canManage} OR (ca.status='published' AND EXISTS (SELECT 1 FROM public.learning_enrollments e JOIN public.learning_classroom_members cm ON cm.classroom_id=e.classroom_id AND cm.user_id=e.learner_user_id AND cm.classroom_role='student' AND cm.status='active' JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) JOIN public.learning_classrooms c ON c.id=e.classroom_id AND c.organization_id=m.organization_id WHERE e.classroom_id=ca.classroom_id AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active')))`;
    if (!assignment[0]) throw new NotFoundException("Assignment was not found.");
    return { ...assignment[0], lock_reason: canManage ? null : await this.lockReason(user, assignment[0].lesson_id as string | undefined) };
  }
  /** Why a learner cannot work on this module yet (null when they can). */
  private async lockReason(user: AuthenticatedUser, lessonId: string | undefined): Promise<string | null> {
    if (!this.progression || !lessonId) return null;
    try {
      await this.progression.assertPrerequisites(this.prisma, user.vistaUserId, lessonId);
      return null;
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      return (error.getResponse() as { message?: string }).message ?? error.message;
    }
  }
  async deliveryOptions(user: AuthenticatedUser, classroomId: string) {
    await this.scope.assertTeacherClassroomAccess(user, classroomId);
    return this.prisma.$queryRaw`
      SELECT co.id AS course_id,co.title AS course_title,l.id AS lesson_id,l.title AS lesson_title,
        COALESCE(template.title,l.title) AS title,COALESCE(template.instructions,'') AS instructions,template.challenge_id,template.language,template.source_template_id,
        CASE WHEN practical.id IS NULL THEN NULL ELSE jsonb_build_object('id',practical.id,'title',practical.title,'rubric',
          COALESCE((SELECT jsonb_agg(jsonb_build_object('title',prc.title,'description',prc.description,'maxPoints',prc.max_points,'descriptors',prc.descriptors) ORDER BY prc.ordinal)
            FROM public.learning_rubric_criteria prc WHERE prc.assignment_id=practical.id),'[]'::jsonb)) END AS practical_template,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id',pt.id,'title',pt.title,'language',pt.constraints->>'language','instructions',pt.instructions,'objectives',pt.learning_objectives,
            'hints',COALESCE(pt.constraints->'hints','[]'::jsonb),'hintsEnabled',COALESCE((pt.constraints->>'hintsEnabled')::boolean,true),
            'starterCode',pt.constraints->'starterCode','starterWorkspace',pt.constraints->'starterWorkspace','simulationCriteria',pt.constraints->'simulationCriteria',
            'rubric',COALESCE((SELECT jsonb_agg(jsonb_build_object('title',ptc.title,'description',ptc.description,'maxPoints',ptc.max_points,'descriptors',ptc.descriptors) ORDER BY ptc.ordinal)
              FROM public.learning_rubric_criteria ptc WHERE ptc.assignment_id=pt.id),'[]'::jsonb)) ORDER BY pt.created_at,pt.id)
          FROM public.learning_assignments pt
          WHERE pt.lesson_id=l.id AND NOT pt.classroom_authored AND pt.challenge_id IS NULL
            AND pt.constraints->>'language' IN ('python','blockly') AND COALESCE(pt.constraints->>'kind','')<>'knowledge_check'
        ),'[]'::jsonb) AS practical_templates,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id',ch.id,'title',ch.title,'description',ch.description,
            'conditions',COALESCE((SELECT jsonb_agg(jsonb_build_object('type',cc2.condition_type,'description',cc2.description,'ruleKey',cc2.rule_key) ORDER BY cc2.ordinal)
              FROM public.learning_challenge_conditions cc2 WHERE cc2.challenge_id=ch.id),'[]'::jsonb)) ORDER BY ch.title)
          FROM public.learning_challenges ch
          WHERE ch.status='published'
            AND (ch.organization_id IS NULL OR ch.organization_id=c.organization_id)
            AND 'blockly'=ANY(ch.permitted_modes)
            AND EXISTS (
              SELECT 1 FROM public.learning_challenge_conditions cc
              WHERE cc.challenge_id=ch.id AND cc.condition_type='success'
            )
        ),'[]'::jsonb) AS challenges,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object('title',rc.title,'description',rc.description,'maxPoints',rc.max_points,'descriptors',rc.descriptors) ORDER BY rc.ordinal)
          FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=rubric_source.id
        ),'[]'::jsonb) AS rubric
      FROM public.learning_classrooms c
      JOIN public.learning_course_offerings o ON o.id=c.offering_id
      JOIN public.learning_courses co ON co.id=o.course_id
      JOIN public.learning_lessons l ON l.course_id=o.course_id
      LEFT JOIN LATERAL (
        SELECT picked.title,picked.instructions,picked.challenge_id,picked.language,picked.source_template_id FROM (
          (SELECT a.title,a.instructions,a.challenge_id,a.constraints->>'language' AS language,a.constraints->>'templateId' AS source_template_id,1 AS preference FROM public.learning_assignments a
           JOIN public.learning_classroom_assignments ca ON ca.assignment_id=a.id
           JOIN public.learning_classrooms source ON source.id=ca.classroom_id
           WHERE a.lesson_id=l.id AND source.organization_id=c.organization_id
           ORDER BY ca.created_at DESC LIMIT 1)
          UNION ALL
          (SELECT a.title,a.instructions,a.challenge_id,'python',a.id::text,2 FROM public.learning_assignments a
           WHERE a.lesson_id=l.id AND NOT a.classroom_authored AND a.constraints->>'language'='python'
           ORDER BY a.created_at ASC,a.id LIMIT 1)
        ) picked ORDER BY picked.preference LIMIT 1
      ) template ON true
      LEFT JOIN LATERAL (
        SELECT a.id FROM public.learning_assignments a
        JOIN public.learning_classroom_assignments ca ON ca.assignment_id=a.id
        JOIN public.learning_classrooms source ON source.id=ca.classroom_id
        WHERE a.lesson_id=l.id AND source.organization_id=c.organization_id
          AND EXISTS (SELECT 1 FROM public.learning_rubric_criteria rc0 WHERE rc0.assignment_id=a.id)
        ORDER BY ca.created_at DESC LIMIT 1
      ) rubric_source ON true
      LEFT JOIN LATERAL (
        SELECT a.id,a.title FROM public.learning_assignments a
        WHERE a.lesson_id=l.id AND NOT a.classroom_authored AND a.constraints->>'language'='python'
        ORDER BY a.created_at ASC,a.id LIMIT 1
      ) practical ON true
      WHERE c.id=${classroomId}::uuid ORDER BY l.ordinal`;
  }
  async publishedQuizzes(user: AuthenticatedUser, classroomId: string) {
    await this.scope.assertTeacherClassroomAccess(user, classroomId);
    return this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT a.id AS canonical_assignment_id,a.title AS quiz_title,a.instructions,l.id AS lesson_id,l.title AS lesson_title,
        co.id AS course_id,co.title AS course_title,co.status AS course_status,
        COALESCE((a.constraints->>'passPercent')::int,80) AS pass_percent,
        (SELECT COUNT(*)::int FROM public.learning_assignment_question_versions aq WHERE aq.assignment_id=a.id) AS question_count,
        EXISTS (SELECT 1 FROM public.learning_classroom_assignments ca WHERE ca.classroom_id=c.id AND ca.assignment_id=a.id) AS already_assigned
      FROM public.learning_classrooms c
      JOIN public.learning_course_offerings o ON o.id=c.offering_id AND o.status='active'
      JOIN public.learning_courses co ON co.id=o.course_id AND co.status='published'
      JOIN public.learning_lessons l ON l.course_id=co.id
      JOIN public.learning_assignments a ON a.lesson_id=l.id AND a.challenge_id IS NULL AND a.constraints->>'kind'='knowledge_check'
      WHERE c.id=${classroomId}::uuid AND c.status='active' AND (co.organization_id IS NULL OR co.organization_id=c.organization_id)
        AND EXISTS (SELECT 1 FROM public.learning_sections s JOIN public.learning_activities act ON act.section_id=s.id
          WHERE s.lesson_id=l.id AND s.status='published' AND act.status='published' AND act.type='knowledge_check'
            AND act.content_ref->>'kind'='assignment' AND act.content_ref->>'id'=a.id::text)
        AND NOT EXISTS (SELECT 1 FROM public.learning_classroom_assignments ca WHERE ca.classroom_id=c.id AND ca.assignment_id=a.id)
        AND EXISTS (SELECT 1 FROM public.learning_assignment_question_versions aq JOIN public.learning_question_versions v ON v.id=aq.question_version_id WHERE aq.assignment_id=a.id AND v.status='published')
      ORDER BY co.title,l.ordinal,a.title`;
  }
  async createQuizDelivery(user: AuthenticatedUser, classroomId: string, dto: CreateQuizDeliveryDto) {
    await this.scope.assertTeacherClassroomAccess(user, classroomId);
    const availableFrom = dto.availableFrom ? new Date(dto.availableFrom) : null;
    const dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
    const closeAt = dto.closeAt ? new Date(dto.closeAt) : null;
    if ((availableFrom && dueAt && dueAt < availableFrom) || (availableFrom && closeAt && closeAt <= availableFrom) || (dueAt && closeAt && closeAt < dueAt)) {
      throw new BadRequestException('Quiz delivery dates must be ordered: availability, due date, then close date.');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const eligible = await tx.$queryRaw<Array<{ id: string; lesson_id: string; default_attempts?: number | null }>>`
          SELECT a.id,a.lesson_id,CASE WHEN jsonb_typeof(a.constraints->'maxAttempts')='number' THEN (a.constraints->>'maxAttempts')::int END AS default_attempts FROM public.learning_assignments a
          JOIN public.learning_lessons l ON l.id=a.lesson_id
          JOIN public.learning_courses co ON co.id=l.course_id AND co.status='published'
          JOIN public.learning_course_offerings o ON o.course_id=co.id AND o.status='active'
          JOIN public.learning_classrooms c ON c.offering_id=o.id AND c.id=${classroomId}::uuid AND c.status='active'
          WHERE a.id=${dto.canonicalAssignmentId}::uuid AND a.challenge_id IS NULL
            AND a.constraints->>'kind'='knowledge_check'
            AND (co.organization_id IS NULL OR co.organization_id=c.organization_id)
            AND EXISTS (SELECT 1 FROM public.learning_sections s JOIN public.learning_activities act ON act.section_id=s.id
              WHERE s.lesson_id=l.id AND s.status='published' AND act.status='published' AND act.type='knowledge_check'
                AND act.content_ref->>'kind'='assignment' AND act.content_ref->>'id'=a.id::text)
            AND EXISTS (SELECT 1 FROM public.learning_assignment_question_versions aq JOIN public.learning_question_versions v ON v.id=aq.question_version_id WHERE aq.assignment_id=a.id AND v.status='published')
          FOR UPDATE OF a`;
        if (!eligible[0]) throw new NotFoundException('Published quiz was not found for this classroom course.');
        const existing = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.learning_classroom_assignments WHERE classroom_id=${classroomId}::uuid AND assignment_id=${dto.canonicalAssignmentId}::uuid`;
        if (existing.length) throw new ConflictException('This quiz is already assigned to the classroom.');
        const rows = await tx.$queryRaw<Array<Record<string, unknown>>>
          `INSERT INTO public.learning_classroom_assignments(classroom_id,assignment_id,status,available_from,due_at,close_at,max_attempts)
           VALUES(${classroomId}::uuid,${dto.canonicalAssignmentId}::uuid,'draft',${availableFrom},${dueAt},${closeAt},${dto.maxAttempts ?? eligible[0].default_attempts ?? null})
           RETURNING id,classroom_id,assignment_id,status,available_from,due_at,close_at,max_attempts,published_by`;
        return rows[0];
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('This quiz is already assigned to the classroom.');
      throw error;
    }
  }
  async createAssignment(user:AuthenticatedUser,classroomId:string,dto:CreateAssignmentDto) {
    if (dto.quizPassPercent !== undefined && dto.challengeId !== undefined) throw new BadRequestException('A Question Bank quiz cannot use a robot challenge.');
    if (dto.quizPassPercent !== undefined && dto.attachmentsEnabled) throw new BadRequestException('A Question Bank quiz is machine-graded and does not accept evidence attachments.');
    await this.scope.assertTeacherClassroomAccess(user,classroomId);
    const lessons=await this.prisma.$queryRaw<{id:string;organization_id:string}[]>`
      SELECT l.id,c.organization_id
      FROM public.learning_lessons l
      JOIN public.learning_course_offerings o ON o.course_id=l.course_id
      JOIN public.learning_classrooms c ON c.offering_id=o.id
      WHERE l.id=${dto.lessonId}::uuid AND c.id=${classroomId}::uuid`;
    if(!lessons[0]) throw new NotFoundException("Lesson was not found.");
    if(dto.challengeId){
      const challenges=await this.prisma.$queryRaw<{id:string}[]>`
        SELECT ch.id
        FROM public.learning_challenges ch
        WHERE ch.id=${dto.challengeId}::uuid AND ch.status='published'
          AND (ch.organization_id IS NULL OR ch.organization_id=${lessons[0].organization_id}::uuid)
          AND 'blockly'=ANY(ch.permitted_modes)
          AND EXISTS (
            SELECT 1 FROM public.learning_challenge_conditions cc
            WHERE cc.challenge_id=ch.id AND cc.condition_type='success'
          )`;
      if(!challenges[0]) throw new NotFoundException("Challenge was not found.");
    }
    return this.prisma.$transaction(async(tx)=>{
      // The rubric is persisted per assignment and there is no authoring API for it: a new Blockly assignment inherits
      // the criteria of the most recent assignment of the same lesson in the same organization (the same template that
      // pre-fills the title/instructions). Quizzes are machine-graded and never inherit a rubric. One statement, so the
      // content, its rubric and (below) the delivery are created or rolled back together.
      // A curriculum challenge is only playable with the blocks and target its canonical assignment declares (for example
      // Course 1 "Reach Target A" needs the Movement blocks and the learning-preview target). A delivery created from the
      // challenge therefore inherits those two declarations; without them the student toolbox would lack the blocks the
      // challenge's rules require. Only the curriculum declaration is copied: never rubric, schedule or student data.
      const curriculum=dto.challengeId?(await tx.$queryRaw<{allowed_blocks:unknown;constraints:Record<string,unknown>}[]>`
        SELECT allowed_blocks,constraints FROM public.learning_assignments
        WHERE challenge_id=${dto.challengeId}::uuid AND constraints->>'kind'='symbolic_program'
          AND (lesson_id=${dto.lessonId}::uuid OR NOT EXISTS (
            SELECT 1 FROM public.learning_lessons l JOIN public.learning_courses co ON co.id=l.course_id
            WHERE l.id=${dto.lessonId}::uuid AND co.version_root_id IS NOT NULL
          ))
        ORDER BY created_at ASC LIMIT 1`)?.[0]:undefined;
      // A challenge authored by an instructor carries its own toolbox and target in tabletop_config (no curriculum assignment exists for it).
      const authored=dto.challengeId&&!curriculum?(await tx.$queryRaw<{tabletop_config:{allowedBlocks?:unknown;target?:{arm:string;x:number;y:number;z:number}|null}|null}[]>`SELECT tabletop_config FROM public.learning_challenges WHERE id=${dto.challengeId}::uuid`)?.[0]?.tabletop_config:undefined;
      const authoredTarget=authored?.target?{target:{frame:'learning_preview_v1',arm:authored.target.arm,position:{x:authored.target.x,y:authored.target.y,z:authored.target.z}}}:{};
      const allowedBlocks=Array.isArray(curriculum?.allowed_blocks)?curriculum!.allowed_blocks:(Array.isArray(authored?.allowedBlocks)?authored!.allowedBlocks as unknown[]:[]);
      // A practical made from a course template names it by ID, so it can be called anything. Only a curriculum practical template (Python or Blockly) of this very
      // module is accepted: never another classroom's assignment, a quiz or a challenge. It is read first because it may decide the language.
      const template=dto.templateAssignmentId?(await tx.$queryRaw<{id:string;constraints:Record<string,unknown>;learning_objectives:unknown}[]>`
        SELECT id,constraints,learning_objectives FROM public.learning_assignments
        WHERE id=${dto.templateAssignmentId}::uuid AND lesson_id=${dto.lessonId}::uuid AND NOT classroom_authored AND challenge_id IS NULL
          AND constraints->>'language' IN ('python','blockly') AND COALESCE(constraints->>'kind','')<>'knowledge_check'`)?.[0]:undefined;
      if(dto.templateAssignmentId&&!template) throw new NotFoundException('Assignment template was not found in this module.');
      const templateLanguage=template?.constraints.language as 'python'|'blockly'|undefined;
      if(dto.language&&templateLanguage&&dto.language!==templateLanguage) throw new BadRequestException({code:'TEMPLATE_LANGUAGE_MISMATCH',message:`This template is a ${templateLanguage==='blockly'?'Blockly':'Python'} practical and cannot be used for a ${dto.language==='blockly'?'Blockly':'Python'} assignment.`});
      const language=dto.language??templateLanguage;
      const blocklyLab=language==='blockly';
      const python=language==='python';
      if((python||blocklyLab)&&(dto.challengeId||dto.quizPassPercent!==undefined)) throw new BadRequestException({code:'PYTHON_ASSIGNMENT_CONFLICT',message:`A ${blocklyLab?'Blockly':'Python'} Lab assignment cannot be a Blockly challenge or a quiz.`});
      // Authored practical content is checked here, before anything is written: a bad starter or criteria rejects the whole request.
      const authored_given=(python||blocklyLab)?practicalConstraintPatch(blocklyLab?'blockly':'python',{starterCode:dto.starterCode,starterWorkspace:dto.starterWorkspace,simulationCriteria:dto.simulationCriteria}):(dto.starterCode!==undefined||dto.starterWorkspace!==undefined||dto.simulationCriteria!==undefined?(()=>{throw new BadRequestException({code:'PRACTICAL_CONTENT_NOT_ALLOWED',message:'Starter content and simulation criteria belong to Blockly or Python assignments.'});})():{});
      // What the instructor did not send is copied from the template once, now (starter and criteria are re-validated like authored content; a damaged template fails closed).
      // What the instructor did send always wins. Nothing flows back: later changes to the template never reach this assignment.
      const isObject=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
      let authored_content=authored_given;
      if(template){
        const tc=template.constraints;
        try{
          const inherited=practicalConstraintPatch(blocklyLab?'blockly':'python',{
            ...(python&&dto.starterCode===undefined&&typeof tc.starterCode==='string'?{starterCode:tc.starterCode}:{}),
            ...(blocklyLab&&dto.starterWorkspace===undefined&&isObject(tc.starterWorkspace)?{starterWorkspace:tc.starterWorkspace}:{}),
            ...(dto.simulationCriteria===undefined&&isObject(tc.simulationCriteria)?{simulationCriteria:tc.simulationCriteria}:{}),
          });
          authored_content={...inherited,...authored_given};
        }catch(error){
          if(error instanceof BadRequestException) throw new BadRequestException({code:'TEMPLATE_CONTENT_INVALID',message:'The course practical template has content that is not valid, so it cannot be used. Ask the course owner to fix it.'});
          throw error;
        }
      }
      const objectives=Array.isArray(template?.learning_objectives)?(template!.learning_objectives as unknown[]).filter((o):o is string=>typeof o==='string'):[];
      const hints=python?cleanHints(dto.hints??template?.constraints.hints):[];
      const hintsEnabled=dto.hintsEnabled??template?.constraints.hintsEnabled!==false;
      const constraints=dto.quizPassPercent === undefined ? { ...(curriculum?.constraints??(authored?{kind:'symbolic_program',...authoredTarget}:{})), ...(dto.attachmentsEnabled ? { attachments: { enabled: true } } : {}), ...(python ? { language: 'python' } : {}), ...(blocklyLab ? { language: 'blockly' } : {}), ...applyPatch({}, authored_content), ...(template ? { templateId: template.id } : {}), ...(hints.length ? { hints, hintsEnabled } : {}), ...(dto.requiresDesktop ? { requiresDesktop: true } : {}) } : { kind: 'knowledge_check', passPercent: dto.quizPassPercent };
      if(dto.requiresDesktop&&!supportsDesktop(constraints)) throw new BadRequestException(DESKTOP_NOT_SUPPORTED);
      const assignments=await tx.$queryRaw<{id:string}[]>`
        WITH created AS (
          INSERT INTO public.learning_assignments(lesson_id,challenge_id,title,instructions,allowed_blocks,constraints,classroom_authored,learning_objectives)
          VALUES(${dto.lessonId}::uuid,${dto.challengeId??null}::uuid,${dto.title},${dto.instructions??""},${JSON.stringify(allowedBlocks)}::jsonb,${JSON.stringify(constraints)}::jsonb,true,${JSON.stringify(objectives)}::jsonb) RETURNING id
        ), copied AS (
          INSERT INTO public.learning_rubric_criteria(assignment_id,ordinal,title,description,max_points)
          SELECT (SELECT id FROM created),rc.ordinal,rc.title,rc.description,rc.max_points
          FROM public.learning_rubric_criteria rc
          WHERE ${dto.quizPassPercent === undefined} AND rc.assignment_id=COALESCE(${template?.id??null}::uuid,(
            SELECT a.id FROM public.learning_assignments a
            JOIN public.learning_classroom_assignments ca ON ca.assignment_id=a.id
            JOIN public.learning_classrooms source ON source.id=ca.classroom_id
            WHERE a.lesson_id=${dto.lessonId}::uuid AND source.organization_id=${lessons[0].organization_id}::uuid
              AND EXISTS (SELECT 1 FROM public.learning_rubric_criteria rc0 WHERE rc0.assignment_id=a.id)
            ORDER BY ca.created_at DESC LIMIT 1))
        ) SELECT id FROM created`;
      const deliveries=await tx.$queryRaw<Record<string,unknown>[]>`
        INSERT INTO public.learning_classroom_assignments(classroom_id,assignment_id,status)
        VALUES(${classroomId}::uuid,${assignments[0].id}::uuid,'draft')
        RETURNING id,classroom_id,assignment_id,status,published_by,available_from,due_at,close_at,max_attempts`;
      return deliveries[0];
    });
  }

  async publishAssignment(user:AuthenticatedUser,classroomId:string,assignmentId:string){
    await this.scope.assertTeacherClassroomAccess(user,classroomId);
    let newlyPublished=false;
    const published=await this.prisma.$transaction(async(tx)=>{
      const deliveries=await tx.$queryRaw<{id:string;status:string;constraints:unknown;challenge_id:string|null;classroom_status:string;grading_method?:string|null;success_condition_count?:number|null}[]>`
        SELECT ca.id,ca.status,a.constraints,a.challenge_id,c.status AS classroom_status,a.grading_method,
          (SELECT count(*)::int FROM public.learning_challenge_conditions cc WHERE cc.challenge_id=a.challenge_id AND cc.condition_type='success') AS success_condition_count
        FROM public.learning_classroom_assignments ca
        JOIN public.learning_assignments a ON a.id=ca.assignment_id
        JOIN public.learning_classrooms c ON c.id=ca.classroom_id
        WHERE ca.classroom_id=${classroomId}::uuid AND ca.assignment_id=${assignmentId}::uuid
        FOR UPDATE OF ca`;
      const delivery=deliveries[0];
      if(!delivery) throw new NotFoundException("Assignment was not found.");
      if(delivery.classroom_status!=='active') throw new ConflictException("Assignments cannot be published to an inactive classroom.");
      if(delivery.status==='closed'||delivery.status==='archived'){
        throw new ConflictException("Assignment cannot be published from its current state.");
      }
      if ((delivery.constraints as { kind?: string } | null)?.kind === 'knowledge_check' && !delivery.challenge_id) {
        const questions = await tx.$queryRaw<Array<{ count: number; unavailable: number }>>`
          SELECT COUNT(*)::int AS count,COUNT(*) FILTER (WHERE v.status<>'published')::int AS unavailable
          FROM public.learning_assignment_question_versions aq JOIN public.learning_question_versions v ON v.id=aq.question_version_id
          WHERE aq.assignment_id=${assignmentId}::uuid`;
        if (!questions[0]?.count || questions[0].unavailable) throw new ConflictException('Quiz requires published QuestionVersions before delivery.');
      }
      if(delivery.status==='draft'){
        // F09: checked only on the draft -> published step, so authoring a draft stays free and published work is untouched.
        const issue=evaluationReadinessIssue({constraints:delivery.constraints,challengeId:delivery.challenge_id,gradingMethod:delivery.grading_method,successConditionCount:delivery.success_condition_count});
        if(issue) throw new ConflictException(issue);
        await tx.$queryRaw`
          UPDATE public.learning_classroom_assignments
          SET status='published',published_by=${user.vistaUserId}::uuid
          WHERE id=${delivery.id}::uuid`;
        newlyPublished=true;
      }
      const current=await tx.$queryRaw<Record<string,unknown>[]>`
        SELECT ca.id,ca.classroom_id,ca.assignment_id,ca.available_from,ca.due_at,ca.close_at,ca.max_attempts,ca.status,ca.published_by,
          a.lesson_id,l.title AS lesson_title,a.challenge_id,ch.title AS challenge_title,a.title,a.instructions,a.allowed_blocks,a.constraints
        FROM public.learning_classroom_assignments ca
        JOIN public.learning_assignments a ON a.id=ca.assignment_id
        JOIN public.learning_lessons l ON l.id=a.lesson_id
        LEFT JOIN public.learning_challenges ch ON ch.id=a.challenge_id
        WHERE ca.id=${delivery.id}::uuid`;
      return current[0];
    });
    if(newlyPublished&&published?.id) this.events?.assignmentPublished(classroomId,String(published.id));   // students are told once, when the draft becomes published
    return published;
  }
  async updateAssignment(user:AuthenticatedUser,classroomId:string,assignmentId:string,dto:UpdateAssignmentDto) {
    const deliveries=await this.prisma.$queryRaw<{classroom_id:string}[]>`SELECT classroom_id FROM public.learning_classroom_assignments WHERE assignment_id=${assignmentId}::uuid`;
    const classroomIds=[...new Set(deliveries.map((delivery)=>delivery.classroom_id))];
    if(!classroomIds.includes(classroomId)) throw new NotFoundException("Assignment was not found.");
    for(const deliveryClassroomId of classroomIds) await this.scope.assertTeacherClassroomAccess(user,deliveryClassroomId);
    let constraints: Record<string, unknown> | undefined;
    const contentTouched=dto.starterCode!==undefined||dto.starterWorkspace!==undefined||dto.simulationCriteria!==undefined;
    if(contentTouched||dto.attachmentsEnabled!==undefined||dto.requiresDesktop!==undefined||dto.hints!==undefined||dto.hintsEnabled!==undefined){
      const current=await this.prisma.learning_assignments.findUnique({where:{id:assignmentId},select:{constraints:true}});
      const existing=(current?.constraints&&typeof current.constraints==='object'&&!Array.isArray(current.constraints)?current.constraints:{}) as Record<string,unknown>;
      constraints={...existing};
      if(dto.attachmentsEnabled!==undefined){
        if(existing.kind==='knowledge_check'||existing.kind==='physical_lab') throw new BadRequestException('This assignment type does not accept evidence attachments.');
        // Evidence rides on the existing Learning Media/submission-file pipeline: type allow-list, 25 MB per file and 5 files per attempt are enforced server-side.
        constraints.attachments={...(existing.attachments&&typeof existing.attachments==='object'?existing.attachments as object:{}),enabled:dto.attachmentsEnabled};
      }
      if(dto.requiresDesktop!==undefined){
        if(dto.requiresDesktop&&!supportsDesktop(existing)) throw new BadRequestException(DESKTOP_NOT_SUPPORTED);
        if(dto.requiresDesktop) constraints.requiresDesktop=true; else delete constraints.requiresDesktop;
      }
      if(contentTouched){
        const language=existing.language;
        if(language!=='python'&&language!=='blockly') throw new BadRequestException({code:'PRACTICAL_CONTENT_NOT_ALLOWED',message:'Starter content and simulation criteria belong to Blockly or Python assignments.'});
        // Published content is what students were given: only a draft may change.
        const state=await this.prisma.$queryRaw<{status:string}[]>`SELECT status FROM public.learning_classroom_assignments WHERE assignment_id=${assignmentId}::uuid AND classroom_id=${classroomId}::uuid`;
        if(state[0]?.status!=='draft') throw new ConflictException({code:'ASSIGNMENT_NOT_DRAFT',message:'Unpublish the assignment before changing its starter content or criteria.'});
        constraints=applyPatch(constraints,practicalConstraintPatch(language,{starterCode:dto.starterCode,starterWorkspace:dto.starterWorkspace,simulationCriteria:dto.simulationCriteria}));
      }
      if(dto.hints!==undefined||dto.hintsEnabled!==undefined){
        if(existing.language!=='python') throw new BadRequestException('Hints are available for Python assignments only.');
        if(dto.hints!==undefined) constraints.hints=cleanHints(dto.hints);
        if(dto.hintsEnabled!==undefined) constraints.hintsEnabled=dto.hintsEnabled;
      }
    }
    return this.prisma.learning_assignments.update({where:{id:assignmentId},data:{...(dto.title!==undefined?{title:dto.title}:{}),...(dto.instructions!==undefined?{instructions:dto.instructions}:{}),...(constraints?{constraints:constraints as Prisma.InputJsonValue}:{})}});
  }
  async startAttempt(user:AuthenticatedUser,classroomAssignmentId:string) {
    const assignment = await this.prisma.$queryRaw<{ classroom_id:string; lesson_id?: string; assignment_id?: string; challenge_id?: string|null; constraints?:unknown; course_organization_id?:string|null; max_attempts:number|null }[]>`
      SELECT ca.classroom_id,a.lesson_id,a.id AS assignment_id,a.challenge_id,a.constraints,course.organization_id AS course_organization_id,ca.max_attempts FROM public.learning_classroom_assignments ca
      JOIN public.learning_assignments a ON a.id=ca.assignment_id
      JOIN public.learning_lessons lesson ON lesson.id=a.lesson_id
      JOIN public.learning_courses course ON course.id=lesson.course_id
      JOIN public.learning_classrooms classroom ON classroom.id=ca.classroom_id AND classroom.status='active'
      JOIN public.learning_course_offerings offering ON offering.id=classroom.offering_id
        AND offering.course_id=lesson.course_id AND offering.status='active'
      JOIN public.learning_enrollments enrollment ON enrollment.course_id=lesson.course_id
        AND enrollment.offering_id=offering.id AND enrollment.classroom_id=classroom.id
        AND enrollment.learner_user_id=${user.vistaUserId}::uuid AND enrollment.status='active'
      WHERE ca.id=${classroomAssignmentId}::uuid AND ca.status='published'
        AND (ca.available_from IS NULL OR ca.available_from<=now())
        AND (ca.close_at IS NULL OR ca.close_at>now())`;
    if (!assignment[0]) throw new NotFoundException("Assignment was not found.");
    await this.scope.assertStudentClassroomAccess(user, assignment[0].classroom_id);
    if (this.progression && assignment[0].lesson_id) {
      await this.progression.assertPrerequisites(this.prisma, user.vistaUserId, assignment[0].lesson_id, { classroomId: assignment[0].classroom_id });
    }
    return this.prisma.$transaction(async (tx) => {
      // Serializes attempt-number allocation per learner/assignment and avoids a
      // MAX()+1 uniqueness race without changing the existing schema.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${classroomAssignmentId}:${user.vistaUserId}`}))`;
      const active=await tx.$queryRaw<{ id:string;classroom_assignment_id:string;learner_user_id:string;attempt_number:number;status:string;started_at:Date;workspace_snapshot?:unknown }[]>`SELECT id,classroom_assignment_id,learner_user_id,attempt_number,status,started_at,workspace_snapshot FROM public.learning_assignment_attempts WHERE classroom_assignment_id=${classroomAssignmentId}::uuid AND learner_user_id=${user.vistaUserId}::uuid AND status='in_progress' ORDER BY attempt_number DESC LIMIT 1`;
      if(active[0]) {
        const { workspace_snapshot, ...attempt } = active[0];
        return (workspace_snapshot as {kind?:string}|undefined)?.kind === 'question_bank_quiz' ? { ...attempt, quiz: workspace_snapshot } : attempt;
      }
      const rows = await tx.$queryRaw<{ n:number; existing:number }[]>`
        SELECT COALESCE(MAX(attempt_number),0)+1 AS n, COUNT(*)::int AS existing
        FROM public.learning_assignment_attempts
        WHERE classroom_assignment_id=${classroomAssignmentId}::uuid AND learner_user_id=${user.vistaUserId}::uuid`;
      const next = rows[0];
      if (!next) throw new NotFoundException("Assignment was not found.");
      if (assignment[0].max_attempts !== null && next.existing >= assignment[0].max_attempts) {
        throw new ConflictException({ code: 'ATTEMPT_LIMIT_REACHED', message: 'You have used all attempts allowed for this assignment.' });
      }
      const config = assignment[0].constraints as { kind?: string; passPercent?: number; language?: string } | undefined;
      // A Lab hand-in that still waits for the instructor must be assessed before another one can be made (practice runs need no attempt).
      if (config?.language === 'python' || config?.language === 'blockly') {
        const waiting = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.learning_assignment_attempts WHERE classroom_assignment_id=${classroomAssignmentId}::uuid AND learner_user_id=${user.vistaUserId}::uuid AND status='submitted' AND grading_released_at IS NULL LIMIT 1`;
        if (waiting[0]) throw new ConflictException({ code: 'SUBMISSION_PENDING_REVIEW', message: 'Your last submission is being evaluated. You can practice, but not submit again yet.' });
      }
      if (config?.kind === 'knowledge_check' && !assignment[0].challenge_id) {
        if (!this.progression || !assignment[0].assignment_id || !assignment[0].lesson_id || assignment[0].course_organization_id === undefined) throw new ConflictException('Quiz assignment configuration is incomplete.');
        const snapshot = await this.progression.prepareQuestionBankQuiz(tx, assignment[0].assignment_id, assignment[0].lesson_id, assignment[0].course_organization_id, config.passPercent);
        const created = await tx.$queryRaw<{ id: string; classroom_assignment_id: string; learner_user_id: string; attempt_number: number; status: string; started_at: Date }[]>`INSERT INTO public.learning_assignment_attempts(classroom_assignment_id,learner_user_id,attempt_number,workspace_snapshot)
          VALUES(${classroomAssignmentId}::uuid,${user.vistaUserId}::uuid,${next.n},${JSON.stringify(snapshot.publicSnapshot)}::jsonb)
          RETURNING id,classroom_assignment_id,learner_user_id,attempt_number,status,started_at`;
        await tx.$queryRaw`
          INSERT INTO public.learning_quiz_attempt_grading(attempt_id,grading_snapshot)
          VALUES(${created[0].id}::uuid,${JSON.stringify(snapshot.privateSnapshot)}::jsonb) RETURNING attempt_id`;
        return { ...created[0], quiz: snapshot.publicSnapshot };
      }
      const created = await tx.$queryRaw<{ id: string; classroom_assignment_id: string; learner_user_id: string; attempt_number: number; status: string; started_at: Date }[]>`INSERT INTO public.learning_assignment_attempts(classroom_assignment_id,learner_user_id,attempt_number)
        VALUES(${classroomAssignmentId}::uuid,${user.vistaUserId}::uuid,${next.n})
        RETURNING id,classroom_assignment_id,learner_user_id,attempt_number,status,started_at`;
      return created[0];
    });
  }
  async myAttempts(user:AuthenticatedUser){return this.prisma.$queryRaw`SELECT id,classroom_assignment_id,attempt_number,status,score,(result_snapshot->>'passed')::boolean AS passed,started_at,submitted_at,grading_released_at,(grading_released_at IS NOT NULL) AS grading_released FROM public.learning_assignment_attempts WHERE learner_user_id=${user.vistaUserId}::uuid ORDER BY started_at DESC`;}
  /**
   * The learner's own attempts of one classroom assignment, newest first, each with ITS OWN submission, attachments
   * and release state (never the latest submission's). Instructor grading is not included here (see myGrading).
   * A quiz's auto-graded score is part of the attempt result and is returned as before.
   */
  async attemptHistory(user:AuthenticatedUser,classroomAssignmentId:string){
    const scope=await this.prisma.$queryRaw<{classroom_id:string}[]>`SELECT classroom_id FROM public.learning_classroom_assignments WHERE id=${classroomAssignmentId}::uuid`;
    if(!scope[0]) throw new NotFoundException("Assignment was not found.");
    await this.scope.assertStudentClassroomAccess(user,scope[0].classroom_id);
    return this.prisma.$queryRaw`
      SELECT a.id,a.classroom_assignment_id,a.attempt_number,a.status,a.started_at,a.submitted_at,a.score,
        (a.result_snapshot->>'passed')::boolean AS passed,(a.draft_response IS NOT NULL) AS has_draft,a.draft_saved_at,
        a.grading_released_at,(a.grading_released_at IS NOT NULL) AS grading_released,
        sub.id AS submission_id,sub.origin AS submission_origin,
        (SELECT count(*)::int FROM public.learning_submission_files f WHERE f.attempt_id=a.id AND f.status='ready') AS file_count
      FROM public.learning_assignment_attempts a
      LEFT JOIN LATERAL (
        SELECT s.id,s.origin FROM public.learning_submissions s
        WHERE s.status<>'draft' AND (s.attempt_id=a.id OR (s.attempt_id IS NULL AND s.program_id=a.program_id AND s.learner_user_id=a.learner_user_id))
        ORDER BY (s.attempt_id=a.id) DESC NULLS LAST LIMIT 1
      ) sub ON true
      WHERE a.classroom_assignment_id=${classroomAssignmentId}::uuid AND a.learner_user_id=${user.vistaUserId}::uuid
      ORDER BY a.attempt_number DESC`;
  }
  async myAttempt(user:AuthenticatedUser,id:string){const r=await this.prisma.$queryRaw<Record<string,unknown>[]>`SELECT id,classroom_assignment_id,attempt_number,status,program_id,workspace_snapshot,program_snapshot,result_snapshot,started_at,submitted_at,draft_response,draft_saved_at,grading_released_at FROM public.learning_assignment_attempts WHERE id=${id}::uuid AND learner_user_id=${user.vistaUserId}::uuid`;if(!r[0])throw new NotFoundException("Attempt was not found.");return r[0];}
  /**
   * Write guard for attempt-bound student actions that have no classroom query of their own (VR and demonstration
   * sessions): the caller must own the attempt AND hold an active enrollment in its active classroom/offering.
   * Reading the attempt stays on `myAttempt`, so revocation never hides preserved history.
   */
  async assertAttemptWritable(user:AuthenticatedUser,id:string){const r=await this.prisma.$queryRaw<{classroom_id:string}[]>`SELECT ca.classroom_id FROM public.learning_assignment_attempts a JOIN public.learning_classroom_assignments ca ON ca.id=a.classroom_assignment_id WHERE a.id=${id}::uuid AND a.learner_user_id=${user.vistaUserId}::uuid`;if(!r[0])throw new NotFoundException("Attempt was not found.");await this.scope.assertStudentClassroomAccess(user,r[0].classroom_id,{requireActiveEnrollment:true});}
  async assignmentTitleForAttempt(user:AuthenticatedUser,id:string){await this.myAttempt(user,id);const r=await this.prisma.$queryRaw<{title:string}[]>`SELECT a.title FROM public.learning_assignment_attempts at JOIN public.learning_classroom_assignments ca ON ca.id=at.classroom_assignment_id JOIN public.learning_assignments a ON a.id=ca.assignment_id WHERE at.id=${id}::uuid AND at.learner_user_id=${user.vistaUserId}::uuid`;return r[0]?.title??null;}
}
export interface CourseRow {
  id: string;
  title: string;
  description: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
  version_number: number;
  curriculum_locked: boolean;
  latestRelease: boolean;
  level?: string | null;
  levelLabel?: string | null;
  tags?: string[];
  prerequisiteCourseIds?: string[];
}
export interface ClassroomRow { id:string; organization_id:string; offering_id:string; name:string; code:string; description:string|null; capacity:number|null; status:string; created_at:Date; updated_at:Date; }
