/**
 * Copying a temporary password. The clipboard receives the password and NOTHING else (no e-mail, user name, name, school or login URL, no label, no
 * line break), so it can be pasted straight into a password field. Messages never contain the password.
 */
export const COPY_PASSWORD_LABEL = 'Copy Temporary Password';
export const COPY_PASSWORD_DONE = 'Temporary password copied to the clipboard.';
export const COPY_PASSWORD_FAILED = 'The clipboard is not available. Select the password and copy it manually.';

export async function copyTemporaryPassword(password: string): Promise<'copied' | 'failed'> {
  if (!password) return 'failed';
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return 'failed';
    await navigator.clipboard.writeText(password);
    return 'copied';
  } catch { return 'failed'; }
}
