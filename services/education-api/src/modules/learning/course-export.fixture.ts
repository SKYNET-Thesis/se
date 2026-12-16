import { randomUUID } from 'node:crypto';
import { createClassroom, createStudent, createSystemAdmin, joinClassroom, type Db } from './db-test-support';

/** Fake course content for the Course Export/Import database specs: two modules, Blockly and Python practicals, a quiz with archived/published question versions, rubrics with descriptors, media, competencies,
 *  a module prerequisite, plus data that must never travel (a learner, a submission, a robot, a classroom copy). Disposable databases only. */
export const criteria = { version: 1, requiredOps: ['home'], endsAtHome: true, maxDurationS: 30 };
export const workspace = { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, next: { block: { type: 'so101_home' } } }] } };

export async function createExportFixture(db: Db) {
  const suffix = randomUUID().slice(0, 8);
  const admin = await createSystemAdmin(db);
  const orgA = await db.organizations.create({ data: { name: `CANARY-SCHOOL-NAME A ${suffix}`, type: 'institution', segment: 'education' } });
  const orgB = await db.organizations.create({ data: { name: `it B ${suffix}`, type: 'institution', segment: 'education' } });
  const course = await db.learning_courses.create({ data: { title: `Robotics Export ${suffix}`, description: 'Export fixture', tags: ['robotics', 'blockly'], organization_id: orgA.id, status: 'draft' } });
  const l2 = await db.learning_lessons.create({ data: { course_id: course.id, title: 'Python Level 2', ordinal: 2, content: { summary: 'py' } } });
  const l1 = await db.learning_lessons.create({ data: { course_id: course.id, title: 'Blockly Level 1', ordinal: 1, content: { summary: 'blocks' } } });
  const ready = await db.learning_media_assets.create({ data: { course_id: course.id, object_key: `learning-media/courses/${course.id}/arm-${suffix}.png`, original_filename: 'arm.png', mime_type: 'image/png', size_bytes: 1234, status: 'ready' } });
  await db.learning_media_assets.create({ data: { course_id: course.id, object_key: `learning-media/courses/${course.id}/pending-${suffix}.png`, original_filename: 'pending.png', mime_type: 'image/png', size_bytes: 10, status: 'pending' } });
  await db.learning_lessons.update({ where: { id: l1.id }, data: { content: { summary: 'blocks', hero: ready.id } } });
  const s2 = await db.learning_sections.create({ data: { lesson_id: l1.id, title: 'Second', ordinal: 2, status: 'published' } });
  const s1 = await db.learning_sections.create({ data: { lesson_id: l1.id, title: 'First', ordinal: 1, status: 'published' } });
  const a2 = await db.learning_activities.create({ data: { section_id: s1.id, title: 'Second activity', type: 'reading', ordinal: 2, status: 'published', content_ref: { kind: 'lesson_content', key: 'k2' }, content: { version: 1, blocks: [{ type: 'image', assetId: ready.id }] } } });
  const a1 = await db.learning_activities.create({ data: { section_id: s1.id, title: 'First activity', type: 'reading', ordinal: 1, status: 'published', content_ref: { kind: 'lesson_content', key: 'k1' }, content: { version: 1, blocks: [{ type: 'paragraph', text: 'Hello' }] } } });
  const objective = await db.learning_objectives.create({ data: { lesson_id: l1.id, code: `OB-${suffix}`, description: 'Order blocks', ordinal: 1 } });
  const competency = await db.learning_competencies.create({ data: { code: `CP-${suffix}`, title: 'Sequencing', domain: 'robotics' } });
  await db.learning_objective_competencies.create({ data: { objective_id: objective.id, competency_id: competency.id, weight: 2 } });
  await db.learning_activity_objectives.create({ data: { activity_id: a1.id, objective_id: objective.id } });
  await db.learning_lesson_prerequisites.create({ data: { lesson_id: l2.id, prerequisite_lesson_id: l1.id, required: true, minimum_score: 60 } });
  const tpl = (lessonId: string, title: string, constraints: object, extra: object = {}) => db.learning_assignments.create({ data: { lesson_id: lessonId, title, instructions: `${title} instructions`, constraints: constraints as never, classroom_authored: false, ...extra } as never });
  const blockly = await tpl(l1.id, 'Blockly wave', { language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria, attachments: { enabled: false } }, { learning_objectives: ['Order blocks'], difficulty: 'BEGINNER', pass_score: 60, grading_method: 'manual', assignment_type: 'blockly' });
  const python = await tpl(l2.id, 'Python pose', { language: 'python', starterCode: 'robot.home()\n', simulationCriteria: criteria, hints: ['a', 'b', 'c'], hintsEnabled: true }, { learning_objectives: ['Use move_joint'] });
  const quiz = await tpl(l1.id, 'Quiz 1', { kind: 'knowledge_check', passPercent: 70, maxAttempts: 3 }, { assignment_type: 'quiz', pass_score: 70, grading_method: 'automatic' });
  const copy = await tpl(l1.id, 'CANARY-CLASSROOM-COPY', { language: 'python', starterCode: 'robot.home()\n' }, { classroom_authored: true });
  await db.learning_rubric_criteria.create({ data: { assignment_id: python.id, title: 'Safety', max_points: 4, ordinal: 2 } });
  await db.learning_rubric_criteria.create({ data: { assignment_id: python.id, title: 'Sequence', max_points: 6, ordinal: 1 } });
  const wave = await db.learning_rubric_criteria.create({ data: { assignment_id: blockly.id, title: 'Wave', max_points: 10, ordinal: 1 } });
  // descriptors is a database column the generated client does not expose
  await db.$executeRaw`UPDATE public.learning_rubric_criteria SET descriptors=${JSON.stringify(['Missing', 'Partial', 'Good', 'Complete'])}::jsonb WHERE id=${wave.id}::uuid`;
  await db.learning_rubric_criteria.create({ data: { assignment_id: copy.id, title: 'CANARY-COPY-RUBRIC', max_points: 1, ordinal: 1 } });
  const q = (code: string) => db.learning_questions.create({ data: { code, course_id: course.id, lesson_id: l1.id, organization_id: orgA.id, created_by: admin.vistaUserId, domain: 'robotics' } });
  const v = (questionId: string, n: number, status: string, stem: string, answer: unknown[]) => db.learning_question_versions.create({ data: { question_id: questionId, version_number: n, type: 'single_choice', difficulty: 'easy', cognitive_level: 'remember', stem, options: [{ id: 'a', text: 'Link' }, { id: 'b', text: 'Hinge' }] as never, answer_key: answer as never, explanation: 'Because', status, authored_by: admin.vistaUserId } });
  const q1 = await q(`Q-1-${suffix}`); const q2 = await q(`Q-2-${suffix}`);
  // The database lifecycle is real: a version is published only from in_review, with an explanation and an objective, and objective mappings change only before that.
  const lifecycle = async (questionId: string, n: number, stem: string, answer: unknown[], finalStatus: 'published' | 'archived') => {
    const version = await v(questionId, n, 'draft', stem, answer);
    await db.learning_question_version_objectives.create({ data: { question_version_id: version.id, objective_id: objective.id } });
    await db.learning_question_versions.update({ where: { id: version.id }, data: { status: 'in_review' } });
    await db.learning_question_versions.update({ where: { id: version.id }, data: { status: 'published' } });
    if (finalStatus === 'archived') await db.learning_question_versions.update({ where: { id: version.id }, data: { status: 'archived' } });
    return version;
  };
  const v1 = await lifecycle(q1.id, 1, 'What is a joint?', ['b'], 'published');
  await lifecycle(q2.id, 1, 'Old stem', ['a'], 'archived');
  const v2 = await lifecycle(q2.id, 2, 'Is a gripper an actuator?', ['a'], 'published');
  await db.learning_assignment_question_versions.create({ data: { assignment_id: quiz.id, question_id: q2.id, question_version_id: v2.id, ordinal: 2, points: 2 } });
  await db.learning_assignment_question_versions.create({ data: { assignment_id: quiz.id, question_id: q1.id, question_version_id: v1.id, ordinal: 1, points: 3 } });
  // Things that must never appear: a learner, their enrolment and submission, a robot, a classroom of the school.
  const role = await db.roles.create({ data: { code: `student-${suffix}`, name: 'Student', scope: 'organization' } });
  const offering = await db.learning_course_offerings.create({ data: { course_id: course.id, organization_id: orgA.id, code: `o-${suffix}`, status: 'draft' } });
  const room = await createClassroom(db, orgA.id, offering.id, `CANARY-ENROLLED-${suffix}`);
  const student = await createStudent(db, { org: orgA, role });
  await db.users.update({ where: { id: student.user.id }, data: { full_name: 'CANARY-LEARNER-NAME', email: `${suffix}-canary-learner@example.invalid` } });
  await joinClassroom(db, student, room.id);
  const submission = await db.learning_submissions.create({ data: { assignment_id: copy.id, learner_user_id: student.user.id, reflection: 'CANARY-SUBMISSION-TEXT', status: 'draft' } }).then(() => 'created', (e) => `not created: ${String(e.message).slice(0, 60)}`);
  await db.robots.create({ data: { serial_no: `CANARY-ROBOT-SERIAL-${suffix}`, name: 'Canary arm', owner_organization_id: orgA.id } });
  return { suffix, admin, orgA, orgB, course, l1, l2, blockly, python, quiz, submission };
}
