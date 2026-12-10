import { PrismaClient } from '@prisma/client';
import { matchesDisposableDatabaseTarget } from '../modules/learning/isolated-db-target';

/**
 * Defense demo dataset, DATABASE side, for an ISOLATED local database only (same guard as the other seeds). Two phases, because the course seeds need the
 * system administrator to exist first and the offerings need the courses:
 *
 *   VISTA_E2E_ADMIN_DATABASE_URL=<loopback vista_test_* url> node dist/scripts/seed-defense-demo.js identities
 *   ... seed-theory-demo.js, seed-practical-demo.js (they create the two courses) ...
 *   VISTA_E2E_ADMIN_DATABASE_URL=... node dist/scripts/seed-defense-demo.js classes
 *
 * `identities`: school "VISTA Demo School", six accounts (system admin, school admin, instructor, student level 1, student level 2, desktop operator) and
 *   one SO-101 robot resource entitled to the school. Rows only: no password exists here; sign-in is the local auth stub or GoTrue, never this script.
 * `classes`: one offering per course, classroom "Level 1 — Blockly", classroom "Level 2 — Python", classroom "Theory", teacher and student membership, enrollments.
 * Both phases are idempotent. Nothing here can run against Production: the guard refuses every database that is not the named disposable loopback target.
 */
const databaseUrl = process.env.VISTA_E2E_ADMIN_DATABASE_URL ?? '';
if (!matchesDisposableDatabaseTarget(databaseUrl) || process.env.SUPABASE_URL && !/^http:\/\/127\.0\.0\.1:(54321|54323)\/?$/.test(process.env.SUPABASE_URL)) {
  throw new Error('The defense demo seed requires the exact disposable loopback database (VISTA_TEST_DATABASE_NAME/PORT) and local-only auth.');
}
const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

