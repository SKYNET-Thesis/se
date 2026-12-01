import { renderEmailHtml, renderEmailText, type EmailContent } from "./email-layout";

export interface CredentialEmailInput { fullName: string; roleLabel: string; schoolName: string; email: string; temporaryPassword: string; expiresAt: Date; loginUrl: string }

/** The login details of an account created by an administrator. Pure (no I/O) so it is testable; the caller decides to send it. */
export function credentialEmail(input: CredentialEmailInput): { subject: string; text: string; html: string } {
  const expires = input.expiresAt.toUTCString();
  const content: EmailContent = {
    preheader: `Your temporary password for VISTA is valid until ${expires}. Change it when you first sign in.`,
    title: `Your VISTA ${input.roleLabel} account is ready`,
    paragraphs: [`Hello ${input.fullName},`, `An administrator created a VISTA ${input.roleLabel} account for you at ${input.schoolName}. Use the details below to sign in.`],
    rows: [{ label: "E-mail", value: input.email }, { label: "Temporary password", value: input.temporaryPassword, mono: true }, { label: "Valid until", value: expires }],
    notice: { title: "Change your password right away.", text: "You must choose a new password the first time you sign in; the temporary one stops working afterwards." },
    cta: { label: "Sign in to VISTA", url: input.loginUrl },
    linkHint: "If the button does not work, copy this link into your browser:",
    footer: ["Do not forward this message. If you did not expect it, ignore it and tell your school administrator."],
  };
  return { subject: `Your VISTA ${input.roleLabel} account`, text: renderEmailText(content), html: renderEmailHtml(content) };
}
