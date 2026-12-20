import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma.service';
import type { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { practiceModeFor, practiceNotice, practiceTemplateOf, type PracticeMode, type PracticeNotice, type PracticeTemplate } from './lesson-practice';
import { ProgressionService } from './progression.service';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_PERMISSION = 'learning.work.write';

interface ActivityRow {
  activity_id: string; activity_type: string; activity_title: string; required: boolean; lesson_id: string; lesson_title: string; course_id: string; course_title: string;
  assignment_id: string; assignment_title: string; instructions: string | null; constraints: unknown; learning_objectives: string[] | null; difficulty: string | null;
  pass_score: number | null; grading_method: string | null;
}

export interface LessonPractice {
  activityId: string; activityType: string; activityTitle: string; required: boolean;
  courseId: string; courseTitle: string; lessonId: string; lessonTitle: string; lessonRef: string;
  organizationId: string; classroomId: string;
  assignment: { id: string; title: string; instructions: string; difficulty: string | null; passScore: number | null; gradingMethod: string | null; learningObjectives: string[] };
  template: PracticeTemplate;
  objectives: Array<{ code: string; description: string }>;
  rubric: Array<{ title: string; description: string | null; maxPoints: number }>;
  mode: PracticeMode;
  /** Whether a passing simulation run in the Lesson completes this activity. Only guided practice, and only while no delivery exists. */
  completesActivity: boolean;
  graded: false;
  delivery: { delivered: boolean; classroomAssignmentId: string | null };
  notice: PracticeNotice;
}

/** What the Python Lab needs to create a lesson-context run. */
export interface LessonPracticeRun {
  activityId: string; activityType: string; lessonId: string; courseId: string; lessonRef: string; organizationId: string; classroomId: string;
  assignmentId: string; criteria: unknown;
}

/**
 * Resolves a Guided Practice activity of a published course for the enrolled learner, from the practical template alone.
 * Reading and running never create an attempt, submission, grade or Gradebook row.
 */
@Injectable()
export class LessonPracticeService {
  constructor(private readonly prisma: PrismaService, private readonly progression: ProgressionService) {}

  private async load(user: AuthenticatedUser, activityId: string) {
    if (user.status !== 'active' || !uuidPattern.test(activityId)) throw new NotFoundException('Activity was not found.');
    const rows = await this.prisma.$queryRaw<ActivityRow[]>`
      SELECT a.id AS activity_id,a.type AS activity_type,a.title AS activity_title,a.required,l.id AS lesson_id,l.title AS lesson_title,l.course_id,c.title AS course_title,
        asg.id AS assignment_id,asg.title AS assignment_title,asg.instructions,asg.constraints,asg.learning_objectives,asg.difficulty,asg.pass_score::float AS pass_score,asg.grading_method
      FROM public.learning_activities a
      JOIN public.learning_sections s ON s.id=a.section_id AND s.status='published'
      JOIN public.learning_lessons l ON l.id=s.lesson_id
      JOIN public.learning_courses c ON c.id=l.course_id AND c.status='published'
      JOIN public.learning_assignments asg ON asg.id::text=a.content_ref->>'id' AND asg.lesson_id=l.id
      WHERE a.id=${activityId}::uuid AND a.status='published' AND a.content_ref->>'kind'='assignment'`;
    const row = rows[0];
    if (!row) throw new NotFoundException('Activity was not found.');
    const template = practiceTemplateOf(row.constraints);
    if (!template) throw new NotFoundException('This activity has no Blockly or Python practical.');
    // Published course + active offering + active enrollment + active student membership, and the module's prerequisites (same rule as the course path).
    const path = await this.progression.coursePath(user, row.course_id);
    const lesson = path.lessons.find((item) => item.id === row.lesson_id);
    if (!lesson) throw new NotFoundException('Activity was not found.');
    if (lesson.status === 'locked') throw new ConflictException({ code: lesson.lockReason?.code ?? 'PREREQUISITE_NOT_COMPLETED', message: lesson.lockReason?.message ?? 'Complete the previous module to unlock this activity.' });
    const enrolled = await this.prisma.$queryRaw<Array<{ classroom_id: string; organization_id: string }>>`
      SELECT e.classroom_id,cl.organization_id FROM public.learning_enrollments e
      JOIN public.learning_course_offerings o ON o.id=e.offering_id AND o.course_id=e.course_id AND o.status='active'
      JOIN public.learning_classrooms cl ON cl.id=e.classroom_id AND cl.offering_id=o.id AND cl.status='active'
      WHERE e.course_id=${row.course_id}::uuid AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active'
      ORDER BY e.enrolled_at DESC LIMIT 1`;
    const scope = enrolled[0];
    if (!scope) throw new NotFoundException('Activity was not found.');
    if (!user.memberships.some((m) => m.organizationId === scope.organization_id && m.status === 'active' && m.permissions.includes(STUDENT_PERMISSION))) {
      throw new ForbiddenException({ code: 'PYTHON_LAB_FORBIDDEN', message: 'You cannot run programs in this organization.' });
    }
    const delivery = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT ca.id FROM public.learning_classroom_assignments ca
      WHERE ca.assignment_id=${row.assignment_id}::uuid AND ca.classroom_id=${scope.classroom_id}::uuid AND ca.status='published'
        AND (ca.available_from IS NULL OR ca.available_from<=now()) AND (ca.close_at IS NULL OR ca.close_at>now())
      ORDER BY ca.created_at DESC LIMIT 1`;
    return { row, template, scope, classroomAssignmentId: delivery[0]?.id ?? null };
  }

  async forActivity(user: AuthenticatedUser, activityId: string): Promise<LessonPractice> {
    const { row, template, scope, classroomAssignmentId } = await this.load(user, activityId);
    const delivered = classroomAssignmentId !== null;
    const objectives = await this.prisma.$queryRaw<Array<{ code: string; description: string }>>`
      SELECT o.code,o.description FROM public.learning_activity_objectives ao JOIN public.learning_objectives o ON o.id=ao.objective_id
      WHERE ao.activity_id=${activityId}::uuid ORDER BY o.ordinal,o.code`;
    const rubric = await this.prisma.$queryRaw<Array<{ title: string; description: string | null; maxPoints: number }>>`
      SELECT rc.title,rc.description,rc.max_points::float AS "maxPoints" FROM public.learning_rubric_criteria rc WHERE rc.assignment_id=${row.assignment_id}::uuid ORDER BY rc.ordinal`;
    const mode = practiceModeFor(row.activity_type, delivered);
    return {
      activityId: row.activity_id, activityType: row.activity_type, activityTitle: row.activity_title, required: row.required,
      courseId: row.course_id, courseTitle: row.course_title, lessonId: row.lesson_id, lessonTitle: row.lesson_title,
      lessonRef: `${row.course_title} / ${row.lesson_title}`.slice(0, 120),
      organizationId: scope.organization_id, classroomId: scope.classroom_id,
      assignment: { id: row.assignment_id, title: row.assignment_title, instructions: row.instructions ?? '', difficulty: row.difficulty, passScore: row.pass_score, gradingMethod: row.grading_method, learningObjectives: row.learning_objectives ?? [] },
      template, objectives, rubric, mode,
      completesActivity: mode === 'lesson_practice', graded: false,
      delivery: { delivered, classroomAssignmentId },
      notice: practiceNotice(row.activity_type, delivered),
    };
  }

  /** The Python Lab calls this before it stores a lesson-context run, so the same enrollment, prerequisite and membership rules apply to running as to reading. */
  async forRun(user: AuthenticatedUser, activityId: string): Promise<LessonPracticeRun> {
    const { row, template, scope } = await this.load(user, activityId);
    return {
      activityId: row.activity_id, activityType: row.activity_type, lessonId: row.lesson_id, courseId: row.course_id,
      lessonRef: `${row.course_title} / ${row.lesson_title}`.slice(0, 120), organizationId: scope.organization_id, classroomId: scope.classroom_id,
      assignmentId: row.assignment_id, criteria: template.simulationCriteria,
    };
  }
}
