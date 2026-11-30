export interface CredentialEmailInput { fullName: string; roleLabel: string; schoolName: string; email: string; temporaryPassword: string; expiresAt: Date; loginUrl: string }

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The login details of an account created by an administrator. Pure (no I/O) so it is testable; the caller decides to send it. */
export function credentialEmail(input: CredentialEmailInput): { subject: string; text: string; html: string } {
  const expires = input.expiresAt.toUTCString();
  const subject = `Your VISTA ${input.roleLabel} account`;
  const text = [
    `Hello ${input.fullName},`, "",
    `An administrator created a VISTA ${input.roleLabel} account for you at ${input.schoolName}.`, "",
    `Sign in: ${input.loginUrl}`, `E-mail: ${input.email}`, `Temporary password: ${input.temporaryPassword}`, "",
    `This temporary password expires on ${expires}. You must choose a new password the first time you sign in; the temporary one stops working afterwards.`,
    "Do not forward this message. If you did not expect it, ignore it and tell your school administrator.", "", "VISTA",
  ].join("\n");
  const html = `<p>Hello ${escapeHtml(input.fullName)},</p>
<p>An administrator created a VISTA <strong>${escapeHtml(input.roleLabel)}</strong> account for you at ${escapeHtml(input.schoolName)}.</p>
<table style="border-collapse:collapse"><tr><td style="padding:2px 12px 2px 0">Sign in</td><td><a href="${escapeHtml(input.loginUrl)}">${escapeHtml(input.loginUrl)}</a></td></tr>
<tr><td style="padding:2px 12px 2px 0">E-mail</td><td>${escapeHtml(input.email)}</td></tr>
<tr><td style="padding:2px 12px 2px 0">Temporary password</td><td><code>${escapeHtml(input.temporaryPassword)}</code></td></tr></table>
<p>This temporary password expires on ${escapeHtml(expires)}. You must choose a new password the first time you sign in; the temporary one stops working afterwards.</p>
<p style="color:#666">Do not forward this message. If you did not expect it, ignore it and tell your school administrator.</p><p>VISTA</p>`;
  return { subject, text, html };
}
