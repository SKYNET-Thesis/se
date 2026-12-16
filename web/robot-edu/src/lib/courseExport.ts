import { useMutation } from '@tanstack/react-query';
import { catalogApi, userErrorMessage, type ApiOrganizationMembership } from './api';
import { useOptionalRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import type { Role } from '../types/user';

export const EXPORT_DENIED_MESSAGE = 'Only someone who can edit this course can export it.';

/**
 * UI hint only (the API refuses everyone who may not author the course, with the same "not found" as a missing course).
 * A System Administrator, or a member with learning.course.author in the school that owns the course (a global course, organizationId null, is System
 * Administrator only). Outside a RoleProvider (isolated component tests) it defaults to "allowed".
 */
export function canExportCourses(role: Role | null | undefined, memberships: ApiOrganizationMembership[], organizationId: string | null | undefined): boolean {
  if (role === 'admin') return true;
  return memberships.some((m) => m.organizationId === organizationId && m.status === 'active' && (m.permissionCodes ?? []).includes('learning.course.author'));
}
export function useCanExportCourses(): (organizationId: string | null | undefined) => boolean {
  const ctx = useOptionalRole();
  return (organizationId) => (ctx ? canExportCourses(ctx.role, ctx.memberships, organizationId) : true);
}

/** Hands a downloaded file to the browser. Nothing is uploaded and nothing about the course changes. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = fileName; link.rel = 'noopener'; link.style.display = 'none';
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One export at a time per button: fetches the package, saves it, then reports. Read-only on the server. */
export function useCourseExport(handlers: { onSuccess: (fileName: string) => void; onError: (message: string) => void }) {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  return useMutation({
    mutationFn: async (courseId: string) => {
      const { fileName, blob } = await catalogApi.exportCourse(courseId, token);
      saveBlob(blob, fileName);
      return fileName;
    },
    onSuccess: handlers.onSuccess,
    onError: (e) => handlers.onError(userErrorMessage(e, 'Could not export the course.')),
  });
}
