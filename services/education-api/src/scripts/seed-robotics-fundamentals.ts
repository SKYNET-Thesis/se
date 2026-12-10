import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { CurriculumService } from '../modules/learning/curriculum.service';
import { LearningScopeService } from '../modules/learning/learning-scope.service';
import { LearningService } from '../modules/learning/learning.service';
import { LearningMediaService } from '../modules/learning/learning-media.service';
import { LearningMediaStorage } from '../modules/learning/learning-media.storage';
import { ProgressionService } from '../modules/learning/progression.service';
import { QuestionBankService } from '../modules/learning/question-bank.service';
import { matchesDisposableDatabaseTarget } from '../modules/learning/isolated-db-target';
import { ROBOTICS_COURSE, ROBOTICS_MODULES, ROBOTICS_PRACTICAL } from './robotics-fundamentals.data';

/**
 * Idempotent import of "Robotics Fundamentals — SO-101 Programming" into an ISOLATED local database (same guard as the E2E fixtures):
 *   VISTA_E2E_ADMIN_DATABASE_URL=<loopback vista_test_* url> VISTA_SEED_ADMIN_USER_ID=<system admin user id> node dist/scripts/seed-robotics-fundamentals.js
 * A second run changes nothing. It creates no users, classrooms, deliveries or grades and refuses any other database, Production included.
 */
const databaseUrl = process.env.VISTA_E2E_ADMIN_DATABASE_URL ?? '';
const adminId = process.env.VISTA_SEED_ADMIN_USER_ID ?? '';
if (!matchesDisposableDatabaseTarget(databaseUrl) || process.env.SUPABASE_URL && !/^http:\/\/127\.0\.0\.1:(54321|54323)\/?$/.test(process.env.SUPABASE_URL)) throw new Error('The curriculum import requires the exact disposable loopback database and local-only auth.');
if (!/^[0-9a-f-]{36}$/.test(adminId)) throw new Error('VISTA_SEED_ADMIN_USER_ID must be an existing system administrator user id.');

const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const scope = new LearningScopeService(db as never);
const progression = new ProgressionService(db as never, scope as never);
const learning = new LearningService(db as never, scope as never, progression);
const media = new LearningMediaService(db as never, scope as never, new LearningMediaStorage(new ConfigService()), progression);
const curriculum = new CurriculumService(db as never, progression, media);
const questionBank = new QuestionBankService(db as never);
const admin = { vistaUserId: adminId, status: 'active', systemPermissions: ['org.manage'], memberships: [] };

async function seed() {
  const existing = await db.learning_courses.findFirst({ where: { title: ROBOTICS_COURSE.title, created_by: adminId } });
  if (existing) {
    if (existing.status !== 'published') throw new Error('The course exists but is incomplete (an earlier import failed). Recreate the disposable database and re-run.');
    return { created: false, courseId: existing.id };
  }
  const course = await learning.createGlobalCourse(admin as never, { ...ROBOTICS_COURSE, prerequisiteCourseIds: [] });
  const moduleIds: string[] = [];
  const totals = { modules: 0, lessons: 0, quizzes: 0, questions: 0, assignments: 0 };
  for (const [m, mod] of ROBOTICS_MODULES.entries()) {
    const moduleRow = await learning.createCourseLesson(admin as never, course.id, { title: mod.title, content: { summary: mod.summary, learningObjectives: mod.lessons.map((l) => l.objective) } });
    moduleIds.push(moduleRow.id);
    const objectiveIds: string[] = [];
    for (const [i, lesson] of mod.lessons.entries()) {
      const objective = await db.learning_objectives.create({ data: { lesson_id: moduleRow.id, code: `RF-M${m + 1}-O${i + 1}`, description: lesson.objective, ordinal: i + 1 } });
      objectiveIds.push(objective.id);
      const section = await curriculum.createSection(admin as never, moduleRow.id, { title: lesson.title, ordinal: i + 1 });
      const reading = await curriculum.createActivity(admin as never, section.id, { title: lesson.title, type: 'reading', ordinal: 1, contentRef: { kind: 'lesson_content', key: `robotics-m${m + 1}-l${i + 1}` }, content: { version: 1, blocks: lesson.blocks } });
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
  // The practical template: instructors deliver it per classroom as a Python assignment with the same title, which inherits hints and rubric.
  const practical = ROBOTICS_PRACTICAL;
  const template = await db.learning_assignments.create({ data: { lesson_id: moduleIds[practical.moduleIndex], title: practical.title, instructions: practical.instructions, allowed_blocks: [], constraints: { language: 'python', hints: practical.hints, hintsEnabled: true }, difficulty: 'BEGINNER', assignment_type: 'simulation', grading_method: 'manual', pass_score: 60, learning_objectives: practical.objectives } });
  for (const [i, c] of practical.rubric.entries()) await db.learning_rubric_criteria.create({ data: { assignment_id: template.id, ordinal: i + 1, title: c.title, description: c.description, max_points: c.maxPoints } });
  totals.assignments += 1;
  await db.learning_courses.update({ where: { id: course.id }, data: { status: 'published' } });
  return { created: true, courseId: course.id, totals };
}

void (async () => {
  await db.$connect();
  try { console.log(JSON.stringify(await seed())); }
  catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
  finally { await db.$disconnect(); }
})();
