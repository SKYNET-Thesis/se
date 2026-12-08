import type { ApiOrganizationMembership } from './api';
import type { Role } from '../types/user';

/** The server limit is 1 MiB (HTTP body); a larger file cannot be a valid package, so it is refused before reading. */
export const IMPORT_MAX_BYTES = 1024 * 1024;
export const PACKAGE_FORMAT = 'vista-course-package';

export type PackageCheck = { ok: true; value: Record<string, unknown> } | { ok: false; message: string };

/**
 * Basic client-side check only (size, JSON, package type). It saves a round trip; it is NOT trusted:
 * the server validates the same bytes again at preview and again at import.
 */
export async function checkPackageFile(file: Pick<File, 'size' | 'text' | 'name'>): Promise<PackageCheck> {
  if (file.size === 0) return { ok: false, message: 'The file is empty.' };
  if (file.size > IMPORT_MAX_BYTES) return { ok: false, message: 'The file is larger than 1 MB. Course packages cannot be that large.' };
  let value: unknown;
  try { value = JSON.parse(await file.text()); } catch { return { ok: false, message: 'The file is not valid JSON.' }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: 'The file is not a VISTA course package.' };
  if ((value as { format?: unknown }).format !== PACKAGE_FORMAT) return { ok: false, message: 'The file is not a VISTA course package (unexpected "format").' };
  return { ok: true, value: value as Record<string, unknown> };
}

/** Schools the user may import into (UI hint; the API decides). A System Administrator imports a global course (no school). */
export function importTargets(role: Role | null | undefined, memberships: ApiOrganizationMembership[]): { global: boolean; schools: string[] } {
  const schools = memberships.filter((m) => m.status === 'active' && (m.permissionCodes ?? []).includes('learning.course.author')).map((m) => m.organizationId);
  return { global: role === 'admin', schools: [...new Set(schools)] };
}
