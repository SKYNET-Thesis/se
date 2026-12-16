import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { analyzeCoursePackage, type ImportAnalysis, type ImportPlan, type ImportWarning } from './course-import';
import { buildCoursePackage, canonicalJson } from './course-package';
import { CourseExportService } from './course-export.service';
import { validContentRef } from './curriculum.service';
import { LearningScopeService } from './learning-scope.service';
import { challengeRulesCompile, type PlanChallenge } from './course-challenge';
import { convertCourseWorkbook, type WorkbookConversion } from './course-xlsx';
import { buildCourseTemplate } from './course-template';

export interface ImportDuplicate { courseId: string; title: string; status: string; sameContent: boolean }
export interface ImportPreview { valid: boolean; problems: string[]; warnings: ImportWarning[]; summary: ImportAnalysis['summary']; duplicates: ImportDuplicate[]; contentSha256: string | null }
export interface ImportResult { courseId: string; title: string; status: 'draft'; summary: NonNullable<ImportAnalysis['summary']>; warnings: ImportWarning[] }

/**
 * Course Import (PR-W8): rebuilds a "vista-course-package" as a NEW DRAFT course, in ONE database transaction.
 *
 * Ownership and tenant come from the caller, never from the file: the target school is one the caller may author for (learning.course.author), or global for a System Administrator.
 * Every id is created by the database; the package only supplies local keys, mapped to the new ids here. Preview and import both run `analyzeCoursePackage` on the bytes they receive,
 * so nothing the browser checked is trusted. The authoring services open transactions of their own (nested transactions do not exist on a transaction client), so the rows are written
 * directly here, in the order the database's own triggers require, and the triggers stay in force: a package the database would refuse fails and rolls everything back.
 * Duplicates: no schema is added, so "already imported" means a course of the same school and same title whose export has the same contentSha256, found under a per-package advisory lock.
 */
