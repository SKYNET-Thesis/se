/**
 * Plain-language labels for platform permission codes, used by the read-only Roles & permissions page. Permissions are defined
 * and enforced by the server; this file only explains them. A code missing here is never hidden: it is listed under "Other"
 * with its raw code, so a new server permission shows up immediately.
 *
 * Scopes describe what the server actually enforces for that role (see LearningScopeService / EducationAdminService):
 * an Instructor acts only in classrooms they teach, a School Administrator in every classroom of their school, a Student
 * only in classrooms they are enrolled in, and course authoring is limited to the school's own courses (global courses are
 * authored by System Administrators only).
 */
export type PermissionGroup = 'classrooms' | 'content' | 'delivery' | 'robots' | 'accounts' | 'other';
export type SchoolRoleCode = 'school_admin' | 'instructor' | 'student';

export const PERMISSION_GROUPS: Array<{ id: PermissionGroup; label: string }> = [
  { id: 'classrooms', label: 'Classrooms & members' },
  { id: 'content', label: 'Courses & content' },
  { id: 'delivery', label: 'Assignments & grading' },
  { id: 'robots', label: 'Robots & lab sessions' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'other', label: 'Other' },
];

interface PermissionLabel { group: Exclude<PermissionGroup, 'other'>; label: string; scope?: Partial<Record<SchoolRoleCode, string>> }

const TEACHING_SCOPE = { instructor: 'in classrooms they teach', school_admin: 'in any classroom of the school' } as const;

/** One permission can grant more than one readable capability (education.classroom.manage covers classrooms and course offerings). */
export const PERMISSION_LABELS: Record<string, PermissionLabel[]> = {
  'education.classroom.read': [{ group: 'classrooms', label: "View the school's classrooms and rosters" }],
  'education.classroom.manage': [
    { group: 'classrooms', label: 'Create, edit, archive and reactivate classrooms' },
    { group: 'content', label: 'Create, edit and activate course offerings' },
  ],
  'education.classroom.members.manage': [{ group: 'classrooms', label: 'Add or remove students and teaching staff' }],
  'learning.course.author': [{ group: 'content', label: "Create and edit the school's own courses" }],
  'learning.course.publish': [{ group: 'content', label: "Publish the school's own courses" }],
  'learning.delivery.manage': [{ group: 'delivery', label: 'Create, schedule and publish assignments and quizzes', scope: TEACHING_SCOPE }],
  'learning.work.review': [{ group: 'delivery', label: 'Review student submissions and evidence', scope: TEACHING_SCOPE }],
  'learning.assessment.assess': [{ group: 'delivery', label: 'Grade with rubrics and release grades', scope: TEACHING_SCOPE }],
  'learning.work.write': [{ group: 'delivery', label: 'Complete and submit assigned work', scope: { student: 'in classrooms they are enrolled in' } }],
  'education.classroom.resource.allocate': [{ group: 'robots', label: "Assign the school's entitled robots to classrooms" }],
  'education.ai_model.manage': [{ group: 'robots', label: "Register, validate, activate and disable the school's AI models" }],
  'education.ai_model.view': [{ group: 'robots', label: "View the school's active AI models" }],
  'education.lab_session.manage': [{ group: 'robots', label: 'Start, extend and end lab sessions', scope: { instructor: 'in classrooms they teach' } }],
  'education.devices.manage': [{ group: 'robots', label: "Register and manage the school's lab devices" }],
  'learning.experiment.execute': [{ group: 'robots', label: 'Run robot experiments' }],
  'robot.control': [{ group: 'robots', label: 'Control robots' }],
  'session.view_own': [{ group: 'robots', label: 'View own robot sessions' }],
  'session.view_all': [{ group: 'robots', label: 'View all robot sessions' }],
  'task.create': [{ group: 'robots', label: 'Create robot tasks' }],
  'model.use': [{ group: 'robots', label: 'Use AI models' }],
  'education.members.read': [{ group: 'accounts', label: "View the school's people" }],
  'education.members.provision': [{ group: 'accounts', label: 'Create student and instructor accounts and issue sign-in credentials' }],
  'org.manage': [{ group: 'accounts', label: 'Manage organizations across the platform' }],
};

export interface Capability { label: string; codes: string[] }
export interface CapabilityGroup { id: PermissionGroup; label: string; capabilities: Capability[] }

/**
 * Turns a role's permission codes into plain-language capabilities grouped by area. Every capability comes from exactly one
 * code (two related permissions are never merged into one line, so a role holding only one of them is not overstated).
 * Unknown codes are listed under "Other" with their raw code.
 */
export function capabilityGroups(codes: string[], roleCode?: string): CapabilityGroup[] {
  const byGroup = new Map<PermissionGroup, Capability[]>();
  const add = (group: PermissionGroup, capability: Capability) => byGroup.set(group, [...(byGroup.get(group) ?? []), capability]);
  for (const code of [...new Set(codes)]) {
    const known = PERMISSION_LABELS[code];
    if (!known) { add('other', { label: code, codes: [code] }); continue; }
    for (const entry of known) {
      const scope = roleCode ? entry.scope?.[roleCode as SchoolRoleCode] : undefined;
      add(entry.group, { label: scope ? `${entry.label} ${scope}` : entry.label, codes: [code] });
    }
  }
  return PERMISSION_GROUPS.flatMap((group) => {
    const capabilities = byGroup.get(group.id);
    return capabilities ? [{ ...group, capabilities }] : [];
  });
}

/** The roles that exist inside a school, in display order. Other platform roles are not shown on the school page. */
export const SCHOOL_ROLES: Array<{ code: SchoolRoleCode; name: string; description: string }> = [
  { code: 'school_admin', name: 'School Administrator', description: 'Runs the school: people and accounts, classrooms, course offerings and robot resources.' },
  { code: 'instructor', name: 'Instructor', description: 'Teaches assigned classrooms: builds course content, assigns work, grades it and runs lab sessions.' },
  { code: 'student', name: 'Student', description: 'Learns in the classrooms they are enrolled in, completes assigned work and submits it for grading.' },
];

/** Main tasks for the quick comparison table. A role has the task only when it holds ALL listed codes (the server requires all of them). */
export const KEY_TASKS: Array<{ label: string; allOf: string[] }> = [
  { label: 'Manage classrooms', allOf: ['education.classroom.manage'] },
  { label: 'Manage course offerings', allOf: ['education.classroom.manage'] },
  { label: 'Add or remove classroom members', allOf: ['education.classroom.members.manage'] },
  { label: 'Create accounts', allOf: ['education.members.provision'] },
  { label: 'Create and edit courses', allOf: ['learning.course.author'] },
  { label: 'Publish courses', allOf: ['learning.course.publish'] },
  { label: 'Assign work', allOf: ['learning.delivery.manage'] },
  { label: 'Review submissions', allOf: ['learning.work.review'] },
  { label: 'Grade and release grades', allOf: ['learning.work.review', 'learning.assessment.assess'] },
  { label: 'Submit work', allOf: ['learning.work.write'] },
  { label: 'Assign robots to classrooms', allOf: ['education.classroom.resource.allocate'] },
  { label: 'Run lab sessions', allOf: ['education.lab_session.manage'] },
];

export const hasTask = (permissions: string[], task: { allOf: string[] }) => task.allOf.every((code) => permissions.includes(code));
