import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma.service';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { buildCoursePackage, validateCoursePackage, type CoursePackage, type ExportRows } from './course-package';
import { LearningScopeService } from './learning-scope.service';

/**
 * Course Export (PR-W7): reads the training content of one course and returns a "vista-course-package" document (see course-package.ts).
 * Read-only: nothing is written, nothing is published, no course state changes. The package carries answer keys, so only someone who may AUTHOR the course
 * (learning.course.author in its school; System Administrator for a global course) can export it. Anyone else gets the same 404 as for a course that does not exist.
 */
@Injectable()
export class CourseExportService {
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService) {}

  async exportCourse(user: AuthenticatedUser, courseId: string): Promise<{ fileName: string; package: CoursePackage }> {
    const owner = await this.prisma.$queryRaw<Array<{ organization_id: string | null }>>`SELECT organization_id FROM public.learning_courses WHERE id=${courseId}::uuid`;
    if (!owner[0] || !this.scope.canAuthorOrganization(user, owner[0].organization_id)) throw new NotFoundException('Course was not found.');

    // One consistent snapshot: the course cannot change between the lesson query and the question query.
    const rows = await this.prisma.$transaction(async (tx) => this.readRows(tx as unknown as PrismaService, courseId), { isolationLevel: 'RepeatableRead' });
    const pkg = buildCoursePackage(rows);
    const problems = validateCoursePackage(pkg);
    if (problems.length) throw new UnprocessableEntityException({ code: 'COURSE_EXPORT_INVALID', message: 'The course cannot be exported as a complete, safe package.', problems: problems.slice(0, 20) });
    return { fileName: exportFileName(rows.course.title, new Date(pkg.exportedAt)), package: pkg };
  }

  /** Reads the content rows of one course (no authorization: callers decide who may see it). */
  async readRows(tx: PrismaService, courseId: string): Promise<ExportRows> {
    const q = <T>(strings: TemplateStringsArray, ...values: unknown[]) => tx.$queryRaw<T[]>(strings, ...values);
    const course = await q<{ title: string; description: string | null; tags: string[] | null; level_code: string | null; level_title: string | null; prerequisite_count: number }>`
      SELECT c.title,c.description,c.tags,lv.code AS level_code,lv.title AS level_title,COALESCE(array_length(c.prerequisite_course_ids,1),0)::int AS prerequisite_count
      FROM public.learning_courses c LEFT JOIN public.learning_levels lv ON lv.id=c.level_id WHERE c.id=${courseId}::uuid`;
    if (!course[0]) throw new NotFoundException('Course was not found.');
    const lessons = await q<ExportRows['lessons'][number]>`SELECT id,title,content,ordinal FROM public.learning_lessons WHERE course_id=${courseId}::uuid`;
    const prerequisites = await q<ExportRows['prerequisites'][number]>`
      SELECT p.lesson_id,p.prerequisite_lesson_id,p.required,p.minimum_score::float8 AS minimum_score FROM public.learning_lesson_prerequisites p
      JOIN public.learning_lessons l ON l.id=p.lesson_id WHERE l.course_id=${courseId}::uuid`;
    const objectives = await q<ExportRows['objectives'][number]>`
      SELECT o.id,o.lesson_id,o.code,o.description,o.ordinal FROM public.learning_objectives o JOIN public.learning_lessons l ON l.id=o.lesson_id WHERE l.course_id=${courseId}::uuid`;
    const competencies = await q<ExportRows['competencies'][number]>`
      SELECT oc.objective_id,c.code,oc.weight::float8 AS weight FROM public.learning_objective_competencies oc JOIN public.learning_competencies c ON c.id=oc.competency_id
      JOIN public.learning_objectives o ON o.id=oc.objective_id JOIN public.learning_lessons l ON l.id=o.lesson_id WHERE l.course_id=${courseId}::uuid`;
    const sections = await q<ExportRows['sections'][number]>`
      SELECT s.id,s.lesson_id,s.title,s.ordinal,s.status FROM public.learning_sections s JOIN public.learning_lessons l ON l.id=s.lesson_id WHERE l.course_id=${courseId}::uuid`;
    const activities = await q<ExportRows['activities'][number]>`
      SELECT a.id,a.section_id,a.title,a.type,a.ordinal,a.required,a.content_ref,a.content,a.status FROM public.learning_activities a
      JOIN public.learning_sections s ON s.id=a.section_id JOIN public.learning_lessons l ON l.id=s.lesson_id WHERE l.course_id=${courseId}::uuid`;
    const activityObjectives = await q<ExportRows['activityObjectives'][number]>`
      SELECT ao.activity_id,ao.objective_id FROM public.learning_activity_objectives ao JOIN public.learning_activities a ON a.id=ao.activity_id
      JOIN public.learning_sections s ON s.id=a.section_id JOIN public.learning_lessons l ON l.id=s.lesson_id WHERE l.course_id=${courseId}::uuid`;
    // Course content only: the module-level assignments, never the copies a classroom authored.
    const assignments = await q<ExportRows['assignments'][number]>`
      SELECT a.id,a.lesson_id,a.title,a.instructions,a.allowed_blocks,a.constraints,a.difficulty,a.assignment_type,a.pass_score::float8 AS pass_score,a.grading_method,a.learning_objectives,
        a.challenge_id,ch.title AS challenge_title
      FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id LEFT JOIN public.learning_challenges ch ON ch.id=a.challenge_id
      WHERE l.course_id=${courseId}::uuid AND NOT a.classroom_authored`;
    const rubric = await q<ExportRows['rubric'][number]>`
      SELECT r.assignment_id,r.title,r.description,r.max_points::float8 AS max_points,r.ordinal,to_jsonb(r.descriptors) AS descriptors FROM public.learning_rubric_criteria r
      JOIN public.learning_assignments a ON a.id=r.assignment_id JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${courseId}::uuid AND NOT a.classroom_authored`;
    const questions = await q<ExportRows['questions'][number]>`SELECT id,code,lesson_id,domain FROM public.learning_questions WHERE course_id=${courseId}::uuid`;
    const versions = await q<ExportRows['versions'][number]>`
      SELECT v.id,v.question_id,v.version_number,v.type,v.difficulty,v.cognitive_level,v.stem,v.options,v.answer_key,v.explanation,v.source_reference,v.status
      FROM public.learning_question_versions v JOIN public.learning_questions qu ON qu.id=v.question_id WHERE qu.course_id=${courseId}::uuid`;
    const versionObjectives = await q<ExportRows['versionObjectives'][number]>`
      SELECT vo.question_version_id,vo.objective_id FROM public.learning_question_version_objectives vo JOIN public.learning_question_versions v ON v.id=vo.question_version_id
      JOIN public.learning_questions qu ON qu.id=v.question_id WHERE qu.course_id=${courseId}::uuid`;
    const quizQuestions = await q<ExportRows['quizQuestions'][number]>`
      SELECT aq.assignment_id,aq.question_id,aq.question_version_id,aq.ordinal,aq.points::float8 AS points FROM public.learning_assignment_question_versions aq
      JOIN public.learning_assignments a ON a.id=aq.assignment_id JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${courseId}::uuid AND NOT a.classroom_authored`;
    const media = await q<ExportRows['media'][number]>`
      SELECT id,original_filename,mime_type,size_bytes::float8 AS size_bytes FROM public.learning_media_assets WHERE course_id=${courseId}::uuid AND status='ready'`;
    // The robot challenges those assignments use: the task, its rules and scene. No attempt, experiment, approval or robot row is read.
    const challenges = await q<NonNullable<ExportRows['challenges']>[number]>`
      SELECT ch.id,ch.title,ch.description,ch.status,ch.permitted_modes,ch.tabletop_config,ch.success_criteria FROM public.learning_challenges ch WHERE ch.id IN (
        SELECT a.challenge_id FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${courseId}::uuid AND NOT a.classroom_authored)`;
    const ids = challenges.map((x) => x.id);
    const challengeConditions = ids.length ? await q<NonNullable<ExportRows['challengeConditions']>[number]>`
      SELECT challenge_id,condition_type,rule_key,rule_config,description,ordinal FROM public.learning_challenge_conditions WHERE challenge_id = ANY(${ids}::uuid[])` : [];
    const challengeObjects = ids.length ? await q<NonNullable<ExportRows['challengeObjects']>[number]>`
      SELECT challenge_id,object_key,object_type,label,properties,initial_pose,target_pose,metadata FROM public.learning_challenge_objects WHERE challenge_id = ANY(${ids}::uuid[])` : [];
    const c = course[0];
    return {
      challenges, challengeConditions, challengeObjects,
      course: { title: c.title, description: c.description, tags: c.tags ?? [], level: c.level_code ? { code: c.level_code, title: c.level_title ?? c.level_code } : null, prerequisiteCourseCount: c.prerequisite_count },
      lessons, prerequisites, objectives, competencies, sections, activities, activityObjectives, assignments, rubric, questions, versions, versionObjectives, quizQuestions, media,
    };
  }
}

/** `vista-course-<title in ASCII>-<yyyymmdd>.json`: recognisable in a downloads folder and safe in a header and on every file system. */
export function exportFileName(title: string, date: Date): string {
  const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'course';
  return `vista-course-${slug}-${date.toISOString().slice(0, 10).replace(/-/g, '')}.json`;
}
