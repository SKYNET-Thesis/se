import { Prisma, PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { CurriculumService } from '../modules/learning/curriculum.service';
import { LearningScopeService } from '../modules/learning/learning-scope.service';
import { LearningService } from '../modules/learning/learning.service';
import { LearningMediaService } from '../modules/learning/learning-media.service';
import { LearningMediaStorage } from '../modules/learning/learning-media.storage';
import { ProgressionService } from '../modules/learning/progression.service';
import { QuestionBankService } from '../modules/learning/question-bank.service';
import { matchesDisposableDatabaseTarget } from '../modules/learning/isolated-db-target';
import { DEMO_COURSE, DEMO_MODULES, DEMO_PRACTICALS } from './so101-practical-demo.data';
import { deliverPracticals, practicalConstraints, type DeliveryDb } from './practical-demo.delivery';

/**
 * Idempotent import of "Introduction to Robotics Programming — SO-101 Demo" into an ISOLATED local database (same guard as the other seeds):
 *   VISTA_E2E_ADMIN_DATABASE_URL=<loopback vista_test_* url> VISTA_SEED_ADMIN_USER_ID=<system admin user id> node dist/scripts/seed-practical-demo.js
 * Optional: VISTA_SEED_DELIVER_CLASSROOM_ID=<existing classroom id> also adds the four practicals to that classroom as DRAFT assignments.
 * A second run changes nothing. It creates no users, accounts, classrooms, enrollments, lab sessions or robots, never publishes a delivery, and refuses any other
 * database, Production and the VISTA Academy data included. The course is a new course with its own title; existing courses are never edited.
 */
const databaseUrl = process.env.VISTA_E2E_ADMIN_DATABASE_URL ?? '';
const adminId = process.env.VISTA_SEED_ADMIN_USER_ID ?? '';
const classroomId = process.env.VISTA_SEED_DELIVER_CLASSROOM_ID ?? '';
if (!matchesDisposableDatabaseTarget(databaseUrl) || process.env.SUPABASE_URL && !/^http:\/\/127\.0\.0\.1:(54321|54323)\/?$/.test(process.env.SUPABASE_URL)) throw new Error('The demo import requires the exact disposable loopback database and local-only auth.');
if (!/^[0-9a-f-]{36}$/.test(adminId)) throw new Error('VISTA_SEED_ADMIN_USER_ID must be an existing system administrator user id.');
if (classroomId && !/^[0-9a-f-]{36}$/.test(classroomId)) throw new Error('VISTA_SEED_DELIVER_CLASSROOM_ID must be a classroom id.');

const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const scope = new LearningScopeService(db as never);
const progression = new ProgressionService(db as never, scope as never);
const learning = new LearningService(db as never, scope as never, progression);
const media = new LearningMediaService(db as never, scope as never, new LearningMediaStorage(new ConfigService()), progression);
const curriculum = new CurriculumService(db as never, progression, media);
const questionBank = new QuestionBankService(db as never);
const admin = { vistaUserId: adminId, status: 'active', systemPermissions: ['org.manage'], memberships: [] };

async function seedCourse() {
  const existing = await db.learning_courses.findFirst({ where: { title: DEMO_COURSE.title, created_by: adminId } });
  if (existing) {
    if (existing.status !== 'published') throw new Error('The course exists but is incomplete (an earlier import failed). Recreate the disposable database and re-run.');
    const lessons = await db.learning_lessons.findMany({ where: { course_id: existing.id }, orderBy: { ordinal: 'asc' }, select: { id: true } });
    const templates = await db.learning_assignments.findMany({ where: { lesson_id: { in: lessons.map((l) => l.id) }, classroom_authored: false }, select: { id: true, title: true } });
    return { created: false, courseId: existing.id, moduleIds: lessons.map((l) => l.id), templateIds: Object.fromEntries(DEMO_PRACTICALS.flatMap((p) => { const t = templates.find((x) => x.title === p.title); return t ? [[p.key, t.id]] : []; })) as Record<string, string> };
  }
  const course = await learning.createGlobalCourse(admin as never, { ...DEMO_COURSE, prerequisiteCourseIds: [] });
  const moduleIds: string[] = [];
  const templateIds: Record<string, string> = {};
  const totals = { modules: 0, lessons: 0, quizzes: 0, questions: 0, templates: 0 };
  for (const [m, mod] of DEMO_MODULES.entries()) {
    const moduleRow = await learning.createCourseLesson(admin as never, course.id, { title: mod.title, content: { summary: mod.summary, learningObjectives: mod.lessons.map((l) => l.objective) } });
    moduleIds.push(moduleRow.id);
    const objectiveIds: string[] = [];
    for (const [i, lesson] of mod.lessons.entries()) {
      const objective = await db.learning_objectives.create({ data: { lesson_id: moduleRow.id, code: `RD-M${m + 1}-O${i + 1}`, description: lesson.objective, ordinal: i + 1 } });
      objectiveIds.push(objective.id);
      const section = await curriculum.createSection(admin as never, moduleRow.id, { title: lesson.title, ordinal: i + 1 });
      const reading = await curriculum.createActivity(admin as never, section.id, { title: lesson.title, type: 'reading', ordinal: 1, contentRef: { kind: 'lesson_content', key: `robotics-demo-m${m + 1}-l${i + 1}` }, content: { version: 1, blocks: lesson.blocks } });
      await curriculum.setSectionStatus(admin as never, section.id, 'published');
      await curriculum.setActivityStatus(admin as never, reading.id, 'published');
      totals.lessons += 1;
    }
    if (mod.quiz) {
      const quiz = await questionBank.createQuizAssignment(admin as never, moduleRow.id, mod.quiz.title, 'Answer every question. The server grades your attempt.', mod.quiz.passPercent);
      for (const [i, q] of mod.quiz.questions.entries()) {
        const question = await questionBank.createQuestion(admin as never, { courseId: course.id, lessonId: moduleRow.id, code: q.code });
        const trueFalse = q.type === 'true_false';
        const options = q.options.map((text, n) => ({ id: trueFalse ? text.toLowerCase() : 'abcd'[n], text }));
        const version = await questionBank.createVersion(admin as never, question.id, { type: q.type, difficulty: 'easy', cognitiveLevel: 'remember', stem: q.stem, options, answerKey: [options[q.answer].id], explanation: q.explanation });
        await questionBank.mapObjectives(admin as never, version.id, { objectiveIds: [objectiveIds[q.lesson]] });
        await questionBank.submitReview(admin as never, version.id);
        await questionBank.publish(admin as never, version.id);
        await questionBank.addToAssignment(admin as never, quiz.id, { questionVersionId: version.id, ordinal: i + 1, points: 1 });
        totals.questions += 1;
      }
      const quizSection = await curriculum.createSection(admin as never, moduleRow.id, { title: 'Module quiz', ordinal: mod.lessons.length + 1 });
      const check = await curriculum.createActivity(admin as never, quizSection.id, { title: mod.quiz.title, type: 'knowledge_check', ordinal: 1, contentRef: { kind: 'assignment', id: quiz.id } });
      await curriculum.setSectionStatus(admin as never, quizSection.id, 'published');
      await curriculum.setActivityStatus(admin as never, check.id, 'published');
      totals.quizzes += 1;
    }
    totals.modules += 1;
  }
  // Every practical (Blockly and Python) is also a course template of its module: the Assignment Editor lists them and copies instructions, objectives, hints, rubric, starter and criteria from the chosen one (PR-W4B).
  for (const practical of DEMO_PRACTICALS) {
    const template = await db.learning_assignments.create({ data: { lesson_id: moduleIds[practical.moduleIndex], title: practical.title, instructions: practical.instructions, allowed_blocks: [], constraints: practicalConstraints(practical) as Prisma.InputJsonObject, difficulty: 'BEGINNER', assignment_type: 'simulation', grading_method: practical.submission.grading, pass_score: practical.submission.passScore, learning_objectives: practical.objectives } });
    for (const [i, c] of practical.rubric.entries()) await db.learning_rubric_criteria.create({ data: { assignment_id: template.id, ordinal: i + 1, title: c.title, description: c.description, max_points: c.maxPoints } });
    templateIds[practical.key] = template.id;
    totals.templates += 1;
  }
  await db.learning_courses.update({ where: { id: course.id }, data: { status: 'published' } });
  return { created: true, courseId: course.id, moduleIds, templateIds, totals };
}

void (async () => {
  await db.$connect();
  try {
    const course = await seedCourse();
    const delivery = classroomId ? await deliverPracticals(db as unknown as DeliveryDb, classroomId, DEMO_PRACTICALS, course.moduleIds, course.templateIds) : 'skipped (no VISTA_SEED_DELIVER_CLASSROOM_ID)';
    console.log(JSON.stringify({ created: course.created, courseId: course.courseId, totals: 'totals' in course ? course.totals : undefined, delivery }));
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
  finally { await db.$disconnect(); }
})();