const id = (n: number) => `d3f00000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCHOOL = { id: id(200), name: 'VISTA Demo School' };
export const PEOPLE = {
  admin: { n: 1, email: 'defense-admin@vista.demo', name: 'Demo System Administrator', role: 'system_admin' },
  schoolAdmin: { n: 2, email: 'defense-school-admin@vista.demo', name: 'Demo School Administrator', role: 'school_admin' },
  instructor: { n: 3, email: 'defense-instructor@vista.demo', name: 'Demo Instructor', role: 'instructor' },
  student1: { n: 4, email: 'defense-student-l1@vista.demo', name: 'Demo Student Level 1', role: 'student' },
  student2: { n: 5, email: 'defense-student-l2@vista.demo', name: 'Demo Student Level 2', role: 'student' },
  operator: { n: 6, email: 'defense-operator@vista.demo', name: 'Demo Desktop Operator', role: 'school_admin' },
} as const;
const ROLE_PERMISSIONS: Record<string, { scope: string; permissions: string[] }> = {
  system_admin: { scope: 'system', permissions: ['org.manage'] },
  school_admin: { scope: 'organization', permissions: ['learning.delivery.manage', 'learning.course.author', 'education.classroom.read', 'education.classroom.manage', 'education.classroom.members.manage', 'education.classroom.resource.allocate', 'education.ai_model.manage', 'education.ai_model.view', 'education.members.read', 'education.members.provision', 'robot.control'] },
  instructor: { scope: 'organization', permissions: ['learning.delivery.manage', 'learning.course.author', 'learning.course.publish', 'learning.work.review', 'learning.assessment.assess', 'education.ai_model.view'] },
  student: { scope: 'organization', permissions: ['learning.work.write'] },
};
const COURSES = { theory: 'Introduction to Robotics & AI — Theory', practical: 'Introduction to Robotics Programming — SO-101 Demo' };

async function identities() {
  const roleIds: Record<string, string> = {};
  for (const [code, def] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await db.roles.upsert({ where: { code }, create: { code, name: code, scope: def.scope }, update: {} });
    roleIds[code] = role.id;
    for (const p of def.permissions) {
      const permission = await db.permissions.upsert({ where: { code: p }, create: { code: p }, update: {} });
      await db.role_permissions.upsert({ where: { role_id_permission_id: { role_id: role.id, permission_id: permission.id } }, create: { role_id: role.id, permission_id: permission.id }, update: {} });
    }
  }
  await db.organizations.upsert({ where: { id: SCHOOL.id }, create: { id: SCHOOL.id, name: SCHOOL.name, type: 'institution', segment: 'education', status: 'active' }, update: {} });
  for (const person of Object.values(PEOPLE)) {
    await db.users.upsert({ where: { id: id(person.n) }, create: { id: id(person.n), auth_user_id: id(100 + person.n), email: person.email, full_name: person.name, signup_method: 'admin_created', status: 'active' }, update: {} });
    if (person.role === 'system_admin') {
      if (!(await db.user_system_roles.findFirst({ where: { user_id: id(person.n), role_id: roleIds.system_admin } }))) await db.user_system_roles.create({ data: { user_id: id(person.n), role_id: roleIds.system_admin } });
    } else if (!(await db.memberships.findFirst({ where: { user_id: id(person.n), organization_id: SCHOOL.id } }))) {
      await db.memberships.create({ data: { user_id: id(person.n), organization_id: SCHOOL.id, role_id: roleIds[person.role], status: 'active' } });
    }
  }
  let robot = await db.robots.findFirst({ where: { serial_no: 'DEFENSE-SO101-SIM', owner_organization_id: SCHOOL.id } });
  if (!robot) {
    robot = await db.robots.create({ data: { name: 'Demo SO-101 (simulation station)', serial_no: 'DEFENSE-SO101-SIM', model_name: 'SO-101', status: 'available', owner_organization_id: SCHOOL.id } });
    await db.org_entitlements.create({ data: { organization_id: SCHOOL.id, resource_type: 'robot', robot_id: robot.id, valid_from: new Date(Date.now() - 60_000) } });
  }
  return { school: SCHOOL.id, adminUserId: id(1), robotId: robot.id, accounts: Object.fromEntries(Object.entries(PEOPLE).map(([k, v]) => [k, { userId: id(v.n), authUserId: id(100 + v.n), email: v.email }])) };
}

async function classes() {
  const out: Record<string, { offeringId: string; classroomId: string }> = {};
  const plan = [
    { key: 'level1', course: COURSES.practical, offering: 'DEMO-PRACTICAL-L1', classroom: 'Level 1 — Blockly', code: 'DEMO-L1', student: PEOPLE.student1 },
    { key: 'level2', course: COURSES.practical, offering: 'DEMO-PRACTICAL-L2', classroom: 'Level 2 — Python', code: 'DEMO-L2', student: PEOPLE.student2 },
    { key: 'theory', course: COURSES.theory, offering: 'DEMO-THEORY', classroom: 'Theory — Robotics & AI', code: 'DEMO-TH', student: null },
  ];
  const teacher = await db.memberships.findFirstOrThrow({ where: { user_id: id(PEOPLE.instructor.n), organization_id: SCHOOL.id } });
  for (const item of plan) {
    const course = await db.learning_courses.findFirst({ where: { title: item.course, status: 'published' } });
    if (!course) throw new Error(`Course "${item.course}" is missing: run its seed first.`);
    const offering = (await db.learning_course_offerings.findFirst({ where: { organization_id: SCHOOL.id, code: item.offering } }))
      ?? await db.learning_course_offerings.create({ data: { course_id: course.id, organization_id: SCHOOL.id, code: item.offering, title: `${item.classroom} (${item.course})`, status: 'active', created_by: id(PEOPLE.schoolAdmin.n) } });
    const classroom = (await db.learning_classrooms.findFirst({ where: { organization_id: SCHOOL.id, code: item.code } }))
      ?? await db.learning_classrooms.create({ data: { organization_id: SCHOOL.id, offering_id: offering.id, name: item.classroom, code: item.code, status: 'active', created_by: id(PEOPLE.schoolAdmin.n) } });
    const members = item.student ? [PEOPLE.student1, PEOPLE.student2].filter((s) => item.key === 'theory' || s === item.student) : [PEOPLE.student1, PEOPLE.student2];
    const people = [{ person: PEOPLE.instructor, role: 'teacher' as const }, ...(item.key === 'theory' ? [PEOPLE.student1, PEOPLE.student2] : members).map((person) => ({ person, role: 'student' as const }))];
    for (const { person, role } of people) {
      if (await db.learning_classroom_members.findFirst({ where: { classroom_id: classroom.id, user_id: id(person.n) } })) continue;
      const membership = role === 'teacher' ? teacher : await db.memberships.findFirstOrThrow({ where: { user_id: id(person.n), organization_id: SCHOOL.id } });
      await db.learning_classroom_members.create({ data: { classroom_id: classroom.id, user_id: id(person.n), membership_id: membership.id, classroom_role: role, status: 'active' } });
      if (role === 'student' && !(await db.learning_enrollments.findFirst({ where: { classroom_id: classroom.id, learner_user_id: id(person.n) } }))) {
        await db.learning_enrollments.create({ data: { course_id: course.id, learner_user_id: id(person.n), classroom_id: classroom.id, offering_id: offering.id, status: 'active' } });
      }
    }
    out[item.key] = { offeringId: offering.id, classroomId: classroom.id };
  }
  return out;
}

void (async () => {
  await db.$connect();
  try {
    const phase = process.argv[2];
    if (phase === 'identities') console.log(JSON.stringify(await identities()));
    else if (phase === 'classes') console.log(JSON.stringify(await classes()));
    else throw new Error('usage: seed-defense-demo.js identities | classes');
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
  finally { await db.$disconnect(); }
})();
