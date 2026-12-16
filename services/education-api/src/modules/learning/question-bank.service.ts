import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, learning_question_versions } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { assertCourseMaterialWritable } from './course-lifecycle';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { AddAssignmentQuestionDto, CreateQuestionDto, ObjectiveMappingDto, QuestionSearchDto, ReorderAssignmentQuestionsDto, UpdateVersionDto, VersionContentDto } from './dto/question-bank.dto';

import { createHash } from 'node:crypto';
import { DEFAULT_POINTS_BY_DIFFICULTY, ImportFileError, ParsedRow, normalizeStem, parseQuestionRows, readImportTable } from './question-import';

const cognitiveLevels = ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'];
type Content = VersionContentDto;

/** The one question-content rule set (type, options, answer key, explanation before publishing). Exported so Course Import applies exactly what authoring applies. */
export function validateQuestionContent(input: Content, publishing = false): void {
  if (!['single_choice', 'multiple_choice', 'true_false'].includes(input.type) || !['easy', 'medium', 'hard'].includes(input.difficulty) || !cognitiveLevels.includes(input.cognitiveLevel)) throw new BadRequestException('Question classification is invalid.');
  if (!input.stem?.trim() || !Array.isArray(input.options) || input.options.length < 2 || !Array.isArray(input.answerKey)) throw new BadRequestException('Question content is incomplete.');
  const ids = input.options.map((o) => o?.id);
  if (input.options.some((o) => !o || typeof o.id !== 'string' || !o.id.trim() || typeof o.text !== 'string' || !o.text.trim()) || new Set(ids).size !== ids.length) throw new BadRequestException('Option IDs and text must be unique and nonempty.');
  if (!input.answerKey.length || new Set(input.answerKey).size !== input.answerKey.length || input.answerKey.some((id) => !ids.includes(id))) throw new BadRequestException('Answer key references invalid options.');
  if (input.type === 'multiple_choice' ? input.answerKey.length < 2 : input.answerKey.length !== 1) throw new BadRequestException('Answer count does not match question type.');
  if (input.type === 'true_false' && (input.options.length !== 2 || new Set(ids).size !== 2 || !ids.includes('true') || !ids.includes('false'))) throw new BadRequestException('True/False requires options with IDs true and false.');
  if (publishing && !input.explanation?.trim()) throw new BadRequestException('Explanation is required before publishing.');
}
export type ImportRowResult = { rowNumber: number; status: 'created' | 'failed'; message?: string; versionId?: string; points?: number };

@Injectable()
export class QuestionBankService {
  constructor(private readonly prisma: PrismaService) {}

