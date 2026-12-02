import type { Role } from '../types/user';

/**
 * Readable labels for values that are stored as codes (F17). Only the display changes: role codes, classroom roles and
 * statuses keep their API values everywhere else. Terminology follows the School Roles page (F08): teachers are "Instructors".
 */
export const ROLE_LABEL: Record<Role, string> = {
  admin: 'System Administrator',
  school_admin: 'School Administrator',
  teacher: 'Instructor',
  teaching_assistant: 'Teaching assistant',
  student: 'Student',
};

const CLASSROOM_ROLE_LABEL: Record<string, string> = { teacher: 'Instructor', teaching_assistant: 'Teaching assistant', student: 'Student' };
const CLASSROOM_STATUS_LABEL: Record<string, string> = { draft: 'Draft', active: 'Active', completed: 'Completed', archived: 'Archived' };

/** Unknown values fall back to a readable form of the code instead of being hidden. */
const readable = (code: string) => {
  const text = code.replace(/[_-]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : code;
};

export const roleLabel = (role: string | null | undefined) => (role ? ROLE_LABEL[role as Role] ?? readable(role) : '');
export const classroomRoleLabel = (role: string | null | undefined) => (role ? CLASSROOM_ROLE_LABEL[role] ?? readable(role) : '');
export const classroomStatusLabel = (status: string | null | undefined) => (status ? CLASSROOM_STATUS_LABEL[status] ?? readable(status) : '');
