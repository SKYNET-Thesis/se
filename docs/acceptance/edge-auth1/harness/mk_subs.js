// Creates N final submissions (each with its MuJoCo-run job) in the fixture classroom of the DISPOSABLE stack. Prints their ids.
const { PrismaClient } = require('/home/quangduc/Code/vista/se-rel1/services/education-api/node_modules/@prisma/client');
const { createSubmissionWithSimulation } = require('/home/quangduc/Code/vista/se-rel1/services/education-api/dist/modules/python-lab/robot-execution-seed.js');
const fx = require('/tmp/vista-phase243-fixture-qa2.json'); const N = Number(process.argv[2] || 8);
const db = new PrismaClient({ datasources: { db: { url: process.env.ADMIN_URL } } });
(async () => {
  const out = [];
  for (let i = 0; i < N; i++) {
    const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: fx.programDeliveryId, learner_user_id: fx.users.student.userId, attempt_number: Number(process.env.START || 100) + i, status: 'submitted' } });
    const { submission } = await createSubmissionWithSimulation(db, { organizationId: fx.organizationId, learnerUserId: fx.users.student.userId, classroomId: fx.classroomId, assignmentId: fx.programAssignmentId, attemptId: attempt.id,
      submittedProgram: { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps: [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 1 }] } });
    out.push(submission.id);
  }
  console.log(JSON.stringify(out)); await db.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