  private async authorOrg(user: AuthenticatedUser, organizationId: string | null, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<void> {
    if (user.status !== 'active') throw new NotFoundException('Question was not found.');
    if (user.systemPermissions.includes('org.manage')) return;
    if (!organizationId) throw new NotFoundException('Question was not found.');
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM public.memberships m
      JOIN public.role_permissions rp ON rp.role_id=m.role_id
      JOIN public.permissions p ON p.id=rp.permission_id
      WHERE m.user_id=${user.vistaUserId}::uuid AND m.organization_id=${organizationId}::uuid
        AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND p.code='learning.course.author' LIMIT 1`;
    if (!rows.length) throw new NotFoundException('Question was not found.');
  }

  /**
   * An archived course is frozen: questions, versions and quiz assignments of its lessons stay readable (history,
   * results) but can no longer be created, edited, reviewed, published, archived or reconfigured.
   */
  private async assertCourseWritable(courseId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    await assertCourseMaterialWritable(db, courseId, 'Changing Question Bank content');
  }

  private async question(user: AuthenticatedUser, id: string) {
    const q = await this.prisma.learning_questions.findUnique({ where: { id } });
    if (!q) throw new NotFoundException('Question was not found.');
    await this.authorOrg(user, q.organization_id);
    return q;
  }

  private async version(user: AuthenticatedUser, id: string) {
    const v = await this.prisma.learning_question_versions.findUnique({ where: { id }, include: { question: true } });
    if (!v) throw new NotFoundException('Question version was not found.');
    await this.authorOrg(user, v.question.organization_id);
    return v;
  }

  async createQuestion(user: AuthenticatedUser, input: CreateQuestionDto) {
    // Team contract (migration F): the client states the question's scope (absent = global) and it must equal the lesson's course scope;
    // authority is checked against that scope, so a school author can never create a global question or one for another school.
    const organizationId = input.organizationId ?? null;
    await this.authorOrg(user, organizationId);
    const lesson = await this.prisma.learning_lessons.findUnique({ where: { id: input.lessonId }, include: { learning_courses: true } });
    if (!lesson || lesson.course_id !== input.courseId || lesson.learning_courses.organization_id !== organizationId) {
      throw new BadRequestException('Lesson, course and organization must match.');
    }
    if (!input.code.trim()) throw new BadRequestException('Question code is required.');
    await this.assertCourseWritable(input.courseId);
    try {
      return await this.prisma.learning_questions.create({ data: {
        organization_id: organizationId as never, code: input.code.trim(), course_id: input.courseId,
        lesson_id: input.lessonId, domain: input.domain?.trim() || null, created_by: user.vistaUserId,
      } });
    } catch (error) {
      if (this.unique(error)) throw new ConflictException('Question code already exists in this course.');
      throw error;
    }
  }

  /** Learning outcomes of a lesson; school authors manage them for their own school's lessons only. */
  async lessonObjectives(user: AuthenticatedUser, lessonId: string) {
    await this.lessonOrg(user, lessonId);
    return this.prisma.learning_objectives.findMany({ where: { lesson_id: lessonId }, orderBy: { ordinal: 'asc' }, select: { id: true, code: true, description: true, ordinal: true } });
  }

  async createObjective(user: AuthenticatedUser, lessonId: string, description: string) {
    await this.lessonOrg(user, lessonId);
    const text = description.trim();
    if (!text || text.length > 500) throw new BadRequestException('Learning outcome text must be 1–500 characters.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_lessons WHERE id=${lessonId}::uuid FOR UPDATE`;
      const last = await tx.learning_objectives.aggregate({ where: { lesson_id: lessonId }, _max: { ordinal: true } });
      const ordinal = (last._max.ordinal ?? 0) + 1;
      return tx.learning_objectives.create({ data: { lesson_id: lessonId, code: `LO-${ordinal}`, description: text, ordinal }, select: { id: true, code: true, description: true, ordinal: true } });
    });
  }

  /**
   * Creates, reviews and publishes a question for one lesson in a single call. System Administrators can author
   * global lessons; school authors remain scoped to lessons in their own organization. Each step reuses the
   * canonical validators; a failure after the
   * draft exists leaves a draft the author can edit or discard.
   */
  async authorLessonQuestion(user: AuthenticatedUser, lessonId: string, input: { code?: string; content: VersionContentDto; objectiveId?: string; newObjective?: string; publish?: boolean; domain?: string }) {
    const lesson = await this.lessonOrg(user, lessonId);
    let objectiveId = input.objectiveId;
    if (!objectiveId) {
      if (!input.newObjective?.trim()) throw new BadRequestException('Choose or enter a Learning Outcome for this question.');
      objectiveId = (await this.createObjective(user, lessonId, input.newObjective)).id;
    }
    const code = input.code?.trim() || `Q-${Date.now().toString(36).toUpperCase()}`;
    const question = await this.createQuestion(user, { code, courseId: lesson.course_id, lessonId, organizationId: lesson.learning_courses.organization_id ?? undefined, ...(input.domain ? { domain: input.domain } : {}) });
    const version = await this.createVersion(user, question.id, input.content);
    await this.mapObjectives(user, version.id, { objectiveIds: [objectiveId] } as never);
    if (input.publish === false) return { questionId: question.id, versionId: version.id, status: 'draft' };
    await this.submitReview(user, version.id);
    await this.publish(user, version.id);
    return { questionId: question.id, versionId: version.id, status: 'published' };
  }

  /**
   * Parses an uploaded CSV/XLSX and reports per-row validity, duplicates and mapping resolution; writes nothing.
   * Row-level mapping (course / lesson / learning_section / learning_objective columns) must resolve against the selected lesson;
   * a row that names something else is excluded with a reason, never silently re-targeted. `fileSha256` binds a later commit to this file.
   */
  async importPreview(user: AuthenticatedUser, lessonId: string, filename: string, file: Buffer) {
    const lesson = await this.lessonOrg(user, lessonId);
    let rows: ParsedRow[];
    try { rows = parseQuestionRows(readImportTable(filename, file)); } catch (error) {
      if (error instanceof ImportFileError) throw new BadRequestException(error.message);
      throw error;
    }
    const [existing, sections, objectives] = await Promise.all([
      this.prisma.learning_question_versions.findMany({ where: { status: { not: 'archived' }, question: { is: { lesson_id: lessonId } } }, select: { stem: true, question: { select: { code: true } } } }),
      this.prisma.learning_sections.findMany({ where: { lesson_id: lessonId }, select: { title: true } }),
      this.prisma.learning_objectives.findMany({ where: { lesson_id: lessonId }, select: { id: true, code: true } }),
    ]);
    const byStem = new Map(existing.map((v) => [normalizeStem(v.stem), v.question.code]));
    const codes = new Set((await this.prisma.learning_questions.findMany({ where: { course_id: lesson.course_id, code: { in: rows.flatMap((r) => (r.code ? [r.code] : [])) } }, select: { code: true } })).map((q) => q.code));
    const sha = createHash('sha256').update(file).digest('hex');
    const same = (a: string | undefined, b: string) => a !== undefined && a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase();
    const sectionTitles = new Set(sections.map((x) => x.title.normalize('NFKC').trim().toLowerCase()));
    const objectiveByCode = new Map(objectives.map((o) => [o.code.normalize('NFKC').trim().toLowerCase(), o.id]));
    const fileCodes = new Set<string>();
    const items = rows.map((r) => {
      const errors = [...r.errors];
      const m = r.mapping;
      if (m.course && !same(m.course, lesson.learning_courses.title)) errors.push(`course "${m.course}" does not match this course ("${lesson.learning_courses.title}").`);
      if (m.lesson && !same(m.lesson, String(lesson.ordinal)) && !same(m.lesson, lesson.title)) errors.push(`lesson "${m.lesson}" does not match this lesson (#${lesson.ordinal} "${lesson.title}").`);
      if (m.learningSection && !sectionTitles.has(m.learningSection.normalize('NFKC').trim().toLowerCase())) errors.push(`learning_section "${m.learningSection}" does not exist in this lesson.`);
      const objectiveId = m.learningObjective ? objectiveByCode.get(m.learningObjective.normalize('NFKC').trim().toLowerCase()) : undefined;
      if (m.learningObjective && !objectiveId) errors.push(`learning_objective "${m.learningObjective}" is not a Learning Outcome code of this lesson (a default outcome can be chosen at import).`);
      if (m.topic && m.topic.length > 120) errors.push('topic must be at most 120 characters.');
      const existingCode = r.content ? byStem.get(normalizeStem(r.content.stem)) : undefined;
      // The same code carrying the same question already in this lesson means "already imported" (a duplicate to skip), not an error.
      const alreadyImported = !!r.code && existingCode === r.code;
      if (r.code) { if (codes.has(r.code) && !alreadyImported) errors.push('code already exists in this course.'); else if (fileCodes.has(r.code)) errors.push('code is repeated in the file.'); fileCodes.add(r.code); }
      const duplicateOf = r.duplicateOfRow !== undefined ? { row: r.duplicateOfRow } : existingCode !== undefined ? { existingCode } : undefined;
      const status = errors.length ? 'invalid' : duplicateOf ? 'duplicate' : 'valid';
      return { rowNumber: r.rowNumber, status, errors, duplicateOf, points: r.points, pointsSource: r.pointsSource, stem: r.content?.stem, type: r.content?.type, difficulty: r.content?.difficulty, topic: m.topic, learningSection: m.learningSection, learningObjectiveCode: m.learningObjective, objectiveResolved: m.learningObjective ? Boolean(objectiveId) : undefined };
    });
    const count = (st: string) => items.filter((i) => i.status === st).length;
    return { fileSha256: sha, total: items.length, valid: count('valid'), invalid: count('invalid'), duplicates: count('duplicate'), items };
  }

  /**
   * Imports valid, non-duplicate rows atomically (DRAFT unless publish is requested). The commit is bound to the previewed file by
   * `expectedSha256`, re-validates it at commit time, and is idempotent: auto-generated codes derive from the file hash and row, so repeating
   * the same file reports its rows as duplicates. Any persistence failure rolls back every importable row and any new Learning Outcome.
   */
  async importCommit(user: AuthenticatedUser, lessonId: string, filename: string, file: Buffer, opts: { objectiveId?: string; newObjective?: string; publish: boolean; expectedSha256?: string; confirm?: boolean }) {
    await this.lessonOrg(user, lessonId); // authorization first: an unauthorized caller must be refused before any request validation is revealed
    if (!opts.confirm) throw new BadRequestException('Import must be explicitly confirmed.');
    const preview = await this.importPreview(user, lessonId, filename, file);
    if (!opts.expectedSha256 || opts.expectedSha256.toLowerCase() !== preview.fileSha256) throw new ConflictException('The uploaded file differs from the file that was previewed. Preview it again before importing.');
    const importable = preview.items.filter((i) => i.status === 'valid');
    if (!importable.length) return { ...preview, created: 0, failed: 0, results: [] as ImportRowResult[] };
    const parsed = new Map(parseQuestionRows(readImportTable(filename, file)).map((r) => [r.rowNumber, r]));
    let defaultObjectiveId = opts.objectiveId;
    const needsDefault = importable.some((i) => !parsed.get(i.rowNumber)!.mapping.learningObjective);
    if (needsDefault) {
      if (!defaultObjectiveId) {
        if (!opts.newObjective?.trim()) throw new BadRequestException('Choose or enter a Learning Outcome for the imported questions.');
        if (opts.newObjective.trim().length > 500) throw new BadRequestException('Learning outcome text must be 1–500 characters.');
      } else if (!(await this.prisma.learning_objectives.count({ where: { id: defaultObjectiveId, lesson_id: lessonId } }))) throw new BadRequestException('Learning Outcome must belong to the lesson.');
    }
    const batch = preview.fileSha256.slice(0, 8).toUpperCase();
    try {
      const results = await this.prisma.$transaction(async (tx) => {
        // Serialize outcome numbering and keep the optional new outcome in the same unit of work as every imported question.
        await tx.$queryRaw`SELECT id FROM public.learning_lessons WHERE id=${lessonId}::uuid FOR UPDATE`;
        const lesson = await tx.learning_lessons.findUnique({ where: { id: lessonId }, include: { learning_courses: true } });
        if (!lesson) throw new NotFoundException('Lesson was not found.');
        await this.authorOrg(user, lesson.learning_courses.organization_id, tx);
        await this.assertCourseWritable(lesson.course_id, tx);
        const rowObjectives = new Map((await tx.learning_objectives.findMany({ where: { lesson_id: lessonId }, select: { id: true, code: true } })).map((o) => [o.code.normalize('NFKC').trim().toLowerCase(), o.id]));
        let transactionDefaultObjectiveId = defaultObjectiveId;
        if (needsDefault && !transactionDefaultObjectiveId) {
          const text = opts.newObjective!.trim();
          if (!text || text.length > 500) throw new BadRequestException('Learning outcome text must be 1–500 characters.');
          const last = await tx.learning_objectives.aggregate({ where: { lesson_id: lessonId }, _max: { ordinal: true } });
          const ordinal = (last._max.ordinal ?? 0) + 1;
          transactionDefaultObjectiveId = (await tx.learning_objectives.create({ data: { lesson_id: lessonId, code: `LO-${ordinal}`, description: text, ordinal }, select: { id: true } })).id;
        }
        if (needsDefault && !(await tx.learning_objectives.count({ where: { id: transactionDefaultObjectiveId, lesson_id: lessonId } }))) throw new BadRequestException('Learning Outcome must belong to the lesson.');
        const transactionResults: ImportRowResult[] = [];
        for (const item of importable) {
          const row = parsed.get(item.rowNumber)!;
          const objectiveId = row.mapping.learningObjective ? rowObjectives.get(row.mapping.learningObjective.normalize('NFKC').trim().toLowerCase()) : transactionDefaultObjectiveId;
          if (!objectiveId) throw new BadRequestException(`Learning Outcome for row ${item.rowNumber} does not belong to this lesson.`);
          const audit = `import:${batch}:row${item.rowNumber}`;
          const content = { ...(row.content as VersionContentDto), sourceReference: [row.content?.sourceReference, audit].filter(Boolean).join(' | ').slice(0, 500) };
          const out = await this.authorLessonQuestionInTransaction(tx, user, lesson, { code: row.code ?? `IMP-${batch}-${item.rowNumber}`, content, objectiveId, publish: opts.publish, domain: row.mapping.topic });
          transactionResults.push({ rowNumber: item.rowNumber, status: 'created', versionId: out.versionId, points: row.points });
        }
        return transactionResults;
      }, { timeout: 30_000 });
      return { ...preview, created: results.length, failed: 0, results };
    } catch (error) {
      // No row has committed when any persistence step fails. Preserve the row report shape and mark the entire batch failed.
      const message = error instanceof Error ? error.message : 'Import transaction failed.';
      const results: ImportRowResult[] = importable.map((item) => ({ rowNumber: item.rowNumber, status: 'failed', message, points: item.points }));
      return { ...preview, created: 0, failed: results.length, results };
    }
  }

  private async authorLessonQuestionInTransaction(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    lesson: { id: string; course_id: string; learning_courses: { organization_id: string | null } },
    input: { code?: string; content: VersionContentDto; objectiveId: string; publish: boolean; domain?: string },
  ) {
    await this.assertCourseWritable(lesson.course_id, tx);
    this.validateContent(input.content, input.publish);
    try {
      const question = await tx.learning_questions.create({ data: {
        organization_id: lesson.learning_courses.organization_id as never,
        code: input.code?.trim() || `Q-${Date.now().toString(36).toUpperCase()}`,
        course_id: lesson.course_id,
        lesson_id: lesson.id,
        domain: input.domain?.trim() || null,
        created_by: user.vistaUserId,
      } });
      const version = await tx.learning_question_versions.create({ data: {
        question_id: question.id,
        version_number: 1,
        type: input.content.type,
        difficulty: input.content.difficulty,
        cognitive_level: input.content.cognitiveLevel,
        stem: input.content.stem.trim(),
        options: input.content.options as unknown as Prisma.InputJsonValue,
        answer_key: input.content.answerKey,
        explanation: input.content.explanation?.trim() || null,
        source_reference: input.content.sourceReference?.trim() || null,
        authored_by: user.vistaUserId,
      } });
      await tx.learning_question_version_objectives.createMany({ data: [{ question_version_id: version.id, objective_id: input.objectiveId }] });
      if (input.publish) {
        await tx.learning_question_versions.update({ where: { id: version.id }, data: { status: 'in_review', updated_at: new Date() } });
        const objectiveCount = await tx.learning_question_version_objectives.count({ where: { question_version_id: version.id } });
        if (!objectiveCount) throw new BadRequestException('At least one Learning Outcome is required before publishing.');
        await tx.learning_question_versions.update({ where: { id: version.id }, data: { status: 'published', reviewed_by: user.vistaUserId, published_by: user.vistaUserId, updated_at: new Date() } });
      }
      return { questionId: question.id, versionId: version.id, status: input.publish ? 'published' : 'draft' };
    } catch (error) {
      if (this.unique(error)) throw new ConflictException('Question code already exists in this course.');
      throw error;
    }
  }

  /** Versions of a lesson that learners cannot see yet (draft or in review), for an author to check and publish. Includes the answer key. */
  async unpublishedForLesson(user: AuthenticatedUser, lessonId: string) {
    await this.lessonOrg(user, lessonId);
    const versions = await this.prisma.learning_question_versions.findMany({
      where: { status: { in: ['draft', 'in_review'] }, question: { is: { lesson_id: lessonId } } },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }], take: 200,
      include: { question: true, objectives: { include: { objective: true } } },
    });
    return versions.map((v) => ({
      versionId: v.id, questionId: v.question_id, code: v.question.code, type: v.type, status: v.status, stem: v.stem,
      options: v.options, answerKey: v.answer_key, explanation: v.explanation, objectiveCodes: v.objectives.map((m) => m.objective.code),
    }));
  }

  private async lessonOrg(user: AuthenticatedUser, lessonId: string) {
    const lesson = await this.prisma.learning_lessons.findUnique({ where: { id: lessonId }, include: { learning_courses: true } });
    if (!lesson) throw new NotFoundException('Lesson was not found.');
    await this.authorOrg(user, lesson.learning_courses.organization_id);
    return lesson;
  }

  async list(user: AuthenticatedUser, query: QuestionSearchDto) {
    await this.authorOrg(user, query.organizationId);
    const where: Prisma.learning_questionsWhereInput = {
      organization_id: query.organizationId,
      ...(query.courseId ? { course_id: query.courseId } : {}),
      ...(query.lessonId ? { lesson_id: query.lessonId } : {}),
      ...(query.search ? { OR: [{ code: { contains: query.search, mode: 'insensitive' } }, { domain: { contains: query.search, mode: 'insensitive' } }] } : {}),
      ...(query.status ? { versions: { some: { status: query.status } } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.learning_questions.findMany({ where, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.learning_questions.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async quizAuthoringQuestions(user: AuthenticatedUser, lessonId: string, search: string | undefined, type: string | undefined, page: number, pageSize: number) {
    const lessons = await this.prisma.$queryRaw<Array<{ course_id: string; organization_id: string }>>`
      SELECT l.course_id,c.organization_id FROM public.learning_lessons l
      JOIN public.learning_courses c ON c.id=l.course_id WHERE l.id=${lessonId}::uuid`;
    if (!lessons[0]) throw new NotFoundException('Lesson was not found.');
    await this.authorOrg(user, lessons[0].organization_id);
    const query = (search ?? '').trim();
    const where: Prisma.learning_questionsWhereInput = {
      lesson_id: lessonId, course_id: lessons[0].course_id, organization_id: lessons[0].organization_id,
      versions: { some: { status: 'published', ...(type ? { type } : {}), ...(query ? { OR: [{ stem: { contains: query, mode: 'insensitive' } }, { question: { code: { contains: query, mode: 'insensitive' } } }] } : {}) } },
    };
    const [items, total] = await this.prisma.$transaction([
        this.prisma.learning_question_versions.findMany({
        where: { status: 'published', question: { is: where }, objectives: { some: {} } }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize, take: pageSize, include: { question: true, objectives: { include: { objective: true } } },
      }),
      this.prisma.learning_question_versions.count({ where: { status: 'published', question: { is: where }, objectives: { some: {} } } }),
    ]);
    return { items: items.map((v) => ({ id: v.id, questionId: v.question_id, code: v.question.code, type: v.type, stem: v.stem, options: v.options, versionNumber: v.version_number, objectives: v.objectives.map((m) => ({ id: m.objective.id, code: m.objective.code, description: m.objective.description })) })), total, page, pageSize };
  }

  async quizAuthoringAssignment(user: AuthenticatedUser, lessonId: string, includeAnswerKey = false) {
    const lessons = await this.prisma.$queryRaw<Array<{ course_id: string; organization_id: string }>>`
      SELECT l.course_id,c.organization_id FROM public.learning_lessons l JOIN public.learning_courses c ON c.id=l.course_id
      WHERE l.id=${lessonId}::uuid`;
    if (!lessons[0]) throw new NotFoundException('Lesson was not found.');
    await this.authorOrg(user, lessons[0].organization_id);
    const assignments = await this.prisma.learning_assignments.findMany({ where: { lesson_id: lessonId, challenge_id: null, constraints: { path: ['kind'], equals: 'knowledge_check' } }, orderBy: { created_at: 'asc' }, take: 2 });
    if (assignments.length > 1) throw new ConflictException('This lesson has multiple Question Bank quiz assignments and needs manual reconciliation.');
    const assignment = assignments[0];
    if (!assignment) return null;
    const questionRows = await this.prisma.learning_assignment_question_versions.findMany({ where: { assignment_id: assignment.id }, orderBy: { ordinal: 'asc' }, include: { version: true, question: true } });
    return { id: assignment.id, title: assignment.title, instructions: assignment.instructions, constraints: assignment.constraints, questions: questionRows.map((item) => ({ versionId: item.question_version_id, questionId: item.question_id, ordinal: item.ordinal, points: item.points, type: item.version.type, stem: item.version.stem, options: item.version.options, code: item.question.code, ...(includeAnswerKey ? { answerKey: item.version.answer_key, explanation: item.version.explanation } : {}) })) };
  }

  async createQuizAssignment(user: AuthenticatedUser, lessonId: string, title: string, instructions: string, passPercent: number) {
    const lessons = await this.prisma.$queryRaw<Array<{ organization_id: string; legacy: boolean; course_id: string }>>`
      SELECT c.organization_id,c.id AS course_id,EXISTS (SELECT 1 FROM public.learning_lessons first WHERE first.course_id=c.id AND first.ordinal=1 AND first.content->'courseOverview'->>'label'='Course 1') AS legacy
      FROM public.learning_lessons l JOIN public.learning_courses c ON c.id=l.course_id WHERE l.id=${lessonId}::uuid`;
    if (!lessons[0]) throw new NotFoundException('Lesson was not found.');
    await this.authorOrg(user, lessons[0].organization_id);
    if (lessons[0].legacy) throw new ConflictException('Course 1 uses the legacy quiz.');
    if (!title.trim() || title.length > 200 || !Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) throw new BadRequestException('Quiz title or passing score is invalid.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_lessons WHERE id=${lessonId}::uuid FOR UPDATE`;
      await this.assertCourseWritable(lessons[0].course_id, tx);
      const existing = await tx.learning_assignments.findMany({ where: { lesson_id: lessonId, challenge_id: null, constraints: { path: ['kind'], equals: 'knowledge_check' } }, take: 1 });
      if (existing.length) throw new ConflictException('This lesson already has a Question Bank quiz assignment.');
      return tx.learning_assignments.create({ data: { lesson_id: lessonId, title: title.trim(), instructions: instructions.trim(), constraints: { kind: 'knowledge_check', passPercent } } });
    });
  }

  async updateQuizAssignment(user: AuthenticatedUser, lessonId: string, assignmentId: string, title: string, instructions: string, passPercent: number) {
    const assignment = await this.prisma.learning_assignments.findUnique({ where: { id: assignmentId }, include: { learning_lessons: { include: { learning_courses: true } } } });
    if (!assignment || assignment.lesson_id !== lessonId || assignment.challenge_id || (assignment.constraints as { kind?: string })?.kind !== 'knowledge_check') throw new NotFoundException('Quiz assignment was not found.');
    await this.authorOrg(user, assignment.learning_lessons.learning_courses.organization_id!);
    if (!title.trim() || title.length > 200 || !Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) throw new BadRequestException('Quiz title or passing score is invalid.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_assignments WHERE id=${assignmentId}::uuid FOR UPDATE`;
      await this.assertMutableAssignment(assignmentId, tx);
      // Settings this form does not edit (the course's default attempt limit) survive the save.
      const kept = (assignment.constraints ?? {}) as Prisma.JsonObject;
      return tx.learning_assignments.update({ where: { id: assignmentId }, data: { title: title.trim(), instructions: instructions.trim(), constraints: { ...kept, kind: 'knowledge_check', passPercent } } });
    });
  }

  async get(user: AuthenticatedUser, id: string) {
    return this.question(user, id);
  }

  async history(user: AuthenticatedUser, questionId: string) {
    await this.question(user, questionId);
    return this.prisma.learning_question_versions.findMany({ where: { question_id: questionId }, orderBy: { version_number: 'asc' }, include: { objectives: true } });
  }

  async createVersion(user: AuthenticatedUser, questionId: string, input: VersionContentDto) {
    const question = await this.question(user, questionId);
    await this.assertCourseWritable(question.course_id);
    this.validateContent(input);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_questions WHERE id=${questionId}::uuid FOR UPDATE`;
      const latest = await tx.learning_question_versions.findFirst({ where: { question_id: questionId }, orderBy: { version_number: 'desc' }, select: { version_number: true } });
      return tx.learning_question_versions.create({ data: {
        question_id: questionId, version_number: (latest?.version_number ?? 0) + 1,
        type: input.type, difficulty: input.difficulty, cognitive_level: input.cognitiveLevel,
        stem: input.stem.trim(), options: input.options as unknown as Prisma.InputJsonValue,
        answer_key: input.answerKey, explanation: input.explanation?.trim() || null,
        source_reference: input.sourceReference?.trim() || null, authored_by: user.vistaUserId,
      } });
    });
  }

  async updateDraft(user: AuthenticatedUser, versionId: string, input: UpdateVersionDto) {
    const current = await this.version(user, versionId);
    await this.assertCourseWritable(current.question.course_id);
    if (current.status !== 'draft') throw new ConflictException('Only draft versions may be edited.');
    const merged: Content = {
      type: input.type ?? current.type, difficulty: input.difficulty ?? current.difficulty,
      cognitiveLevel: input.cognitiveLevel ?? current.cognitive_level, stem: input.stem ?? current.stem,
      options: input.options ?? current.options as unknown as Content['options'],
      answerKey: input.answerKey ?? current.answer_key as unknown as string[],
      explanation: input.explanation ?? current.explanation ?? undefined,
      sourceReference: input.sourceReference ?? current.source_reference ?? undefined,
    };
    this.validateContent(merged);
    const changed = await this.prisma.learning_question_versions.updateMany({ where: { id: versionId, status: 'draft' }, data: {
      type: merged.type, difficulty: merged.difficulty, cognitive_level: merged.cognitiveLevel,
      stem: merged.stem.trim(), options: merged.options as unknown as Prisma.InputJsonValue,
      answer_key: merged.answerKey, explanation: merged.explanation?.trim() || null,
      source_reference: merged.sourceReference?.trim() || null, updated_at: new Date(),
    } });
    if (!changed.count) throw new ConflictException('Version state changed.');
    return this.prisma.learning_question_versions.findUniqueOrThrow({ where: { id: versionId } });
  }

  async mapObjectives(user: AuthenticatedUser, versionId: string, input: ObjectiveMappingDto) {
    const v = await this.version(user, versionId);
    await this.assertCourseWritable(v.question.course_id);
    if (v.status !== 'draft') throw new ConflictException('Only draft objectives may be edited.');
    const found = await this.prisma.learning_objectives.findMany({ where: { id: { in: input.objectiveIds }, lesson_id: v.question.lesson_id }, select: { id: true } });
    if (found.length !== input.objectiveIds.length) throw new BadRequestException('Learning Outcomes must belong to the question lesson.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_question_versions WHERE id=${versionId}::uuid FOR UPDATE`;
      const state = await tx.learning_question_versions.findUniqueOrThrow({ where: { id: versionId }, select: { status: true } });
      if (state.status !== 'draft') throw new ConflictException('Version state changed.');
      await tx.learning_question_version_objectives.deleteMany({ where: { question_version_id: versionId } });
      await tx.learning_question_version_objectives.createMany({ data: input.objectiveIds.map((objective_id) => ({ question_version_id: versionId, objective_id })) });
      return tx.learning_question_version_objectives.findMany({ where: { question_version_id: versionId } });
    });
  }

  async submitReview(user: AuthenticatedUser, versionId: string) {
    const v = await this.version(user, versionId);
    await this.assertCourseWritable(v.question.course_id);
    if (v.status !== 'draft') throw new ConflictException('Only a draft may enter review.');
    const changed = await this.prisma.learning_question_versions.updateMany({ where: { id: versionId, status: 'draft' }, data: { status: 'in_review', updated_at: new Date() } });
    if (!changed.count) throw new ConflictException('Version state changed.');
    return { id: versionId, status: 'in_review' };
  }

  async publish(user: AuthenticatedUser, versionId: string) {
    const v = await this.version(user, versionId);
    await this.assertCourseWritable(v.question.course_id);
    if (v.status !== 'in_review') throw new ConflictException('Only an in-review version may be published.');
    this.validateContent(this.toContent(v), true);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_question_versions WHERE id=${versionId}::uuid FOR UPDATE`;
      const state = await tx.learning_question_versions.findUniqueOrThrow({ where: { id: versionId }, select: { status: true } });
      if (state.status !== 'in_review') throw new ConflictException('Version state changed.');
      const count = await tx.learning_question_version_objectives.count({ where: { question_version_id: versionId } });
      if (!count) throw new BadRequestException('At least one Learning Outcome is required before publishing.');
      return tx.learning_question_versions.update({ where: { id: versionId }, data: {
        status: 'published', reviewed_by: user.vistaUserId, published_by: user.vistaUserId, updated_at: new Date(),
      } });
    });
  }

  async archive(user: AuthenticatedUser, versionId: string) {
    const v = await this.version(user, versionId);
    await this.assertCourseWritable(v.question.course_id);
    if (v.status !== 'published') throw new ConflictException('Only a published version may be archived.');
    const changed = await this.prisma.learning_question_versions.updateMany({ where: { id: versionId, status: 'published' }, data: { status: 'archived', updated_at: new Date() } });
    if (!changed.count) throw new ConflictException('Version state changed.');
    return { id: versionId, status: 'archived' };
  }

  private async assignment(user: AuthenticatedUser, id: string) {
    const a = await this.prisma.learning_assignments.findUnique({ where: { id }, include: { learning_lessons: { include: { learning_courses: true } } } });
    if (!a) throw new NotFoundException('Assignment was not found.');
    await this.authorOrg(user, a.learning_lessons.learning_courses.organization_id);
    const first = await this.prisma.learning_lessons.findFirst({ where: { course_id: a.learning_lessons.course_id, ordinal: 1 }, select: { content: true } });
    if ((first?.content as Record<string, any> | undefined)?.courseOverview?.label === 'Course 1') throw new ConflictException('Course 1 uses the existing quiz.');
    return a;
  }

  private async assertMutableAssignment(id: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const owner = await db.$queryRaw<Array<{ course_id: string }>>`
      SELECT l.course_id FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE a.id=${id}::uuid`;
    if (owner[0]) await this.assertCourseWritable(owner[0].course_id, db);
    const publishedCanonicalQuiz = await db.$queryRaw<Array<{ id: string }>>`
      SELECT act.id FROM public.learning_activities act
      WHERE act.type='knowledge_check' AND act.status='published' AND act.content_ref->>'kind'='assignment'
        AND act.content_ref->>'id'=${id} LIMIT 1`;
    if (publishedCanonicalQuiz.length) throw new ConflictException('Unpublish the canonical quiz before changing its Question Bank configuration.');
    const delivered = await db.learning_classroom_assignments.findFirst({ where: { assignment_id: id, OR: [{ status: { not: 'draft' } }, { learning_assignment_attempts: { some: {} } }] }, select: { id: true } });
    if (delivered) throw new ConflictException('Delivered assignment questions are pinned.');
  }

  async assignmentQuestions(user: AuthenticatedUser, assignmentId: string) {
    const a = await this.assignment(user, assignmentId);
    const [items, objectives] = await Promise.all([
      this.prisma.learning_assignment_question_versions.findMany({ where: { assignment_id: assignmentId }, orderBy: { ordinal: 'asc' }, include: { version: { include: { objectives: true } } } }),
      this.prisma.learning_objectives.findMany({ where: { lesson_id: a.lesson_id }, select: { id: true } }),
    ]);
    const covered = new Set(items.flatMap((item) => item.version.objectives.map((mapping) => mapping.objective_id)));
    return { items, coveredObjectiveIds: objectives.filter((objective) => covered.has(objective.id)).map((objective) => objective.id), missingObjectiveIds: objectives.filter((objective) => !covered.has(objective.id)).map((objective) => objective.id) };
  }

  async addToAssignment(user: AuthenticatedUser, assignmentId: string, input: AddAssignmentQuestionDto) {
    const a = await this.assignment(user, assignmentId);
    await this.assertMutableAssignment(assignmentId);
    const v = await this.version(user, input.questionVersionId);
    if (v.question.lesson_id !== a.lesson_id || v.status !== 'published') throw new BadRequestException('Assignment requires a published question from its lesson.');
    const mapped = await this.prisma.learning_question_version_objectives.count({ where: { question_version_id: v.id } });
    if (!mapped) throw new BadRequestException('Question must cover a Learning Outcome.');
    try {
      return await this.prisma.learning_assignment_question_versions.create({ data: { assignment_id: assignmentId, question_id: v.question_id, question_version_id: v.id, ordinal: input.ordinal, points: input.points ?? DEFAULT_POINTS_BY_DIFFICULTY[v.difficulty] ?? 1 } });
    } catch (error) {
      if (this.unique(error)) throw new ConflictException('Question or ordinal already exists in this assignment.');
      throw error;
    }
  }

  async removeFromAssignment(user: AuthenticatedUser, assignmentId: string, versionId: string) {
    await this.assignment(user, assignmentId);
    await this.assertMutableAssignment(assignmentId);
    const removed = await this.prisma.learning_assignment_question_versions.deleteMany({ where: { assignment_id: assignmentId, question_version_id: versionId } });
    if (!removed.count) throw new NotFoundException('Assignment question was not found.');
    return { removed: true };
  }

  async reorderAssignment(user: AuthenticatedUser, assignmentId: string, input: ReorderAssignmentQuestionsDto) {
    await this.assignment(user, assignmentId);
    await this.assertMutableAssignment(assignmentId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.learning_assignments WHERE id=${assignmentId}::uuid FOR UPDATE`;
      const rows = await tx.learning_assignment_question_versions.findMany({ where: { assignment_id: assignmentId }, select: { question_version_id: true } });
      if (rows.length !== input.orderedVersionIds.length || rows.some((r) => !input.orderedVersionIds.includes(r.question_version_id))) throw new BadRequestException('Order must contain every assigned question exactly once.');
      await tx.$executeRaw`SET CONSTRAINTS learning_assignment_question_versions_assignment_id_ordinal_key DEFERRED`;
      for (let i = 0; i < input.orderedVersionIds.length; i++) {
        await tx.learning_assignment_question_versions.update({ where: { assignment_id_question_version_id: { assignment_id: assignmentId, question_version_id: input.orderedVersionIds[i] } }, data: { ordinal: i + 1 } });
      }
      return tx.learning_assignment_question_versions.findMany({ where: { assignment_id: assignmentId }, orderBy: { ordinal: 'asc' } });
    });
  }

  private toContent(v: learning_question_versions): Content {
    return { type: v.type, difficulty: v.difficulty, cognitiveLevel: v.cognitive_level, stem: v.stem,
      options: v.options as unknown as Content['options'], answerKey: v.answer_key as unknown as string[],
      explanation: v.explanation ?? undefined, sourceReference: v.source_reference ?? undefined };
  }

  private validateContent(input: Content, publishing = false) { validateQuestionContent(input, publishing); }

  private unique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'; }
}