@Injectable()
export class CourseImportService {
  private readonly logger = new Logger(CourseImportService.name);
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService, private readonly exporter: CourseExportService) {}

  /** The school the course will belong to. Only schools the caller may author for are possible; the file's own organisation is never read. */
  resolveTarget(user: AuthenticatedUser, requested?: string): string | null {
    const allowed = this.scope.authoringOrganizationIds(user);
    const denied = () => new ForbiddenException('You do not have permission to import courses here.');
    if (requested !== undefined) { if (!allowed.includes(requested)) throw denied(); return requested; }
    if (allowed.length === 1) return allowed[0]!;
    if (allowed.length > 1) throw new BadRequestException({ code: 'ORGANIZATION_REQUIRED', message: 'organizationId is required because you can author for more than one school.' });
    if (this.scope.isSystemAdministrator(user) && user.status === 'active') return null;
    throw denied();
  }

  /** Who may use the template tools: anyone who may import (a school author or a System Administrator). Nothing is read from the file about who they are. */
  assertMayImport(user: AuthenticatedUser): void {
    if (user.status === 'active' && (this.scope.authoringOrganizationIds(user).length > 0 || this.scope.isSystemAdministrator(user))) return;
    throw new ForbiddenException('You do not have permission to import courses here.');
  }

  templateFile(user: AuthenticatedUser): Buffer { this.assertMayImport(user); return buildCourseTemplate(); }

  /**
   * Course Template (.xlsx) → a sealed `vista-course-package`, with problems located as Sheet!Cell. Writes nothing. The caller is authorised BEFORE the file is read,
   * and the package still goes through `preview` and `importCourse` (this method grants nothing): the browser may not skip a check by calling only this.
   */
  convertWorkbook(user: AuthenticatedUser, file: Buffer, organizationId?: string): WorkbookConversion {
    this.resolveTarget(user, organizationId);
    try { return convertCourseWorkbook(file); } catch (error) {
      this.logger.error(`Course template conversion failed unexpectedly (${error instanceof Error ? error.name : 'unknown'}); the file content is not logged.`);
      throw new UnprocessableEntityException({ code: 'COURSE_TEMPLATE_FAILED', message: 'The workbook could not be processed. Download the template again and copy your content into it.' });
    }
  }

  async preview(user: AuthenticatedUser, input: { package: unknown; organizationId?: string }): Promise<ImportPreview> {
    const target = this.resolveTarget(user, input.organizationId);
    const analysis = analyzeCoursePackage(input.package);
    if (!analysis.ok || !analysis.plan) return { valid: false, problems: analysis.problems.slice(0, 50), warnings: analysis.warnings, summary: null, duplicates: [], contentSha256: null };
    const lookups = await this.lookups(this.prisma, analysis.plan);
    const duplicates = await this.duplicates(this.prisma, target, analysis.plan);
    const warnings = [...analysis.warnings, ...lookups.warnings];
    if (duplicates.some((d) => d.sameContent)) warnings.push({ code: 'DUPLICATE_CONTENT', path: 'course', message: 'A course with the same title and identical content already exists. Importing again creates another copy.' });
    else if (duplicates.length) warnings.push({ code: 'SAME_TITLE', path: 'course.title', message: 'A course with this title already exists. The import creates a separate new draft.' });
    return { valid: true, problems: [], warnings, summary: { ...analysis.summary!, warnings: warnings.length }, duplicates, contentSha256: analysis.plan.sha256 };
  }

  async importCourse(user: AuthenticatedUser, input: { package: unknown; organizationId?: string; expectedSha256: string; title?: string; allowDuplicate?: boolean }): Promise<ImportResult> {
    const target = this.resolveTarget(user, input.organizationId);
    const analysis = analyzeCoursePackage(input.package);
    if (!analysis.ok || !analysis.plan) throw new UnprocessableEntityException({ code: 'COURSE_IMPORT_INVALID', message: 'The package cannot be imported.', problems: analysis.problems.slice(0, 50) });
    const plan: ImportPlan = { ...analysis.plan, course: { ...analysis.plan.course, title: input.title?.trim() || analysis.plan.course.title } };
    if (!plan.course.title || plan.course.title.length > 200) throw new BadRequestException('Course title must be 1–200 characters.');
    if (input.expectedSha256 !== plan.sha256) throw new ConflictException({ code: 'PACKAGE_CHANGED', message: 'The package is not the one that was previewed. Preview it again.' });

    try {
      return await this.prisma.$transaction(async (tx) => {
        // One import of one package into one school at a time: a double click or a retry waits here and then sees the first course.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`course-import:${target ?? 'global'}:${plan.sha256}`}, 0))`;
        if (!input.allowDuplicate) {
          const same = (await this.duplicates(tx as unknown as PrismaService, target, plan)).filter((d) => d.sameContent);
          if (same.length) throw new ConflictException({ code: 'DUPLICATE_CONTENT', message: 'This package was already imported as a course of this school. Confirm to import another copy.', existing: same });
        }
        const lookups = await this.lookups(tx as unknown as PrismaService, plan);
        const warnings = [...analysis.warnings, ...lookups.warnings];
        const courseId = await this.write(tx, user, target, plan, lookups, warnings);
        const summary = { ...analysis.summary!, title: plan.course.title };
        return { courseId, title: plan.course.title, status: 'draft' as const, summary: { ...summary, warnings: warnings.length }, warnings };
      }, { maxWait: 10_000, timeout: 120_000 });
    } catch (error) {
      if ((error as { getStatus?: () => number }).getStatus) throw error; // already a deliberate HTTP error
      // The database's own text (constraint, table and column names, even values) is never sent to the client: only a fixed public category and message.
      const info = error as { code?: string; meta?: { code?: string } };
      const sqlState = info.meta?.code ?? '';
      // A trigger's RAISE reaches Prisma as PrismaClientUnknownRequestError (no code): the database refused a row.
      const reason = (error as Error)?.name === 'PrismaClientUnknownRequestError' || /^(23|P0001|22)/.test(sqlState) || ['P2002', 'P2003', 'P2004', 'P2011', 'P2012', 'P2014', 'P2025'].includes(info.code ?? '') ? 'DATABASE_RULE'
        : info.code === 'P2028' ? 'IMPORT_TIMEOUT' : ['P2034', '40001', '40P01'].includes(info.code ?? '') || ['40001', '40P01'].includes(sqlState) ? 'IMPORT_CONFLICT' : 'DATABASE_ERROR';
      this.logger.warn(`course import rolled back: ${info.code ?? (error as Error).name} ${sqlState}`.trim()); // never the package, never answer keys, never the database message
      throw new UnprocessableEntityException({ code: 'COURSE_IMPORT_FAILED', message: 'The package could not be rebuilt, so nothing was imported.', reason });
    }
  }

  private async lookups(db: PrismaService, plan: ImportPlan) {
    const warnings: ImportWarning[] = [];
    let levelId: string | null = null;
    if (plan.course.levelCode) {
      const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.learning_levels WHERE code=${plan.course.levelCode}`;
      levelId = rows[0]?.id ?? null;
      if (!levelId) warnings.push({ code: 'LEVEL_UNKNOWN', path: 'course.level', message: `The level "${plan.course.levelCode}" does not exist here; the course has no level.` });
    }
    const codes = [...new Set(plan.modules.flatMap((m) => m.objectives.flatMap((o) => o.competencies.map((c) => c.code))))];
    const found = codes.length ? await db.$queryRaw<Array<{ id: string; code: string }>>`SELECT id,code FROM public.learning_competencies WHERE code = ANY(${codes}::text[])` : [];
    const competencyIds = new Map(found.map((c) => [c.code, c.id]));
    for (const code of codes) if (!competencyIds.has(code)) warnings.push({ code: 'COMPETENCY_UNKNOWN', path: 'competencies', message: `The competency "${code}" does not exist here; it was not linked. Competencies are shared and are never created by an import.` });
    return { levelId, competencyIds, warnings };
  }

  /** Courses of the target school with the same title; `sameContent` when their own export has the package's checksum. Scoped to the school, so nothing of another tenant is ever read. */
  private async duplicates(db: PrismaService, target: string | null, plan: ImportPlan): Promise<ImportDuplicate[]> {
    const rows = await db.$queryRaw<Array<{ id: string; title: string; status: string }>>`
      SELECT id,title,status FROM public.learning_courses WHERE organization_id IS NOT DISTINCT FROM ${target}::uuid AND lower(btrim(title))=lower(btrim(${plan.course.title})) ORDER BY created_at DESC LIMIT 10`;
    const out: ImportDuplicate[] = [];
    // "Same content" = the existing course's export has the package's checksum, OR it would be rebuilt from exactly the same import plan. The second test matters for packages
    // that carry something no course can hold (a record-only resource list from the Course Template, image references, an unknown competency): the course that was imported from
    // them can never export back to the same checksum, yet importing the same file again is still a duplicate.
    const fingerprint = (p: ImportPlan) => canonicalJson({ course: p.course, modules: p.modules, questions: p.questions, challenges: p.challenges });
    const wanted = fingerprint(plan);
    for (const row of rows) {
      const exported = buildCoursePackage(await this.exporter.readRows(db, row.id));
      let same = exported.contentSha256 === plan.sha256;
      if (!same) { const again = analyzeCoursePackage(JSON.parse(JSON.stringify(exported))); same = again.ok && !!again.plan && fingerprint(again.plan) === wanted; }
      out.push({ courseId: row.id, title: row.title, status: row.status, sameContent: same });
    }
    return out;
  }

  /**
   * Robot challenges of the course, in the target school. An identical one the school already sees is reused, so importing again does not duplicate the library.
   * A new one is published only if the source was published, its rules still compile and the caller may publish here; otherwise it is a draft.
   */
  private async writeChallenges(tx: Prisma.TransactionClient, user: AuthenticatedUser, target: string | null, challenges: PlanChallenge[], warnings: ImportWarning[]): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    const json = (v: unknown) => v as Prisma.InputJsonValue;
    const fingerprint = (c: Omit<PlanChallenge, 'key' | 'status'>) => canonicalJson({ title: c.title, description: c.description ?? '', permittedModes: [...c.permittedModes].sort(), tabletopConfig: c.tabletopConfig, successCriteria: c.successCriteria,
      conditions: [...c.conditions].sort((a, b) => a.ordinal - b.ordinal), objects: [...c.objects].sort((a, b) => (a.objectKey < b.objectKey ? -1 : 1)) });
    for (const c of challenges) {
      const publish = c.status === 'published' && challengeRulesCompile(c) && this.scope.canPublishOrganization(user, target);
      const status = publish ? 'published' : 'draft';
      const candidates = await tx.learning_challenges.findMany({ where: { title: c.title, status, OR: [{ organization_id: target }, { organization_id: null }] },
        include: { learning_challenge_conditions: true, learning_challenge_objects: true }, take: 20 });
      const same = candidates.find((x) => fingerprint({ title: x.title, description: x.description, permittedModes: x.permitted_modes, tabletopConfig: x.tabletop_config as Record<string, unknown>, successCriteria: x.success_criteria as Record<string, unknown>,
        conditions: x.learning_challenge_conditions.map((r) => ({ type: r.condition_type, ruleKey: r.rule_key, ruleConfig: r.rule_config as Record<string, unknown>, description: r.description, ordinal: r.ordinal })),
        objects: x.learning_challenge_objects.map((o) => ({ objectKey: o.object_key, objectType: o.object_type, label: o.label, properties: o.properties as Record<string, unknown>, initialPose: o.initial_pose as Record<string, unknown>, targetPose: o.target_pose as Record<string, unknown> | null, metadata: o.metadata as Record<string, unknown> })) }) === fingerprint(c));
      if (same) { ids.set(c.key, same.id); continue; }
      const row = await tx.learning_challenges.create({ data: { organization_id: target, creator_user_id: user.vistaUserId, title: c.title, description: c.description, status, permitted_modes: c.permittedModes, tabletop_config: json(c.tabletopConfig), success_criteria: json(c.successCriteria) } });
      for (const r of c.conditions) await tx.learning_challenge_conditions.create({ data: { challenge_id: row.id, condition_type: r.type, rule_key: r.ruleKey, rule_config: json(r.ruleConfig), description: r.description, ordinal: r.ordinal } });
      for (const o of c.objects) await tx.learning_challenge_objects.create({ data: { challenge_id: row.id, object_key: o.objectKey, object_type: o.objectType, label: o.label, properties: json(o.properties), initial_pose: json(o.initialPose), metadata: json(o.metadata), ...(o.targetPose ? { target_pose: json(o.targetPose) } : {}) } });
      if (c.status === 'published' && !publish) warnings.push({ code: 'CHALLENGE_DRAFT', path: c.key, message: `The robot challenge "${c.title}" was imported as a draft: publish it after checking its rules.` });
      ids.set(c.key, row.id);
    }
    return ids;
  }

  private async write(tx: Prisma.TransactionClient, user: AuthenticatedUser, target: string | null, plan: ImportPlan, lookups: Awaited<ReturnType<CourseImportService['lookups']>>, warnings: ImportWarning[]): Promise<string> {
    const json = (v: unknown) => v as Prisma.InputJsonValue;
    const course = await tx.learning_courses.create({ data: {
      title: plan.course.title, description: plan.course.description, status: 'draft', created_by: user.vistaUserId, tags: plan.course.tags,
      ...(target ? { organization_id: target } : {}), ...(lookups.levelId ? { level_id: lookups.levelId } : {}),
    } });
    const lessonId = new Map<string, string>(); const objectiveId = new Map<string, string>(); const assignmentId = new Map<string, string>(); const questionId = new Map<string, string>(); const versionId = new Map<string, string>();

    const challengeId = await this.writeChallenges(tx, user, target, plan.challenges, warnings);

    for (const m of plan.modules) {
      const lesson = await tx.learning_lessons.create({ data: { course_id: course.id, title: m.title, ordinal: m.ordinal, content: json(m.content) } });
      lessonId.set(m.key, lesson.id);
      for (const o of m.objectives) {
        const row = await tx.learning_objectives.create({ data: { lesson_id: lesson.id, code: o.code, description: o.description, ordinal: o.ordinal } });
        objectiveId.set(o.key, row.id);
        for (const c of o.competencies) { const cid = lookups.competencyIds.get(c.code); if (cid) await tx.learning_objective_competencies.create({ data: { objective_id: row.id, competency_id: cid, weight: c.weight } }); }
      }
      for (const a of m.assignments) {
        const row = await tx.learning_assignments.create({ data: {
          lesson_id: lesson.id, ...(a.challengeKey ? { challenge_id: challengeId.get(a.challengeKey)! } : {}), title: a.title, instructions: a.instructions, allowed_blocks: json(a.allowedBlocks), constraints: json(a.constraints), classroom_authored: false,
          difficulty: a.difficulty, assignment_type: a.assignmentType, pass_score: a.passScore, grading_method: a.gradingMethod, learning_objectives: json(a.objectives),
        } as never });
        assignmentId.set(a.key, row.id);
        for (const r of a.rubric) {
          const c = await tx.learning_rubric_criteria.create({ data: { assignment_id: row.id, title: r.title, description: r.description, max_points: r.maxPoints, ordinal: r.ordinal } });
          // `descriptors` exists in the database but not in the generated client
          if (r.descriptors) await tx.$executeRaw`UPDATE public.learning_rubric_criteria SET descriptors=${JSON.stringify(r.descriptors)}::jsonb WHERE id=${c.id}::uuid`;
        }
      }
    }

    // Question Bank, in the order the database enforces: draft → objectives → in_review → published; pins need published versions; archiving comes last.
    const toArchive: string[] = [];
    for (const q of plan.questions) {
      const row = await tx.learning_questions.create({ data: { organization_id: target as never, code: q.code, course_id: course.id, lesson_id: lessonId.get(q.moduleKey)!, domain: q.domain, created_by: user.vistaUserId } });
      questionId.set(q.key, row.id);
      for (const v of q.versions) {
        const version = await tx.learning_question_versions.create({ data: {
          question_id: row.id, version_number: v.versionNumber, type: v.type, difficulty: v.difficulty, cognitive_level: v.cognitiveLevel, stem: v.stem, options: json(v.options), answer_key: v.answerKey,
          explanation: v.explanation, source_reference: v.sourceReference, authored_by: user.vistaUserId,
        } });
        versionId.set(v.key, version.id);
        if (v.objectiveKeys.length) await tx.learning_question_version_objectives.createMany({ data: v.objectiveKeys.map((k) => ({ question_version_id: version.id, objective_id: objectiveId.get(k)! })) });
        if (v.status !== 'draft') await tx.learning_question_versions.update({ where: { id: version.id }, data: { status: 'in_review', updated_at: new Date() } });
        if (v.status === 'published' || v.status === 'archived') {
          await tx.learning_question_versions.update({ where: { id: version.id }, data: { status: 'published', reviewed_by: user.vistaUserId, published_by: user.vistaUserId, updated_at: new Date() } });
          if (v.status === 'archived') toArchive.push(version.id);
        }
      }
    }
    for (const m of plan.modules) for (const a of m.assignments) for (const pin of a.quiz) {
      await tx.learning_assignment_question_versions.create({ data: { assignment_id: assignmentId.get(a.key)!, question_id: questionId.get(pin.questionKey)!, question_version_id: versionId.get(pin.versionKey)!, ordinal: pin.ordinal, points: pin.points } });
    }
    for (const id of toArchive) await tx.learning_question_versions.update({ where: { id }, data: { status: 'archived', updated_at: new Date() } });

    for (const m of plan.modules) {
      for (const s of m.sections) {
        const section = await tx.learning_sections.create({ data: { lesson_id: lessonId.get(m.key)!, title: s.title, ordinal: s.ordinal, status: s.status } });
        for (const a of s.activities) {
          const ref = a.contentRef.kind === 'assignment' && 'key' in a.contentRef ? validContentRef({ kind: 'assignment', id: assignmentId.get(a.contentRef.key) }) : a.contentRef;
          const row = await tx.learning_activities.create({ data: { section_id: section.id, title: a.title, type: a.type, ordinal: a.ordinal, required: a.required, status: a.status, content_ref: json(ref), content: json(a.content ?? {}) } });
          for (const k of a.objectiveKeys) await tx.learning_activity_objectives.create({ data: { activity_id: row.id, objective_id: objectiveId.get(k)! } });
        }
      }
    }
    for (const m of plan.modules) for (const p of m.prerequisites) {
      await tx.learning_lesson_prerequisites.create({ data: { lesson_id: lessonId.get(m.key)!, prerequisite_lesson_id: lessonId.get(p.moduleKey)!, required: p.required, minimum_score: p.minimumScore } });
    }
    return course.id;
  }
}
